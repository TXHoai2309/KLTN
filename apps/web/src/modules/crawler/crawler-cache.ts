import type { ZodType } from "zod";
import {
  CRAWLER_CACHE_TTL_MS,
  computeCatalogStaleness,
  type CatalogStalenessInfo,
  type CrawlerKind,
} from "./crawler-contract";
import type { CrawlerStore } from "./crawler-store";

export type ResolvedActiveCatalog<T> = {
  data: T;
  source: "DB" | "STATIC_FALLBACK";
  version: number | null;
  snapshotId: string | null;
  crawledAt: string;
  staleness: CatalogStalenessInfo;
  excludedKeys: ReadonlySet<string>;
};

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
  if (options.store) {
    try {
      const [snapshot, exclusions] = await Promise.all([
        options.store.getActiveSnapshot<unknown>(options.kind),
        options.store.listExclusions(options.kind),
      ]);
      excludedKeys = new Set(exclusions.map(item => item.itemKey));

      if (snapshot) {
        const parsed = options.schema.safeParse(snapshot.payload);
        if (parsed.success) {
          const resolved: ResolvedActiveCatalog<T> = {
            data: parsed.data,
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
    data: options.fallback.data,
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
