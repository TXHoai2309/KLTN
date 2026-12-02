import type { ZodType } from "zod";
import {
  CRAWLER_CACHE_TTL_MS,
  computeCatalogStaleness,
  type CatalogStalenessInfo,
  type CrawlerKind,
} from "./crawler-contract";
import type { CrawlerItemOverrideRecord, CrawlerStore } from "./crawler-store";

export type ResolvedActiveCatalog<T> = {
  data: T;
  source: "DB" | "STATIC_FALLBACK";
  version: number | null;
  snapshotId: string | null;
  crawledAt: string;
  staleness: CatalogStalenessInfo;
  excludedKeys: ReadonlySet<string>;
};

const PLACE_OVERRIDE_KINDS = new Set<CrawlerKind>(["LODGING", "DINING", "ACTIVITIES", "RENTALS"]);

/**
 * Overlays persistent Admin map pin overrides (`ADMIN_PIN`, ADR-72) onto a catalog payload's
 * `items[]` array without mutating the source object. Works identically on both live reads
 * and `/admin/crawler` snapshot inspection.
 */
export function applyItemOverridesToPayload<T>(
  payload: T,
  overrides: readonly CrawlerItemOverrideRecord[],
): T {
  if (!payload || typeof payload !== "object" || overrides.length === 0) return payload;
  const obj = payload as Record<string, unknown>;
  if (!Array.isArray(obj.items)) return payload;
  const byKey = new Map(overrides.map(o => [o.itemKey, o]));
  let touched = false;
  const nextItems = obj.items.map(raw => {
    if (!raw || typeof raw !== "object") return raw;
    const item = raw as Record<string, unknown>;
    const key = typeof item.itemKey === "string" ? item.itemKey : "";
    const ov = key ? byKey.get(key) : undefined;
    if (!ov) return raw;
    touched = true;
    return {
      ...item,
      googleMapsUrl: ov.googleMapsUrl,
      ...(ov.googlePlaceId ? { googlePlaceId: ov.googlePlaceId } : {}),
      ...(typeof ov.latitude === "number" && typeof ov.longitude === "number"
        ? { latitude: ov.latitude, longitude: ov.longitude }
        : {}),
      coordinateSource: "ADMIN_PIN",
      geocodedAt: ov.updatedAt,
    };
  });
  return touched ? ({ ...obj, items: nextItems } as T) : payload;
}

type CacheEntry = {
  expiresAt: number;
  storeRef: CrawlerStore | null;
  value: ResolvedActiveCatalog<unknown>;
};

const cacheByKind = new Map<CrawlerKind, CacheEntry>();
const invalidationListeners = new Set<(kind?: CrawlerKind) => void>();

export function onCrawlerCacheInvalidated(listener: (kind?: CrawlerKind) => void): () => void {
  invalidationListeners.add(listener);
  return () => {
    invalidationListeners.delete(listener);
  };
}

export function invalidateCrawlerCache(kind?: CrawlerKind): void {
  if (kind) {
    cacheByKind.delete(kind);
  } else {
    cacheByKind.clear();
  }
  for (const listener of invalidationListeners) {
    try {
      listener(kind);
    } catch {
      // Never let a cache listener break invalidation.
    }
  }
}

export async function readActiveCatalog<T>(options: {
  kind: CrawlerKind;
  store?: CrawlerStore | null;
  schema: ZodType<T>;
  fallback: { data: T; crawledAt: string };
  now?: () => Date;
  bypassCache?: boolean;
}): Promise<ResolvedActiveCatalog<T>> {
  const now = options.now?.() ?? new Date();
  const storeRef = options.store ?? null;
  if (!options.bypassCache) {
    const cached = cacheByKind.get(options.kind);
    if (cached && cached.storeRef === storeRef && cached.expiresAt > now.getTime()) {
      const value = cached.value as ResolvedActiveCatalog<T>;
      return {
        ...value,
        staleness: computeCatalogStaleness(options.kind, value.crawledAt, now),
      };
    }
  }

  let excludedKeys = new Set<string>();
  let overrides: CrawlerItemOverrideRecord[] = [];
  if (options.store) {
    try {
      const [snapshot, exclusions, fetchedOverrides] = await Promise.all([
        options.store.getActiveSnapshot<unknown>(options.kind),
        options.store.listExclusions(options.kind),
        PLACE_OVERRIDE_KINDS.has(options.kind) && options.store.listItemOverrides
          ? options.store.listItemOverrides(options.kind).catch(() => [])
          : Promise.resolve([]),
      ]);
      excludedKeys = new Set(exclusions.map(item => item.itemKey));
      overrides = fetchedOverrides;

      if (snapshot) {
        const parsed = options.schema.safeParse(snapshot.payload);
        if (parsed.success) {
          const dataWithOverrides = applyItemOverridesToPayload(parsed.data, overrides);
          const resolved: ResolvedActiveCatalog<T> = {
            data: dataWithOverrides,
            source: "DB",
            version: snapshot.version,
            snapshotId: snapshot.id,
            crawledAt: snapshot.crawledAt,
            staleness: computeCatalogStaleness(options.kind, snapshot.crawledAt, now),
            excludedKeys,
          };
          cacheByKind.set(options.kind, {
            expiresAt: now.getTime() + CRAWLER_CACHE_TTL_MS,
            storeRef,
            value: resolved,
          });
          return resolved;
        }
      }
    } catch {
      // Never break traveler or planner flows on transient DB read errors: fall back to bundled snapshot.
    }
  }

  const fallbackResolved: ResolvedActiveCatalog<T> = {
    data: applyItemOverridesToPayload(options.fallback.data, overrides),
    source: "STATIC_FALLBACK",
    version: null,
    snapshotId: null,
    crawledAt: options.fallback.crawledAt,
    staleness: computeCatalogStaleness(options.kind, options.fallback.crawledAt, now),
    excludedKeys,
  };
  if (!options.bypassCache) {
    // Shorter cache for fallback (60s) so newly published DB snapshots appear rapidly.
    cacheByKind.set(options.kind, {
      expiresAt: now.getTime() + 60_000,
      storeRef,
      value: fallbackResolved,
    });
  }
  return fallbackResolved;
}
