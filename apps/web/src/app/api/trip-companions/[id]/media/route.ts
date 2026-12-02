import { companionMediaUploadResponse } from "@/modules/trip-companions/companion-media-http";
import { tripReadDependencies } from "@/modules/trip-read/trip-read-server";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return companionMediaUploadResponse(request, id, tripReadDependencies);
}
