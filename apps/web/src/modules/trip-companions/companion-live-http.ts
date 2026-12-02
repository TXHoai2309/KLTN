import { apiSuccess } from "@/server/http/api-response";
import { handleApiError } from "@/server/http/error-handler";
import { AppError } from "@/server/http/app-error";
import { companionNoStore, companionWriteResponse } from "./companion-group-http";
import {
  createCompanionBeacon,
  findNearbyRescueForBeacon,
  getCompanionLiveState,
  resolveCompanionBeacon,
  stopCompanionLocation,
  upsertCompanionLocation,
} from "./companion-live-service";
import type { CompanionDependencies } from "./companion-service";

async function readJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new AppError("INVALID_JSON", "Nội dung JSON không hợp lệ.", 400);
  }
}

export async function companionLiveStateResponse(request: Request, id: string, deps: CompanionDependencies) {
  try {
    return companionNoStore(apiSuccess(await getCompanionLiveState(request.headers, id, deps)));
  } catch (error) {
    return companionNoStore(handleApiError(error));
  }
}

export async function companionLocationUpsertResponse(request: Request, id: string, deps: CompanionDependencies) {
  try {
    const body = await readJsonBody(request);
    return companionNoStore(apiSuccess(await upsertCompanionLocation(request.headers, id, body, deps)));
  } catch (error) {
    return companionNoStore(handleApiError(error));
  }
}

export async function companionLocationStopResponse(request: Request, id: string, deps: CompanionDependencies) {
  try {
    return companionNoStore(apiSuccess(await stopCompanionLocation(request.headers, id, deps)));
  } catch (error) {
    return companionNoStore(handleApiError(error));
  }
}

export const companionBeaconCreateResponse = (request: Request, id: string, deps: CompanionDependencies) =>
  companionWriteResponse(request, (input, key) => createCompanionBeacon(request.headers, id, input, key, deps));

export const companionBeaconResolveResponse = (request: Request, id: string, beaconId: string, deps: CompanionDependencies) =>
  companionWriteResponse(request, (_input, key) => resolveCompanionBeacon(request.headers, id, beaconId, key, deps));

export async function companionBeaconNearbyRescueResponse(request: Request, id: string, beaconId: string, deps: CompanionDependencies) {
  try {
    return companionNoStore(apiSuccess(await findNearbyRescueForBeacon(request.headers, id, beaconId, deps)));
  } catch (error) {
    return companionNoStore(handleApiError(error));
  }
}
