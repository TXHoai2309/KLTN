import type { CrawledLodgingCatalog } from "./lodging-contract";
import rawData from "./crawled-lodging-catalog.generated.json";

export const CRAWLED_LODGING_CATALOG = rawData as unknown as CrawledLodgingCatalog;
