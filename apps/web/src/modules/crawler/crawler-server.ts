import "server-only";
import { db } from "../../services";
import { createPrismaCrawlerStore, type CrawlerStore } from "./crawler-store";

let cachedStore: CrawlerStore | null = null;

export function getServerCrawlerStore(): CrawlerStore {
  cachedStore ??= createPrismaCrawlerStore(db);
  return cachedStore;
}

/** Loads active Explore destination names + aliases so `ACTIVITIES` crawl never duplicates Explore DB. */
export async function getLiveExploreDestinationNames(): Promise<string[]> {
  try {
    const rows = await db.destination.findMany({
      where: { visibility: "VISIBLE", deletedAt: null },
      select: { name: true, aliases: true },
    });
    const out: string[] = [];
    for (const r of rows) {
      if (r.name && !r.name.startsWith("[TEST]")) out.push(r.name);
      for (const alias of r.aliases ?? []) {
        if (alias) out.push(alias);
      }
    }
    return out;
  } catch {
    return [];
  }
}
