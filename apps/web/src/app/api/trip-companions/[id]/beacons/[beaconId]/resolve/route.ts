import { companionBeaconResolveResponse } from "@/modules/trip-companions/companion-live-http";
import { tripReadDependencies } from "@/modules/trip-read/trip-read-server";

export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; beaconId: string }> },
) {
  const { id, beaconId } = await context.params;
  return companionBeaconResolveResponse(request, id, beaconId, tripReadDependencies);
}
