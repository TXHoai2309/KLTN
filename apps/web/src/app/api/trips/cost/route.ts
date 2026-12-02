import { tripCostResponse } from "@/modules/trip-cost/trip-cost-server";

export async function POST(request: Request) {
  return tripCostResponse(request);
}
