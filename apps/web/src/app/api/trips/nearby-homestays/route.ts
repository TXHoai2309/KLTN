import { nearbyHomestaysResponse } from "@/modules/crawler/lodging-nearby-server";

export const dynamic = "force-dynamic";
export async function GET(request: Request) { return nearbyHomestaysResponse(request); }
