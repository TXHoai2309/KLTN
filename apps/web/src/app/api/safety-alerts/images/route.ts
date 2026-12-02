import { safetyAlertImageUploadResponse } from "@/modules/safety-alerts/safety-alert-http";
import { tripReadDependencies } from "@/modules/trip-read/trip-read-server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return safetyAlertImageUploadResponse(request, tripReadDependencies);
}
