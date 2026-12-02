import { isHubTransferWay } from "../trip-origin/trip-origin-contract";
import { rentsInHaNoi } from "../trip-planner/planner-access";
import type { TripRequirementInput } from "../trip-requirement/trip-requirement-contract";
import { APPROVED_PRICE_REFERENCE_DATE, isSelfPaidSegment, type AccessLegPart } from "../tripsage-chat/tripsage-access-leg";
import {
  formatVnd,
  LODGING_TIERS,
  MEAL_TIERS,
  parseTicketPriceVnd,
  PRICE_REFERENCE,
  SERVER_COST_RATES,
  vehiclesForGroup,
  type LodgingTier,
  type MealTier,
} from "../tripsage-chat/tripsage-cost";
import { hubAt } from "../tripsage-chat/trip-hubs";
import type { CostItem, CostSaving, CostVehicle, ParsedTripCostRequest, TripCostEstimate } from "./trip-cost-contract";

export type CostFuelPrice = { vndPerLiter: number; fuelName: string; asOf: string; source: string };
export type CostLodgingQuery = { destinationId: string; name: string; latitude: number; longitude: number; tier: LodgingTier };
export type CostLodgingPrice = { perNightVnd: number; places: number; asOf: string; source: string };
export type CostChosenLodgingPrice = { perNightVnd: number; name: string; asOf: string; source: string };
export type CostDestination = { id: string; name: string; latitude: number; longitude: number; ticketPrice: string | null };
/** Typical daily motorbike rental at TP Hà Giang from crawled shops. */
export type CostRentalPrice = { vndPerDay: number; shops: number; asOf: string; source: string };

/** Price sources, injected so tests use fixed fake data (incl. errors and timeouts). */
export type CostDeps = {
  fuel: (signal: AbortSignal) => Promise<CostFuelPrice | null>;
  /** Crawled fuel snapshot, used only when the live price is unavailable. */
  fuelFallback?: (signal: AbortSignal) => Promise<CostFuelPrice | null>;
  /** Per-room nightly homestay price for a segment near a destination; null when too few priced homestays are near. */
  lodgingNightly: (query: CostLodgingQuery, signal: AbortSignal) => Promise<CostLodgingPrice | null>;
  /** Per-room price of the homestay the traveler chose for a night; null when unknown or unpriced. */
  chosenLodgingNightly?: (query: { placeId: string; tier: LodgingTier }, signal: AbortSignal) => Promise<CostChosenLodgingPrice | null>;
  /** Motorbike rental at TP Hà Giang; null falls back to the reference table. */
  motorbikeRentalHaGiang?: (signal: AbortSignal) => Promise<CostRentalPrice | null>;
  destinations: (ids: readonly string[]) => Promise<CostDestination[]>;
  now: () => Date;
  /** Each outside lookup gives up after this; a slow source never blocks the estimate. */
  lookupTimeoutMs?: number;
};

// Source names are shown to travelers; the date comes from `fetchedAt`, so it is never written twice.
const REFERENCE = "Bảng giá tham khảo";
// Display name only: ticket prices still come from each destination's ticket price entered by admins.
const TICKETS = "Bảng giá tham khảo";
const LOOKUP_TIMEOUT_MS = 6_000;

/** Within a day, items follow the trip: getting there, the bike, fuel, sights, meals, the night, then going home. */
const ITEM_ORDER = ["access-out", "rental", "fuel", "tickets", "food", "lodging", "parking", "access-back"];
const itemRank = (item: CostItem) => ITEM_ORDER.findIndex(prefix => item.id.startsWith(prefix));

/** What a traveler gives up by moving one segment down (lodging and meals share tier names, so two maps). */
const LODGING_TRADE_OFFS: Partial<Record<LodgingTier, string>> = {
  STANDARD: "Phòng đơn giản hơn, ít bungalow hay view đẹp.",
  BUDGET: "Phòng cơ bản, có nơi là phòng tập thể.",
};
const MEAL_TRADE_OFFS: Partial<Record<MealTier, string>> = {
  STANDARD: "Bớt các bữa lẩu, đặc sản.",
  BUDGET: "Ăn quán bình dân, ít lựa chọn.",
};

async function withTimeout<T>(run: (signal: AbortSignal) => Promise<T | null>, ms: number): Promise<T | null> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      run(controller.signal).catch(() => null),
      new Promise<null>(resolve => { timer = setTimeout(() => { controller.abort(); resolve(null); }, ms); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}


/**
 * Who pays for a vehicle in Hà Giang. A coach way rents at TP Hà Giang; a flight/train way with `rentInHaNoi` (form), or a
 * planned/saved drive that starts at a fixed hub (`TRIP_HUBS`: "where a traveler from far away starts the drive, usually by
 * renting a vehicle"), rents at that hub. Anything else is the traveler's own vehicle.
 */
export function costVehicleOf(requirement: TripRequirementInput): CostVehicle {
  const journey = requirement.journey;
  if (rentsInHaNoi(journey)) return "RENT_HA_NOI";
  if (journey?.wayToHaGiang && isHubTransferWay(journey.wayToHaGiang)) return "RENT_HA_GIANG";
  const hub = journey?.origin ? hubAt(journey.origin) : null;
  return hub ? (hub.id === "HA_NOI" ? "RENT_HA_NOI" : "RENT_HA_GIANG") : "OWN";
}

function fuelItem(id: string, day: number | null, label: string, km: number | null, transport: TripRequirementInput["transport"], travelers: number, fuel: CostFuelPrice | null): CostItem {
  const litersPer100 = PRICE_REFERENCE.litersPer100Km[transport];
  const vehicles = vehiclesForGroup(transport, travelers);
  const base = { id, day, category: "transport" as const, label };
  if (km === null) return { ...base, amountVnd: null, basis: "Chưa có quãng đường đã kiểm tra", source: "—", fetchedAt: null };
  if (!fuel) return { ...base, amountVnd: null, basis: `${Math.round(km)} km; chưa tra được giá xăng`, source: "Petrolimex (lỗi hoặc hết giờ)", fetchedAt: null };
  return {
    ...base,
    // An estimate: to the nearest 1.000đ, not 56.953đ.
    amountVnd: Math.round((km * litersPer100) / 100 * fuel.vndPerLiter * vehicles / 1000) * 1000,
    basis: `${Math.round(km)} km × ${litersPer100} L/100 km × ${formatVnd(fuel.vndPerLiter)}/L × ${vehicles} xe`,
    source: `${fuel.source}, ${fuel.fuelName}`,
    fetchedAt: fuel.asOf || null,
  };
}

function referenceLodging(tier: LodgingTier, travelers: number) {
  const rate = SERVER_COST_RATES.lodging[tier];
  const units = rate.perRoom ? Math.ceil(travelers / 2) : travelers;
  return { amount: units * rate.unitPrice, basis: `${units} ${rate.perRoom ? "phòng" : "người"} × ${formatVnd(rate.unitPrice)}`, units, rate };
}

function accessItems(leg: AccessLegPart | null, travelers: number, lastDay: number): CostItem[] {
  if (!leg) return [];
  // Transfers are self-paid: not an item, not a missing price.
  const items = (direction: "out" | "back", segments: AccessLegPart["outbound"]) => segments.flatMap((segment, index): CostItem[] => {
    if (isSelfPaidSegment(segment)) return [];
    const missing = segment.priceSource === "MISSING" || segment.priceVndPerPerson <= 0;
    return [{
      id: `access-${direction}-${index}`,
      day: direction === "out" ? 1 : lastDay,
      category: "transport",
      label: `${direction === "out" ? "Đi" : "Về"}: ${segment.from} → ${segment.to}`,
      amountVnd: missing ? null : segment.priceVndPerPerson * travelers,
      basis: missing ? "Chưa có giá đã duyệt cho tuyến này" : `${travelers} người × ${formatVnd(segment.priceVndPerPerson)}`,
      source: segment.priceSource === "GOOGLE_FLIGHTS" ? "Google Flights qua SerpAPI" : missing ? "—" : "Bảng giá tuyến đã duyệt",
      fetchedAt: segment.priceSource === "GOOGLE_FLIGHTS" ? segment.priceLookupDate ?? null : missing ? null : APPROVED_PRICE_REFERENCE_DATE,
    }];
  });
  return [...items("out", leg.outbound), ...items("back", leg.return)];
}

function savingsFor(lodgingTier: LodgingTier, mealTier: MealTier, travelers: number, nights: number, mealDays: number): CostSaving[] {
  const savings: CostSaving[] = [];
  const lodgingIndex = LODGING_TIERS.indexOf(lodgingTier);
  if (lodgingIndex > 0 && nights > 0) {
    const cheaper = LODGING_TIERS[lodgingIndex - 1]!;
    const saves = nights * (referenceLodging(lodgingTier, travelers).amount - referenceLodging(cheaper, travelers).amount);
    if (saves > 0) savings.push({ id: `lodging-${cheaper}`, label: `Đổi sang ${SERVER_COST_RATES.lodging[cheaper].label.toLowerCase()}`, savesVnd: saves, tradeOff: LODGING_TRADE_OFFS[cheaper]!, apply: { lodgingTier: cheaper } });
  }
  const mealIndex = MEAL_TIERS.indexOf(mealTier);
  if (mealIndex > 0) {
    const cheaper = MEAL_TIERS[mealIndex - 1]!;
    const saves = mealDays * travelers * (SERVER_COST_RATES.meal[mealTier].perPersonPerDay - SERVER_COST_RATES.meal[cheaper].perPersonPerDay);
    savings.push({ id: `meal-${cheaper}`, label: `Đổi sang ${SERVER_COST_RATES.meal[cheaper].label.toLowerCase()}`, savesVnd: saves, tradeOff: MEAL_TRADE_OFFS[cheaper]!, apply: { mealTier: cheaper } });
  }
  return savings;
}

function sharedItems(vehicle: CostVehicle, requirement: TripRequirementInput, travelers: number, day: number | null, mealTier: MealTier, days: number, nights: number, referenceDate: string, crawledRental: CostRentalPrice | null): CostItem[] {
  const suffix = day === null ? "trip" : String(day);
  const meal = SERVER_COST_RATES.meal[mealTier];
  const items: CostItem[] = [{
    id: `food-${suffix}`, day, category: "food", label: meal.label,
    amountVnd: days * travelers * meal.perPersonPerDay,
    basis: `${days} ngày × ${travelers} người × ${formatVnd(meal.perPersonPerDay)}`, source: REFERENCE, fetchedAt: referenceDate,
  }];
  if (vehicle !== "OWN") {
    const rental = SERVER_COST_RATES.rental[requirement.transport === "CAR" ? "CAR_SELF_DRIVE" : "SEMI_AUTO"];
    const vehicles = vehiclesForGroup(requirement.transport, travelers);
    const place = vehicle === "RENT_HA_NOI" ? "Hà Nội" : "TP Hà Giang";
    // Crawled shops cover motorbikes at TP Hà Giang only; Hà Nội and cars keep the reference table.
    const crawled = vehicle === "RENT_HA_GIANG" && requirement.transport === "MOTORCYCLE" ? crawledRental : null;
    items.push(crawled
      ? {
        id: `rental-${suffix}`, day, category: "transport", label: `Thuê xe máy ở ${place}`,
        amountVnd: days * vehicles * crawled.vndPerDay,
        basis: `${days} ngày × ${vehicles} xe × ${formatVnd(crawled.vndPerDay)} (trung vị ${crawled.shops} cửa hàng)`, source: crawled.source, fetchedAt: crawled.asOf,
      }
      : {
        id: `rental-${suffix}`, day, category: "transport", label: `${rental.label} ở ${place}`,
        amountVnd: days * vehicles * rental.perVehiclePerDay,
        basis: `${days} ngày × ${vehicles} xe × ${formatVnd(rental.perVehiclePerDay)}`, source: REFERENCE, fetchedAt: referenceDate,
      });
  }
  if (requirement.transport === "MOTORCYCLE" && nights > 0) {
    const bikes = vehiclesForGroup("MOTORCYCLE", travelers);
    items.push({
      id: `parking-${suffix}`, day, category: "other", label: "Gửi xe máy qua đêm",
      amountVnd: nights * bikes * SERVER_COST_RATES.overnightParkingPerBikeNight,
      basis: `${nights} đêm × ${bikes} xe × ${formatVnd(SERVER_COST_RATES.overnightParkingPerBikeNight)}`, source: REFERENCE, fetchedAt: referenceDate,
    });
  }
  return items;
}

function finish(estimate: Omit<TripCostEstimate, "totalVnd" | "missing">): TripCostEstimate {
  const missing = estimate.items.filter(item => item.amountVnd === null).map(item => `${item.label}${item.day !== null && !/Ngày|đêm/u.test(item.label) ? ` (Ngày ${item.day})` : ""}`);
  return { ...estimate, totalVnd: estimate.items.reduce((sum, item) => sum + (item.amountVnd ?? 0), 0), missing: [...new Set(missing)] };
}

export async function estimateTripCost(request: ParsedTripCostRequest, deps: CostDeps): Promise<TripCostEstimate> {
  const { requirement, lodgingTier, mealTier } = request;
  const travelers = requirement.companions?.groupSize ?? 1;
  const vehicle = costVehicleOf(requirement);
  const timeout = deps.lookupTimeoutMs ?? LOOKUP_TIMEOUT_MS;
  const referenceDate = PRICE_REFERENCE.updatedAt;
  const days = requirement.durationDays;
  const nights = Math.max(0, days - 1);
  const computedAt = deps.now().toISOString();
  const fuelPromise = withTimeout(signal => deps.fuel(signal), timeout);
  const rentalPromise = deps.motorbikeRentalHaGiang && vehicle === "RENT_HA_GIANG" && requirement.transport === "MOTORCYCLE"
    ? withTimeout(signal => deps.motorbikeRentalHaGiang!(signal), timeout)
    : Promise.resolve(null);

  const plan = request.plan;
  const ids = [...new Set(plan.days.flatMap(day => day.destinationIds))];
  const places = new Map((await deps.destinations(ids)).map(place => [place.id, place]));
  // Lodging for night d is near the last stop reached by day d.
  const nightNear = (day: number) => {
    for (let d = day; d >= 1; d -= 1) {
      const last = plan.days.find(entry => entry.day === d)?.destinationIds.at(-1);
      if (last && places.has(last)) return places.get(last)!;
    }
    return null;
  };
  const lodgingLookups = new Map<number, Promise<CostLodgingPrice | null>>();
  const chosenLookups = new Map<number, Promise<CostChosenLodgingPrice | null>>();
  for (let night = 1; night <= nights; night += 1) {
    const near = nightNear(night);
    if (near) lodgingLookups.set(night, withTimeout(signal => deps.lodgingNightly({ destinationId: near.id, name: near.name, latitude: near.latitude, longitude: near.longitude, tier: lodgingTier }, signal), timeout));
    const chosen = plan.chosenLodgings.find(entry => entry.nightIndex === night);
    if (chosen && deps.chosenLodgingNightly) chosenLookups.set(night, withTimeout(signal => deps.chosenLodgingNightly!({ placeId: chosen.placeId, tier: lodgingTier }, signal), timeout));
  }
  const fuel = (await fuelPromise) ?? (deps.fuelFallback ? await withTimeout(signal => deps.fuelFallback!(signal), timeout) : null);
  const crawledRental = await rentalPromise;
  const items: CostItem[] = [];
  for (let day = 1; day <= days; day += 1) {
    const entry = plan.days.find(candidate => candidate.day === day);
    items.push(fuelItem(`fuel-${day}`, day, `Xăng Ngày ${day}`, entry?.distanceKm ?? null, requirement.transport, travelers, fuel));
    if (day <= nights) {
      const reference = referenceLodging(lodgingTier, travelers);
      const base = { id: `lodging-${day}`, day, category: "lodging" as const, label: `Lưu trú đêm ${day} (${reference.rate.label.toLowerCase()})` };
      const chosen = await (chosenLookups.get(day) ?? Promise.resolve(null));
      const live = chosen ? null : await (lodgingLookups.get(day) ?? Promise.resolve(null));
      const near = nightNear(day);
      items.push(chosen
        ? { ...base, amountVnd: chosen.perNightVnd * reference.units, basis: `${reference.units} phòng × ${formatVnd(chosen.perNightVnd)} (${chosen.name}, nơi bạn đã chọn)`.slice(0, 200), source: chosen.source, fetchedAt: chosen.asOf }
        : live
          ? { ...base, amountVnd: live.perNightVnd * reference.units, basis: `${reference.units} phòng × ${formatVnd(live.perNightVnd)} (trung vị ${live.places} homestay gần ${near?.name ?? "điểm cuối ngày"})`.slice(0, 200), source: live.source, fetchedAt: live.asOf }
          // Too few priced homestays nearby to call one price typical: the segment's reference rate, said plainly.
          : { ...base, amountVnd: reference.amount, basis: `${reference.basis} (giá tham khảo, gần đây chưa đủ homestay có giá)`, source: REFERENCE, fetchedAt: referenceDate });
    }
    items.push(...sharedItems(vehicle, requirement, travelers, day, mealTier, 1, day <= nights ? 1 : 0, referenceDate, crawledRental));
    const stops = (entry?.destinationIds ?? []).map(id => places.get(id)).filter((place): place is CostDestination => Boolean(place));
    if (stops.length) {
      // Owner decision 2026-12-03: no ticket entered means free (most stops are passes, markets and villages).
      // A filled-in price that names no amount ("Liên hệ") is still missing.
      const priced = stops.map(place => ({ place, price: place.ticketPrice?.trim() ? parseTicketPriceVnd(place.ticketPrice) : 0 }));
      const known = priced.filter(stop => stop.price !== null);
      const unknown = priced.filter(stop => stop.price === null).map(stop => stop.place.name);
      if (known.length) {
        const perPerson = known.reduce((sum, stop) => sum + stop.price!, 0);
        const paid = known.filter(stop => stop.price! > 0).map(stop => stop.place.name);
        const free = known.filter(stop => stop.price === 0).map(stop => stop.place.name);
        const basis = [`${travelers} người × ${formatVnd(perPerson)}${paid.length ? ` (${paid.join(", ")})` : ""}`, free.length ? `miễn phí: ${free.join(", ")}` : ""].filter(Boolean).join("; ");
        items.push({ id: `tickets-${day}`, day, category: "activities", label: `Vé tham quan Ngày ${day}`, amountVnd: perPerson * travelers, basis: basis.slice(0, 200), source: TICKETS, fetchedAt: null });
      }
      if (unknown.length) {
        items.push({ id: known.length ? `tickets-${day}-missing` : `tickets-${day}`, day, category: "activities", label: `Vé: ${unknown.length} điểm chưa có giá`, amountVnd: null, basis: unknown.join(", ").slice(0, 200), source: TICKETS, fetchedAt: null });
      }
    }
  }
  items.push(...accessItems(plan.accessLeg, travelers, days));
  items.sort((a, b) => (a.day ?? Infinity) - (b.day ?? Infinity) || itemRank(a) - itemRank(b));
  return finish({ travelers, vehicle, lodgingTier, mealTier, items, savings: savingsFor(lodgingTier, mealTier, travelers, nights, days), computedAt });
}
