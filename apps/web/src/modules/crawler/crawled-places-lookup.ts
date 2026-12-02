import { haversine } from "../trip-planner/planner-geography";
import { foldVietnamese } from "../transit-crawler/vi-transit-parser";
import type {
  ExternalPlaceSuggestion,
  PlacesNear,
  PlacesOutcome,
  PlacesSearch,
} from "../tripsage-chat/tripsage-places";
import { cleanPlaceName } from "../tripsage-chat/tripsage-places";
import { readActiveCatalog } from "./crawler-cache";
import { buildCrawledGoogleMapsUrl, isPreciseCoordinateSource } from "./crawler-geocoder";
import type { CrawlerStore } from "./crawler-store";
import { CRAWLED_ACTIVITIES_CATALOG } from "./crawled-activities-catalog.generated";
import { CRAWLED_DINING_CATALOG } from "./crawled-dining-catalog.generated";
import { CRAWLED_LODGING_CATALOG } from "./crawled-lodging-catalog.generated";
import { crawledActivitiesCatalogSchema, type CrawledActivityKind } from "./activities-contract";
import { crawledDiningCatalogSchema, type CrawledDiningKind } from "./dining-contract";
import { crawledLodgingCatalogSchema, type CrawledLodgingKind } from "./lodging-contract";

const MAX_RESULTS = 5;

/**
 * Medical / emergency `115` queries MUST bypass the local food/lodging catalog and route
 * straight to Google Places (when configured) so travelers never receive cafes for emergencies (ADR-69).
 */
export const MEDICAL_EMERGENCY_QUERY_RE =
  /\b(?:benh\s+vien|tram\s+y\s+te|trung\s+tam\s+y\s+te|cap\s+cuu|phong\s+kham|nha\s+thuoc|hieu\s+thuoc|y\s+te|bac\s+si|hospital|clinic|emergency|pharmacy|115)\b/iu;

const LODGING_QUERY_RE =
  /\b(?:homestay|home\s*stay|khach\s+san|hotel|nha\s+nghi|nha\s+khach|resort|ecolodge|bungalow|lodge|cho\s+o|luu\s+tru|nghi\s+dem)\b/iu;

const CAFE_QUERY_RE = /\b(?:cafe|ca\s+phe|coffee|tra|do\s+uong|view\s+dep)\b/iu;
const NIGHT_MARKET_QUERY_RE = /\b(?:cho\s+dem|bar|pub|buoi\s+toi|toi\s+nay)\b/iu;
const ACTIVITY_SPOT_QUERY_RE =
  /\b(?:diem\s+tham\s+quan|vui\s+choi|giai\s+tri|check[\s-]*in|chup\s+anh|ngam\s+canh|cho\s+phien|thac|hang\s+dong|ban\s+lang|diem\s+du\s+lich)\b/iu;
const DINING_QUERY_RE =
  /\b(?:quan\s+an|nha\s+hang|an\s+trua|an\s+toi|an\s+sang|an\s+uong|am\s+thuc|dac\s+san|com|pho|bun|banh\s+cuon|lau|nuong|thang\s+co|chao\s+au\s+tau|cafe|ca\s+phe|coffee|cho\s+dem)\b/iu;

export function isMedicalEmergencyQuery(query: string): boolean {
  return MEDICAL_EMERGENCY_QUERY_RE.test(foldVietnamese(query));
}

function activityGoogleTypes(kind: CrawledActivityKind): string[] {
  switch (kind) {
    case "MARKET":
      return ["market", "tourist_attraction", "point_of_interest"];
    case "NATURE":
      return ["natural_feature", "tourist_attraction", "point_of_interest"];
    case "CULTURE":
      return ["historical_landmark", "tourist_attraction", "point_of_interest"];
    case "VILLAGE":
      return ["tourist_attraction", "locality", "point_of_interest"];
    default:
      return ["tourist_attraction", "point_of_interest"];
  }
}

function diningGoogleTypes(kind: CrawledDiningKind): string[] {
  switch (kind) {
    case "CAFE":
      return ["cafe", "coffee_shop", "point_of_interest"];
    case "NIGHT_MARKET":
      return ["night_market", "market", "point_of_interest"];
    default:
      return ["restaurant", "food", "point_of_interest"];
  }
}

function lodgingGoogleTypes(kind: CrawledLodgingKind): string[] {
  switch (kind) {
    case "HOTEL":
      return ["hotel", "lodging"];
    case "GUESTHOUSE":
      return ["guest_house", "lodging"];
    default:
      return ["lodging", "homestay"];
  }
}

const STOP_WORDS = new Set([
  "ha", "giang", "gan", "tai", "quan", "nha", "diem", "khu", "vuc", "hang",
  "khong", "ton", "cua", "cho", "voi", "mot", "cac", "nhung", "dep", "ngon", "noi", "tieng",
]);

function scoreTextRelevance(foldedQuery: string, haystack: string): { hits: number; ratio: number } {
  const tokens = foldedQuery
    .split(/\s+/u)
    .filter(t => t.length >= 2 && !STOP_WORDS.has(t));
  if (tokens.length === 0) return { hits: 0, ratio: 0 };
  const hayWords = new Set(haystack.split(/\s+/u).filter(Boolean));
  let hits = 0;
  for (const token of tokens) {
    if (hayWords.has(token)) hits += 1;
  }
  return { hits, ratio: hits / tokens.length };
}

/**
 * Zero-API `PlacesSearch` backed by active `DINING` and `LODGING` `Catalog snapshot`s (ADR-69 Ticket 06).
 *
 * - Serves Hà Giang dining, cafe, night-market, evening, activity, and lodging lookups from PostgreSQL
 *   (or bundled fallback) with 0 Google Places API calls.
 * - Routes medical/emergency `115` queries and unknown out-of-catalog queries cleanly to `fallbackGooglePlaces`
 *   when configured.
 * - Honors persistent Admin `Crawler exclusion` rules.
 * - Emits stable `crawled:...` `placeId`s compatible with `TimelineSuggestion`, `chosenLodgings`, and `mealPin`.
 */
export function createCrawledPlacesSearch(options: {
  store?: (() => CrawlerStore | null) | CrawlerStore | null;
  fallbackGooglePlaces?: (() => PlacesSearch | undefined) | PlacesSearch | null;
  now?: () => Date;
} = {}): PlacesSearch {
  const resolveFallback = (): PlacesSearch | undefined => {
    if (!options.fallbackGooglePlaces) return undefined;
    return typeof options.fallbackGooglePlaces === "function" && options.fallbackGooglePlaces.length === 0
      ? (options.fallbackGooglePlaces as () => PlacesSearch | undefined)()
      : (options.fallbackGooglePlaces as PlacesSearch);
  };

  return async (query: string, signal?: AbortSignal, near?: PlacesNear): Promise<PlacesOutcome> => {
    const cleanedQuery = cleanPlaceName(query);
    if (!cleanedQuery) return { status: "NO_RESULTS" };
    const foldedQuery = foldVietnamese(cleanedQuery);

    // 1. Medical / emergency 115 queries ALWAYS bypass local food/homestay snapshots.
    if (isMedicalEmergencyQuery(foldedQuery)) {
      const fallback = resolveFallback();
      return fallback ? fallback(cleanedQuery, signal, near) : { status: "UNAVAILABLE" };
    }

    const resolvedStore =
      typeof options.store === "function" ? options.store() : (options.store ?? null);
    const wantsLodging = LODGING_QUERY_RE.test(foldedQuery);
    const wantsActivitySpot = ACTIVITY_SPOT_QUERY_RE.test(foldedQuery);
    const wantsDining = DINING_QUERY_RE.test(foldedQuery);

    // 2. Explicit lodging query -> search active LODGING snapshot first.
    if (wantsLodging) {
      const lodgingCatalog = await readActiveCatalog({
        kind: "LODGING",
        store: resolvedStore,
        schema: crawledLodgingCatalogSchema,
        fallback: {
          data: CRAWLED_LODGING_CATALOG,
          crawledAt: CRAWLED_LODGING_CATALOG.generatedAt,
        },
        now: options.now,
      });

      const candidates = lodgingCatalog.data.items
        .filter(item => !lodgingCatalog.excludedKeys.has(item.itemKey))
        .map(item => {
          const distKm = near ? haversine(near, { latitude: item.latitude, longitude: item.longitude }) : null;
          const hay = foldVietnamese(`${item.name} ${item.clusterName} ${item.address ?? ""}`);
          const rel = scoreTextRelevance(foldedQuery, hay);
          return { item, distKm, textScore: rel.hits, textRatio: rel.ratio };
        })
        .filter(({ distKm, textScore, textRatio }) => {
          if (near) return distKm !== null && distKm <= Math.max(near.radiusKm, 15);
          return textScore > 0 && textRatio >= 0.5;
        })
        .sort((a, b) => {
          if (near && a.distKm !== null && b.distKm !== null) {
            const aEff = !isPreciseCoordinateSource(a.item.coordinateSource) && a.distKm < 0.5 ? a.distKm + 1.2 : a.distKm;
            const bEff = !isPreciseCoordinateSource(b.item.coordinateSource) && b.distKm < 0.5 ? b.distKm + 1.2 : b.distKm;
            if (Math.abs(aEff - bEff) > 1.5) return aEff - bEff;
          }
          const aExact = isPreciseCoordinateSource(a.item.coordinateSource) ? 1 : 0;
          const bExact = isPreciseCoordinateSource(b.item.coordinateSource) ? 1 : 0;
          const aPriced = a.item.minVndPerNight != null ? 1 : 0;
          const bPriced = b.item.minVndPerNight != null ? 1 : 0;
          if (bPriced !== aPriced) return bPriced - aPriced;
          if (bExact !== aExact) return bExact - aExact;
          return b.textScore - a.textScore;
        });

      if (candidates.length > 0) {
        const places: ExternalPlaceSuggestion[] = candidates.slice(0, MAX_RESULTS).map(({ item }) => ({
          placeId: (item.itemKey.startsWith("crawled:") ? item.itemKey : `crawled:${item.itemKey}`).slice(0, 96),
          name: cleanPlaceName(item.name),
          latitude: item.latitude,
          longitude: item.longitude,
          ...(item.address ? { address: item.address } : {}),
          googleMapsUrl:
            item.googleMapsUrl ??
            buildCrawledGoogleMapsUrl({ name: item.name, address: item.address, clusterName: item.clusterName }),
          coordinatesExact: isPreciseCoordinateSource(item.coordinateSource),
          types: lodgingGoogleTypes(item.kind),
          ...(item.checkInOut ? { openingHours: [item.checkInOut] } : {}),
        }));
        return { status: "RESULTS", places };
      }

      const fallback = resolveFallback();
      return fallback ? fallback(cleanedQuery, signal, near) : { status: "NO_RESULTS" };
    }

    // 3. Sightseeing / check-in / nearby activity queries (`ACTIVITY` or mixed `FREE` cafe + check-in)
    if (wantsActivitySpot) {
      const activitiesCatalog = await readActiveCatalog({
        kind: "ACTIVITIES",
        store: resolvedStore,
        schema: crawledActivitiesCatalogSchema,
        fallback: {
          data: CRAWLED_ACTIVITIES_CATALOG,
          crawledAt: CRAWLED_ACTIVITIES_CATALOG.generatedAt,
        },
        now: options.now,
      });

      const spotCandidates = activitiesCatalog.data.items
        .filter(item => !activitiesCatalog.excludedKeys.has(item.itemKey))
        .map(item => {
          const distKm = near ? haversine(near, { latitude: item.latitude, longitude: item.longitude }) : null;
          const hay = foldVietnamese(`${item.name} ${item.clusterName}`);
          const rel = scoreTextRelevance(foldedQuery, hay);
          return { item, distKm, textScore: rel.hits, textRatio: rel.ratio };
        })
        .filter(({ distKm, textScore, textRatio }) => {
          if (near) return distKm !== null && distKm <= near.radiusKm;
          return textScore > 0 && textRatio >= 0.7;
        })
        .sort((a, b) => {
          if (near && a.distKm !== null && b.distKm !== null && Math.abs(a.distKm - b.distKm) > 0.5) {
            return a.distKm - b.distKm;
          }
          return b.textScore - a.textScore;
        });

      const spotPlaces: ExternalPlaceSuggestion[] = spotCandidates.slice(0, MAX_RESULTS).map(({ item }) => {
        const scheduleSummary = [
          item.marketSchedule ?? null,
          item.openingHours ? `Giờ: ${item.openingHours}` : null,
          item.ticketPrice ? `Vé: ${item.ticketPrice}` : null,
        ].filter(Boolean).join(" · ");
        return {
          placeId: item.itemKey,
          name: cleanPlaceName(item.name),
          latitude: item.latitude,
          longitude: item.longitude,
          ...(item.address ? { address: item.address } : {}),
          googleMapsUrl:
            item.googleMapsUrl ??
            buildCrawledGoogleMapsUrl({ name: item.name, address: item.address, clusterName: item.clusterName }),
          coordinatesExact: isPreciseCoordinateSource(item.coordinateSource),
          types: activityGoogleTypes(item.kind),
          ...(scheduleSummary ? { openingHours: [scheduleSummary.slice(0, 120)] } : {}),
        };
      });

      // Pure ACTIVITY ("điểm tham quan vui chơi giải trí"): return sightseeing/check-in spots directly without mixing restaurants.
      if (!wantsDining && spotPlaces.length > 0) {
        return { status: "RESULTS", places: spotPlaces };
      }

      // Mixed FREE query ("quán cà phê view đẹp điểm check-in chụp ảnh"): combine top scenic cafes + check-in spots!
      if (wantsDining && near) {
        const diningCatalog = await readActiveCatalog({
          kind: "DINING",
          store: resolvedStore,
          schema: crawledDiningCatalogSchema,
          fallback: {
            data: CRAWLED_DINING_CATALOG,
            crawledAt: CRAWLED_DINING_CATALOG.generatedAt,
          },
          now: options.now,
        });
        const cafes: ExternalPlaceSuggestion[] = diningCatalog.data.items
          .filter(item => !diningCatalog.excludedKeys.has(item.itemKey) && item.kind === "CAFE")
          .map(item => ({ item, distKm: haversine(near, { latitude: item.latitude, longitude: item.longitude }) }))
          .filter(x => x.distKm <= near.radiusKm)
          .sort((a, b) => a.distKm - b.distKm)
          .slice(0, 3)
          .map(({ item }) => ({
            placeId: item.itemKey,
            name: cleanPlaceName(item.name),
            latitude: item.latitude,
            longitude: item.longitude,
            ...(item.address ? { address: item.address } : {}),
            googleMapsUrl:
              item.googleMapsUrl ??
              buildCrawledGoogleMapsUrl({ name: item.name, address: item.address, clusterName: item.clusterName }),
            coordinatesExact: isPreciseCoordinateSource(item.coordinateSource),
            types: diningGoogleTypes(item.kind),
            ...(item.openingHours ? { openingHours: [item.openingHours] } : {}),
          }));

        const mixed = [...cafes, ...spotPlaces].slice(0, MAX_RESULTS);
        if (mixed.length > 0) return { status: "RESULTS", places: mixed };
      }
    }

    // 4. Dining / cafe / evening queries -> search active DINING snapshot first.
    const diningCatalog = await readActiveCatalog({
      kind: "DINING",
      store: resolvedStore,
      schema: crawledDiningCatalogSchema,
      fallback: {
        data: CRAWLED_DINING_CATALOG,
        crawledAt: CRAWLED_DINING_CATALOG.generatedAt,
      },
      now: options.now,
    });

    const prefersCafe = CAFE_QUERY_RE.test(foldedQuery) && !NIGHT_MARKET_QUERY_RE.test(foldedQuery);
    const prefersNightMarket = NIGHT_MARKET_QUERY_RE.test(foldedQuery);

    const eligible = diningCatalog.data.items
      .filter(item => !diningCatalog.excludedKeys.has(item.itemKey))
      .map(item => {
        const distKm = near ? haversine(near, { latitude: item.latitude, longitude: item.longitude }) : null;
        const hay = foldVietnamese(`${item.name} ${item.clusterName} ${item.address ?? ""} ${item.specialties.join(" ")}`);
        const rel = scoreTextRelevance(foldedQuery, hay);
        const kindBoost =
          (prefersCafe && item.kind === "CAFE") || (prefersNightMarket && item.kind === "NIGHT_MARKET") ? 2 : 0;
        return { item, distKm, textScore: rel.hits, textRatio: rel.ratio, kindBoost };
      });

    let matched = eligible.filter(({ distKm, textScore, textRatio }) => {
      if (near) {
        if (distKm === null) return false;
        return distKm <= near.radiusKm && (wantsDining || (textScore > 0 && textRatio >= 0.5));
      }
      return textScore > 0 && textRatio >= 0.5;
    });

    if (matched.length === 0 && near && wantsDining && near.radiusKm >= 5) {
      matched = eligible.filter(({ distKm }) => distKm !== null && distKm <= 12);
    }

    if (matched.length > 0) {
      matched.sort((a, b) => {
        if (b.kindBoost !== a.kindBoost) return b.kindBoost - a.kindBoost;
        if (near && a.distKm !== null && b.distKm !== null) {
          const aEff = !isPreciseCoordinateSource(a.item.coordinateSource) && a.distKm < 0.5 ? a.distKm + 1.2 : a.distKm;
          const bEff = !isPreciseCoordinateSource(b.item.coordinateSource) && b.distKm < 0.5 ? b.distKm + 1.2 : b.distKm;
          if (Math.abs(aEff - bEff) > 1.0) return aEff - bEff;
        }
        const aExact = isPreciseCoordinateSource(a.item.coordinateSource) ? 1 : 0;
        const bExact = isPreciseCoordinateSource(b.item.coordinateSource) ? 1 : 0;
        const aRich = (a.item.minVndPerMeal != null ? 2 : 0) + (a.item.specialties.length > 0 ? 1 : 0);
        const bRich = (b.item.minVndPerMeal != null ? 2 : 0) + (b.item.specialties.length > 0 ? 1 : 0);
        if (bExact !== aExact) return bExact - aExact;
        if (bRich !== aRich) return bRich - aRich;
        return b.textScore - a.textScore;
      });

      const places: ExternalPlaceSuggestion[] = matched.slice(0, MAX_RESULTS).map(({ item }) => ({
        placeId: item.itemKey,
        name: cleanPlaceName(item.name),
        latitude: item.latitude,
        longitude: item.longitude,
        ...(item.address ? { address: item.address } : {}),
        googleMapsUrl:
          item.googleMapsUrl ??
          buildCrawledGoogleMapsUrl({ name: item.name, address: item.address, clusterName: item.clusterName }),
        coordinatesExact: isPreciseCoordinateSource(item.coordinateSource),
        types: diningGoogleTypes(item.kind),
        ...(item.openingHours ? { openingHours: [item.openingHours] } : {}),
      }));
      return { status: "RESULTS", places };
    }

    // 4. Unknown place outside crawled catalog -> fall back to Google Places if configured.
    const fallback = resolveFallback();
    return fallback ? fallback(cleanedQuery, signal, near) : { status: "NO_RESULTS" };
  };
}
