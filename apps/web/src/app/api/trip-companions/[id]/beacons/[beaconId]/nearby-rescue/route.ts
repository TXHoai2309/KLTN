import { companionBeaconNearbyRescueResponse } from "@/modules/trip-companions/companion-live-http";
import { tripReadDependencies } from "@/modules/trip-read/trip-read-server";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string; beaconId: string }> },
) {
  const { id, beaconId } = await context.params;
  return companionBeaconNearbyRescueResponse(request, id, beaconId, tripReadDependencies);
}
