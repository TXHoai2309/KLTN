import { safetyAlertHideResponse } from "@/modules/safety-alerts/safety-alert-http";
import { tripReadDependencies } from "@/modules/trip-read/trip-read-server";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return safetyAlertHideResponse(request, id, tripReadDependencies);
}
