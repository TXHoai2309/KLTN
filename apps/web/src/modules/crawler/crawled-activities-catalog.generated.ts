import rawCatalog from "./crawled-activities-catalog.generated.json";
import { crawledActivitiesCatalogSchema, type CrawledActivitiesCatalog } from "./activities-contract";

export const CRAWLED_ACTIVITIES_CATALOG: CrawledActivitiesCatalog =
  crawledActivitiesCatalogSchema.parse(rawCatalog);
