import rawCatalog from "./crawled-dining-catalog.generated.json";
import { crawledDiningCatalogSchema, type CrawledDiningCatalog } from "./dining-contract";

export const CRAWLED_DINING_CATALOG: CrawledDiningCatalog =
  crawledDiningCatalogSchema.parse(rawCatalog);
