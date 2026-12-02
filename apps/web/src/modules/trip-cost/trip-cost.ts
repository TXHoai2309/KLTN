import { haGiangCityHubOrigin, isHubTransferWay, type OriginSelection } from "../trip-origin/trip-origin-contract";
import { estimatedAccessLeg, rentsInHaNoi } from "../trip-planner/planner-access";
import { estimatedRoadKm } from "../trip-planner/planner-geography";
import type { TripRequirementInput } from "../trip-requirement/trip-requirement-contract";
import { APPROVED_PRICE_REFERENCE_DATE, type AccessLegPart } from "../tripsage-chat/tripsage-access-leg";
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
import { hubAt, hubOrigin } from "../tripsage-chat/trip-hubs";
import type { CostItem, CostSaving, CostVehicle, ParsedTripCostRequest, TripCostEstimate } from "./trip-cost-contract";

export type CostFuelPrice = { vndPerLiter: number; fuelName: string; asOf: string; source: string };
export type CostHotelQuery = { destinationId: string; name: string; latitude: number; longitude: number; date: string; adults: number; kind: "HOMESTAY" | "HOTEL" };
export type CostDestination = { id: string; name: string; latitude: number; longitude: number; ticketPrice: string | null };

/** Price sources, injected so tests use fixed fake data (incl. errors and timeouts). */
export type CostDeps = {
  fuel: (signal: AbortSignal) => Promise<CostFuelPrice | null>;
  /** Per-room nightly price (2 guests) near a destination; null when there is no key, no result or an error. */
  hotelNightly: (query: CostHotelQuery, signal: AbortSignal) => Promise<{ perNightVnd: number; fetchedAt: string } | null>;
  destinations: (ids: readonly string[]) => Promise<CostDestination[]>;
  now: () => Date;
  /** Each outside lookup gives up after this; a slow source never blocks the estimate. */
  lookupTimeoutMs?: number;
};

const REFERENCE = `Bảng giá tham khảo KLTN (${PRICE_REFERENCE.updatedAt.split("-").reverse().join("/")})`;
const TICKETS = "Giá vé do quản trị nhập (Destination)";
const HOTELS = "Google Hotels qua SerpAPI";
/** Same road-winding factor the planner benchmark is calibrated with (Hà Nội → Hà Giang ≈ 300 km). */
const FORM_ROAD_WINDING = 1.5;
const LOOKUP_TIMEOUT_MS = 6_000;

const SAVING_TRADE_OFFS: Record<string, string> = {
  HOMESTAY: "Phòng homestay đơn giản hơn, ít tiện nghi khách sạn.",
  DORM: "Ngủ phòng tập thể, ít riêng tư.",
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

const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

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
    amountVnd: Math.round((km * litersPer100) / 100 * fuel.vndPerLiter * vehicles),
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

function accessItems(leg: AccessLegPart | null, travelers: number, lastDay: number, perTrip: boolean): CostItem[] {
  if (!leg) return [];
  const items = (direction: "out" | "back", segments: AccessLegPart["outbound"]) => segments.map((segment, index): CostItem => {
    const missing = segment.priceSource === "MISSING" || segment.priceVndPerPerson <= 0;
    return {
      id: `access-${direction}-${index}`,
      day: perTrip ? null : direction === "out" ? 1 : lastDay,
      category: "transport",
      label: `${direction === "out" ? "Đi" : "Về"}: ${segment.from} → ${segment.to}`,
      amountVnd: missing ? null : segment.priceVndPerPerson * travelers,
      basis: missing ? "Chưa có giá đã duyệt cho tuyến này" : `${travelers} người × ${formatVnd(segment.priceVndPerPerson)}`,
      source: segment.priceSource === "GOOGLE_FLIGHTS" ? "Google Flights qua SerpAPI" : missing ? "—" : `Bảng giá tuyến đã duyệt (${APPROVED_PRICE_REFERENCE_DATE.split("-").reverse().join("/")})`,
      fetchedAt: segment.priceSource === "GOOGLE_FLIGHTS" ? segment.priceLookupDate ?? null : missing ? null : APPROVED_PRICE_REFERENCE_DATE,
    };
  });
  return [...items("out", leg.outbound), ...items("back", leg.return)];
}

function savingsFor(lodgingTier: LodgingTier, mealTier: MealTier, travelers: number, nights: number, mealDays: number): CostSaving[] {
  const savings: CostSaving[] = [];
  const lodgingIndex = LODGING_TIERS.indexOf(lodgingTier);
  if (lodgingIndex > 0 && nights > 0) {
    const cheaper = LODGING_TIERS[lodgingIndex - 1]!;
    const saves = nights * (referenceLodging(lodgingTier, travelers).amount - referenceLodging(cheaper, travelers).amount);
    if (saves > 0) savings.push({ id: `lodging-${cheaper}`, label: `Đổi sang ${SERVER_COST_RATES.lodging[cheaper].label.toLowerCase()}`, savesVnd: saves, tradeOff: SAVING_TRADE_OFFS[cheaper]!, apply: { lodgingTier: cheaper } });
  }
  const mealIndex = MEAL_TIERS.indexOf(mealTier);
  if (mealIndex > 0) {
    const cheaper = MEAL_TIERS[mealIndex - 1]!;
    const saves = mealDays * travelers * (SERVER_COST_RATES.meal[mealTier].perPersonPerDay - SERVER_COST_RATES.meal[cheaper].perPersonPerDay);
    savings.push({ id: `meal-${cheaper}`, label: `Đổi sang ${SERVER_COST_RATES.meal[cheaper].label.toLowerCase()}`, savesVnd: saves, tradeOff: SAVING_TRADE_OFFS[cheaper]!, apply: { mealTier: cheaper } });
  }
  return savings;
}

function sharedItems(vehicle: CostVehicle, requirement: TripRequirementInput, travelers: number, day: number | null, mealTier: MealTier, days: number, nights: number, referenceDate: string): CostItem[] {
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
    items.push({
      id: `rental-${suffix}`, day, category: "transport", label: `${rental.label} ở ${vehicle === "RENT_HA_NOI" ? "Hà Nội" : "TP Hà Giang"}`,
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

  if (!request.plan) {
    // Form: whole-trip items; lodging and meals from the reference table as a low–high range, no hotel lookups.
    const fuel = await fuelPromise;
    const driveFrom: OriginSelection | null = vehicle === "OWN" ? (requirement.journey?.origin?.confirmed ? requirement.journey.origin : null)
      : vehicle === "RENT_HA_NOI" ? hubOrigin("HA_NOI") : null;
    const lodging = referenceLodging(lodgingTier, travelers);
    const items: CostItem[] = [];
    if (nights > 0) items.push({ id: "lodging-trip", day: null, category: "lodging", label: lodging.rate.label, amountVnd: nights * lodging.amount, basis: `${nights} đêm × ${lodging.basis}`, source: REFERENCE, fetchedAt: referenceDate });
    items.push(...sharedItems(vehicle, requirement, travelers, null, mealTier, days, nights, referenceDate));
    if (driveFrom) {
      const km = Math.round(estimatedRoadKm(driveFrom, haGiangCityHubOrigin(), FORM_ROAD_WINDING) * 2);
      const item = fuelItem("fuel-access", null, `Xăng đi và về từ ${vehicle === "RENT_HA_NOI" ? "Hà Nội" : "nơi xuất phát"}`, km, requirement.transport, travelers, fuel);
      items.push({ ...item, basis: `${item.basis} (km ước tính theo đường chim bay × ${FORM_ROAD_WINDING})` });
    }
    items.push(...accessItems(estimatedAccessLeg(requirement, travelers), travelers, days, true));
    items.push({ id: "fuel-local", day: null, category: "transport", label: "Xăng đi lại trong Hà Giang", amountVnd: null, basis: "Tính khi có lịch trình", source: "—", fetchedAt: null });
    items.push({ id: "tickets-trip", day: null, category: "activities", label: "Vé tham quan", amountVnd: null, basis: "Tính khi có lịch trình", source: "—", fetchedAt: null });
    const priced = (lodgingChoice: LodgingTier, mealChoice: MealTier) => {
      const changed = new Map<string, number>([
        ["lodging-trip", nights * referenceLodging(lodgingChoice, travelers).amount],
        ["food-trip", days * travelers * SERVER_COST_RATES.meal[mealChoice].perPersonPerDay],
      ]);
      return items.reduce((sum, item) => sum + (changed.get(item.id) ?? item.amountVnd ?? 0), 0);
    };
    return finish({
      mode: "FORM", travelers, vehicle, lodgingTier, mealTier, items,
      range: { lowVnd: priced("DORM", "BUDGET"), highVnd: priced("HOTEL", "COMFORT") },
      savings: [], computedAt,
    });
  }

  const plan = request.plan;
  const ids = [...new Set(plan.days.flatMap(day => day.destinationIds))];
  const places = new Map((await deps.destinations(ids)).map(place => [place.id, place]));
  const dateOf = (day: number) => (requirement.startDate ? addDays(requirement.startDate, day - 1) : null);
  // Lodging for night d is near the last stop reached by day d.
  const nightNear = (day: number) => {
    for (let d = day; d >= 1; d -= 1) {
      const last = plan.days.find(entry => entry.day === d)?.destinationIds.at(-1);
      if (last && places.has(last)) return places.get(last)!;
    }
    return null;
  };
  const hotelLookups = new Map<number, Promise<{ perNightVnd: number; fetchedAt: string } | null>>();
  if (lodgingTier !== "DORM") {
    for (let night = 1; night <= nights; night += 1) {
      const near = nightNear(night), date = dateOf(night);
      if (!near || !date) continue;
      hotelLookups.set(night, withTimeout(signal => deps.hotelNightly({ destinationId: near.id, name: near.name, latitude: near.latitude, longitude: near.longitude, date, adults: Math.min(2, travelers), kind: lodgingTier }, signal), timeout));
    }
  }
  const fuel = await fuelPromise;
  const items: CostItem[] = [];
  for (let day = 1; day <= days; day += 1) {
    const entry = plan.days.find(candidate => candidate.day === day);
    items.push(fuelItem(`fuel-${day}`, day, `Xăng Ngày ${day}`, entry?.distanceKm ?? null, requirement.transport, travelers, fuel));
    if (day <= nights) {
      const reference = referenceLodging(lodgingTier, travelers);
      const base = { id: `lodging-${day}`, day, category: "lodging" as const, label: `Lưu trú đêm ${day} (${reference.rate.label.toLowerCase()})` };
      if (lodgingTier === "DORM") {
        items.push({ ...base, amountVnd: reference.amount, basis: reference.basis, source: REFERENCE, fetchedAt: referenceDate });
      } else {
        const live = await (hotelLookups.get(day) ?? Promise.resolve(null));
        const near = nightNear(day);
        items.push(live
          ? { ...base, amountVnd: live.perNightVnd * reference.units, basis: `${reference.units} phòng × ${formatVnd(live.perNightVnd)} (trung vị gần ${near?.name ?? "điểm cuối ngày"})`, source: HOTELS, fetchedAt: live.fetchedAt }
          : { ...base, amountVnd: null, basis: `Chưa tra được giá phòng; bảng tham khảo: ${reference.basis}`, source: HOTELS, fetchedAt: null, referenceVnd: reference.amount });
      }
    }
    items.push(...sharedItems(vehicle, requirement, travelers, day, mealTier, 1, day <= nights ? 1 : 0, referenceDate));
    const stops = (entry?.destinationIds ?? []).map(id => places.get(id)).filter((place): place is CostDestination => Boolean(place));
    if (stops.length) {
      const priced = stops.map(place => ({ place, price: parseTicketPriceVnd(place.ticketPrice) }));
      const known = priced.filter(stop => stop.price !== null);
      const unknown = priced.filter(stop => stop.price === null).map(stop => stop.place.name);
      if (known.length) {
        const perPerson = known.reduce((sum, stop) => sum + stop.price!, 0);
        items.push({ id: `tickets-${day}`, day, category: "activities", label: `Vé tham quan Ngày ${day}`, amountVnd: perPerson * travelers, basis: `${travelers} người × ${formatVnd(perPerson)} (${known.map(stop => stop.place.name).join(", ")})`.slice(0, 200), source: TICKETS, fetchedAt: null });
      }
      if (unknown.length) {
        items.push({ id: known.length ? `tickets-${day}-missing` : `tickets-${day}`, day, category: "activities", label: `Vé: ${unknown.length} điểm chưa có giá`, amountVnd: null, basis: unknown.join(", ").slice(0, 200), source: TICKETS, fetchedAt: null });
      }
    }
  }
  items.push(...accessItems(plan.accessLeg, travelers, days, false));
  return finish({ mode: "PLAN", travelers, vehicle, lodgingTier, mealTier, items, range: null, savings: savingsFor(lodgingTier, mealTier, travelers, nights, days), computedAt });
}
