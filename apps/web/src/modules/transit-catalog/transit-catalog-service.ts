import { CRAWLED_TRANSIT_CATALOG } from "./crawled-transit-catalog.generated";
import type {
  CrawledCoachCorridor,
  CrawledRailCorridor,
  CrawledRailStation,
  CrawledTransitCatalog,
  TargetProvinceId,
} from "./transit-catalog-contract";
import type { CatalogStalenessInfo } from "../crawler/crawler-contract";
import {
  TRANSIT_PROVINCE_METADATA,
  type TransitPickupHub,
  type TransitProvinceMetadata,
  type TransitRailStationMeta,
} from "./transit-province-metadata";

/**
 * Pure deterministic transit-catalog lookup service (client & server safe, zero external APIs).
 * Resolves any province name, crawled district (103 districts across 6 demo localities),
 * frequent demo landmark, or `(latitude, longitude)` into:
 *   - target locality & nearest coach pickup hub / bus station
 *   - crawled direct coach corridor to TP Hà Giang (or Hà Nội hub fallback)
 *   - nearest railway station & crawled Thống Nhất rail corridor to Ga Hà Nội
 */

export function foldTransitText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .replace(/đ/gu, "d")
    .replace(/Đ/gu, "D")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function haversineKm(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h =
    sinLat * sinLat
    + Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * sinLon * sinLon;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function hasWholePhrase(haystack: string, phrase: string): boolean {
  if (!haystack || !phrase) return false;
  return ` ${haystack} `.includes(` ${phrase} `);
}

const META_BY_ID = new Map<TargetProvinceId, TransitProvinceMetadata>(
  TRANSIT_PROVINCE_METADATA.map(item => [item.provinceId, item]),
);

const CRAWLED_PROVINCE_BY_ID = new Map(
  CRAWLED_TRANSIT_CATALOG.provinces.map(item => [item.provinceId, item]),
);

const COACH_BY_PROVINCE = new Map<TargetProvinceId, CrawledCoachCorridor>(
  CRAWLED_TRANSIT_CATALOG.coachCorridors.map(item => [item.provinceId, item]),
);

const RAIL_BY_PROVINCE = new Map<TargetProvinceId, CrawledRailCorridor>(
  CRAWLED_TRANSIT_CATALOG.railCorridors.map(item => [item.provinceId, item]),
);

const EXPLICIT_PROVINCE_TOKENS: readonly { provinceId: TargetProvinceId; tokens: readonly string[] }[] = [
  { provinceId: "ha-noi", tokens: ["ha noi", "hanoi", "thu do ha noi"] },
  { provinceId: "hai-phong", tokens: ["hai phong", "haiphong"] },
  { provinceId: "thai-binh", tokens: ["thai binh"] },
  { provinceId: "nghe-an", tokens: ["nghe an"] },
  { provinceId: "da-nang", tokens: ["da nang", "danang"] },
  { provinceId: "ho-chi-minh", tokens: ["ho chi minh", "tp ho chi minh", "tphcm", "hcm", "sai gon", "saigon"] },
];

export type ResolvedTransitProvince = {
  provinceId: TargetProvinceId;
  provinceName: string;
  meta: TransitProvinceMetadata;
  matchedDistrict: string | null;
  matchMethod: "PROVINCE_NAME" | "DISTRICT" | "ALIAS" | "COORDINATES";
};

function findMatchedDistrict(provinceId: TargetProvinceId, foldedLabel: string): string | null {
  if (!foldedLabel) return null;
  const crawled = CRAWLED_PROVINCE_BY_ID.get(provinceId);
  if (!crawled) return null;
  // Prefer longest district name match (e.g. "Bắc Từ Liêm" before shorter fragments)
  const ordered = [...crawled.districts].sort((a, b) => b.foldedName.length - a.foldedName.length);
  for (const district of ordered) {
    if (district.foldedName.length < 3) continue;
    if (hasWholePhrase(foldedLabel, district.foldedName)) {
      return district.name;
    }
  }
  return null;
}

function resolveProvinceByCoordinates(
  coords: { latitude: number; longitude: number },
): TransitProvinceMetadata | null {
  if (!Number.isFinite(coords.latitude) || !Number.isFinite(coords.longitude)) return null;
  let best: TransitProvinceMetadata | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const meta of TRANSIT_PROVINCE_METADATA) {
    const km = haversineKm(coords, meta.center);
    if (km <= meta.radiusKm && km < bestDist) {
      best = meta;
      bestDist = km;
    }
  }
  return best;
}

/**
 * Resolves an origin (`label` and/or `latitude/longitude`) to one of the 6 demo localities.
 * Handles full province names, any of the 103 crawled Wikipedia districts, frequent demo landmarks,
 * and coordinate disambiguation (e.g., "Hoàng Mai" in Hà Nội vs TX Hoàng Mai in Nghệ An).
 */
export function resolveTransitProvince(input: {
  label?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}): ResolvedTransitProvince | null {
  const folded = input.label ? foldTransitText(input.label) : "";
  const coords =
    typeof input.latitude === "number" && typeof input.longitude === "number"
      ? { latitude: input.latitude, longitude: input.longitude }
      : null;

  // 1. Explicit province name inside label (highest confidence, avoids district ambiguity like "Đường Hải Phòng, Đà Nẵng")
  if (folded) {
    // Check right-most explicit province token first (Vietnamese addresses end with province: "791 Hải Phòng, Thanh Khê, Đà Nẵng")
    let bestExplicit: { provinceId: TargetProvinceId; pos: number } | null = null;
    for (const entry of EXPLICIT_PROVINCE_TOKENS) {
      for (const token of entry.tokens) {
        const padded = ` ${folded} `;
        const pos = padded.lastIndexOf(` ${token} `);
        if (pos >= 0 && (!bestExplicit || pos > bestExplicit.pos)) {
          bestExplicit = { provinceId: entry.provinceId, pos };
        }
      }
    }
    if (bestExplicit) {
      const meta = META_BY_ID.get(bestExplicit.provinceId)!;
      return {
        provinceId: meta.provinceId,
        provinceName: meta.provinceName,
        meta,
        matchedDistrict: findMatchedDistrict(meta.provinceId, folded),
        matchMethod: "PROVINCE_NAME",
      };
    }

    // 2. Crawled Wikipedia district match (103 districts); disambiguate ties via coordinates when provided
    const districtCandidates: { meta: TransitProvinceMetadata; districtName: string; len: number }[] = [];
    for (const prov of CRAWLED_TRANSIT_CATALOG.provinces) {
      const dist = findMatchedDistrict(prov.provinceId, folded);
      if (dist) {
        districtCandidates.push({
          meta: META_BY_ID.get(prov.provinceId)!,
          districtName: dist,
          len: foldTransitText(dist).length,
        });
      }
    }
    if (districtCandidates.length === 1) {
      const chosen = districtCandidates[0]!;
      return {
        provinceId: chosen.meta.provinceId,
        provinceName: chosen.meta.provinceName,
        meta: chosen.meta,
        matchedDistrict: chosen.districtName,
        matchMethod: "DISTRICT",
      };
    }
    if (districtCandidates.length > 1) {
      if (coords) {
        districtCandidates.sort((a, b) => haversineKm(coords, a.meta.center) - haversineKm(coords, b.meta.center));
      } else {
        districtCandidates.sort((a, b) => b.len - a.len);
      }
      const chosen = districtCandidates[0]!;
      return {
        provinceId: chosen.meta.provinceId,
        provinceName: chosen.meta.provinceName,
        meta: chosen.meta,
        matchedDistrict: chosen.districtName,
        matchMethod: "DISTRICT",
      };
    }

    // 3. Frequent demo landmark / bus station / airport alias match
    for (const meta of TRANSIT_PROVINCE_METADATA) {
      for (const alias of meta.aliases) {
        if (hasWholePhrase(folded, alias)) {
          return {
            provinceId: meta.provinceId,
            provinceName: meta.provinceName,
            meta,
            matchedDistrict: findMatchedDistrict(meta.provinceId, folded),
            matchMethod: "ALIAS",
          };
        }
      }
    }
  }

  // 4. Coordinate radius fallback
  if (coords) {
    const byCoords = resolveProvinceByCoordinates(coords);
    if (byCoords) {
      return {
        provinceId: byCoords.provinceId,
        provinceName: byCoords.provinceName,
        meta: byCoords,
        matchedDistrict: findMatchedDistrict(byCoords.provinceId, folded),
        matchMethod: "COORDINATES",
      };
    }
  }

  return null;
}

export type NearestPickupHubResult = {
  provinceId: TargetProvinceId;
  provinceName: string;
  hub: TransitPickupHub;
  distanceKm: number | null;
};

/** Finds the nearest coach pickup hub / bus station inside the resolved locality. */
export function findNearestPickupHub(input: {
  provinceId?: TargetProvinceId;
  label?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}): NearestPickupHubResult | null {
  const resolved = input.provinceId
    ? { provinceId: input.provinceId, provinceName: META_BY_ID.get(input.provinceId)!.provinceName, meta: META_BY_ID.get(input.provinceId)! }
    : resolveTransitProvince(input);
  if (!resolved || resolved.meta.pickupHubs.length === 0) return null;

  const hubs = resolved.meta.pickupHubs;
  const coords =
    typeof input.latitude === "number" && typeof input.longitude === "number"
      ? { latitude: input.latitude, longitude: input.longitude }
      : null;

  if (coords) {
    let bestHub = hubs[0]!;
    let bestKm = haversineKm(coords, bestHub);
    for (let i = 1; i < hubs.length; i += 1) {
      const candidate = hubs[i]!;
      const km = haversineKm(coords, candidate);
      if (km < bestKm) {
        bestHub = candidate;
        bestKm = km;
      }
    }
    return {
      provinceId: resolved.provinceId,
      provinceName: resolved.provinceName,
      hub: bestHub,
      distanceKm: Math.round(bestKm * 10) / 10,
    };
  }

  const folded = input.label ? foldTransitText(input.label) : "";
  if (folded) {
    for (const hub of hubs) {
      if (hub.servesAliases.some(alias => hasWholePhrase(folded, alias))) {
        return {
          provinceId: resolved.provinceId,
          provinceName: resolved.provinceName,
          hub,
          distanceKm: null,
        };
      }
    }
  }

  return {
    provinceId: resolved.provinceId,
    provinceName: resolved.provinceName,
    hub: hubs[0]!,
    distanceKm: null,
  };
}

export type NearestRailStationResult = {
  provinceId: TargetProvinceId;
  provinceName: string;
  station: TransitRailStationMeta;
  distanceToStationKm: number | null;
  wikiStation: CrawledRailStation | null;
  corridorToHaNoi: CrawledRailCorridor | null;
};

/** Resolves the nearest major passenger railway station and its crawled corridor to Ga Hà Nội. */
export function findNearestRailStation(input: {
  label?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}): NearestRailStationResult | null {
  const resolved = resolveTransitProvince(input);
  if (!resolved || !resolved.meta.railStation) return null;

  const station = resolved.meta.railStation;
  const coords =
    typeof input.latitude === "number" && typeof input.longitude === "number"
      ? { latitude: input.latitude, longitude: input.longitude }
      : null;
  const distanceToStationKm = coords
    ? Math.round(haversineKm(coords, station) * 10) / 10
    : null;
  const foldedStation = foldTransitText(station.stationName);
  const wikiStation =
    CRAWLED_TRANSIT_CATALOG.railStations.find(s => foldTransitText(s.name) === foldedStation) ?? null;

  return {
    provinceId: resolved.provinceId,
    provinceName: resolved.provinceName,
    station,
    distanceToStationKm,
    wikiStation,
    corridorToHaNoi: RAIL_BY_PROVINCE.get(resolved.provinceId) ?? null,
  };
}

export function lookupCrawledCoachCorridor(input: {
  provinceId?: TargetProvinceId;
  label?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}): CrawledCoachCorridor | null {
  const provinceId = input.provinceId ?? resolveTransitProvince(input)?.provinceId;
  if (!provinceId) return null;
  return COACH_BY_PROVINCE.get(provinceId) ?? null;
}

export function lookupCrawledRailCorridor(input: {
  provinceId?: TargetProvinceId;
  label?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}): CrawledRailCorridor | null {
  const provinceId = input.provinceId ?? resolveTransitProvince(input)?.provinceId;
  if (!provinceId) return null;
  return RAIL_BY_PROVINCE.get(provinceId) ?? null;
}

export function listCrawledDistrictsForProvince(provinceId: TargetProvinceId): readonly string[] {
  return CRAWLED_PROVINCE_BY_ID.get(provinceId)?.districts.map(d => d.name) ?? [];
}

function formatVndCompact(vnd: number): string {
  return `${Math.round(vnd).toLocaleString("vi-VN")}đ`;
}

function formatVndRange(minVnd: number | null, maxVnd: number | null): string | null {
  if (minVnd == null || maxVnd == null) return null;
  return minVnd === maxVnd
    ? `~${formatVndCompact(minVnd)}/lượt`
    : `${formatVndCompact(minVnd)}–${formatVndCompact(maxVnd)}/lượt`;
}

function hostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./u, "");
  } catch {
    return url;
  }
}

function formatIsoDateVi(iso: string): string {
  if (iso.length < 10) return iso;
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

export type TransitReferenceOperatorItem = {
  name: string;
  hotline: string | null;
  telHref: string | null;
  clocks: string | null;
  preferredClock: string | null;
  vehicleType: string | null;
  minVnd: number | null;
  maxVnd: number | null;
  fareRange: string | null;
  pickupSummary: string | null;
};

export type TransitReferenceTrainItem = {
  code: string;
  departTime: string;
  arriveTime: string | null;
  durationMinutes: number | null;
  durationText: string | null;
};

export type TransitReferenceCardData = {
  provinceName: string;
  matchedDistrict: string | null;
  pickupHubLine: string | null;
  coachLine: {
    corridorLabel: string;
    distanceKm: number | null;
    fareRange: string | null;
    durationText: string | null;
    clocks: string | null;
    operators: string | null;
    operatorItems: TransitReferenceOperatorItem[];
    sourceLabel: string;
    sourceUrl: string;
    crawledDate: string;
  } | null;
  railLine: {
    corridorLabel: string;
    railDistanceKm: number;
    durationText: string;
    minVnd: number;
    maxVnd: number;
    fareRange: string;
    trains: string;
    trainItems: TransitReferenceTrainItem[];
    sourceLabel: string;
    sourceUrl: string;
    crawledDate: string;
  } | null;
};

/**
 * Packages compact crawled reference details (nearest pickup hub, operator/train hints, fare range,
 * source link & crawl date) for display inside `TripsageAccessLegCard` and Suggested Trips.
 */
export function buildTransitReferenceDisplay(input: {
  homeCity?: string | null;
  homeCoords?: { latitude: number; longitude: number } | null;
  segments: readonly { mode: string; from: string; to: string }[];
  direction?: "outbound" | "return";
}): TransitReferenceCardData | null {
  const hasTrain = input.segments.some(s => s.mode === "TRAIN");
  const busSeg = input.segments.find(s => s.mode === "SLEEPER_BUS" || s.mode === "SHUTTLE");
  const resolvedHome = resolveTransitProvince({
    label: input.homeCity,
    latitude: input.homeCoords?.latitude,
    longitude: input.homeCoords?.longitude,
  });

  // Resolve bus origin province (for multi-modal trips like TP.HCM -> Hà Nội -> Hà Giang, bus corridor is Hà Nội -> Hà Giang)
  const busEndpointLabel =
    busSeg
      ? (foldTransitText(busSeg.from).includes("ha giang") ? busSeg.to : busSeg.from)
      : input.homeCity;
  const resolvedBusProvince = resolveTransitProvince({ label: busEndpointLabel }) ?? resolvedHome;

  const coachCorridor = resolvedBusProvince ? COACH_BY_PROVINCE.get(resolvedBusProvince.provinceId) ?? null : null;
  const railCorridor =
    hasTrain && resolvedHome ? RAIL_BY_PROVINCE.get(resolvedHome.provinceId) ?? null : null;

  if (!coachCorridor && !railCorridor) return null;

  // Pickup hub applies to the traveler's home locality when taking a direct coach, or Hà Nội when connecting via hub
  let pickupHubLine: string | null = null;
  if (busSeg && resolvedBusProvince) {
    const sameAsHome = resolvedHome?.provinceId === resolvedBusProvince.provinceId;
    const hubMatch = findNearestPickupHub({
      provinceId: resolvedBusProvince.provinceId,
      label: sameAsHome ? input.homeCity : busEndpointLabel,
      latitude: sameAsHome ? input.homeCoords?.latitude : undefined,
      longitude: sameAsHome ? input.homeCoords?.longitude : undefined,
    });
    if (hubMatch) {
      const distText =
        hubMatch.distanceKm != null && hubMatch.distanceKm >= 1
          ? ` (cách ~${Math.round(hubMatch.distanceKm)} km)`
          : "";
      pickupHubLine = `${hubMatch.hub.shortLabel}${distText}`;
    }
  }

  let coachLine: TransitReferenceCardData["coachLine"] = null;
  if (busSeg && coachCorridor) {
    const isReturn = input.direction === "return";
    const clocks =
      isReturn && coachCorridor.departureClocksReturn.length > 0
        ? coachCorridor.departureClocksReturn
        : coachCorridor.departureClocksOutbound;
    const primarySource = coachCorridor.sources[0]!;
    const durationText =
      coachCorridor.typicalDurationMinutes != null
        ? `~${Math.floor(coachCorridor.typicalDurationMinutes / 60)}g${
            coachCorridor.typicalDurationMinutes % 60 > 0
              ? `${String(coachCorridor.typicalDurationMinutes % 60).padStart(2, "0")}p`
              : ""
          }`
        : null;
    const pickOvernightOrFirst = (list: readonly string[]): string | null => {
      if (list.length === 0) return null;
      const evening = list.find(c => {
        const m = /^(\d{2}):(\d{2})$/.exec(c);
        if (!m) return false;
        const mins = Number(m[1]) * 60 + Number(m[2]);
        return mins >= 19 * 60 + 30 && mins <= 23 * 60;
      });
      return evening ?? list[0] ?? null;
    };
    const operatorItems: TransitReferenceOperatorItem[] = coachCorridor.operators.slice(0, 12).map(op => {
      const opClocks = isReturn && op.returnClocks.length > 0 ? op.returnClocks : op.outboundClocks;
      const digits = op.hotline ? op.hotline.replace(/\D/gu, "") : "";
      return {
        name: op.name,
        hotline: op.hotline,
        telHref: digits.length >= 8 ? `tel:${digits}` : null,
        clocks: opClocks.length > 0 ? opClocks.slice(0, 6).join(", ") : null,
        preferredClock: pickOvernightOrFirst(opClocks),
        vehicleType: op.vehicleTypes.length > 0 ? op.vehicleTypes.slice(0, 2).join(" / ") : null,
        minVnd: op.minVnd ?? op.maxVnd ?? coachCorridor.minVnd ?? null,
        maxVnd: op.maxVnd ?? op.minVnd ?? coachCorridor.maxVnd ?? null,
        fareRange: formatVndRange(op.minVnd, op.maxVnd),
        pickupSummary: op.pickupSummary,
      };
    });
    coachLine = {
      corridorLabel: `${coachCorridor.provinceName} ⇄ ${coachCorridor.toHub}`,
      distanceKm: coachCorridor.distanceKm,
      fareRange: formatVndRange(coachCorridor.minVnd, coachCorridor.maxVnd),
      durationText,
      clocks: clocks.length > 0 ? clocks.slice(0, 5).join(", ") : null,
      operators:
        coachCorridor.operators.length > 0
          ? coachCorridor.operators
              .slice(0, 4)
              .map(op => op.name.replace(/^Nhà xe\s+/iu, ""))
              .join(", ")
          : null,
      operatorItems,
      sourceLabel: hostLabel(primarySource.url),
      sourceUrl: primarySource.url,
      crawledDate: formatIsoDateVi(coachCorridor.crawledAt),
    };
  }

  let railLine: TransitReferenceCardData["railLine"] = null;
  if (railCorridor) {
    const primarySource = railCorridor.sources[0]!;
    const fmtDur = (m: number) => `${Math.floor(m / 60)}g${String(m % 60).padStart(2, "0")}p`;
    railLine = {
      corridorLabel: `${railCorridor.stationName} ⇄ ${railCorridor.toStation}`,
      railDistanceKm: railCorridor.railDistanceKm,
      durationText: `${fmtDur(railCorridor.minDurationMinutes)}–${fmtDur(railCorridor.maxDurationMinutes)}`,
      minVnd: railCorridor.minVnd,
      maxVnd: railCorridor.maxVnd,
      fareRange: `${formatVndCompact(railCorridor.minVnd)}–${formatVndCompact(railCorridor.maxVnd)}/lượt`,
      trains: railCorridor.trainCodes.slice(0, 6).join(", "),
      trainItems: railCorridor.trains.slice(0, 6).map(t => ({
        code: t.code,
        departTime: t.departTime,
        arriveTime: t.arriveTime,
        durationMinutes: t.durationMinutes,
        durationText: t.durationMinutes != null ? fmtDur(t.durationMinutes) : null,
      })),
      sourceLabel: hostLabel(primarySource.url),
      sourceUrl: primarySource.url,
      crawledDate: formatIsoDateVi(railCorridor.crawledAt),
    };
  }

  return {
    provinceName: resolvedHome?.provinceName ?? resolvedBusProvince!.provinceName,
    matchedDistrict: resolvedHome?.matchedDistrict ?? null,
    pickupHubLine,
    coachLine,
    railLine,
  };
}

/**
 * Concise Markdown reference table of crawled 6-locality coach & rail corridors for the AI Assistant prompt.
 * Clearly marked as reference-only (never replaces live ticket booking or Constraint Validator checks).
 */
export function formatCrawledTransitCatalogForPrompt(
  catalog: CrawledTransitCatalog = CRAWLED_TRANSIT_CATALOG,
  staleness?: CatalogStalenessInfo,
): string {
  const dateLabel = formatIsoDateVi(staleness?.crawledAt ?? catalog.generatedAt);
  const staleNote = staleness?.isStale
    ? " — dữ liệu đã cũ quá 30 ngày, khuyên khách kiểm tra trực tiếp qua link đặt vé"
    : "";
  const lines: string[] = [
    `## Tham khảo xe khách & tàu hỏa (dữ liệu crawler nội bộ cập nhật ${dateLabel}${staleNote} — chỉ để tham khảo, khách cần kiểm tra giá/giờ thực tế khi đặt vé)`,
    "",
    "### Xe khách chạy thẳng lên TP Hà Giang",
    "| Tuyến | Quãng đường & thời gian | Giá đơn tham khảo | Giờ chiều đi | Giờ chiều về (từ HG) | Nhà xe & SĐT tiêu biểu | Điểm đón chính |",
    "|---|---|---|---|---|---|---|",
  ];

  for (const c of catalog.coachCorridors) {
    const meta = META_BY_ID.get(c.provinceId);
    const km = c.distanceKm != null ? `~${c.distanceKm.toLocaleString("vi-VN")} km` : "—";
    const fare = formatVndRange(c.minVnd, c.maxVnd) ?? "chưa có giá";
    const dur = c.typicalDurationMinutes != null
      ? `~${Math.floor(c.typicalDurationMinutes / 60)}g${c.typicalDurationMinutes % 60 > 0 ? `${String(c.typicalDurationMinutes % 60).padStart(2, "0")}p` : ""}`
      : "";
    const distAndDur = dur ? `${km} (${dur})` : km;
    const outClocks = c.departureClocksOutbound.slice(0, 5).join(", ") || "linh hoạt";
    const retClocks = c.departureClocksReturn.slice(0, 5).join(", ") || "liên hệ nhà xe";
    const ops =
      c.operators
        .slice(0, 6)
        .map(o => `${o.name.replace(/^Nhà xe\s+/iu, "")}${o.hotline ? ` (${o.hotline})` : ""}`)
        .join(", ") || "—";
    const hubs = meta?.pickupHubs.slice(0, 3).map(h => h.shortLabel).join(", ") || "—";
    lines.push(`| ${c.provinceName} ⇄ ${c.toHub} | ${distAndDur} | ${fare} | ${outClocks} | ${retClocks} | ${ops} | ${hubs} |`);
  }

  lines.push(
    "",
    "### Tàu hỏa về Ga Hà Nội (nối tiếp xe khách Hà Nội ⇄ TP Hà Giang)",
    "| Tuyến tàu | Lý trình | Thời gian | Giá vé tham khảo (ghế mềm – giường VIP) | Mác tàu & giờ chạy mẫu |",
    "|---|---|---|---|---|",
  );

  for (const r of catalog.railCorridors) {
    const dur = `${Math.floor(r.minDurationMinutes / 60)}–${Math.ceil(r.maxDurationMinutes / 60)} giờ`;
    const fare = `${formatVndCompact(r.minVnd)}–${formatVndCompact(r.maxVnd)}/lượt`;
    const trainDetails =
      r.trains.length > 0
        ? r.trains.slice(0, 4).map(t => `${t.code} (${t.departTime}${t.arriveTime ? `→${t.arriveTime}` : ""})`).join(", ")
        : r.trainCodes.join(", ");
    lines.push(`| ${r.stationName} ⇄ ${r.toStation} | ~${r.railDistanceKm} km | ${dur} | ${fare} | ${trainDetails} |`);
  }

  return lines.join("\n");
}
