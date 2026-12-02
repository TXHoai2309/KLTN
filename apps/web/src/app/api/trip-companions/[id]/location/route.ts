import { companionLocationStopResponse, companionLocationUpsertResponse } from "@/modules/trip-companions/companion-live-http";
import { tripReadDependencies } from "@/modules/trip-read/trip-read-server";

export const dynamic = "force-dynamic";

export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return companionLocationUpsertResponse(request, id, tripReadDependencies);
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return companionLocationStopResponse(request, id, tripReadDependencies);
}
