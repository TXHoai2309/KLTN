import { safetyAlertCreateResponse, safetyAlertsListResponse } from "@/modules/safety-alerts/safety-alert-http";
import { tripReadDependencies } from "@/modules/trip-read/trip-read-server";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return safetyAlertsListResponse(request, tripReadDependencies);
}

export async function POST(request: Request) {
  return safetyAlertCreateResponse(request, tripReadDependencies);
}
