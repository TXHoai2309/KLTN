import { z } from "zod";

import { requireTraveler } from "@/server/auth/require-traveler";
import type { AuthorizationDependencies } from "@/server/authorization/guard";
import { apiSuccess } from "@/server/http/api-response";
import { AppError } from "@/server/http/app-error";
import { handleApiError } from "@/server/http/error-handler";
import { readBoundedJsonBody } from "@/server/http/read-json-body";
import {
  isPreferenceExtractionError,
  toPreferenceExtractionAppError,
} from "../preference-extraction/preference-extraction-errors";
import {
  MAX_EDIT_INTENT_MESSAGE_LENGTH,
} from "./edit-intent-prompt";
import { editResolutionSchema } from "./edit-clarification";
import {
  createAiEditProposal,
  streamAiEditProposal,
  type AiEditServiceDependencies,
} from "./ai-edit-service";
import { aiChatHistorySchema } from "./ai-workspace-plan";
import { editCandidateSchema } from "./edit-candidate";
import { inTripLocationSchema } from "../in-trip/in-trip-location";
import { applyAiQuotaHeaders } from "../ai-quota/ai-quota-contract";
import type { AiQuotaGuard, AiQuotaReservation } from "../ai-quota/ai-quota-service";

export const MAX_AI_EDIT_BODY_BYTES = 64 * 1024;

export const aiEditRequestSchema = z
  .object({
    baseRevision: z.iso.datetime(),
    message: z
      .string()
      .min(1)
      .refine((message) => message.trim().length > 0, "Yêu cầu không được để trống.")
      .refine(
        (message) => [...message].length <= MAX_EDIT_INTENT_MESSAGE_LENGTH,
        `Tối đa ${MAX_EDIT_INTENT_MESSAGE_LENGTH} ký tự.`,
      ),
    resolution: editResolutionSchema.optional(),
    draft: editCandidateSchema.optional(),
    history: aiChatHistorySchema.optional(),
    location: inTripLocationSchema.optional(),
    locationReused: z.boolean().optional(),
  })
  .strict();

export type AiEditHttpDependencies = {
  authorization: AuthorizationDependencies;
  service: AiEditServiceDependencies;
  agentEnabled?: () => Promise<boolean>;
  quota?: AiQuotaGuard;
  now: () => Date;
  /** Test-only instrumentation; production dependencies do not set it. */
  onBodyRead?: () => void;
};

function privateResponse<T extends Response>(response: T): T {
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

function validationError(message: string, fieldErrors: Record<string, string>): AppError {
  return new AppError("VALIDATION_ERROR", message, 400, { fieldErrors });
}

function requestBodyError(): AppError {
  return validationError("Nội dung yêu cầu phải là JSON hợp lệ.", {
    _form: "Vui lòng gửi một đối tượng JSON hợp lệ.",
  });
}

const readAiEditJsonBody = (request: Request) =>
  readBoundedJsonBody(request, {
    maxBytes: MAX_AI_EDIT_BODY_BYTES,
    tooLargeError: validationError("Nội dung yêu cầu vượt quá giới hạn cho phép.", {
      _form: "Nội dung yêu cầu không được vượt quá 64KB.",
    }),
    emptyError: requestBodyError(),
    invalidJsonError: requestBodyError(),
  });

function assertSameOriginPost(request: Request): void {
  const requestOrigin = new URL(request.url).origin;
  if (request.headers.get("origin") !== requestOrigin) {
    throw new AppError("INVALID_ORIGIN", "Yêu cầu không hợp lệ.", 403);
  }
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "same-site") {
    throw new AppError("INVALID_ORIGIN", "Yêu cầu không hợp lệ.", 403);
  }
}

function fieldErrors(error: z.ZodError): Record<string, string> {
  const result: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = ["baseRevision", "message", "resolution", "draft", "history", "location"].includes(String(issue.path[0]))
      ? String(issue.path[0])
      : "_form";
    result[field] ??=
      field === "baseRevision"
        ? "Phiên bản hành trình không hợp lệ."
        : field === "message"
          ? `Yêu cầu chỉnh sửa phải có nội dung và không quá ${MAX_EDIT_INTENT_MESSAGE_LENGTH} ký tự.`
          : field === "resolution"
            ? "Lựa chọn làm rõ không hợp lệ."
            : field === "draft"
              ? "Bản nháp hành trình gửi kèm không hợp lệ."
              : field === "history"
                ? "Lịch sử hội thoại trong phiên vượt quá giới hạn."
                : "Nội dung yêu cầu có trường không được hỗ trợ.";
  }
  if (Object.keys(result).length === 0) {
    result._form = "Vui lòng gửi baseRevision và message.";
  }
  return result;
}

function publicError(error: unknown): AppError {
  if (isPreferenceExtractionError(error)) {
    const mapped = toPreferenceExtractionAppError(error);
    const code = mapped.code === "AI_INVALID_RESPONSE" ? "AI_INVALID_RESPONSE" : "AI_UNAVAILABLE";
    const status = mapped.status;
    return new AppError(
      code,
      "Không thể tạo đề xuất chỉnh sửa bằng AI. Bạn vẫn có thể chỉnh sửa thủ công.",
      status,
    );
  }
  if (error instanceof AppError) return error;
  return new AppError("INTERNAL_SERVER_ERROR", "Đã xảy ra lỗi hệ thống.", 500);
}

function wantsEventStream(request: Request): boolean {
  const accept = request.headers.get("accept") ?? "";
  return accept
    .split(",")
    .some((part) => part.split(";")[0]?.trim().toLowerCase() === "text/event-stream");
}

/** Authenticates before touching the body, then maps a read-only proposal request (JSON or SSE stream). */
export async function aiEditResponse(
  request: Request,
  tripId: string,
  dependencies: AiEditHttpDependencies,
): Promise<Response> {
  try {
    const actor = await requireTraveler(request.headers, dependencies.authorization);
    assertSameOriginPost(request);
    if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json") {
      throw validationError("Yêu cầu phải là JSON.", {
        _form: "Content-Type phải là application/json.",
      });
    }

    dependencies.onBodyRead?.();
    const rawBody = await readAiEditJsonBody(request);
    const parsed = aiEditRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw validationError(
        "Nội dung yêu cầu chỉnh sửa bằng AI chưa hợp lệ.",
        fieldErrors(parsed.error),
      );
    }

    const service = dependencies.agentEnabled && !await dependencies.agentEnabled()
      ? { ...dependencies.service, agent: undefined }
      : dependencies.service;
    let reservation: AiQuotaReservation | null = null;
    if (dependencies.quota) {
      reservation = await dependencies.quota.reserve({
        principalKind: "USER",
        principalId: actor.userId,
        role: actor.role === "ADMIN" ? "ADMIN" : "TRAVELER",
        endpoint: "trip_edit_ai",
        requestKey: request.headers.get("Idempotency-Key"),
      });
    }
    if (wantsEventStream(request)) {
      try {
        const streamRes = await streamAiEditProposal(
          tripId,
          actor.userId,
          parsed.data,
          service,
          dependencies.now(),
          request.signal,
          outcome => {
            if (reservation) void (outcome.failed ? reservation.release() : reservation.commit());
          },
        );
        applyAiQuotaHeaders(streamRes.headers, reservation?.snapshot);
        return streamRes;
      } catch (streamError) {
        await reservation?.release();
        throw streamError;
      }
    }

    try {
      const result = await createAiEditProposal(
        tripId,
        actor.userId,
        parsed.data,
        service,
        dependencies.now(),
        request.signal,
      );
      await reservation?.commit();
      const response = privateResponse(apiSuccess(result));
      applyAiQuotaHeaders(response.headers, reservation?.snapshot);
      return response;
    } catch (proposalError) {
      await reservation?.release();
      throw proposalError;
    }
  } catch (error) {
    return privateResponse(handleApiError(publicError(error)));
  }
}
