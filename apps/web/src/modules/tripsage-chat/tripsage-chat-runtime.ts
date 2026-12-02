import "server-only";
import { db } from "../../services";
import { ENV } from "../../env.server";
import { routingRegistry } from "../destination/destination-routing-registry";
import { retrievePlannerCandidates } from "../trip-planner/planner-candidates";
import { loadDestinationTravelTimeLookup } from "../trip-planner/destination-travel-cache";
import { createPostGisNearbyLookup } from "../destination/destination-spatial";
import { createRuntimeRouting } from "../map/runtime-routing";
import { createSnapshotFuelPriceLookup, type FuelPriceLookup } from "./tripsage-fuel-price";
import { getServerCrawlerStore } from "../crawler/crawler-server";
import { createCrawledFlightLookup } from "../crawler/flights-lookup";
import { createCrawledHotelLookup } from "../crawler/lodging-lookup";
import { createCrawledPlacesSearch } from "../crawler/crawled-places-lookup";
import { createPoliteWebLookup } from "../crawler/polite-web-lookup";
import { createGooglePlacesSearch, type PlacesSearch } from "./tripsage-places";
import { createFirecrawlWeb, type WebLookup } from "./tripsage-web";
import { createSerpApiFlightLookup, type FlightLookup } from "./tripsage-serpapi-flights";
import { createSerpApiHotelLookup, type HotelLookup } from "./tripsage-serpapi-hotels";
import { createSerpApiClient, parseSerpApiKeys, sharedSerpApiKeyState, type SerpApiClient } from "./tripsage-serpapi";
import type { LocalKnowledge, OriginLookup, TripsagePlanningDeps } from "./tripsage-chat-tools";
import { createAssistantConversationStore, type AssistantConversationStore } from "./assistant-conversation-store";
import { createQaRetriever } from "../ai/qa-retrieval";
import { originSearchDependencies } from "../trip-origin/origin-search-server";
import { tripReadDependencies } from "../trip-read/trip-read-server";

export { tripsageMemoryRuntime } from "../tripsage-memory/memory-runtime";

/** Owner-scoped persistence for unified assistant conversations (ADR-43 §6). */
export function tripsageConversationsRuntime(): AssistantConversationStore {
  return createAssistantConversationStore(db);
}

/** Same origin search (Vietnam coverage checked) as `/trips/new`; provider keys stay server-side. */
export function tripsageOriginSearchRuntime(): OriginLookup {
  return (query, signal) => originSearchDependencies.search({ query }, signal);
}

/** Server secret used to HMAC-sign origin candidates carried across turns. */
export function tripsageOriginSecretRuntime(): string {
  return ENV.BETTER_AUTH_SECRET;
}

/** Same candidate reader and routing provider (Stadia by default) as the existing planner. Provider keys stays server-side. */
export function tripsagePlanningRuntime(): TripsagePlanningDeps {
  const registry = routingRegistry(ENV.DATABASE_URL);
  return {
    candidates: () => retrievePlannerCandidates(db, undefined, registry.excludedIds),
    routes: createRuntimeRouting().routes,
    travelLookup: (transport, list) => loadDestinationTravelTimeLookup(db, list, transport),
    nearbyLookup: pool => createPostGisNearbyLookup(db, pool),
    now: () => new Date(),
  };
}

/** Zero-API crawled DINING/LODGING places search primary; Google Places strictly optional fallback for unknown landmarks & 115 medical emergencies (ADR-69). */
const sharedGooglePlacesFallback = createGooglePlacesSearch({ apiKey: () => ENV.GOOGLE_MAPS_API_KEY });
const sharedCrawledPlaces = createCrawledPlacesSearch({
  store: () => getServerCrawlerStore(),
  fallbackGooglePlaces: () => (ENV.GOOGLE_MAPS_API_KEY?.trim() ? sharedGooglePlacesFallback : undefined),
});

export function tripsagePlacesRuntime(): PlacesSearch {
  return sharedCrawledPlaces;
}

/** DB-snapshot fuel price lookup (ADR-69 Ticket 03): zero live external HTTP requests during chat. */
const sharedFuelPrice = createSnapshotFuelPriceLookup({ store: () => getServerCrawlerStore() });
export function tripsageFuelPriceRuntime(): FuelPriceLookup {
  return sharedFuelPrice;
}

/** Zero-Firecrawl PoliteFetcher scrape + local snapshot/RAG search primary; Firecrawl kept strictly optional when key is set (ADR-69 Ticket 07). */
const sharedFirecrawlOverride = createFirecrawlWeb({ apiKey: () => ENV.FIRECRAWL_API_KEY });
const sharedPoliteWeb = createPoliteWebLookup({
  store: () => getServerCrawlerStore(),
  localKnowledge: () => tripsageKnowledgeRuntime(),
  fallbackFirecrawlSearch: () => (ENV.FIRECRAWL_API_KEY?.trim() ? sharedFirecrawlOverride : undefined),
});

export function tripsageWebRuntime(): WebLookup {
  return sharedPoliteWeb;
}

/** Reviewed RAG documents through the public Q&A retriever (same eligibility rules); only titles, scores, and excerpt text leave it. */
export function tripsageKnowledgeRuntime(): LocalKnowledge {
  const retriever = createQaRetriever(db, { topK: 4, maxEvidenceTokens: 2000, minScore: 0.38, hybrid: true });
  return async (question, signal) => (await retriever.retrieve(question, [], signal)).map(evidence => ({
    title: evidence.citation.title,
    text: evidence.text,
    score: evidence.score,
  }));
}

export function tripsageSerpApiRuntime(): SerpApiClient | undefined {
  if (!parseSerpApiKeys(ENV.SERPAPI_API_KEYS).length) return undefined;
  return createSerpApiClient({
    apiKeys: () => ENV.SERPAPI_API_KEYS,
    state: sharedSerpApiKeyState,
  });
}

const sharedFlightLookup = createCrawledFlightLookup({
  store: () => getServerCrawlerStore(),
  fallbackSerpApi: () => {
    const client = tripsageSerpApiRuntime();
    return client ? createSerpApiFlightLookup(client) : undefined;
  },
});

export function tripsageFlightRuntime(): FlightLookup {
  return sharedFlightLookup;
}

const sharedHotelLookup = createCrawledHotelLookup({
  store: () => getServerCrawlerStore(),
  fallbackSerpApi: () => {
    const client = tripsageSerpApiRuntime();
    return client ? createSerpApiHotelLookup(client) : undefined;
  },
});

export function tripsageHotelRuntime(): HotelLookup {
  return sharedHotelLookup;
}

/** Owner-scoped saved-trip reads for the chat's listMyTrips / getMyTrip tools. */
export const tripsageTripReadRuntime = () => tripReadDependencies;

/** Active Neon crawled catalog store for live prompt transport tables and `lookupTravelLogistics` (ADR-69). */
export const tripsageCrawlerStoreRuntime = () => getServerCrawlerStore();
