import { z } from "zod";

/** Client-safe contract. A selected result or camera position is not confirmation. */
export const ORIGIN_CONTRACT_REVISION = "origin-v1" as const;
export const JOURNEY_TIMEZONE = "Asia/Ho_Chi_Minh" as const;
export const originSelectionSchema = z.object({
  label: z.string().normalize().trim().min(1).max(300),
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  source: z.enum(["MANUAL", "NOMINATIM", "STADIA", "GOOGLE_PLACES"]),
  confirmed: z.boolean(),
}).strict();
export const WAY_TO_HA_GIANG = ["COACH", "OWN_VEHICLE", "FLIGHT_COACH", "TRAIN_COACH"] as const;
export type WayToHaGiang = (typeof WAY_TO_HA_GIANG)[number];
export const WAY_TO_HA_GIANG_LABELS: Record<WayToHaGiang, string> = {
  COACH: "Xe khách tới TP Hà Giang",
  OWN_VEHICLE: "Tự đi xe từ nhà",
  FLIGHT_COACH: "Máy bay ra Hà Nội + xe khách",
  TRAIN_COACH: "Tàu hỏa ra Hà Nội + xe khách",
};

/** True when the traveler reaches TP Hà Giang hub via public/multi-modal transit and starts local riding there. */
export function isHubTransferWay(way: WayToHaGiang): way is Exclude<WayToHaGiang, "OWN_VEHICLE"> {
  return way !== "OWN_VEHICLE";
}

/** Named internal defaults for system-scheduled journeys (ADR-64 / ADR-66); never shown as user knobs. */
export const SYSTEM_SCHEDULED_DEFAULTS = {
  coachOutboundDepartMinute: 21 * 60,
  coachOutboundArriveMinute: 4 * 60 + 30,
  coachOutboundDurationMinutes: 7 * 60 + 30,
  coachRoadDurationMultiplier: 1.15,
  coachReturnWindowStartMinute: 19 * 60,
  coachReturnWindowEndMinute: 22 * 60,
  coachReturnBufferMinutes: 60,
  coachReturnNextMorningDepartMinute: 7 * 60,
  coachReturnDurationMinutes: 7 * 60,
  coachReturnSlotStepMinutes: 30,
  ownVehicleFarThresholdMinutes: 240,
  ownVehicleOutboundDayDepartMinute: 6 * 60,
  ownVehicleReturnDayDepartMinute: 7 * 60,
} as const;

export function haGiangCityHubOrigin(): OriginSelection {
  return {
    label: "TP Hà Giang (bến xe phía Nam)",
    latitude: 22.8036,
    longitude: 104.9783,
    source: "MANUAL",
    confirmed: true,
  };
}

/** Client-safe check: true when coordinates lie within ~15 km of TP Hà Giang bus hub. */
export function isNearHaGiangHub(point: { latitude: number; longitude: number } | null | undefined): boolean {
  if (!point || !Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) return false;
  const hub = haGiangCityHubOrigin();
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(point.latitude - hub.latitude);
  const dLon = toRad(point.longitude - hub.longitude);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(hub.latitude)) * Math.cos(toRad(point.latitude)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a)) <= 15;
}

export function haNoiDefaultOrigin(): OriginSelection {
  return {
    label: "Hà Nội",
    latitude: 21.028511,
    longitude: 105.804817,
    source: "MANUAL",
    confirmed: true,
  };
}

/** ADR-65: which journey clocks the traveler chose. */
export const TRAVELER_CLOCK_KINDS = ["DEPARTURE", "RETURN"] as const;
export type TravelerClockKind = (typeof TRAVELER_CLOCK_KINDS)[number];
const clock = z.number().int().min(0).max(1439).nullable().default(null);
const tripJourneyObjectSchema = z.object({
  origin: originSelectionSchema.nullable().default(null),
  departureMinute: clock,
  returnDepartureMinute: clock,
  wayToHaGiang: z.enum(WAY_TO_HA_GIANG).optional(),
  /**
   * ADR-65: clocks the traveler stated instead of the system-scheduled ones. Late driving they cause is a warning,
   * not a Validator violation; system-scheduled clocks never plan driving past midnight.
   */
  travelerClocks: z.array(z.enum(TRAVELER_CLOCK_KINDS)).max(2).optional(),
  /**
   * True when the traveler explicitly chose an OWN_VEHICLE evening/night departure on the evening BEFORE Day 1
   * (e.g. 22:00 on 04/12 for a 05–07/12 sightseeing trip), arriving morning of Day 1 without emptying Day 1.
   */
  outboundDepartPriorEvening: z.boolean().optional(),
  /**
   * 2026-12-02 (đợt B): with a flight or train to Hà Nội, the traveler rents the `transport` vehicle in Hà Nội and drives up
   * instead of taking the coach. Form-only: the planned and saved journey is an own-vehicle trip from Hà Nội.
   */
  rentInHaNoi: z.boolean().optional(),
}).strict();
/** ADR-63 removed the desired return clock. Saved trips and conversations may still carry `returnDeadlineMinute`; it is dropped on read. */
function dropRetiredJourneyFields(value: unknown): unknown {
  if (value === null || typeof value !== "object" || Array.isArray(value) || !("returnDeadlineMinute" in value)) return value;
  const { returnDeadlineMinute: _retired, ...rest } = value as Record<string, unknown>;
  return rest;
}
export const tripJourneySchema = z.preprocess(dropRetiredJourneyFields, tripJourneyObjectSchema);
export type OriginSelection = z.infer<typeof originSelectionSchema>;
export type TripJourney = z.infer<typeof tripJourneySchema>;
export type JourneyMissingField = "origin" | "originConfirmation" | "departureMinute" | "returnDepartureMinute";

export const JOURNEY_MISSING_LABELS: Record<JourneyMissingField, string> = {
  origin: "Chưa chọn điểm xuất phát.",
  originConfirmation: "Cần nhấn 'Xác nhận điểm xuất phát' trên bản đồ.",
  departureMinute: "Chưa chọn giờ khởi hành ngày đầu.",
  returnDepartureMinute: "Chưa chọn giờ bắt đầu trở về ngày cuối.",
};

export function resolveWayToHaGiang(journey: Pick<TripJourney, "wayToHaGiang"> | null | undefined, fallback: WayToHaGiang = "COACH"): WayToHaGiang {
  return journey?.wayToHaGiang ?? fallback;
}

export function missingOriginFields(journey: TripJourney | null | undefined): ("origin" | "originConfirmation")[] {
  const missing: ("origin" | "originConfirmation")[] = [];
  if (!journey?.origin) missing.push("origin");
  else if (!journey.origin.confirmed) missing.push("originConfirmation");
  return missing;
}

export function missingJourneyFields(journey: TripJourney | null | undefined, returnOnly = false): JourneyMissingField[] {
  const missing: JourneyMissingField[] = [...missingOriginFields(journey)];
  // ADR-64: once the way to Hà Giang is chosen the system schedules the departure, so it is not asked.
  if (journey?.departureMinute == null && journey?.wayToHaGiang === undefined) missing.push("departureMinute");
  if (returnOnly && journey?.returnDepartureMinute == null) missing.push("returnDepartureMinute");
  return missing;
}

/** Every change to the selection invalidates its previous explicit confirmation. */
export function changeOriginSelection(current: OriginSelection, change: Partial<Pick<OriginSelection, "label" | "latitude" | "longitude" | "source">>): OriginSelection {
  return originSelectionSchema.parse({ ...current, ...change, confirmed: false });
}
