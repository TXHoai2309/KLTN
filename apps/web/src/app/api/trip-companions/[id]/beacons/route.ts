import { companionBeaconCreateResponse } from "@/modules/trip-companions/companion-live-http";
import { tripReadDependencies } from "@/modules/trip-read/trip-read-server";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return companionBeaconCreateResponse(request, id, tripReadDependencies);
}
