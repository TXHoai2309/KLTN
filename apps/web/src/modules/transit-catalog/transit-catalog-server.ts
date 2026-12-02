import "server-only";
import { readActiveCatalog, type ResolvedActiveCatalog } from "../crawler/crawler-cache";
import type { CrawlerStore } from "../crawler/crawler-store";
import { getServerCrawlerStore } from "../crawler/crawler-server";
import { applyTransitExclusions } from "../crawler/transit-runner";
import { CRAWLED_TRANSIT_CATALOG } from "./crawled-transit-catalog.generated";
import {
  crawledTransitCatalogSchema,
  type CrawledTransitCatalog,
} from "./transit-catalog-contract";
import { formatCrawledTransitCatalogForPrompt } from "./transit-catalog-service";

export async function getActiveTransitCatalog(options?: {
  store?: CrawlerStore | null;
  now?: () => Date;
  bypassCache?: boolean;
}): Promise<ResolvedActiveCatalog<CrawledTransitCatalog>> {
  const store = options?.store === undefined ? getServerCrawlerStore() : options.store;
  const resolved = await readActiveCatalog({
    kind: "TRANSIT",
    store,
    schema: crawledTransitCatalogSchema,
    fallback: {
      data: CRAWLED_TRANSIT_CATALOG,
      crawledAt: CRAWLED_TRANSIT_CATALOG.generatedAt,
    },
    now: options?.now,
    bypassCache: options?.bypassCache,
  });
  return {
    ...resolved,
    data: applyTransitExclusions(resolved.data, resolved.excludedKeys),
  };
}

export async function formatActiveTransitCatalogForPrompt(options?: {
  store?: CrawlerStore | null;
  now?: () => Date;
}): Promise<string> {
  const resolved = await getActiveTransitCatalog(options);
  return formatCrawledTransitCatalogForPrompt(resolved.data, resolved.staleness);
}
