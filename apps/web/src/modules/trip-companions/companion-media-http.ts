import { apiSuccess } from "@/server/http/api-response";
import { handleApiError } from "@/server/http/error-handler";
import { AppError } from "@/server/http/app-error";
import {
  createRuntimeScopedMediaProvider,
  MAX_SCOPED_MEDIA_BYTES,
  MAX_VOICE_DURATION_SECONDS,
  type ScopedMediaProvider,
} from "../media/cloudinary-media";
import { assertCompanionCanSend, companionId, requireGroup } from "./companion-group-service";
import { companionNoStore } from "./companion-group-http";
import type { CompanionDependencies } from "./companion-service";

export async function companionMediaUploadResponse(
  request: Request,
  rawId: string,
  deps: CompanionDependencies,
  providerFactory: () => Promise<ScopedMediaProvider> = createRuntimeScopedMediaProvider,
) {
  try {
    const id = companionId(rawId);
    const { row } = await requireGroup(request.headers, id, deps);
    // ADR-67: Keep image/voice uploads open even when trip is COMPLETED; only canceled groups or non-members are blocked.
    assertCompanionCanSend(row);

    const form = await request.formData();
    const file = form.get("file");
    const kind = String(form.get("kind") ?? "IMAGE").toUpperCase();
    const target = String(form.get("target") ?? "chat").toLowerCase();
    const durationRaw = form.get("durationSeconds");

    if (!(file instanceof File)) {
      throw new AppError("INVALID_MEDIA_FILE", "Vui lòng chọn tệp ảnh hoặc âm thanh hợp lệ.", 400);
    }
    if (file.size <= 0 || file.size > MAX_SCOPED_MEDIA_BYTES) {
      throw new AppError("MEDIA_TOO_LARGE", "Tệp tải lên phải có dung lượng tối đa 4 MB.", 413);
    }

    const bytes = Buffer.from(await file.arrayBuffer());
    const provider = await providerFactory();

    if (kind === "VOICE") {
      const declaredDuration = durationRaw !== null ? Number(durationRaw) : undefined;
      if (declaredDuration !== undefined && (!Number.isFinite(declaredDuration) || declaredDuration > MAX_VOICE_DURATION_SECONDS)) {
        throw new AppError("VOICE_TOO_LONG", "Tin nhắn thoại tối đa 2 phút (120 giây).", 400);
      }
      const asset = await provider.uploadVoice("KLTN/companion-chat/voice", bytes, file.type || "audio/webm", declaredDuration, id);
      return companionNoStore(apiSuccess({ kind: "VOICE" as const, ...asset }));
    }

    if (kind === "IMAGE") {
      const folder = target === "sos" ? "KLTN/companion-sos" : "KLTN/companion-chat/images";
      const asset = await provider.uploadImage(folder, bytes, id);
      return companionNoStore(apiSuccess({ kind: "IMAGE" as const, ...asset }));
    }

    throw new AppError("INVALID_MEDIA_KIND", "Chỉ hỗ trợ tải ảnh (IMAGE) hoặc tin nhắn thoại (VOICE).", 400);
  } catch (error) {
    return companionNoStore(handleApiError(error));
  }
}
