import { z } from "zod";
import { requireTraveler } from "../../server/auth/require-traveler";
import { AppError } from "../../server/http/app-error";
import { readBoundedJsonBody } from "../../server/http/read-json-body";
import type { AuthorizationDependencies } from "../../server/authorization/guard";
import { createTripsageChatTools, type TripsagePlanningDeps } from "./tripsage-chat-tools";
import { parseTripsageChatAccessLeg, parseTripsageChatCost, parseTripsageChatItinerary, parseTripsageChatJourney, parseTripsageChatTripInfo } from "./tripsage-chat-service";
import { LODGING_TIERS, MEAL_TIERS, RENTAL_TIERS, type CostPart, type CostTierDeltas } from "./tripsage-cost";

/**
 * Ticket 17 (Q34): re-prices the trip for other tiers without calling the model. It reuses `estimateCosts`, so nights,
 * rooms, child portions, tickets, fuel and the access leg follow exactly the same rules as the chat. Read-only: nothing is stored.
 */
const selectionsSchema = z.object({
  lodgingTier: z.enum(LODGING_TIERS),
  mealTier: z.enum(MEAL_TIERS),
  rentalTier: z.enum(RENTAL_TIERS).optional(),
}).strict();
export type { CostTierDeltas };

export async function retierTripCost(input: {
  body: unknown;
  planning: TripsagePlanningDeps;
}): Promise<{ cost: CostPart; deltas: CostTierDeltas }> {
  const selections = selectionsSchema.safeParse((input.body as { selections?: unknown } | null)?.selections);
  const tripInfo = parseTripsageChatTripInfo(input.body);
  const priorCost = parseTripsageChatCost(input.body);
  if (!selections.success || !tripInfo || !priorCost) throw new AppError("INVALID_INPUT", "Chưa đủ thông tin để tính lại chi phí.", 400);
  const shared = {
    planning: input.planning,
    journey: parseTripsageChatJourney(input.body),
    tripInfo,
    accessLeg: parseTripsageChatAccessLeg(input.body),
    currentItinerary: parseTripsageChatItinerary(input.body),
    priorCost,
    emitItinerary: () => {},
  };
  const price = async (choice: z.infer<typeof selectionsSchema>) => {
    let emitted: CostPart | null = null;
    const tools = createTripsageChatTools({ ...shared, emitCost: cost => { emitted = cost; } });
    await tools.estimateCosts.execute!({ ...choice, ...(priorCost.budgetCap ? { budgetCap: priorCost.budgetCap } : {}) } as never, { toolCallId: "retier", messages: [] } as never);
    if (!emitted) throw new AppError("COST_UNAVAILABLE", "Chưa tính lại được chi phí.", 422);
    return emitted as CostPart;
  };
  const cost = await price(selections.data);
  const base = cost.selections ?? { lodgingTier: selections.data.lodgingTier, mealTier: selections.data.mealTier, rentalTier: selections.data.rentalTier ?? "OWN_VEHICLE" };
  const deltas: CostTierDeltas = { lodgingTier: {}, mealTier: {}, rentalTier: {} };
  for (const tier of LODGING_TIERS) deltas.lodgingTier[tier] = (await price({ ...base, lodgingTier: tier })).total - cost.total;
  for (const tier of MEAL_TIERS) deltas.mealTier[tier] = (await price({ ...base, mealTier: tier })).total - cost.total;
  const carRental = tripInfo.transport === "CAR";
  for (const tier of RENTAL_TIERS.filter(t => t === "OWN_VEHICLE" || (carRental ? t.startsWith("CAR_") : !t.startsWith("CAR_")))) {
    const variant = await price({ ...base, rentalTier: tier });
    // A tier the trip cannot use is silently replaced by the server; do not offer it.
    if (variant.selections?.rentalTier === tier) deltas.rentalTier[tier] = variant.total - cost.total;
  }
  return { cost, deltas };
}

/** Route body: same-origin JSON from a signed-in traveler, bounded like the chat request. */
export async function retierTripCostResponseData(request: Request, deps: { authorization: AuthorizationDependencies; planning: () => TripsagePlanningDeps }) {
  await requireTraveler(request.headers, deps.authorization);
  if (request.headers.get("origin") !== new URL(request.url).origin || request.headers.get("sec-fetch-site") === "cross-site") throw new AppError("FORBIDDEN", "Yêu cầu không được phép.", 403);
  if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json") throw new AppError("INVALID_INPUT", "Yêu cầu phải là JSON.", 415);
  const invalid = new AppError("INVALID_INPUT", "Nội dung yêu cầu chưa hợp lệ.", 400);
  const body = await readBoundedJsonBody(request, { maxBytes: 64 * 1024, tooLargeError: invalid, emptyError: invalid, invalidJsonError: invalid });
  return retierTripCost({ body, planning: deps.planning() });
}
