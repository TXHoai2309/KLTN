import rawCatalog from "./crawled-flights-catalog.generated.json";
import { crawledFlightsCatalogSchema, type CrawledFlightsCatalog } from "./flights-contract";

export const CRAWLED_FLIGHTS_CATALOG: CrawledFlightsCatalog =
  crawledFlightsCatalogSchema.parse(rawCatalog);
