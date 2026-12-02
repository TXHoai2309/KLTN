import "server-only";

import { authorizationDependencies } from "@/server/authorization/server";
import { db } from "@/services";
import { requireTraveler } from "../../server/auth/require-traveler";
import { apiSuccess } from "../../server/http/api-response";
import { AppError } from "../../server/http/app-error";
import { handleApiError } from "../../server/http/error-handler";
import { readBoundedJsonBody } from "../../server/http/read-json-body";
import { getServerCrawlerStore } from "../crawler/crawler-server";
import { createPetrolimexFuelPrice, createSnapshotFuelPriceLookup } from "../tripsage-chat/tripsage-fuel-price";
import { estimateTripCost, type CostDeps } from "./trip-cost";
import { tripCostRequestSchema } from "./trip-cost-contract";
import { crawledChosenHomestayNightly, crawledHomestayNightly } from "./trip-cost-lodging";
import { crawledMotorbikeRental } from "./trip-cost-rentals";

const fuel = createPetrolimexFuelPrice();
const crawledFuel = createSnapshotFuelPriceLookup({ store: () => getServerCrawlerStore() });
// Crawled data only: no SerpAPI quota is spent on the estimate.
const lodgingNightly = crawledHomestayNightly(() => getServerCrawlerStore());
const chosenLodgingNightly = crawledChosenHomestayNightly(() => getServerCrawlerStore());
const motorbikeRentalHaGiang = crawledMotorbikeRental(() => getServerCrawlerStore());
const LOOKUP_TIMEOUT_MS = 6_000;

function costDependencies(): CostDeps {
  return {
    fuel: signal => fuel(signal),
    fuelFallback: signal => crawledFuel(signal),
    lodgingNightly,
    chosenLodgingNightly,
    motorbikeRentalHaGiang,
    destinations: ids => db.destination.findMany({
      where: { id: { in: [...ids] }, deletedAt: null },
      select: { id: true, name: true, latitude: true, longitude: true, ticketPrice: true },
    }),
    now: () => new Date(),
    lookupTimeoutMs: LOOKUP_TIMEOUT_MS,
  };
}

/** POST /api/trips/cost: signed-in travelers only. Read-only, never saved. */
export async function tripCostResponse(request: Request) {
  try {
    await requireTraveler(request.headers, authorizationDependencies);
    if (request.headers.get("origin") !== new URL(request.url).origin) throw new AppError("INVALID_ORIGIN", "Yêu cầu không hợp lệ.", 403);
    if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json") throw new AppError("INVALID_CONTENT_TYPE", "Yêu cầu phải là JSON.", 415);
    const invalid = new AppError("INVALID_COST_INPUT", "Dữ liệu tính chi phí không hợp lệ.", 400);
    const payload = await readBoundedJsonBody(request, { maxBytes: 64_000, tooLargeError: new AppError("COST_INPUT_TOO_LARGE", "Dữ liệu quá lớn.", 413), emptyError: invalid, invalidJsonError: invalid });
    const parsed = tripCostRequestSchema.safeParse(payload);
    if (!parsed.success) throw new AppError("INVALID_COST_INPUT", "Dữ liệu tính chi phí không hợp lệ.", 400, parsed.error.flatten());
    const response = apiSuccess(await estimateTripCost(parsed.data, costDependencies()));
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (error) {
    const response = handleApiError(error);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
}
