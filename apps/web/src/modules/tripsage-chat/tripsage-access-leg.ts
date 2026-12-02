import { z } from "zod";
import type { PlannerResult } from "../trip-planner/planner-contract";
import { CRAWLED_TRANSIT_CATALOG } from "../transit-catalog/crawled-transit-catalog.generated";
import type { CrawledCoachOperator, CrawledRailTrain, CrawledTransitCatalog } from "../transit-catalog/transit-catalog-contract";
import { CRAWLED_FLIGHTS_CATALOG } from "../crawler/crawled-flights-catalog.generated";
import type { CrawledAirlineFare, CrawledFlightCorridor, CrawledFlightsCatalog } from "../crawler/flights-contract";
import { TRIP_HUBS } from "./trip-hubs";
import { resolveTransitProvince } from "../transit-catalog/transit-catalog-service";

/**
 * Client-safe access leg (ADR-42 §4, ticket 04): how a traveler from far away reaches a trip hub and gets home again.
 * Every time and price is an estimate; the leg is shown but never validated, never saved and never a PASS.
 */
export const ACCESS_MODES = ["FLIGHT", "SLEEPER_BUS", "TRAIN", "SHUTTLE"] as const;
export const ACCESS_MODE_LABELS: Record<(typeof ACCESS_MODES)[number], string> = { FLIGHT: "Máy bay", SLEEPER_BUS: "Xe khách giường nằm", TRAIN: "Tàu hỏa", SHUTTLE: "Xe trung chuyển" };
/** A transfer (taxi, bus, ride-hailing) is paid by the traveler as they choose: never priced, never a missing price. */
export const isSelfPaidSegment = (segment: { mode: (typeof ACCESS_MODES)[number] }) => segment.mode === "SHUTTLE";
export const ACCESS_PRICE_SOURCES = ["ESTIMATE", "GOOGLE_FLIGHTS", "MISSING"] as const;
export type AccessPriceSource = (typeof ACCESS_PRICE_SOURCES)[number];

/**
 * Approved transport price reference table synced with `docs/fixtures/price-reference-ha-giang.md` (ADR-52).
 * Bundled in code so Vercel serverless prod, chat tools, cost table, and saved trips read the exact same source.
 * Routes not listed here have NO approved estimate and deterministically resolve to "chưa có giá" (`MISSING`)
 * unless a live Google Flights lookup matches the route and dates (±1 day).
 */
export const APPROVED_PRICE_REFERENCE_DATE = "2026-11-21";

export type ApprovedAccessRoutePrice = {
  mode: (typeof ACCESS_MODES)[number];
  places: readonly [string, string];
  minVnd: number;
  maxVnd: number;
  midpointVnd: number;
  label: string;
};

export const APPROVED_ACCESS_ROUTE_PRICES: readonly ApprovedAccessRoutePrice[] = [
  {
    mode: "SLEEPER_BUS",
    places: ["ha noi", "ha giang"],
    minVnd: 250_000,
    maxVnd: 400_000,
    midpointVnd: 325_000,
    label: "Xe khách giường nằm Hà Nội ⇄ TP Hà Giang",
  },
  {
    mode: "FLIGHT",
    places: ["ho chi minh", "ha noi"],
    minVnd: 1_200_000,
    maxVnd: 2_500_000,
    midpointVnd: 1_850_000,
    label: "Vé máy bay TP Hồ Chí Minh ⇄ Hà Nội (phổ thông)",
  },
] as const;

const AIRPORT_TO_CANONICAL_CITY: Record<string, string> = {
  DAD: "da nang",
  HAN: "ha noi",
  SGN: "ho chi minh",
  HUI: "hue",
  CXR: "nha trang",
  DLI: "da lat",
  PQC: "phu quoc",
  VCA: "can tho",
  HPH: "hai phong",
  VII: "vinh",
};

/** Checks whether a 3-letter IATA origin airport matches a segment endpoint city (e.g. DAD ↔ Đà Nẵng). */
export function airportMatchesPlace(airportCode: string | undefined, place: string): boolean {
  if (!airportCode) return true;
  const code = airportCode.trim().toUpperCase();
  const mapped = AIRPORT_TO_CANONICAL_CITY[code];
  if (mapped) return sameAccessPlace(mapped, place);
  return place.toUpperCase().includes(code);
}

/** Looks up the approved price reference range for an exact (mode, from, to) corridor (bidirectional). */
export function lookupApprovedAccessSegmentPrice(
  mode: (typeof ACCESS_MODES)[number],
  from: string,
  to: string,
): ApprovedAccessRoutePrice | null {
  const a = canonicalAccessPlace(from);
  const b = canonicalAccessPlace(to);
  if (!a || !b) return null;
  for (const entry of APPROVED_ACCESS_ROUTE_PRICES) {
    if (entry.mode !== mode) continue;
    const [p1, p2] = entry.places;
    if ((a === p1 && b === p2) || (a === p2 && b === p1)) return entry;
  }
  return null;
}

const TRANSIT_PROVINCE_ALIASES: Record<string, readonly string[]> = {
  "ha-noi": ["ha noi"],
  "hai-phong": ["hai phong"],
  "thai-binh": ["thai binh"],
  "nghe-an": ["nghe an", "vinh"],
  "da-nang": ["da nang"],
  "ho-chi-minh": ["ho chi minh"],
};

function matchesTransitProvince(canonicalPlace: string, provinceId: string): boolean {
  const aliases = TRANSIT_PROVINCE_ALIASES[provinceId];
  if (!aliases) return false;
  return aliases.some(alias => canonicalPlace === alias || canonicalPlace.includes(alias));
}

/**
 * Looks up crawled Zero-API `TRANSIT` coach/rail fare bounds & typical trip duration for
 * direct coaches to TP Hà Giang (Hải Phòng, Thái Bình, Nghệ An, Hà Nội) and Thống Nhất rail
 * to Ga Hà Nội (Vinh/Nghệ An, Đà Nẵng, TP.HCM).
 */
export function lookupCrawledTransitSegmentReference(
  mode: (typeof ACCESS_MODES)[number],
  from: string,
  to: string,
): {
  minVnd: number;
  maxVnd: number;
  midpointVnd: number;
  durationMinutes: number | null;
} | null {
  const a = canonicalAccessPlace(from);
  const b = canonicalAccessPlace(to);
  if (!a || !b) return null;

  if (mode === "SLEEPER_BUS") {
    const isHaGiangA = a === "ha giang";
    const isHaGiangB = b === "ha giang";
    if (!isHaGiangA && !isHaGiangB) return null;
    const other = isHaGiangA ? b : a;
    for (const corridor of CRAWLED_TRANSIT_CATALOG.coachCorridors) {
      if (!matchesTransitProvince(other, corridor.provinceId)) continue;
      if (corridor.minVnd == null && corridor.maxVnd == null) continue;
      const minVnd = corridor.minVnd ?? corridor.maxVnd!;
      const maxVnd = corridor.maxVnd ?? corridor.minVnd!;
      return {
        minVnd,
        maxVnd,
        midpointVnd: Math.round((minVnd + maxVnd) / 2),
        durationMinutes: corridor.typicalDurationMinutes,
      };
    }
    return null;
  }

  if (mode === "TRAIN") {
    const isHaNoiA = a === "ha noi";
    const isHaNoiB = b === "ha noi";
    if (!isHaNoiA && !isHaNoiB) return null;
    const other = isHaNoiA ? b : a;
    for (const corridor of CRAWLED_TRANSIT_CATALOG.railCorridors) {
      if (!matchesTransitProvince(other, corridor.provinceId)) continue;
      return {
        minVnd: corridor.minVnd,
        maxVnd: corridor.maxVnd,
        midpointVnd: Math.round((corridor.minVnd + corridor.maxVnd) / 2),
        durationMinutes: Math.round((corridor.minDurationMinutes + corridor.maxDurationMinutes) / 2),
      };
    }
    return null;
  }

  return null;
}

/** Looks up typical flight duration (minutes) from the crawled 8-airport HAN catalog when model passes 0. */
export function lookupCrawledFlightDurationMinutes(from: string, to: string): number | null {
  const a = canonicalAccessPlace(from);
  const b = canonicalAccessPlace(to);
  if (a !== "ha noi" && b !== "ha noi") return null;
  const otherRaw = `${from} ${to}`.toUpperCase();
  const otherCanon = a === "ha noi" ? b : a;
  for (const corridor of CRAWLED_FLIGHTS_CATALOG.corridors) {
    if (
      otherRaw.includes(corridor.originCode)
      || sameAccessPlace(otherCanon, corridor.originCity)
    ) {
      return corridor.durationMinutes;
    }
  }
  return null;
}
/**
 * Single source of truth for suggesting a closer trip hub (TP Hà Giang / Hà Nội):
 * - Any trip: outbound drive exceeds 10h (600 min) or hits OVERNIGHT_DRIVING_UNSUPPORTED.
 * - Short trips (<= 4 days): Day 1 is travel-only (OUTBOUND_ONLY / 0 visits with an outbound leg),
 *   or Day-1 outbound drive is >= 6h (360 min) or >= 300 km (e.g. Thanh Hóa → Hà Giang ~446 km eats Day 1).
 */
export const LONG_OUTBOUND_MINUTES = 600;
export const SHORT_TRIP_MAX_DAYS = 4;
export const SHORT_TRIP_LONG_OUTBOUND_MINUTES = 360;
export const SHORT_TRIP_LONG_OUTBOUND_KM = 300;

const inputSegmentSchema = z.object({
  mode: z.enum(ACCESS_MODES),
  from: z.string().trim().min(1).max(60),
  to: z.string().trim().min(1).max(60),
  departTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional().describe("Giờ đi gợi ý HH:MM."),
  durationMinutes: z.number().int().min(0).max(2880),
  priceVndPerPerson: z.number().int().min(0).max(20_000_000),
  distanceKm: z.number().min(0).max(5000).optional(),
  originAirport: z.string().regex(/^[A-Z]{3}$/u).optional(),
  destinationAirport: z.string().regex(/^[A-Z]{3}$/u).optional(),
  operatorName: z.string().trim().min(1).max(80).optional().describe("Tên nhà xe (vd 'Nhà xe Quang Tuyến'), hãng bay (vd 'Vietnam Airlines') hoặc tên tàu nếu người dùng yêu cầu hoặc hệ thống gợi ý."),
  trainCode: z.string().trim().min(1).max(16).optional().describe("Mác tàu hỏa nếu đi tàu (vd 'SE1', 'SE3')."),
}).strict();

const partSegmentSchema = inputSegmentSchema.extend({
  priceSource: z.enum(ACCESS_PRICE_SOURCES).optional(),
  priceLookupDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u).optional(),
  operatorHotline: z.string().trim().min(1).max(40).optional(),
  vehicleType: z.string().trim().min(1).max(80).optional(),
  pickupSummary: z.string().trim().min(1).max(160).optional(),
  fareMinVnd: z.number().int().min(0).max(20_000_000).optional(),
  fareMaxVnd: z.number().int().min(0).max(20_000_000).optional(),
}).strict();

export const accessLegInputSchema = z.object({
  hubId: z.enum(TRIP_HUBS.map(hub => hub.id) as [string, ...string[]]),
  outbound: z.array(inputSegmentSchema).min(1).max(4),
  return: z.array(inputSegmentSchema).min(1).max(4),
}).strict();
export type AccessLegInput = z.infer<typeof accessLegInputSchema>;

export const accessLegPartSchema = z.object({
  id: z.string().min(1).max(64).optional(),
  hubName: z.string().min(1).max(80),
  homeCity: z.string().min(1).max(80),
  travelers: z.number().int().min(1).max(99),
  outbound: z.array(partSegmentSchema).min(1).max(4),
  return: z.array(partSegmentSchema).min(1).max(4),
  outboundMinutes: z.number().int().min(0).max(5760),
  returnMinutes: z.number().int().min(0).max(5760),
  totalVnd: z.number().int().min(0).max(1_000_000_000),
  /** Corridors whose price is missing (priceVndPerPerson === 0 / priceSource === "MISSING"). */
  missingPriceSegments: z.array(z.string().max(120)).max(8).optional(),
  /** ADR-66: non-blocking advisory when return transit spills late into the night or past midnight. */
  lateReturnAdvisory: z.string().trim().min(1).max(360).optional(),
}).strict();
export type AccessLegPart = z.infer<typeof accessLegPartSchema>;

/** Normalizes Vietnamese city / airport / station labels to a canonical city key for continuity checks. */
export function canonicalAccessPlace(label: string): string {
  const clean = label
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/gu, "")
    .replace(/đ/giu, "d")
    .toLowerCase()
    .replace(/\([^)]*\)/gu, " ")
    .replace(/\b(?:san bay|quoc te|ben xe|ga|thanh pho|tp\.?|tinh|khu vuc|phia nam|my dinh)\b/gu, " ")
    .replace(/[^a-z0-9\s]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  if (/^(?:ho chi minh|hcm|sai gon|sg|sgn)$/u.test(clean) || clean.includes("ho chi minh")) return "ho chi minh";
  if (/^(?:ha noi|hn|han|noi bai)$/u.test(clean) || clean.includes("ha noi")) return "ha noi";
  if (/^(?:da nang|dn|dad)$/u.test(clean) || clean.includes("da nang")) return "da nang";
  if (/^(?:ha giang|hg)$/u.test(clean) || clean.includes("ha giang")) return "ha giang";
  return clean;
}

export function sameAccessPlace(a: string, b: string): boolean {
  const ca = canonicalAccessPlace(a);
  const cb = canonicalAccessPlace(b);
  if (!ca || !cb) return false;
  return ca === cb || ca.includes(cb) || cb.includes(ca);
}

/**
 * Resolves context-aware actionable chips for missing access-leg fares (B1):
 * - Only offers "Tra lại vé máy bay" when a FLIGHT segment actually lacks a fare.
 * - On bus-only missing fares, offers "Giữ xe khách, chốt giá sau" and "Đổi tuyến qua Hà Nội"
 *   (only when the Hà Nội ⇄ TP Hà Giang corridor exists in the approved price table and isn't already used).
 * - Never suggests switching to a transport mode already used on the missing leg.
 */
export function resolveMissingPriceChips(input: {
  accessLeg?: AccessLegPart | null;
  missingItems?: readonly string[] | null;
  lang: "vi" | "en";
  approvedRoutes?: readonly ApprovedAccessRoutePrice[];
}): {
  chips: string[];
  hasMissingFlight: boolean;
  missingModes: ReadonlySet<(typeof ACCESS_MODES)[number]>;
  usedModes: ReadonlySet<(typeof ACCESS_MODES)[number]>;
} {
  const isEn = input.lang === "en";
  const allSegments = [...(input.accessLeg?.outbound ?? []), ...(input.accessLeg?.return ?? [])];
  const usedModes = new Set<(typeof ACCESS_MODES)[number]>(allSegments.map((s) => s.mode));
  const missingSegments = allSegments.filter(
    (s) => !isSelfPaidSegment(s) && (s.priceSource === "MISSING" || s.priceVndPerPerson <= 0),
  );
  const missingModes = new Set<(typeof ACCESS_MODES)[number]>(missingSegments.map((s) => s.mode));

  if (missingSegments.length === 0 && !input.accessLeg) {
    const missingText = (input.missingItems ?? []).join(" ");
    if (/xe\s*kh[aá]ch|gi[uư][oờ]ng\s*n[aằ]m|\bbus\b/iu.test(missingText)) {
      missingModes.add("SLEEPER_BUS");
      usedModes.add("SLEEPER_BUS");
    } else if (/t[aà]u\s*h[oỏ]a|\btrain\b/iu.test(missingText)) {
      missingModes.add("TRAIN");
      usedModes.add("TRAIN");
    } else if (/m[aá]y\s*bay|chuy[eế]n\s*bay|\bflight\b|\b(?:DAD|SGN|PQC|CXR|HUI|DLI|VCA)\b|Đ[aà]\s*N[aẵ]ng|TP\.?\s*HCM|H[oồ]\s*Ch[ií]\s*Minh|C[aầ]n\s*Th[oơ]|Nha\s*Trang|Ph[uú]\s*Qu[oố]c|Hu[eế]/iu.test(missingText)) {
      missingModes.add("FLIGHT");
      usedModes.add("FLIGHT");
    } else if ((input.missingItems?.length ?? 0) > 0) {
      missingModes.add("SLEEPER_BUS");
      usedModes.add("SLEEPER_BUS");
    }
  }

  const routes = input.approvedRoutes ?? APPROVED_ACCESS_ROUTE_PRICES;
  const hasApprovedHaNoiBusCorridor = routes.some(
    (entry) =>
      entry.mode === "SLEEPER_BUS" &&
      ((entry.places[0] === "ha noi" && entry.places[1] === "ha giang") ||
        (entry.places[0] === "ha giang" && entry.places[1] === "ha noi")),
  );
  const missingSegAlreadyViaHaNoi =
    missingSegments.length > 0 &&
    missingSegments.every(
      (s) => sameAccessPlace(s.from, "Hà Nội") || sameAccessPlace(s.to, "Hà Nội"),
    );

  const hasMissingFlight = missingModes.has("FLIGHT");
  const chips: string[] = [];

  if (hasMissingFlight) {
    chips.push(isEn ? "Retry flight lookup" : "Tra lại vé máy bay");
    if (!missingModes.has("SLEEPER_BUS")) {
      chips.push(isEn ? "Switch to bus" : "Đổi sang xe khách");
    } else if (!usedModes.has("TRAIN")) {
      chips.push(isEn ? "Switch to train" : "Đổi sang tàu hỏa");
    }
    chips.push(isEn ? "Skip and save first" : "Bỏ qua, lưu trước");
  } else if (missingModes.has("SLEEPER_BUS")) {
    chips.push(isEn ? "Keep bus, check fare later" : "Giữ xe khách, chốt giá sau");
    if (hasApprovedHaNoiBusCorridor && !missingSegAlreadyViaHaNoi) {
      chips.push(isEn ? "Route via Hà Nội" : "Đổi tuyến qua Hà Nội");
    }
    chips.push(isEn ? "Skip and save first" : "Bỏ qua, lưu trước");
  } else if (missingModes.has("TRAIN")) {
    chips.push(isEn ? "Keep train, check fare later" : "Giữ tàu hỏa, chốt giá sau");
    if (!usedModes.has("SLEEPER_BUS") && !missingModes.has("SLEEPER_BUS")) {
      chips.push(isEn ? "Switch to bus" : "Đổi sang xe khách");
    } else if (hasApprovedHaNoiBusCorridor && !missingSegAlreadyViaHaNoi) {
      chips.push(isEn ? "Route via Hà Nội" : "Đổi tuyến qua Hà Nội");
    }
    chips.push(isEn ? "Skip and save first" : "Bỏ qua, lưu trước");
  } else {
    chips.push(isEn ? "Keep current mode, check later" : "Giữ phương tiện hiện tại");
    chips.push(isEn ? "Skip and save first" : "Bỏ qua, lưu trước");
  }

  return { chips, hasMissingFlight, missingModes, usedModes };
}

/** Deduplicates missing-price segments into concise corridor labels (e.g. "Đà Nẵng ⇄ Hà Nội"). */
export function collectMissingPriceSegments(
  outbound: readonly AccessLegPart["outbound"][number][],
  ret: readonly AccessLegPart["return"][number][],
): string[] {
  const missingOut = outbound.filter(s => !isSelfPaidSegment(s) && (s.priceVndPerPerson <= 0 || s.priceSource === "MISSING"));
  const missingRet = ret.filter(s => !isSelfPaidSegment(s) && (s.priceVndPerPerson <= 0 || s.priceSource === "MISSING"));
  const usedRet = new Set<number>();
  const labels: string[] = [];
  for (const seg of missingOut) {
    const revIdx = missingRet.findIndex(
      (r, idx) => !usedRet.has(idx) && sameAccessPlace(r.from, seg.to) && sameAccessPlace(r.to, seg.from),
    );
    if (revIdx >= 0) {
      usedRet.add(revIdx);
      labels.push(`${seg.from} ⇄ ${seg.to}`);
    } else {
      labels.push(`${seg.from} → ${seg.to}`);
    }
  }
  missingRet.forEach((seg, idx) => {
    if (!usedRet.has(idx)) labels.push(`${seg.from} → ${seg.to}`);
  });
  return [...new Set(labels)].slice(0, 8);
}

const SHORT_MODE_LABELS: Record<(typeof ACCESS_MODES)[number], string> = {
  FLIGHT: "Máy bay",
  SLEEPER_BUS: "Xe khách",
  TRAIN: "Tàu hỏa",
  SHUTTLE: "Trung chuyển",
};

let accessLegSeq = 0;
function nextAccessLegId(): string {
  const random = typeof globalThis.crypto?.randomUUID === "function"
    ? globalThis.crypto.randomUUID().slice(0, 12)
    : `${Date.now().toString(36)}-${++accessLegSeq}`;
  return `al-${random}`;
}

export type FlightPriceOverride = {
  totalVnd: number;
  adults: number;
  roundTrip: boolean;
  lookupDate?: string;
  originAirport?: string;
};

function findPreservedGoogleFlightSegment(
  previous: AccessLegPart | null | undefined,
  segment: AccessLegInput["outbound"][number],
): AccessLegPart["outbound"][number] | null {
  if (!previous || segment.mode !== "FLIGHT") return null;
  const allPrev = [...previous.outbound, ...previous.return];
  const exact = allPrev.find(
    prev =>
      prev.mode === "FLIGHT"
      && prev.priceSource === "GOOGLE_FLIGHTS"
      && prev.priceVndPerPerson > 0
      && sameAccessPlace(prev.from, segment.from)
      && sameAccessPlace(prev.to, segment.to),
  );
  if (exact) return exact;
  return (
    allPrev.find(
      prev =>
        prev.mode === "FLIGHT"
        && prev.priceSource === "GOOGLE_FLIGHTS"
        && prev.priceVndPerPerson > 0
        && sameAccessPlace(prev.from, segment.to)
        && sameAccessPlace(prev.to, segment.from),
    ) ?? null
  );
}

export type AccessLegBuildOptions = {
  lateReturnAdvisory?: string | null;
  /** Coordinates of `homeCity`. A street label ("Ngõ 29 Phố Khương Hạ") names no city, so fares are looked up by its province. */
  homePoint?: { latitude: number; longitude: number } | null;
  transitCatalog?: CrawledTransitCatalog | null;
  transitExcludedKeys?: ReadonlySet<string> | null;
  flightsCatalog?: CrawledFlightsCatalog | null;
  flightsExcludedKeys?: ReadonlySet<string> | null;
  preferredCoachOperator?: string | null;
  preferredTrainCode?: string | null;
  preferredAirline?: string | null;
  /** When true, auto-attach a real recommended operator/train/airline from the active catalog when none is specified. */
  autoFillDefaultCarrier?: boolean;
};

function foldCarrierText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .replace(/đ/gu, "d")
    .replace(/Đ/gu, "D")
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function foldCarrierSlug(value: string): string {
  return foldCarrierText(value).replace(/\s+/gu, "-");
}

function stripCoachPrefix(name: string): string {
  return name.replace(/^(?:nh[aà]\s+xe|xe\s+kh[aá]ch)\s+/iu, "").trim();
}

function isCoachOperatorExcluded(
  provinceId: string,
  operatorName: string,
  excludedKeys?: ReadonlySet<string> | null,
): boolean {
  if (!excludedKeys || excludedKeys.size === 0) return false;
  return (
    excludedKeys.has(`coach:${provinceId}`)
    || excludedKeys.has(provinceId)
    || excludedKeys.has(`coach:${provinceId}:${foldCarrierSlug(operatorName) || "op"}`)
    || excludedKeys.has(`coach:${provinceId}:${foldCarrierText(operatorName)}`)
  );
}

/**
 * Real departure clocks (minutes, ascending, unique) of the listed operators on a province ⇄ TP Hà Giang coach corridor,
 * skipping operators an admin hid; [] when the corridor or its timetable is unknown.
 */
export function corridorCoachClocks(
  provinceId: string,
  direction: "outbound" | "return",
  catalog: CrawledTransitCatalog = CRAWLED_TRANSIT_CATALOG,
  excludedKeys?: ReadonlySet<string> | null,
): number[] {
  const corridor = catalog.coachCorridors.find(item => item.provinceId === provinceId);
  if (!corridor || excludedKeys?.has(`coach:${provinceId}`) || excludedKeys?.has(provinceId)) return [];
  const clocks = corridor.operators
    .filter(op => !isCoachOperatorExcluded(provinceId, op.name, excludedKeys))
    .flatMap(op => (direction === "return" ? op.returnClocks : op.outboundClocks))
    .map(clock => parseClockHhMm(clock))
    .filter((minute): minute is number => minute !== null);
  return [...new Set(clocks)].sort((a, b) => a - b);
}

function findCoachCorridorForSegment(
  from: string,
  to: string,
  catalog: CrawledTransitCatalog = CRAWLED_TRANSIT_CATALOG,
  excludedKeys?: ReadonlySet<string> | null,
) {
  const a = canonicalAccessPlace(from);
  const b = canonicalAccessPlace(to);
  if (!a || !b) return null;
  const isHaGiangA = a === "ha giang";
  const isHaGiangB = b === "ha giang";
  if (!isHaGiangA && !isHaGiangB) return null;
  const other = isHaGiangA ? b : a;
  for (const corridor of catalog.coachCorridors) {
    if (!matchesTransitProvince(other, corridor.provinceId)) continue;
    if (excludedKeys?.has(`coach:${corridor.provinceId}`) || excludedKeys?.has(corridor.provinceId)) continue;
    return corridor;
  }
  return null;
}

function findRailCorridorForSegment(
  from: string,
  to: string,
  catalog: CrawledTransitCatalog = CRAWLED_TRANSIT_CATALOG,
  excludedKeys?: ReadonlySet<string> | null,
) {
  const a = canonicalAccessPlace(from);
  const b = canonicalAccessPlace(to);
  if (!a || !b) return null;
  const isHaNoiA = a === "ha noi";
  const isHaNoiB = b === "ha noi";
  if (!isHaNoiA && !isHaNoiB) return null;
  const other = isHaNoiA ? b : a;
  for (const corridor of catalog.railCorridors) {
    if (!matchesTransitProvince(other, corridor.provinceId)) continue;
    if (excludedKeys?.has(`rail:${corridor.provinceId}`) || excludedKeys?.has(corridor.provinceId)) continue;
    return corridor;
  }
  return null;
}

function findFlightCorridorForSegment(
  from: string,
  to: string,
  catalog: CrawledFlightsCatalog = CRAWLED_FLIGHTS_CATALOG,
  excludedKeys?: ReadonlySet<string> | null,
): CrawledFlightCorridor | null {
  const a = canonicalAccessPlace(from);
  const b = canonicalAccessPlace(to);
  if (a !== "ha noi" && b !== "ha noi") return null;
  const rawBoth = `${from} ${to}`.toUpperCase();
  const otherCanon = a === "ha noi" ? b : a;
  for (const corridor of catalog.corridors) {
    if (excludedKeys?.has(corridor.itemKey) || excludedKeys?.has(`flights:${corridor.originCode}-${corridor.destinationCode}`)) {
      continue;
    }
    if (rawBoth.includes(corridor.originCode) || sameAccessPlace(otherCanon, corridor.originCity)) {
      return corridor;
    }
  }
  return null;
}

function pickOperatorClockForWindow(
  clocks: readonly string[],
  preference: "OVERNIGHT" | "MORNING" | "ANY",
): string | null {
  if (clocks.length === 0) return null;
  const parsed = clocks
    .map(c => ({ raw: c, min: parseClockHhMm(c) }))
    .filter((item): item is { raw: string; min: number } => item.min !== null);
  if (parsed.length === 0) return null;
  if (preference === "OVERNIGHT") {
    const evening = parsed.find(c => c.min >= 20 * 60 + 30 && c.min <= 22 * 60 + 30)
      ?? parsed.find(c => c.min >= 19 * 60 && c.min <= 23 * 60 + 30);
    return evening?.raw ?? parsed[0]!.raw;
  }
  if (preference === "MORNING") {
    const morning = parsed.find(c => c.min >= 6 * 60 && c.min <= 10 * 60);
    return morning?.raw ?? parsed[0]!.raw;
  }
  return parsed[0]!.raw;
}

/** Matches a requested coach operator (e.g. "Quang Tuyến", "Bằng Phấn") against active crawled TRANSIT operators. */
export function matchCoachOperatorForCorridor(input: {
  from: string;
  to: string;
  query?: string | null;
  direction?: "outbound" | "return";
  clockPreference?: "OVERNIGHT" | "MORNING" | "ANY";
  catalog?: CrawledTransitCatalog | null;
  excludedKeys?: ReadonlySet<string> | null;
}): {
  corridor: CrawledTransitCatalog["coachCorridors"][number];
  operator: CrawledCoachOperator;
  recommendedClock: string | null;
  midpointVnd: number | null;
} | null {
  const catalog = input.catalog ?? CRAWLED_TRANSIT_CATALOG;
  const corridor = findCoachCorridorForSegment(input.from, input.to, catalog, input.excludedKeys);
  if (!corridor) return null;
  const activeOps = corridor.operators.filter(
    op => !isCoachOperatorExcluded(corridor.provinceId, op.name, input.excludedKeys),
  );
  if (activeOps.length === 0) return null;

  let matched: CrawledCoachOperator | undefined;
  const qFold = input.query ? foldCarrierText(stripCoachPrefix(input.query)) : "";
  if (qFold.length >= 2) {
    matched = activeOps.find(op => {
      const full = foldCarrierText(op.name);
      const stripped = foldCarrierText(stripCoachPrefix(op.name));
      return stripped === qFold || full === qFold || stripped.includes(qFold) || qFold.includes(stripped);
    });
    if (!matched) return null;
  } else {
    const pref = input.clockPreference ?? "OVERNIGHT";
    const clocksOf = (op: CrawledCoachOperator) =>
      input.direction === "return" && op.returnClocks.length > 0 ? op.returnClocks : op.outboundClocks;
    matched =
      activeOps.find(op => {
        const clocks = clocksOf(op);
        const hasPrice = op.minVnd != null || op.maxVnd != null;
        const hasHotline = Boolean(op.hotline);
        const hasPreferredClock = pref === "OVERNIGHT"
          ? clocks.some(c => {
            const m = parseClockHhMm(c);
            return m !== null && m >= 19 * 60 + 30 && m <= 23 * 60;
          })
          : clocks.length > 0;
        return hasPrice && hasHotline && hasPreferredClock;
      })
      ?? activeOps.find(op => (op.minVnd != null || op.maxVnd != null) && Boolean(op.hotline))
      ?? activeOps[0];
  }

  if (!matched) return null;
  const clocks = input.direction === "return" && matched.returnClocks.length > 0
    ? matched.returnClocks
    : matched.outboundClocks;
  const recommendedClock = pickOperatorClockForWindow(clocks, input.clockPreference ?? "OVERNIGHT");
  const minV = matched.minVnd ?? matched.maxVnd ?? corridor.minVnd ?? corridor.maxVnd ?? null;
  const maxV = matched.maxVnd ?? matched.minVnd ?? corridor.maxVnd ?? corridor.minVnd ?? null;
  const midpointVnd = minV != null && maxV != null ? Math.round((minV + maxV) / 2) : null;
  return { corridor, operator: matched, recommendedClock, midpointVnd };
}

/** Matches a requested train code (e.g. "SE1", "SE3") against active crawled rail corridors. */
export function matchRailTrainForCorridor(input: {
  from: string;
  to: string;
  trainCode?: string | null;
  catalog?: CrawledTransitCatalog | null;
  excludedKeys?: ReadonlySet<string> | null;
}): {
  corridor: CrawledTransitCatalog["railCorridors"][number];
  train: CrawledRailTrain;
  midpointVnd: number;
} | null {
  const catalog = input.catalog ?? CRAWLED_TRANSIT_CATALOG;
  const corridor = findRailCorridorForSegment(input.from, input.to, catalog, input.excludedKeys);
  if (!corridor || corridor.trains.length === 0) return null;
  const q = input.trainCode?.trim().toUpperCase().replace(/[^A-Z0-9]/gu, "") ?? "";
  const train = q
    ? corridor.trains.find(t => t.code.toUpperCase() === q)
    : (corridor.trains.find(t => {
      const m = parseClockHhMm(t.departTime);
      return m !== null && m >= 18 * 60 && m <= 23 * 60;
    }) ?? corridor.trains[0]);
  if (!train) return null;
  return {
    corridor,
    train,
    midpointVnd: Math.round((corridor.minVnd + corridor.maxVnd) / 2),
  };
}

const AIRLINE_ALIASES: Record<string, readonly string[]> = {
  "vietnam airlines": ["vietnam airlines", "vna", "vn airlines"],
  "vietjet air": ["vietjet", "vietjet air", "vj"],
  "bamboo airways": ["bamboo", "bamboo airways", "qh"],
  "vietravel airlines": ["vietravel", "vietravel airlines"],
  "pacific airlines": ["pacific airlines", "jetstar"],
};

/** Matches a requested airline (e.g. "Vietnam Airlines", "VietJet") against active crawled flight corridors. */
export function matchFlightAirlineForCorridor(input: {
  from: string;
  to: string;
  airlineQuery?: string | null;
  catalog?: CrawledFlightsCatalog | null;
  excludedKeys?: ReadonlySet<string> | null;
}): {
  corridor: CrawledFlightCorridor;
  airlineFare: CrawledAirlineFare;
} | null {
  const catalog = input.catalog ?? CRAWLED_FLIGHTS_CATALOG;
  const corridor = findFlightCorridorForSegment(input.from, input.to, catalog, input.excludedKeys);
  if (!corridor || corridor.airlineFares.length === 0) return null;

  let matched: CrawledAirlineFare | undefined;
  const qFold = input.airlineQuery ? foldCarrierText(input.airlineQuery) : "";
  if (qFold.length >= 2) {
    matched = corridor.airlineFares.find(f => {
      const fFold = foldCarrierText(f.airline);
      if (fFold === qFold || fFold.includes(qFold) || qFold.includes(fFold)) return true;
      const aliases = AIRLINE_ALIASES[fFold];
      return Boolean(aliases?.some(alias => qFold.includes(alias)));
    });
    if (!matched) return null;
  } else {
    // Pick cheapest priced airline as sensible default recommendation
    const priced = corridor.airlineFares
      .filter(f => f.oneWayVnd != null && f.oneWayVnd > 0)
      .sort((a, b) => (a.oneWayVnd ?? Number.MAX_SAFE_INTEGER) - (b.oneWayVnd ?? Number.MAX_SAFE_INTEGER));
    matched = priced[0] ?? corridor.airlineFares[0];
  }
  if (!matched) return null;
  return { corridor, airlineFare: matched };
}

/** Extracts explicitly requested coach operator, train code, or airline from traveler chat text. */
export function extractRequestedCarriersFromText(
  text: string,
  options?: {
    transitCatalog?: CrawledTransitCatalog | null;
    flightsCatalog?: CrawledFlightsCatalog | null;
  },
): {
  coachOperator: string | null;
  trainCode: string | null;
  airline: string | null;
} {
  const folded = foldCarrierText(text);
  if (!folded) return { coachOperator: null, trainCode: null, airline: null };

  const transitCatalog = options?.transitCatalog ?? CRAWLED_TRANSIT_CATALOG;
  const flightsCatalog = options?.flightsCatalog ?? CRAWLED_FLIGHTS_CATALOG;

  let coachOperator: string | null = null;
  const allCoachNames = [...new Set(transitCatalog.coachCorridors.flatMap(c => c.operators.map(o => o.name)))];
  // Match longest stripped name first so "Quang Tuyến" matches before shorter tokens.
  const sortedCoaches = allCoachNames
    .map(name => ({ name, key: foldCarrierText(stripCoachPrefix(name)) }))
    .filter(item => item.key.length >= 4)
    .sort((a, b) => b.key.length - a.key.length);
  for (const item of sortedCoaches) {
    const re = new RegExp(`(?:^|\\s)${item.key.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}(?:\\s|$)`, "u");
    if (re.test(folded)) {
      coachOperator = item.name;
      break;
    }
  }

  let trainCode: string | null = null;
  const trainMatch = /\b(?:tau\s*)?(se\d{1,2}|tn\d{1,2}|na\d{1,2}|qb\d{1,2})\b/iu.exec(folded);
  if (trainMatch) {
    trainCode = trainMatch[1]!.toUpperCase();
  }

  let airline: string | null = null;
  const knownAirlines = [...new Set(flightsCatalog.corridors.flatMap(c => c.airlineFares.map(f => f.airline)))];
  for (const candidate of knownAirlines) {
    const fFold = foldCarrierText(candidate);
    const aliases = AIRLINE_ALIASES[fFold] ?? [fFold];
    if (aliases.some(alias => new RegExp(`(?:^|\\s)${alias.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}(?:\\s|$)`, "u").test(folded))) {
      airline = candidate;
      break;
    }
  }

  return { coachOperator, trainCode, airline };
}

/**
 * Deterministic server-side pricing & carrier enrichment for every access-leg segment (ADR-52 / ADR-69):
 *   (1) Live Google Flights price matching route & dates (±1 day), or preserved Google Flights price from `previousAccessLeg`
 *       when route and dates did not change.
 *   (2) Active crawled TRANSIT/FLIGHTS operator/train/airline match (honoring Admin exclusions) or approved price reference table.
 *   (3) `MISSING` (`priceVndPerPerson: 0`, "chưa có giá") — never trusts an unverified model-invented number.
 */
export function buildAccessLeg(
  input: AccessLegInput,
  homeCity: string,
  travelers: number,
  flightPriceOverride?: FlightPriceOverride | null,
  previousAccessLeg?: AccessLegPart | null,
  options?: AccessLegBuildOptions,
): AccessLegPart {
  const hub = TRIP_HUBS.find(item => item.id === input.hubId)!;
  const overrideAdults =
    flightPriceOverride && Number.isInteger(flightPriceOverride.adults) && flightPriceOverride.adults >= 1
      ? flightPriceOverride.adults
      : 0;
  const applyFlightOverride = Boolean(
    flightPriceOverride
    && Number.isFinite(flightPriceOverride.totalVnd)
    && flightPriceOverride.totalVnd > 0
    && overrideAdults >= 1,
  );
  // Continuity guard (Bug 2): ensure homeCity continuity BEFORE deterministic pricing so inserted legs are priced consistently.
  const trimmedHome = homeCity.trim();
  const rawOutbound = [...input.outbound];
  const rawReturn = [...input.return];
  if (trimmedHome && rawOutbound.length > 0 && rawOutbound.length < 4 && !sameAccessPlace(rawOutbound[0]!.from, trimmedHome)) {
    rawOutbound.unshift({
      mode: rawOutbound[0]!.mode,
      from: trimmedHome,
      to: rawOutbound[0]!.from,
      durationMinutes: 0,
      priceVndPerPerson: 0,
    });
  }
  if (trimmedHome && rawReturn.length > 0 && rawReturn.length < 4 && !sameAccessPlace(rawReturn[rawReturn.length - 1]!.to, trimmedHome)) {
    rawReturn.push({
      mode: rawReturn[rawReturn.length - 1]!.mode,
      from: rawReturn[rawReturn.length - 1]!.to,
      to: trimmedHome,
      durationMinutes: 0,
      priceVndPerPerson: 0,
    });
  }

  const outboundFlightCount = rawOutbound.filter(s => s.mode === "FLIGHT").length;
  const returnFlightCount = rawReturn.filter(s => s.mode === "FLIGHT").length;
  // Normalize looked-up price to per-person using the lookup's `adults` count (not `travelers`),
  // so lookups for 1 adult (default) or any passenger count scale accurately to `travelers`.
  const perPersonTotal = applyFlightOverride ? Math.round(flightPriceOverride!.totalVnd / overrideAdults) : 0;
  const splitRoundTrip = applyFlightOverride && flightPriceOverride!.roundTrip && outboundFlightCount === 1 && returnFlightCount === 1;
  const outboundFlightVnd = splitRoundTrip ? Math.floor(perPersonTotal / 2) : perPersonTotal;
  const returnFlightVnd = splitRoundTrip ? perPersonTotal - outboundFlightVnd : perPersonTotal;

  const overrideMatchesSegment = (segment: AccessLegInput["outbound"][number]): boolean => {
    if (!applyFlightOverride || segment.mode !== "FLIGHT") return false;
    if (!flightPriceOverride?.originAirport) return true;
    return (
      airportMatchesPlace(flightPriceOverride.originAirport, segment.from)
      || airportMatchesPlace(flightPriceOverride.originAirport, segment.to)
    );
  };

  const transitCatalog = options?.transitCatalog ?? CRAWLED_TRANSIT_CATALOG;
  const transitExcluded = options?.transitExcludedKeys ?? null;
  const flightsCatalog = options?.flightsCatalog ?? CRAWLED_FLIGHTS_CATALOG;
  const flightsExcluded = options?.flightsExcludedKeys ?? null;

  // Fare lookups only: labels shown to the traveler stay as entered.
  const homeFareCity = trimmedHome
    ? resolveTransitProvince({ label: trimmedHome, latitude: options?.homePoint?.latitude ?? null, longitude: options?.homePoint?.longitude ?? null })?.provinceName ?? null
    : null;
  const fareplace = (place: string) => (homeFareCity && sameAccessPlace(place, trimmedHome) ? homeFareCity : place);

  const findPreservedCarrier = (segment: AccessLegInput["outbound"][number]) => {
    if (!previousAccessLeg) return null;
    const allPrev = [...previousAccessLeg.outbound, ...previousAccessLeg.return];
    return allPrev.find(
      prev =>
        prev.mode === segment.mode
        && (Boolean(prev.operatorName) || Boolean(prev.trainCode))
        && (
          (sameAccessPlace(prev.from, segment.from) && sameAccessPlace(prev.to, segment.to))
          || (sameAccessPlace(prev.from, segment.to) && sameAccessPlace(prev.to, segment.from))
        ),
    ) ?? null;
  };

  const enrich = (
    segments: AccessLegInput["outbound"],
    flightVnd: number,
    direction: "outbound" | "return",
  ): AccessLegPart["outbound"] => segments.map(segment => {
    const crawledTransit = lookupCrawledTransitSegmentReference(segment.mode, fareplace(segment.from), fareplace(segment.to));
    const preservedCarrier = findPreservedCarrier(segment);

    // Carrier/operator enrichment from active crawled catalogs (respecting Admin exclusions)
    let carrierMeta: Partial<AccessLegPart["outbound"][number]> = {};
    let explicitCarrierRequested = false;
    let carrierMidpointVnd: number | null = null;
    let carrierMinVnd: number | null = null;
    let carrierMaxVnd: number | null = null;
    let carrierDurationMinutes: number | null = null;
    let carrierDistanceKm: number | null = null;
    let carrierDepartTime: string | null = null;

    if (segment.mode === "SLEEPER_BUS") {
      const explicitCoach = segment.operatorName ?? options?.preferredCoachOperator ?? null;
      const requestedCoach = explicitCoach ?? preservedCarrier?.operatorName ?? null;
      const shouldMatchCoach = Boolean(requestedCoach) || Boolean(options?.autoFillDefaultCarrier);
      if (shouldMatchCoach) {
        const matched = matchCoachOperatorForCorridor({
          from: fareplace(segment.from),
          to: fareplace(segment.to),
          query: requestedCoach,
          direction,
          clockPreference: "OVERNIGHT",
          catalog: transitCatalog,
          excludedKeys: transitExcluded,
        });
        if (matched) {
          explicitCarrierRequested = Boolean(explicitCoach);
          carrierMeta = {
            operatorName: matched.operator.name,
            ...(matched.operator.hotline ? { operatorHotline: matched.operator.hotline } : {}),
            ...(matched.operator.vehicleTypes.length > 0 ? { vehicleType: matched.operator.vehicleTypes.slice(0, 2).join(" / ") } : {}),
            ...(matched.operator.pickupSummary ? { pickupSummary: matched.operator.pickupSummary } : {}),
            ...(matched.operator.minVnd != null ? { fareMinVnd: matched.operator.minVnd } : {}),
            ...(matched.operator.maxVnd != null ? { fareMaxVnd: matched.operator.maxVnd } : {}),
          };
          carrierMinVnd = matched.operator.minVnd ?? matched.operator.maxVnd ?? null;
          carrierMaxVnd = matched.operator.maxVnd ?? matched.operator.minVnd ?? null;
          carrierMidpointVnd = matched.midpointVnd;
          carrierDurationMinutes = matched.corridor.typicalDurationMinutes;
          carrierDistanceKm = matched.corridor.distanceKm;
          carrierDepartTime = matched.recommendedClock;
        }
      }
    } else if (segment.mode === "TRAIN") {
      const explicitTrain = segment.trainCode ?? options?.preferredTrainCode ?? null;
      const requestedTrain = explicitTrain ?? preservedCarrier?.trainCode ?? null;
      if (requestedTrain || options?.autoFillDefaultCarrier) {
        const matched = matchRailTrainForCorridor({
          from: fareplace(segment.from),
          to: fareplace(segment.to),
          trainCode: requestedTrain,
          catalog: transitCatalog,
          excludedKeys: transitExcluded,
        });
        if (matched) {
          explicitCarrierRequested = Boolean(explicitTrain);
          carrierMeta = {
            trainCode: matched.train.code,
            operatorName: `Tàu ${matched.train.code} (Đường sắt VN)`,
            vehicleType: "Tàu Thống Nhất",
            fareMinVnd: matched.corridor.minVnd,
            fareMaxVnd: matched.corridor.maxVnd,
          };
          carrierMinVnd = matched.corridor.minVnd;
          carrierMaxVnd = matched.corridor.maxVnd;
          carrierMidpointVnd = matched.midpointVnd;
          carrierDurationMinutes = matched.train.durationMinutes ?? Math.round((matched.corridor.minDurationMinutes + matched.corridor.maxDurationMinutes) / 2);
          carrierDistanceKm = matched.corridor.railDistanceKm;
          carrierDepartTime = matched.train.departTime;
        }
      }
    } else if (segment.mode === "FLIGHT") {
      const explicitAirline = segment.operatorName ?? options?.preferredAirline ?? null;
      const requestedAirline = explicitAirline ?? preservedCarrier?.operatorName ?? null;
      if (requestedAirline || options?.autoFillDefaultCarrier) {
        const matched = matchFlightAirlineForCorridor({
          from: fareplace(segment.from),
          to: fareplace(segment.to),
          airlineQuery: requestedAirline,
          catalog: flightsCatalog,
          excludedKeys: flightsExcluded,
        });
        if (matched) {
          explicitCarrierRequested = Boolean(explicitAirline);
          const oneWay = matched.airlineFare.oneWayVnd ?? (matched.airlineFare.roundTripVnd != null ? Math.round(matched.airlineFare.roundTripVnd / 2) : null);
          carrierMeta = {
            operatorName: matched.airlineFare.airline,
            vehicleType: "Bay thẳng phổ thông",
            ...(oneWay != null ? { fareMinVnd: oneWay, fareMaxVnd: oneWay } : {}),
          };
          carrierMinVnd = oneWay;
          carrierMaxVnd = oneWay;
          carrierMidpointVnd = oneWay;
          carrierDurationMinutes = matched.corridor.durationMinutes;
          carrierDistanceKm = matched.corridor.distanceKm;
        }
      }
    }
    const resolvedDuration =
      segment.durationMinutes > 0
        ? segment.durationMinutes
        : carrierDurationMinutes && carrierDurationMinutes > 0
          ? carrierDurationMinutes
          : segment.mode === "FLIGHT"
            ? (lookupCrawledFlightDurationMinutes(segment.from, segment.to) ?? 0)
            : (crawledTransit?.durationMinutes ?? 0);
    const resolvedDistanceKm =
      typeof segment.distanceKm === "number" && segment.distanceKm > 0
        ? segment.distanceKm
        : carrierDistanceKm && carrierDistanceKm > 0
          ? carrierDistanceKm
          : undefined;
    const resolvedDepartTime = segment.departTime ?? carrierDepartTime ?? undefined;
    const baseSegment: AccessLegPart["outbound"][number] = {
      ...segment,
      ...carrierMeta,
      durationMinutes: resolvedDuration,
      ...(resolvedDistanceKm !== undefined ? { distanceKm: resolvedDistanceKm } : {}),
      ...(resolvedDepartTime !== undefined ? { departTime: resolvedDepartTime } : {}),
    };

    // Priority 1a: active Google Flights lookup matching route & dates
    if (overrideMatchesSegment(baseSegment)) {
      return {
        ...baseSegment,
        priceVndPerPerson: Math.min(20_000_000, Math.max(0, flightVnd)),
        priceSource: "GOOGLE_FLIGHTS" as const,
        ...(flightPriceOverride?.lookupDate ? { priceLookupDate: flightPriceOverride.lookupDate } : {}),
      };
    }
    // Priority 1b: preserved Google Flights price from the previous access leg when route & dates still match
    const preservedFlight = findPreservedGoogleFlightSegment(previousAccessLeg, baseSegment);
    if (preservedFlight) {
      return {
        ...baseSegment,
        priceVndPerPerson: preservedFlight.priceVndPerPerson,
        priceSource: "GOOGLE_FLIGHTS" as const,
        ...(preservedFlight.priceLookupDate ? { priceLookupDate: preservedFlight.priceLookupDate } : {}),
      };
    }
    // Priority 1c: explicit traveler/model-requested operator/airline/train fare from active crawled catalog
    if (explicitCarrierRequested && carrierMidpointVnd !== null && carrierMidpointVnd > 0 && carrierMinVnd !== null && carrierMaxVnd !== null) {
      const withinCarrierRange =
        baseSegment.priceVndPerPerson >= carrierMinVnd && baseSegment.priceVndPerPerson <= carrierMaxVnd;
      return {
        ...baseSegment,
        priceVndPerPerson: withinCarrierRange ? baseSegment.priceVndPerPerson : carrierMidpointVnd,
        priceSource: "ESTIMATE" as const,
      };
    }
    // Priority 2a: approved price reference for exact (mode, from, to); accept model's figure ONLY if inside [minVnd, maxVnd]
    const approved = lookupApprovedAccessSegmentPrice(baseSegment.mode, fareplace(baseSegment.from), fareplace(baseSegment.to));
    if (approved) {
      const withinApprovedRange =
        baseSegment.priceVndPerPerson >= approved.minVnd && baseSegment.priceVndPerPerson <= approved.maxVnd;
      return {
        ...baseSegment,
        priceVndPerPerson: withinApprovedRange ? baseSegment.priceVndPerPerson : approved.midpointVnd,
        priceSource: "ESTIMATE" as const,
      };
    }
    // Priority 2b: crawled Zero-API TRANSIT coach/rail corridor reference (Hải Phòng, Thái Bình, Nghệ An bus; Vinh, Đà Nẵng, Sài Gòn rail)
    if (crawledTransit) {
      const withinCrawledRange =
        baseSegment.priceVndPerPerson >= crawledTransit.minVnd && baseSegment.priceVndPerPerson <= crawledTransit.maxVnd;
      return {
        ...baseSegment,
        priceVndPerPerson: withinCrawledRange ? baseSegment.priceVndPerPerson : crawledTransit.midpointVnd,
        priceSource: "ESTIMATE" as const,
      };
    }
    // Priority 2c: a rebuild (group size change) keeps the estimate the same segment already had.
    const keptEstimate = previousAccessLeg && [...previousAccessLeg.outbound, ...previousAccessLeg.return].find(prev =>
      prev.mode === baseSegment.mode && prev.priceSource === "ESTIMATE" && prev.priceVndPerPerson > 0
      && sameAccessPlace(prev.from, baseSegment.from) && sameAccessPlace(prev.to, baseSegment.to));
    if (keptEstimate) return { ...baseSegment, priceVndPerPerson: keptEstimate.priceVndPerPerson, priceSource: "ESTIMATE" as const };
    // Priority 3: no Google Flights lookup and no approved/crawled reference route -> deterministically MISSING (never invent a fare)
    return { ...baseSegment, priceVndPerPerson: 0, priceSource: "MISSING" as const };
  });

  const outbound = enrich(rawOutbound, outboundFlightVnd, "outbound");
  const ret = enrich(rawReturn, returnFlightVnd, "return");
  const missingPriceSegments = collectMissingPriceSegments(outbound, ret);
  const minutes = (segments: AccessLegPart["outbound"]) => segments.reduce((sum, segment) => sum + segment.durationMinutes, 0);
  const price = [...outbound, ...ret].filter(segment => !isSelfPaidSegment(segment)).reduce((sum, segment) => sum + segment.priceVndPerPerson, 0);
  const lateReturnAdvisory = options?.lateReturnAdvisory?.trim() || previousAccessLeg?.lateReturnAdvisory?.trim() || undefined;
  return {
    id: nextAccessLegId(),
    hubName: hub.name,
    homeCity,
    travelers,
    outbound,
    return: ret,
    outboundMinutes: minutes(outbound),
    returnMinutes: minutes(ret),
    totalVnd: price * travelers,
    ...(missingPriceSegments.length ? { missingPriceSegments } : {}),
    ...(lateReturnAdvisory ? { lateReturnAdvisory } : {}),
  };
}

/** Returns total routed road distance (km) carried on outbound access segments, or null if none. */
export function accessLegOutboundDistanceKm(leg: AccessLegPart | null | undefined): number | null {
  if (!leg) return null;
  const kms = leg.outbound
    .map(s => s.distanceKm)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0);
  if (kms.length === 0) return null;
  return Math.round(kms.reduce((sum, km) => sum + km, 0));
}

/**
 * Re-applies a looked-up Google Flights price override to an existing access leg when `searchFlights`
 * completes after `planAccessLeg`. Returns a fresh `AccessLegPart` with a new `id`, or `null` if the
 * leg has no `FLIGHT` segments or the override is invalid.
 */
export function applyFlightOverrideToAccessLeg(
  leg: AccessLegPart,
  flightPriceOverride: FlightPriceOverride | null | undefined,
): AccessLegPart | null {
  const hub = TRIP_HUBS.find(item => item.name === leg.hubName);
  if (!hub || !flightPriceOverride) return null;
  const hasFlight = [...leg.outbound, ...leg.return].some(s => s.mode === "FLIGHT");
  if (!hasFlight) return null;
  const toInput = (segments: AccessLegPart["outbound"]): AccessLegInput["outbound"] =>
    segments.map(({ mode, from, to, departTime, durationMinutes, priceVndPerPerson, distanceKm, originAirport, destinationAirport, operatorName, trainCode }) => ({
      mode,
      from,
      to,
      ...(departTime ? { departTime } : {}),
      durationMinutes,
      priceVndPerPerson,
      ...(distanceKm !== undefined ? { distanceKm } : {}),
      ...(originAirport ? { originAirport } : {}),
      ...(destinationAirport ? { destinationAirport } : {}),
      ...(operatorName ? { operatorName } : {}),
      ...(trainCode ? { trainCode } : {}),
    }));
  const updated = buildAccessLeg(
    { hubId: hub.id, outbound: toInput(leg.outbound), return: toInput(leg.return) },
    leg.homeCity,
    leg.travelers,
    flightPriceOverride,
    leg,
  );
  const applied = [...updated.outbound, ...updated.return].some(s => s.priceSource === "GOOGLE_FLIGHTS");
  return applied ? updated : null;
}

export type TransportOptionSelection =
  | {
      kind: "COACH";
      direction: "outbound" | "return" | "both";
      operatorName: string;
      hotline?: string | null;
      vehicleType?: string | null;
      pickupSummary?: string | null;
      departTime?: string | null;
      fareMinVnd?: number | null;
      fareMaxVnd?: number | null;
    }
  | {
      kind: "TRAIN";
      direction: "outbound" | "return" | "both";
      trainCode: string;
      departTime?: string | null;
      durationMinutes?: number | null;
      fareMinVnd?: number | null;
      fareMaxVnd?: number | null;
    }
  | {
      kind: "FLIGHT";
      direction: "outbound" | "return" | "both";
      airline: string;
      oneWayVnd?: number | null;
      roundTripVnd?: number | null;
    };

/**
 * Pure client/server helper: applies a traveler's direct click-to-select coach operator, train, or airline
 * onto an `AccessLegPart` and recalculates durations, `totalVnd`, and `missingPriceSegments` deterministically.
 */
export function applyTransportSelectionToAccessLeg(
  leg: AccessLegPart,
  selection: TransportOptionSelection,
): AccessLegPart {
  const updateSegments = (
    segments: AccessLegPart["outbound"],
    dir: "outbound" | "return",
  ): AccessLegPart["outbound"] => {
    const appliesToDir = selection.direction === "both" || selection.direction === dir;
    if (!appliesToDir) return segments;

    return segments.map(seg => {
      if (selection.kind === "COACH" && seg.mode === "SLEEPER_BUS") {
        const minV = selection.fareMinVnd ?? selection.fareMaxVnd ?? null;
        const maxV = selection.fareMaxVnd ?? selection.fareMinVnd ?? null;
        const nextPrice = minV != null && maxV != null && minV > 0
          ? Math.round((minV + maxV) / 2)
          : seg.priceVndPerPerson;
        return {
          ...seg,
          operatorName: selection.operatorName,
          ...(selection.hotline ? { operatorHotline: selection.hotline } : { operatorHotline: undefined }),
          ...(selection.vehicleType ? { vehicleType: selection.vehicleType } : {}),
          ...(selection.pickupSummary ? { pickupSummary: selection.pickupSummary } : {}),
          ...(selection.departTime ? { departTime: selection.departTime } : {}),
          ...(minV != null && minV > 0 ? { fareMinVnd: minV } : {}),
          ...(maxV != null && maxV > 0 ? { fareMaxVnd: maxV } : {}),
          priceVndPerPerson: nextPrice,
          priceSource: nextPrice > 0 ? "ESTIMATE" as const : seg.priceSource,
        };
      }
      if (selection.kind === "TRAIN" && seg.mode === "TRAIN") {
        const minV = selection.fareMinVnd ?? selection.fareMaxVnd ?? seg.fareMinVnd ?? null;
        const maxV = selection.fareMaxVnd ?? selection.fareMinVnd ?? seg.fareMaxVnd ?? null;
        const nextPrice = minV != null && maxV != null && minV > 0
          ? Math.round((minV + maxV) / 2)
          : seg.priceVndPerPerson;
        return {
          ...seg,
          trainCode: selection.trainCode,
          operatorName: `Tàu ${selection.trainCode} (Đường sắt VN)`,
          vehicleType: "Tàu Thống Nhất",
          ...(selection.departTime ? { departTime: selection.departTime } : {}),
          ...(selection.durationMinutes != null && selection.durationMinutes > 0
            ? { durationMinutes: selection.durationMinutes }
            : {}),
          ...(minV != null && minV > 0 ? { fareMinVnd: minV } : {}),
          ...(maxV != null && maxV > 0 ? { fareMaxVnd: maxV } : {}),
          priceVndPerPerson: nextPrice,
          priceSource: nextPrice > 0 ? "ESTIMATE" as const : seg.priceSource,
        };
      }
      if (selection.kind === "FLIGHT" && seg.mode === "FLIGHT") {
        const perLeg =
          selection.oneWayVnd != null && selection.oneWayVnd > 0
            ? selection.oneWayVnd
            : selection.roundTripVnd != null && selection.roundTripVnd > 0
              ? Math.round(selection.roundTripVnd / 2)
              : seg.priceVndPerPerson;
        return {
          ...seg,
          operatorName: selection.airline,
          vehicleType: "Bay thẳng phổ thông",
          ...(perLeg > 0 ? { fareMinVnd: perLeg, fareMaxVnd: perLeg, priceVndPerPerson: perLeg, priceSource: "ESTIMATE" as const } : {}),
        };
      }
      return seg;
    });
  };

  const outbound = updateSegments(leg.outbound, "outbound");
  const ret = updateSegments(leg.return, "return");
  const missingPriceSegments = collectMissingPriceSegments(outbound, ret);
  const sumMin = (segs: AccessLegPart["outbound"]) => segs.reduce((acc, s) => acc + s.durationMinutes, 0);
  const totalPerPerson = [...outbound, ...ret].reduce((acc, s) => acc + s.priceVndPerPerson, 0);
  return {
    ...leg,
    outbound,
    return: ret,
    outboundMinutes: sumMin(outbound),
    returnMinutes: sumMin(ret),
    totalVnd: totalPerPerson * leg.travelers,
    ...(missingPriceSegments.length > 0 ? { missingPriceSegments } : { missingPriceSegments: undefined }),
  };
}

/** PARITY BR-5: concise per-segment breakdown for the cost table's "Chặng tiếp cận (đi và về)" basis (<= 120 chars). */
export function formatAccessLegCostBasis(leg: AccessLegPart): string {
  const fmtVnd = (amount: number) => `${amount.toLocaleString("vi-VN")}đ`;
  const segLabel = (s: AccessLegPart["outbound"][number]) => {
    const carrierShort = s.trainCode
      ? ` ${s.trainCode}`
      : s.operatorName
        ? ` (${stripCoachPrefix(s.operatorName)})`
        : "";
    return `${SHORT_MODE_LABELS[s.mode]}${carrierShort} ${s.priceVndPerPerson > 0 && s.priceSource !== "MISSING" ? fmtVnd(s.priceVndPerPerson) : "chưa có giá"}`;
  };
  const summarizeDir = (segments: AccessLegPart["outbound"]) =>
    segments.map(segLabel).join(" + ");
  const outSum = summarizeDir(leg.outbound);
  const retSum = summarizeDir(leg.return);
  const symmetric =
    leg.outbound.length === leg.return.length
    && leg.outbound.every((seg, i) => {
      const other = leg.return[leg.return.length - 1 - i];
      return other && other.mode === seg.mode && other.priceVndPerPerson === seg.priceVndPerPerson;
    });
  const base = symmetric
    ? `${outSum} × 2 chiều × ${leg.travelers} người`
    : `Đi: ${outSum}; Về: ${retSum} × ${leg.travelers} người`;
  if (base.length <= 120) return base;
  const compact = `${outSum} (đi & về) × ${leg.travelers} người`;
  return compact.length <= 120 ? compact : `${compact.slice(0, 119)}…`;
}

/** PARITY BR-1 & BR-2: true when `leg` matches the conversation's current access leg. */
export function isCurrentAccessLeg(
  leg: AccessLegPart,
  current: AccessLegPart | null | undefined,
): boolean {
  if (!current) return true;
  if (leg.id && current.id) return leg.id === current.id;
  return leg === current || JSON.stringify(leg) === JSON.stringify(current);
}

/** PARITY BR-3: ensures unsaved pinned items / save payload always carry the current access leg (never a stale version or duplicate). */
export function reconcileAccessPins<T extends { kind: string }>(
  pinned: readonly T[],
  currentAccessLeg: AccessLegPart | null | undefined,
): (Exclude<T, { kind: "ACCESS" }> | { kind: "ACCESS"; leg: AccessLegPart })[] {
  const withoutAccess = pinned.filter(
    (item): item is Exclude<T, { kind: "ACCESS" }> => item.kind !== "ACCESS",
  );
  if (!currentAccessLeg) return withoutAccess;
  return [{ kind: "ACCESS" as const, leg: currentAccessLeg }, ...withoutAccess];
}

export const isHubOrigin = (label: string | undefined) => TRIP_HUBS.some(hub => hub.name === label);

/**
 * Bug 4: single source of truth for showing "Ngày đi / Ngày về" tabs on both `/assistant` and `/trips/[id]`.
 * Shown ONLY when:
 *   (a) a current access leg exists, OR
 *   (b) origin is a fixed hub (`isHubOrigin`) AND `homeCity` is a different city from that hub.
 * A concrete local origin inside the traveler's home city (e.g. "Cầu Giấy" when homeCity is "Hà Nội") has NO travel days.
 */
export function resolveTravelDaysContext(input: {
  accessLeg?: AccessLegPart | null;
  homeCity?: string | null;
  originLabel?: string | null;
}): { homeCity: string; hubName: string } | null {
  if (input.accessLeg) {
    return { homeCity: input.accessLeg.homeCity, hubName: input.accessLeg.hubName };
  }
  const homeCity = input.homeCity?.trim();
  const originLabel = input.originLabel?.trim();
  if (!homeCity || !originLabel) return null;
  if (!isHubOrigin(originLabel)) return null;
  if (sameAccessPlace(homeCity, originLabel)) return null;
  return { homeCity, hubName: originLabel };
}

/** S5: True when the traveler's origin or home city is already inside Hà Nội (same city as hub:HA_NOI). */
export function isHaNoiOriginOrHome(
  originLabel?: string | null,
  homeCity?: string | null,
): boolean {
  return (
    (Boolean(originLabel) && sameAccessPlace(originLabel!, "Hà Nội"))
    || (Boolean(homeCity) && sameAccessPlace(homeCity!, "Hà Nội"))
  );
}

/** Returns true when driving from the current origin eats too much of Day 1 and a closer hub should be offered. */
export function shouldSuggestHub(result: PlannerResult): boolean {
  const originLabel = result.requirement.journey?.origin?.label;
  if (isHubOrigin(originLabel)) return false;
  // S5: Travelers already departing from inside Hà Nội (e.g. "Quận Cầu Giấy, Hà Nội") or TP Hà Giang
  // are already at a hub city — never suggest hub-access options like train/flight to Hà Nội.
  if (originLabel && (sameAccessPlace(originLabel, "Hà Nội") || sameAccessPlace(originLabel, "TP Hà Giang"))) {
    return false;
  }
  const outbound = result.journeyPlan?.legs.find(leg => leg.kind === "OUTBOUND");
  const outboundMinutes = (outbound?.route.durationSeconds ?? 0) / 60;
  const outboundKm = (outbound?.route.distanceMeters ?? 0) / 1000;
  if (result.reasonCodes.includes("OVERNIGHT_DRIVING_UNSUPPORTED") || outboundMinutes > LONG_OUTBOUND_MINUTES) {
    return true;
  }
  if (result.requirement.durationDays <= SHORT_TRIP_MAX_DAYS) {
    const day1 = result.days[0];
    const day1TravelOnly = day1?.journeyDayKind === "OUTBOUND_ONLY" || (day1?.stops.length === 0 && outbound !== undefined);
    if (day1TravelOnly || outboundMinutes >= SHORT_TRIP_LONG_OUTBOUND_MINUTES || outboundKm >= SHORT_TRIP_LONG_OUTBOUND_KM) {
      return true;
    }
  }
  return false;
}

/** D11 & D12: standard airport check-in lead time and airport ↔ bus station reference transit times. */
export const AIRPORT_CHECKIN_BUFFER_MINUTES = 120;
export const AIRPORT_TRANSFER_REFERENCES = {
  NOI_BAI_MY_DINH_MINUTES: 60,
} as const;

export type AccessScheduleStep =
  | {
      kind: "CHECKIN";
      clockLabel: string | null;
      text: string;
    }
  | {
      kind: "SEGMENT";
      segmentIndex: number;
      segment: AccessLegPart["outbound"][number];
      clockLabel: string | null;
      durationMinutes: number;
    }
  | {
      kind: "LAYOVER";
      clockLabel: string | null;
      gapMinutes: number | null;
      transferMinutes: number | null;
      transferLabel: string | null;
      tightWarning: string | null;
    };

export type AccessDirectionSchedule = {
  steps: AccessScheduleStep[];
  travelMinutes: number;
  totalSpanMinutes: number | null;
  hasMissingDuration: boolean;
  startsWithFlight: boolean;
  warnings: string[];
  /** First departure and last arrival clocks (e.g. "03:30", "04:10 (+1 ngày)"); null when not timed. */
  startClockLabel: string | null;
  endClockLabel: string | null;
  endsNextDay: boolean;
};

export function formatDurationVi(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hours === 0) return `${mins} phút`;
  return mins > 0 ? `${hours} giờ ${mins} phút` : `${hours} giờ`;
}

function parseClockHhMm(value?: string): number | null {
  if (!value) return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function formatClockOffsetVi(minute: number): string {
  const dayOffset = Math.floor(minute / 1440);
  const withinDay = ((minute % 1440) + 1440) % 1440;
  const hh = String(Math.floor(withinDay / 60)).padStart(2, "0");
  const mm = String(withinDay % 60).padStart(2, "0");
  return dayOffset > 0 ? `${hh}:${mm} (+${dayOffset} ngày)` : `${hh}:${mm}`;
}

function isNoiBaiEndpoint(label: string): boolean {
  const lower = label.toLowerCase();
  return lower.includes("nội bài") || lower.includes("noi bai") || /\bhan\b/i.test(label);
}

function isHaNoiBusEndpoint(label: string): boolean {
  const lower = label.toLowerCase();
  return lower.includes("mỹ đình") || lower.includes("my dinh") || lower.includes("hà nội") || lower.includes("ha noi");
}

function resolveInterModalTransfer(
  prev: AccessLegPart["outbound"][number],
  next: AccessLegPart["outbound"][number],
): { minutes: number; label: string } | null {
  const isFlightToBus = prev.mode === "FLIGHT" && next.mode !== "FLIGHT";
  const isBusToFlight = prev.mode !== "FLIGHT" && next.mode === "FLIGHT";
  if (!isFlightToBus && !isBusToFlight) return null;
  if (
    (isFlightToBus && isNoiBaiEndpoint(prev.to) && isHaNoiBusEndpoint(next.from)) ||
    (isBusToFlight && isHaNoiBusEndpoint(prev.to) && isNoiBaiEndpoint(next.from))
  ) {
    return {
      minutes: AIRPORT_TRANSFER_REFERENCES.NOI_BAI_MY_DINH_MINUTES,
      label: isFlightToBus ? "Trung chuyển Nội Bài → Mỹ Đình" : "Trung chuyển Mỹ Đình → Nội Bài",
    };
  }
  return null;
}

/**
 * Builds an ordered, clock-aligned timeline for one access-leg direction (`outbound` or `return`),
 * preserving midnight wraps (+1 ngày), Nội Bài ↔ Mỹ Đình reference transfer (~60m), and 2h pre-flight check-in.
 */
export function buildAccessDirectionSchedule(
  segments: AccessLegPart["outbound"],
  direction: "outbound" | "return",
): AccessDirectionSchedule {
  const steps: AccessScheduleStep[] = [];
  const warnings: string[] = [];
  const hasMissingDuration = segments.some(s => s.durationMinutes <= 0);
  const travelMinutes = segments.reduce((sum, s) => sum + Math.max(0, s.durationMinutes), 0);
  const startsWithFlight = segments[0]?.mode === "FLIGHT";

  let prevEndMinute: number | null = null;
  let firstStartMinute: number | null = null;
  let lastEndMinute: number | null = null;
  let allTimedAndSized = segments.length > 0;

  for (let index = 0; index < segments.length; index++) {
    const segment = segments[index]!;
    const rawStart = parseClockHhMm(segment.departTime);
    let startMinute = rawStart;
    if (startMinute !== null && prevEndMinute !== null && startMinute < prevEndMinute) {
      const daysToAdd = Math.ceil((prevEndMinute - startMinute) / 1440);
      startMinute += daysToAdd * 1440;
    }
    const endMinute = startMinute !== null && segment.durationMinutes > 0
      ? startMinute + segment.durationMinutes
      : null;

    if (index === 0) {
      firstStartMinute = startMinute;
      if (segment.mode === "FLIGHT") {
        const checkinAt = startMinute !== null ? startMinute - AIRPORT_CHECKIN_BUFFER_MINUTES : null;
        steps.push({
          kind: "CHECKIN",
          clockLabel: checkinAt !== null && checkinAt >= 0 ? `Từ ${formatClockOffsetVi(checkinAt)}` : null,
          text: "Có mặt sân bay trước 2 giờ để làm thủ tục",
        });
      }
    } else {
      const prev = segments[index - 1]!;
      const transfer = resolveInterModalTransfer(prev, segment);
      const needsPreFlightCheckin = segment.mode === "FLIGHT";
      const gapMinutes = prevEndMinute !== null && startMinute !== null ? startMinute - prevEndMinute : null;
      const requiredMinutes = (transfer?.minutes ?? 0) + (needsPreFlightCheckin ? AIRPORT_CHECKIN_BUFFER_MINUTES : 0);

      let tightWarning: string | null = null;
      if (gapMinutes !== null && requiredMinutes > 0 && gapMinutes < requiredMinutes) {
        const prefix = direction === "outbound" ? "Chặng đi" : "Chặng về";
        const detail = needsPreFlightCheckin
          ? `${transfer ? `cần ~${transfer.minutes} phút ${transfer.label.toLowerCase()} + ` : ""}2 giờ có mặt sân bay trước giờ bay`
          : `cần ~${transfer!.minutes} phút ${transfer!.label.toLowerCase()}`;
        tightWarning = `${prefix}: thời gian nối chuyến (${formatDurationVi(gapMinutes)}) khá sát (${detail}).`;
        warnings.push(tightWarning);
      }

      if (gapMinutes !== null || transfer !== null || tightWarning !== null) {
        let transferLabel: string | null = null;
        if (transfer && gapMinutes !== null) {
          const spare = gapMinutes - requiredMinutes;
          transferLabel = spare >= 0
            ? `${transfer.label} (~${transfer.minutes} phút tham khảo)${spare > 0 ? `, còn ${formatDurationVi(spare)} chờ` : ""}`
            : `${transfer.label} (~${transfer.minutes} phút tham khảo)`;
        } else if (transfer) {
          transferLabel = `${transfer.label} (~${transfer.minutes} phút tham khảo)`;
        } else if (gapMinutes !== null) {
          transferLabel = gapMinutes > 0 ? `Chờ nối chuyến ${formatDurationVi(gapMinutes)}` : "Nối chuyến ngay";
        }
        steps.push({
          kind: "LAYOVER",
          clockLabel:
            prevEndMinute !== null && startMinute !== null
              ? `${formatClockOffsetVi(prevEndMinute)} → ${formatClockOffsetVi(startMinute)}`
              : null,
          gapMinutes,
          transferMinutes: transfer?.minutes ?? null,
          transferLabel,
          tightWarning,
        });
      }

      if (needsPreFlightCheckin) {
        const checkinAt = startMinute !== null ? startMinute - AIRPORT_CHECKIN_BUFFER_MINUTES : null;
        steps.push({
          kind: "CHECKIN",
          clockLabel: checkinAt !== null ? `Trước ${formatClockOffsetVi(checkinAt)}` : null,
          text: "Có mặt sân bay trước 2 giờ",
        });
      }
    }

    if (startMinute === null || endMinute === null) {
      allTimedAndSized = false;
    }
    steps.push({
      kind: "SEGMENT",
      segmentIndex: index,
      segment,
      clockLabel:
        startMinute !== null && endMinute !== null
          ? `${formatClockOffsetVi(startMinute)} → ${formatClockOffsetVi(endMinute)}`
          : startMinute !== null
            ? `Từ ${formatClockOffsetVi(startMinute)}`
            : null,
      durationMinutes: segment.durationMinutes,
    });

    if (endMinute !== null) {
      prevEndMinute = endMinute;
      lastEndMinute = endMinute;
    } else {
      prevEndMinute = null;
    }
  }

  const totalSpanMinutes =
    allTimedAndSized && firstStartMinute !== null && lastEndMinute !== null
      ? lastEndMinute - firstStartMinute
      : null;

  return {
    steps,
    travelMinutes,
    totalSpanMinutes,
    hasMissingDuration,
    startsWithFlight,
    warnings,
    startClockLabel: firstStartMinute !== null ? formatClockOffsetVi(firstStartMinute) : null,
    // prevEndMinute is the last segment's end only when that segment was fully timed.
    endClockLabel: prevEndMinute !== null ? formatClockOffsetVi(prevEndMinute) : null,
    endsNextDay: prevEndMinute !== null && prevEndMinute >= 1440,
  };
}

/** D11: returns non-blocking transfer & airport check-in warnings across both access-leg directions. */
export function collectAccessLegWarnings(
  leg: AccessLegPart | null | undefined,
  options?: { lastSightseeingEndMinute?: number | null; returnDepartsSameDay?: boolean },
): string[] {
  if (!leg) return [];
  const outbound = buildAccessDirectionSchedule(leg.outbound, "outbound");
  const returning = buildAccessDirectionSchedule(leg.return, "return");
  const warnings = [...outbound.warnings, ...returning.warnings];
  const lastEnd = options?.lastSightseeingEndMinute;
  const firstReturn = leg.return[0];
  if (lastEnd != null && firstReturn?.departTime) {
    const retDep = parseClockHhMm(firstReturn.departTime);
    const sameEveningDeparture =
      options?.returnDepartsSameDay === true || (options?.returnDepartsSameDay !== false && retDep !== null && retDep >= 15 * 60);
    if (sameEveningDeparture && retDep !== null && retDep < lastEnd) {
      warnings.push(
        `Chặng về khởi hành (${firstReturn.departTime}) trước khi lượt tham quan cuối kết thúc (${formatClockOffsetVi(lastEnd)}).`,
      );
    }
  }
  return warnings;
}
