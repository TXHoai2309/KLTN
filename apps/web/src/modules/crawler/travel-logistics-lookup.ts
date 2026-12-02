import { haversine } from "../trip-planner/planner-geography";
import { foldVietnamese } from "../transit-crawler/vi-transit-parser";
import { crawledTransitCatalogSchema } from "../transit-catalog/transit-catalog-contract";
import { CRAWLED_TRANSIT_CATALOG } from "../transit-catalog/crawled-transit-catalog.generated";
import { resolveTransitProvince } from "../transit-catalog/transit-catalog-service";
import { readActiveCatalog } from "./crawler-cache";
import { formatVietnamDateDdMmYyyy } from "./crawler-contract";
import type { CrawlerStore } from "./crawler-store";
import { crawledRentalsCatalogSchema, type CrawledRentalKind } from "./rentals-contract";
import { CRAWLED_RENTALS_CATALOG } from "./crawled-rentals-catalog.generated";
import { crawledActivitiesCatalogSchema } from "./activities-contract";
import { CRAWLED_ACTIVITIES_CATALOG } from "./crawled-activities-catalog.generated";

export const LOGISTICS_KINDS = ["TRANSIT", "RENTALS", "ACTIVITIES"] as const;
export type LogisticsKind = (typeof LOGISTICS_KINDS)[number];

export const LOGISTICS_WEEKDAYS = [
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
  "SUNDAY",
] as const;
export type LogisticsWeekday = (typeof LOGISTICS_WEEKDAYS)[number];

export type TravelLogisticsQuery = {
  kind: LogisticsKind;
  /** Province, city or district name for `TRANSIT` (e.g. "Hà Nội", "Thái Bình", "Đà Nẵng", "TP Hồ Chí Minh"). */
  origin?: string | null;
  /** Transport mode filter for `TRANSIT`. */
  transitMode?: "ALL" | "COACH" | "RAIL" | null;
  /** Area/cluster filter for `RENTALS` or `ACTIVITIES` (e.g. "TP Hà Giang", "Đồng Văn", "Du Già"). */
  area?: string | null;
  /** For `RENTALS`: filter shops offering free early-morning rest/shower after sleeper buses. */
  earlyRestOnly?: boolean | null;
  /** For `RENTALS`: filter vehicle kind (`MOTORBIKE`, `CAR`, `EASY_RIDER`, or `ALL`). */
  vehicleKind?: "ALL" | CrawledRentalKind | null;
  /** For `ACTIVITIES`: filter highland markets or events matching this weekday (e.g. `FRIDAY` -> Chợ phiên Du Già). */
  dayOfWeek?: LogisticsWeekday | null;
  /** For `ACTIVITIES`: return only highland markets (`kind === "MARKET"`). */
  marketsOnly?: boolean | null;
  /** Optional server-resolved coordinates (never from model input) for proximity ranking in `ACTIVITIES` / `RENTALS`. */
  near?: { name?: string; latitude: number; longitude: number; radiusKm?: number } | null;
};

const WEEKDAY_PATTERNS: Record<LogisticsWeekday, RegExp> = {
  MONDAY: /\b(?:thu\s*2|thu\s*hai|t2)\b/iu,
  TUESDAY: /\b(?:thu\s*3|thu\s*ba|t3)\b/iu,
  WEDNESDAY: /\b(?:thu\s*4|thu\s*tu|t4)\b/iu,
  THURSDAY: /\b(?:thu\s*5|thu\s*nam|t5)\b/iu,
  FRIDAY: /\b(?:thu\s*6|thu\s*sau|t6)\b/iu,
  SATURDAY: /\b(?:thu\s*7|thu\s*bay|t7)\b/iu,
  SUNDAY: /\b(?:chu\s*nhat|cn)\b/iu,
};

function foldExclusionSlug(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .replace(/đ/gu, "d")
    .replace(/Đ/gu, "D")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
}

/** Matches `/admin/crawler` `crawler-inspector-table.tsx` exclusion key for a coach operator. */
export function coachOperatorExclusionKey(provinceId: string, operatorName: string): string {
  return `coach:${provinceId}:${foldExclusionSlug(operatorName) || "op"}`;
}

function formatVndRange(minVnd: number | null, maxVnd: number | null): string | null {
  if (minVnd == null && maxVnd == null) return null;
  if (minVnd != null && (maxVnd == null || maxVnd === minVnd)) {
    return `${minVnd.toLocaleString("vi-VN")}đ`;
  }
  if (minVnd != null && maxVnd != null) {
    return `${minVnd.toLocaleString("vi-VN")}–${maxVnd.toLocaleString("vi-VN")}đ`;
  }
  return `${maxVnd!.toLocaleString("vi-VN")}đ`;
}

function matchesAreaQuery(areaQuery: string, fields: readonly (string | null | undefined)[]): boolean {
  const foldedQuery = foldVietnamese(areaQuery);
  if (!foldedQuery) return true;
  const hay = foldVietnamese(fields.filter(Boolean).join(" "));
  if (hay.includes(foldedQuery)) return true;
  const tokens = foldedQuery.split(/\s+/u).filter(t => t.length >= 2 && t !== "ha" && t !== "giang");
  if (tokens.length === 0) return true;
  return tokens.every(token => hay.includes(token));
}

function matchesWeekdaySchedule(schedule: string | null | undefined, weekday: LogisticsWeekday): boolean {
  if (!schedule) return false;
  const folded = foldVietnamese(schedule);
  if (/\b(?:hang\s*ngay|moi\s*ngay|ca\s*tuan)\b/iu.test(folded)) return true;
  return WEEKDAY_PATTERNS[weekday].test(folded);
}

/**
 * Deterministic Zero-API lookup across active Neon `CrawledCatalogSnapshot`s (`TRANSIT`, `RENTALS`, `ACTIVITIES`).
 * Honors Admin `/admin/crawler` exclusions and staleness metadata; falls back automatically to bundled `.generated.ts`.
 * Never invokes external network APIs and never promotes crawled records into official Explore `Destination`s.
 */
export async function lookupTravelLogistics(
  query: TravelLogisticsQuery,
  options?: { store?: CrawlerStore | null; now?: () => Date },
) {
  const store = options?.store ?? null;
  const now = options?.now;

  if (query.kind === "TRANSIT") {
    const resolved = await readActiveCatalog({
      kind: "TRANSIT",
      store,
      schema: crawledTransitCatalogSchema,
      fallback: { data: CRAWLED_TRANSIT_CATALOG, crawledAt: CRAWLED_TRANSIT_CATALOG.generatedAt },
      now,
    });
    const mode = query.transitMode ?? "ALL";
    const matchedProvince = query.origin?.trim()
      ? resolveTransitProvince({ label: query.origin.trim() })
      : null;

    const activeCoaches = resolved.data.coachCorridors.filter(
      c => !resolved.excludedKeys.has(`coach:${c.provinceId}`) && !resolved.excludedKeys.has(c.provinceId),
    );
    const activeRails = resolved.data.railCorridors.filter(
      r => !resolved.excludedKeys.has(`rail:${r.provinceId}`) && !resolved.excludedKeys.has(r.provinceId),
    );

    const coachList = mode === "RAIL"
      ? []
      : matchedProvince
        ? activeCoaches.filter(c => c.provinceId === matchedProvince.provinceId)
        : activeCoaches;
    const railList = mode === "COACH"
      ? []
      : matchedProvince
        ? activeRails.filter(r => r.provinceId === matchedProvince.provinceId)
        : activeRails;

    const updatedDate = formatVietnamDateDdMmYyyy(resolved.crawledAt);
    const staleWarning = resolved.staleness.isStale
      ? " Dữ liệu đã cũ hơn 30 ngày; hãy nhắc người dùng kiểm tra trực tiếp giờ và giá với nhà xe/đường sắt."
      : "";

    if (query.origin?.trim() && !matchedProvince) {
      return {
        ok: true as const,
        kind: "TRANSIT" as const,
        matchedOrigin: null,
        coveredLocalities: activeCoaches.map(c => c.provinceName),
        coaches: [],
        rails: [],
        source: resolved.source,
        updatedDate,
        isStale: resolved.staleness.isStale,
        note: `Chưa có dữ liệu tuyến xe khách/tàu hỏa chi tiết cho '${query.origin.trim()}' trong kho tổng hợp (hiện có: ${activeCoaches.map(c => c.provinceName).join(", ")}). Nói rõ chưa có số liệu tham khảo cho tỉnh này, tuyệt đối không bịa nhà xe hay giá vé.`,
      };
    }

    const provinceNameById = new Map(resolved.data.provinces.map(p => [p.provinceId, p.provinceName]));

    return {
      ok: true as const,
      kind: "TRANSIT" as const,
      matchedOrigin: matchedProvince?.provinceName ?? "Tất cả 6 tỉnh/thành trong kho tổng hợp",
      coaches: coachList.map(c => ({
        province: c.provinceName,
        toHub: c.toHub,
        distanceKm: c.distanceKm,
        typicalDurationMinutes: c.typicalDurationMinutes,
        fareRange: formatVndRange(c.minVnd, c.maxVnd),
        outboundClocks: c.departureClocksOutbound.slice(0, 8),
        returnClocks: c.departureClocksReturn.slice(0, 8),
        operators: c.operators
          .filter(
            op =>
              !resolved.excludedKeys.has(coachOperatorExclusionKey(c.provinceId, op.name))
              && !resolved.excludedKeys.has(`coach:${c.provinceId}:${foldVietnamese(op.name)}`),
          )
          .slice(0, 8)
          .map(op => ({
            name: op.name,
            hotline: op.hotline,
            fareRange: formatVndRange(op.minVnd, op.maxVnd),
            outboundClocks: op.outboundClocks.slice(0, 6),
            returnClocks: op.returnClocks.slice(0, 6),
            vehicleTypes: op.vehicleTypes.slice(0, 4),
            pickupSummary: op.pickupSummary,
          })),
      })),
      rails: railList.map(r => ({
        province: provinceNameById.get(r.provinceId) ?? r.provinceId,
        fromStation: r.stationName,
        toStation: r.toStation,
        railDistanceKm: r.railDistanceKm,
        minDurationMinutes: r.minDurationMinutes,
        maxDurationMinutes: r.maxDurationMinutes,
        fareRange: formatVndRange(r.minVnd, r.maxVnd),
        trains: r.trains.slice(0, 6).map(t => ({
          code: t.code,
          departTime: t.departTime,
          arriveTime: t.arriveTime,
          durationMinutes: t.durationMinutes,
        })),
      })),
      source: resolved.source,
      updatedDate,
      isStale: resolved.staleness.isStale,
      note: `Dữ liệu xe khách/tàu hỏa tham khảo từ kho tổng hợp công khai (cập nhật ${updatedDate}). Luôn nêu rõ đây là giá/giờ tham khảo và ứng dụng không đặt vé.${staleWarning}`,
    };
  }

  if (query.kind === "RENTALS") {
    const resolved = await readActiveCatalog({
      kind: "RENTALS",
      store,
      schema: crawledRentalsCatalogSchema,
      fallback: { data: CRAWLED_RENTALS_CATALOG, crawledAt: CRAWLED_RENTALS_CATALOG.generatedAt },
      now,
    });
    const vehicleKind = query.vehicleKind ?? "ALL";
    const items = resolved.data.items
      .filter(item => !resolved.excludedKeys.has(item.itemKey))
      .filter(item => vehicleKind === "ALL" || item.kind === vehicleKind)
      .filter(item => !query.earlyRestOnly || item.earlyRestFree)
      .filter(item => !query.area?.trim() || matchesAreaQuery(query.area, [item.clusterName, item.address, item.name]))
      .map(item => ({
        item,
        distanceKm: query.near ? Math.round(haversine(query.near, item) * 10) / 10 : null,
      }))
      .sort((a, b) => {
        if (a.item.earlyRestFree !== b.item.earlyRestFree) return a.item.earlyRestFree ? -1 : 1;
        if (a.item.busStationDelivery !== b.item.busStationDelivery) return a.item.busStationDelivery ? -1 : 1;
        if (a.distanceKm !== null && b.distanceKm !== null && Math.abs(a.distanceKm - b.distanceKm) > 0.5) {
          return a.distanceKm - b.distanceKm;
        }
        return (a.item.minVndPerDay ?? Number.MAX_SAFE_INTEGER) - (b.item.minVndPerDay ?? Number.MAX_SAFE_INTEGER);
      })
      .slice(0, 8);

    const updatedDate = formatVietnamDateDdMmYyyy(resolved.crawledAt);
    const staleWarning = resolved.staleness.isStale
      ? " Dữ liệu có thể đã cũ (> 30 ngày), nhắc khách gọi xác nhận trực tiếp."
      : "";

    return {
      ok: true as const,
      kind: "RENTALS" as const,
      count: items.length,
      shops: items.map(({ item, distanceKm }) => ({
        name: item.name,
        kind: item.kind,
        area: item.clusterName,
        pricePerDay: formatVndRange(item.minVndPerDay, item.maxVndPerDay),
        vehicleModels: item.vehicleModels,
        earlyRestFree: item.earlyRestFree,
        busStationDelivery: item.busStationDelivery,
        phone: item.phone,
        address: item.address,
        openingHours: item.openingHours,
        ...(distanceKm !== null ? { distanceKm } : {}),
      })),
      source: resolved.source,
      updatedDate,
      isStale: resolved.staleness.isStale,
      note: `Danh sách cơ sở thuê xe tham khảo tại Hà Giang từ kho tổng hợp công khai (cập nhật ${updatedDate}). Ghi rõ giá tham khảo, ứng dụng không đặt xe hộ.${staleWarning}`,
    };
  }

  // ACTIVITIES (secondary check-in spots & highland markets deduplicated against Explore DB)
  const resolved = await readActiveCatalog({
    kind: "ACTIVITIES",
    store,
    schema: crawledActivitiesCatalogSchema,
    fallback: { data: CRAWLED_ACTIVITIES_CATALOG, crawledAt: CRAWLED_ACTIVITIES_CATALOG.generatedAt },
    now,
  });
  const radiusKm = query.near?.radiusKm ?? 15;
  const items = resolved.data.items
    .filter(item => !resolved.excludedKeys.has(item.itemKey))
    .filter(item => !query.marketsOnly || item.kind === "MARKET")
    .filter(item => !query.dayOfWeek || matchesWeekdaySchedule(item.marketSchedule, query.dayOfWeek))
    .filter(item => !query.area?.trim() || matchesAreaQuery(query.area, [item.clusterName, item.address, item.name, item.highlight]))
    .map(item => ({
      item,
      distanceKm: query.near ? Math.round(haversine(query.near, item) * 10) / 10 : null,
    }))
    .filter(({ distanceKm }) => distanceKm === null || distanceKm <= radiusKm)
    .sort((a, b) => {
      if (a.distanceKm !== null && b.distanceKm !== null && Math.abs(a.distanceKm - b.distanceKm) > 0.5) {
        return a.distanceKm - b.distanceKm;
      }
      if ((a.item.kind === "MARKET") !== (b.item.kind === "MARKET")) {
        return a.item.kind === "MARKET" ? -1 : 1;
      }
      return a.item.name.localeCompare(b.item.name, "vi");
    })
    .slice(0, 8);

  const updatedDate = formatVietnamDateDdMmYyyy(resolved.crawledAt);
  const staleWarning = resolved.staleness.isStale
    ? " Dữ liệu có thể đã cũ (> 30 ngày), nên nhắc kiểm tra lịch họp chợ thực tế."
    : "";

  return {
    ok: true as const,
    kind: "ACTIVITIES" as const,
    count: items.length,
    ...(query.near?.name ? { near: query.near.name } : {}),
    ...(query.dayOfWeek ? { dayOfWeek: query.dayOfWeek } : {}),
    spots: items.map(({ item, distanceKm }) => ({
      name: item.name,
      kind: item.kind,
      area: item.clusterName,
      marketSchedule: item.marketSchedule,
      openingHours: item.openingHours,
      ticketPrice: item.ticketPrice,
      highlight: item.highlight,
      address: item.address,
      ...(distanceKm !== null ? { distanceKm } : {}),
    })),
    source: resolved.source,
    updatedDate,
    isStale: resolved.staleness.isStale,
    note: `Đây là các điểm check-in phụ & chợ phiên tham khảo từ kho tổng hợp công khai Hà Giang (cập nhật ${updatedDate}), đã lọc trùng với danh mục Khám phá. Chỉ dùng gợi ý tham khảo thêm bên lề; KHÔNG đưa vào proposeItinerary làm điểm tham quan chính thức.${staleWarning}`,
  };
}
