import { apiSuccess } from "@/server/http/api-response";
import { handleApiError } from "@/server/http/error-handler";
import { AppError } from "@/server/http/app-error";
import { requireTraveler } from "@/server/auth/require-traveler";
import { companionNoStore, companionWriteResponse } from "../trip-companions/companion-group-http";
import { createRuntimeScopedMediaProvider, MAX_SCOPED_MEDIA_BYTES, type ScopedMediaProvider } from "../media/cloudinary-media";
import {
  createSafetyAlert,
  findNearbyRescueForAlert,
  hideSafetyAlertByAdmin,
  listSafetyAlerts,
  listSafetyAlertsForTrip,
  updateSafetyAlertRescueStatus,
  voteSafetyAlert,
  type SafetyAlertDependencies,
} from "./safety-alert-service";

function parseQuery(request: Request): Record<string, string> {
  const query: Record<string, string> = Object.create(null);
  for (const [k, v] of new URL(request.url).searchParams) {
    if (Object.hasOwn(query, k)) throw new AppError("INVALID_SAFETY_ALERT_QUERY", "Tham số truy vấn không được lặp.", 400);
    query[k] = v;
  }
  return query;
}

export async function safetyAlertsListResponse(request: Request, deps: SafetyAlertDependencies) {
  try {
    return companionNoStore(apiSuccess(await listSafetyAlerts(request.headers, parseQuery(request), deps)));
  } catch (error) {
    return companionNoStore(handleApiError(error));
  }
}

export const safetyAlertCreateResponse = (request: Request, deps: SafetyAlertDependencies) =>
  companionWriteResponse(request, (input, key) => createSafetyAlert(request.headers, input, key, deps));

export const safetyAlertVoteResponse = (request: Request, id: string, deps: SafetyAlertDependencies) =>
  companionWriteResponse(request, (input, key) => voteSafetyAlert(request.headers, id, input, key, deps));

export const safetyAlertHideResponse = (request: Request, id: string, deps: SafetyAlertDependencies) =>
  companionWriteResponse(request, (input, key) => hideSafetyAlertByAdmin(request.headers, id, input, key, deps));

export const safetyAlertRescueStatusResponse = (request: Request, id: string, deps: SafetyAlertDependencies) =>
  companionWriteResponse(request, (input, key) => updateSafetyAlertRescueStatus(request.headers, id, input, key, deps));

export async function safetyAlertNearbyRescueResponse(request: Request, id: string, deps: SafetyAlertDependencies) {
  try {
    return companionNoStore(apiSuccess(await findNearbyRescueForAlert(request.headers, id, deps)));
  } catch (error) {
    return companionNoStore(handleApiError(error));
  }
}

export async function tripSafetyAlertsResponse(request: Request, tripId: string, deps: SafetyAlertDependencies) {
  try {
    return companionNoStore(apiSuccess(await listSafetyAlertsForTrip(request.headers, tripId, deps)));
  } catch (error) {
    return companionNoStore(handleApiError(error));
  }
}

export async function safetyAlertImageUploadResponse(
  request: Request,
  deps: SafetyAlertDependencies,
  providerFactory: () => Promise<ScopedMediaProvider> = createRuntimeScopedMediaProvider,
) {
  try {
    await requireTraveler(request.headers, deps);
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new AppError("INVALID_IMAGE", "Vui lòng chọn tệp ảnh hợp lệ.", 400);
    }
    if (file.size <= 0 || file.size > MAX_SCOPED_MEDIA_BYTES) {
      throw new AppError("MEDIA_TOO_LARGE", "Ảnh phải có dung lượng tối đa 4 MB.", 413);
    }
    const bytes = Buffer.from(await file.arrayBuffer());
    const provider = await providerFactory();
    const asset = await provider.uploadImage("KLTN/safety-alerts", bytes);
    return companionNoStore(apiSuccess(asset));
  } catch (error) {
    return companionNoStore(handleApiError(error));
  }
}
