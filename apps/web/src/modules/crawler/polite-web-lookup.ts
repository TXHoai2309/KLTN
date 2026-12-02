import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { decodeHtmlEntities, stripHtmlToText } from "../transit-crawler/html-parser";
import { PoliteFetcher } from "../transit-crawler/polite-fetcher";
import { foldVietnamese } from "../transit-crawler/vi-transit-parser";
import { CRAWLED_TRANSIT_CATALOG } from "../transit-catalog/crawled-transit-catalog.generated";
import { crawledTransitCatalogSchema } from "../transit-catalog/transit-catalog-contract";
import type { LocalKnowledge } from "../tripsage-chat/tripsage-chat-tools";
import {
  isSafePublicHttpsUrl,
  sanitizeWebText,
  WEB_PAGE_MAX_CHARS,
  type WebLookup,
  type WebPageOutcome,
  type WebSearchHit,
  type WebSearchOutcome,
} from "../tripsage-chat/tripsage-web";
import { readActiveCatalog } from "./crawler-cache";
import type { CrawlerStore } from "./crawler-store";
import { CRAWLED_ACTIVITIES_CATALOG } from "./crawled-activities-catalog.generated";
import { CRAWLED_DINING_CATALOG } from "./crawled-dining-catalog.generated";
import { CRAWLED_FLIGHTS_CATALOG } from "./crawled-flights-catalog.generated";
import { CRAWLED_LODGING_CATALOG } from "./crawled-lodging-catalog.generated";
import { CRAWLED_RENTALS_CATALOG } from "./crawled-rentals-catalog.generated";
import { crawledActivitiesCatalogSchema } from "./activities-contract";
import { crawledDiningCatalogSchema } from "./dining-contract";
import { crawledFlightsCatalogSchema } from "./flights-contract";
import { crawledFuelCatalogSchema, STATIC_FUEL_CATALOG } from "./fuel-contract";
import { crawledLodgingCatalogSchema } from "./lodging-contract";
import { crawledRentalsCatalogSchema } from "./rentals-contract";

const SEARCH_LIMIT = 5;
const TITLE_MAX = 120;
const SNIPPET_MAX = 300;
const STOP_WORDS = new Set([
  "la", "va", "cua", "cho", "tai", "tu", "den", "voi", "nhung", "cac", "mot", "co", "khong",
  "duoc", "trong", "ngoai", "nao", "bao", "nhieu", "the", "gi", "khi", "ve", "o", "di", "ha", "giang",
]);

/**
 * Checks whether an IPv4 or IPv6 literal belongs to loopback, RFC1918 private, link-local,
 * CGNAT, multicast, or reserved space. Used as a DNS-resolution SSRF guard before outbound fetches.
 */
export function isPrivateOrReservedIp(address: string): boolean {
  const ip = address.trim().toLowerCase();
  const version = isIP(ip);
  if (version === 4) {
    const parts = ip.split(".").map(Number);
    if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts as [number, number, number, number];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / AWS/GCP metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
    if (a === 192 && b === 168) return true; // RFC1918
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmark
    if (a >= 224) return true; // multicast & reserved
    return false;
  }
  if (version === 6) {
    if (ip === "::" || ip === "::1") return true;
    if (ip.startsWith("fc") || ip.startsWith("fd")) return true; // ULA fc00::/7
    if (/^fe[89ab]/u.test(ip)) return true; // link-local fe80::/10
    if (ip.startsWith("ff")) return true; // multicast
    const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/u.exec(ip);
    if (mapped?.[1]) return isPrivateOrReservedIp(mapped[1]);
    return false;
  }
  return true;
}

export type HostDnsResolver = (hostname: string) => Promise<readonly { address: string }[]>;

async function resolvePublicHost(hostname: string, resolver: HostDnsResolver): Promise<boolean> {
  try {
    const records = await resolver(hostname);
    if (!records || records.length === 0) return false;
    return records.every(record => !isPrivateOrReservedIp(record.address));
  } catch {
    return false;
  }
}

type SearchCandidate = {
  url: string;
  title: string;
  snippet: string;
  searchText: string;
};

function tokenize(query: string): string[] {
  return foldVietnamese(query)
    .split(/\s+/u)
    .filter(token => token.length >= 2 && !STOP_WORDS.has(token));
}

function rankCandidate(foldedQuery: string, tokens: readonly string[], candidate: SearchCandidate): number {
  const hay = foldVietnamese(candidate.searchText);
  const words = new Set(hay.split(/\s+/u).filter(Boolean));
  let score = 0;
  if (foldedQuery.length >= 4 && hay.includes(foldedQuery)) score += 6;
  for (const token of tokens) {
    if (words.has(token)) score += 3;
    else if (token.length >= 4 && hay.includes(token)) score += 1;
  }
  return score;
}

function extractHtmlTitle(html: string): string {
  const m = /<title\b[^>]*>([\s\S]*?)<\/title>/iu.exec(html);
  return m?.[1] ? decodeHtmlEntities(stripHtmlToText(m[1])).trim() : "";
}

function extractMainHtmlText(html: string): string {
  const mainMatch = /<(?:main|article)\b[^>]*>([\s\S]*?)<\/(?:main|article)>/iu.exec(html);
  const target = mainMatch?.[1] ?? html;
  const cleaned = target
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, " ")
    .replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/giu, " ")
    .replace(/<header\b[^>]*>[\s\S]*?<\/header>/giu, " ")
    .replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/giu, " ")
    .replace(/<aside\b[^>]*>[\s\S]*?<\/aside>/giu, " ");
  return decodeHtmlEntities(stripHtmlToText(cleaned));
}

/**
 * Zero-Firecrawl `WebLookup` (ADR-69 Ticket 07):
 * - `scrape(url)`: Self-hosted polite page extraction via `PoliteFetcher` + public-HTTPS check +
 *   DNS private-IP SSRF guard + RFC 9309 `robots.txt` + anti-bot detection + HTML sanitization.
 * - `search(query)`: Ranked search across all 5 active `Catalog snapshot` datasets (`TRANSIT`,
 *   `LODGING`, `FLIGHTS`, `DINING`, `FUEL`) and reviewed RAG documents (never scraping Google Search).
 */
export function createPoliteWebLookup(options: {
  store?: (() => CrawlerStore | null) | CrawlerStore | null;
  fetcher?: PoliteFetcher;
  dnsResolver?: HostDnsResolver;
  localKnowledge?: (() => LocalKnowledge | undefined) | LocalKnowledge | null;
  fallbackFirecrawlSearch?: (() => WebLookup | undefined) | null;
  now?: () => Date;
} = {}): WebLookup {
  const fetcher = options.fetcher ?? new PoliteFetcher({ minDelayMs: 600, timeoutMs: 12_000, maxBytes: 2 * 1024 * 1024 });
  const dnsResolver: HostDnsResolver =
    options.dnsResolver ?? (async hostname => dnsLookup(hostname, { all: true }));

  const resolveKnowledge = (): LocalKnowledge | undefined => {
    if (!options.localKnowledge) return undefined;
    return typeof options.localKnowledge === "function" && options.localKnowledge.length === 0
      ? (options.localKnowledge as () => LocalKnowledge | undefined)()
      : (options.localKnowledge as LocalKnowledge);
  };

  return {
    async search(query, signal): Promise<WebSearchOutcome> {
      // Optional Firecrawl override ONLY when explicitly configured by the operator.
      const firecrawl = options.fallbackFirecrawlSearch?.();
      if (firecrawl) {
        const res = await firecrawl.search(query, signal);
        if (res.status === "RESULTS") return res;
      }

      const cleanedQuery = sanitizeWebText(query, 200);
      if (!cleanedQuery) return { status: "NO_RESULTS" };
      const foldedQuery = foldVietnamese(cleanedQuery);
      const tokens = tokenize(cleanedQuery);
      if (tokens.length === 0 && foldedQuery.length < 2) return { status: "NO_RESULTS" };

      const resolvedStore =
        typeof options.store === "function" ? options.store() : (options.store ?? null);

      const [transit, lodging, flights, dining, activities, rentals, fuel] = await Promise.all([
        readActiveCatalog({
          kind: "TRANSIT",
          store: resolvedStore,
          schema: crawledTransitCatalogSchema,
          fallback: { data: CRAWLED_TRANSIT_CATALOG, crawledAt: CRAWLED_TRANSIT_CATALOG.generatedAt },
          now: options.now,
        }),
        readActiveCatalog({
          kind: "LODGING",
          store: resolvedStore,
          schema: crawledLodgingCatalogSchema,
          fallback: { data: CRAWLED_LODGING_CATALOG, crawledAt: CRAWLED_LODGING_CATALOG.generatedAt },
          now: options.now,
        }),
        readActiveCatalog({
          kind: "FLIGHTS",
          store: resolvedStore,
          schema: crawledFlightsCatalogSchema,
          fallback: { data: CRAWLED_FLIGHTS_CATALOG, crawledAt: CRAWLED_FLIGHTS_CATALOG.generatedAt },
          now: options.now,
        }),
        readActiveCatalog({
          kind: "DINING",
          store: resolvedStore,
          schema: crawledDiningCatalogSchema,
          fallback: { data: CRAWLED_DINING_CATALOG, crawledAt: CRAWLED_DINING_CATALOG.generatedAt },
          now: options.now,
        }),
        readActiveCatalog({
          kind: "ACTIVITIES",
          store: resolvedStore,
          schema: crawledActivitiesCatalogSchema,
          fallback: { data: CRAWLED_ACTIVITIES_CATALOG, crawledAt: CRAWLED_ACTIVITIES_CATALOG.generatedAt },
          now: options.now,
        }),
        readActiveCatalog({
          kind: "RENTALS",
          store: resolvedStore,
          schema: crawledRentalsCatalogSchema,
          fallback: { data: CRAWLED_RENTALS_CATALOG, crawledAt: CRAWLED_RENTALS_CATALOG.generatedAt },
          now: options.now,
        }),
        readActiveCatalog({
          kind: "FUEL",
          store: resolvedStore,
          schema: crawledFuelCatalogSchema,
          fallback: { data: STATIC_FUEL_CATALOG, crawledAt: STATIC_FUEL_CATALOG.generatedAt },
          now: options.now,
        }),
      ]);

      const candidates: SearchCandidate[] = [];

      // 1. TRANSIT corridors (coach + rail)
      for (const coach of transit.data.coachCorridors) {
        const rawUrl = coach.sources[0]?.url ?? "";
        const url = isSafePublicHttpsUrl(rawUrl)?.href;
        if (!url) continue;
        const corridorLabel = `${coach.provinceName} → ${coach.toHub}`;
        const operators = coach.operators.map(o => o.name).join(", ");
        const pricePart =
          coach.minVnd != null
            ? `, giá ${coach.minVnd.toLocaleString("vi-VN")}${coach.maxVnd && coach.maxVnd !== coach.minVnd ? `–${coach.maxVnd.toLocaleString("vi-VN")}` : ""}đ`
            : "";
        const snippet = `Xe khách ${corridorLabel}: ${operators || "nhiều nhà xe"}${pricePart}.`;
        candidates.push({
          url,
          title: `Xe khách ${corridorLabel}`,
          snippet,
          searchText: `xe khach giuong nam nha xe ben xe ${corridorLabel} ${operators} ${snippet}`,
        });
      }
      for (const rail of transit.data.railCorridors) {
        const rawUrl = rail.sources[0]?.url ?? "";
        const url = isSafePublicHttpsUrl(rawUrl)?.href;
        if (!url) continue;
        const corridorLabel = `${rail.stationName} → ${rail.toStation}`;
        const trains = rail.trains.map(t => t.code).join(", ");
        const snippet = `Tàu hỏa ${corridorLabel}: mác tàu ${trains || "Thống Nhất"}, ~${rail.railDistanceKm} km.`;
        candidates.push({
          url,
          title: `Tàu hỏa ${corridorLabel}`,
          snippet,
          searchText: `tau hoa ga tau duong sat ${corridorLabel} ${trains} ${snippet}`,
        });
      }

      // 2. FLIGHTS corridors
      for (const corridor of flights.data.corridors) {
        if (flights.excludedKeys.has(corridor.itemKey)) continue;
        const url = isSafePublicHttpsUrl(corridor.sourceUrl)?.href;
        if (!url) continue;
        const airlines = corridor.airlineFares.map(a => `${a.airline}${a.oneWayVnd ? ` từ ${a.oneWayVnd.toLocaleString("vi-VN")}đ` : ""}`).join(", ");
        const snippet = `Vé máy bay ${corridor.originCity} (${corridor.originCode}) → Hà Nội (HAN), ${corridor.durationText}: ${airlines}.`;
        candidates.push({
          url,
          title: `Vé máy bay ${corridor.originCity} (${corridor.originCode}) đi Hà Nội (HAN)`,
          snippet,
          searchText: `ve may bay san bay chuyen bay ${corridor.originCity} ${corridor.originCode} HAN Ha Noi ${airlines}`,
        });
      }

      // 3. LODGING items
      for (const item of lodging.data.items) {
        if (lodging.excludedKeys.has(item.itemKey)) continue;
        const url = isSafePublicHttpsUrl(item.sourceUrl)?.href;
        if (!url) continue;
        const pricePart = item.minVndPerNight ? `, giá tham khảo từ ${item.minVndPerNight.toLocaleString("vi-VN")}đ/đêm` : "";
        const snippet = `${item.name} (${item.clusterName})${item.address ? ` — ${item.address}` : ""}${pricePart}.`;
        candidates.push({
          url,
          title: `${item.name} — ${item.clusterName}`,
          snippet,
          searchText: `homestay khach san nha nghi luu tru cho o ${item.name} ${item.clusterName} ${item.address ?? ""} ${item.roomSummary ?? ""}`,
        });
      }

      // 4. DINING items
      for (const item of dining.data.items) {
        if (dining.excludedKeys.has(item.itemKey)) continue;
        const url = isSafePublicHttpsUrl(item.sourceUrl)?.href;
        if (!url) continue;
        const spec = item.specialties.length > 0 ? ` — ${item.specialties.join(", ")}` : "";
        const snippet = `${item.name} (${item.clusterName})${item.address ? `, ${item.address}` : ""}${spec}.`;
        candidates.push({
          url,
          title: `${item.name} — ${item.clusterName}`,
          snippet,
          searchText: `quan an nha hang cafe ca phe dac san cho dem am thuc ${item.name} ${item.clusterName} ${item.address ?? ""} ${item.specialties.join(" ")}`,
        });
      }

      // 4b. ACTIVITIES (nearby sightseeing & check-in spots)
      for (const spot of activities.data.items) {
        if (activities.excludedKeys.has(spot.itemKey)) continue;
        const url = isSafePublicHttpsUrl(spot.sourceUrl)?.href;
        if (!url) continue;
        const extras = [spot.marketSchedule, spot.openingHours ? `Giờ: ${spot.openingHours}` : null, spot.ticketPrice ? `Vé: ${spot.ticketPrice}` : null].filter(Boolean).join(" · ");
        const snippet = `${spot.name} (${spot.clusterName})${spot.address ? `, ${spot.address}` : ""}${extras ? ` · ${extras}` : ""}${spot.highlight ? ` — ${spot.highlight}` : ""}.`;
        candidates.push({
          url,
          title: `${spot.name} — ${spot.clusterName}`,
          snippet,
          searchText: `diem tham quan check in vui choi cho phien thac lang ${spot.name} ${spot.clusterName} ${spot.address ?? ""} ${spot.marketSchedule ?? ""} ${spot.openingHours ?? ""} ${spot.highlight ?? ""}`,
        });
      }

      // 4c. RENTALS (motorbike & car rental shops in Hà Giang)
      for (const shop of rentals.data.items) {
        if (rentals.excludedKeys.has(shop.itemKey)) continue;
        const url = isSafePublicHttpsUrl(shop.sourceUrl)?.href;
        if (!url) continue;
        const pricePart = shop.minVndPerDay ? `, giá từ ${shop.minVndPerDay.toLocaleString("vi-VN")}đ/ngày` : "";
        const perks = [
          shop.earlyRestFree ? "có chỗ nghỉ/tắm miễn phí sáng sớm" : null,
          shop.busStationDelivery ? "giao xe gần bến xe" : null,
          shop.phone ? `SĐT ${shop.phone}` : null,
        ].filter(Boolean).join(" · ");
        const snippet = `Thuê xe ${shop.name} (${shop.clusterName})${pricePart}${perks ? ` · ${perks}` : ""}.`;
        candidates.push({
          url,
          title: `Thuê xe ${shop.name} — ${shop.clusterName}`,
          snippet,
          searchText: `thue xe may xe so xe con easy rider o to nghi tam mien phi ben xe ${shop.name} ${shop.clusterName} ${shop.address ?? ""} ${shop.vehicleModels.join(" ")} ${perks}`,
        });
      }

      // 5. FUEL Zone 2
      const activeFuelItems = fuel.data.items.filter(item => !fuel.excludedKeys.has(item.itemKey));
      if (activeFuelItems.length > 0) {
        const firstFuel = activeFuelItems[0]!;
        const fuelUrl = isSafePublicHttpsUrl(firstFuel.sourceUrl)?.href;
        if (fuelUrl) {
          const summary = activeFuelItems
            .map(item => `${item.fuelName}: ${item.zone2VndPerLiter.toLocaleString("vi-VN")}đ/lít`)
            .join(", ");
          const snippet = `Giá xăng dầu ${fuel.data.primarySourceLabel} (Hà Giang, ngày ${firstFuel.asOf}): ${summary}.`;
          candidates.push({
            url: fuelUrl,
            title: `Giá xăng dầu Vùng 2 Hà Giang (${firstFuel.asOf})`,
            snippet,
            searchText: `gia xang dau ron 95 ron 92 petrolimex vung 2 nhien lieu ${summary} ${snippet}`,
          });
        }
      }

      // 6. Optional reviewed RAG knowledge enrichment (boost matching URLs or append as context snippet on canonical page)
      const knowledge = resolveKnowledge();
      if (knowledge) {
        try {
          const ragHits = await knowledge(cleanedQuery, signal);
          if (ragHits.length > 0 && candidates.length > 0) {
            // Attach top RAG excerpt only if a safe public URL exists in the citation text or match against top crawled source.
            for (const rag of ragHits.slice(0, 2)) {
              const urlMatch = /https:\/\/[^\s)\]]+/u.exec(rag.text);
              const safeUrl = urlMatch ? isSafePublicHttpsUrl(urlMatch[0])?.href : null;
              if (safeUrl) {
                candidates.push({
                  url: safeUrl,
                  title: rag.title,
                  snippet: rag.text.slice(0, SNIPPET_MAX),
                  searchText: `${rag.title} ${rag.text}`,
                });
              }
            }
          }
        } catch {
          // Ignore transient RAG failures; crawled catalog hits still serve cleanly.
        }
      }

      const ranked = candidates
        .map(candidate => ({ candidate, score: rankCandidate(foldedQuery, tokens, candidate) }))
        .filter(entry => entry.score > 0)
        .sort((a, b) => b.score - a.score);

      const results: WebSearchHit[] = [];
      const seenUrls = new Set<string>();
      for (const { candidate } of ranked) {
        if (seenUrls.has(candidate.url)) continue;
        seenUrls.add(candidate.url);
        results.push({
          url: candidate.url,
          title: sanitizeWebText(candidate.title, TITLE_MAX),
          snippet: sanitizeWebText(candidate.snippet, SNIPPET_MAX),
        });
        if (results.length >= SEARCH_LIMIT) break;
      }

      return results.length > 0 ? { status: "RESULTS", results } : { status: "NO_RESULTS" };
    },

    async scrape(url, signal): Promise<WebPageOutcome> {
      const target = isSafePublicHttpsUrl(url);
      if (!target) return { status: "UNAVAILABLE" };

      // DNS private-IP SSRF guard before any outbound request touches the network.
      const isPublic = await resolvePublicHost(target.hostname, dnsResolver);
      if (!isPublic) return { status: "UNAVAILABLE" };

      const outcome = await fetcher.fetchHtml(target.href, { signal });
      if (outcome.status !== "OK") return { status: "UNAVAILABLE" };

      const finalUrl = isSafePublicHttpsUrl(outcome.finalUrl ?? target.href);
      if (!finalUrl) return { status: "UNAVAILABLE" };
      if (finalUrl.hostname !== target.hostname) {
        const finalPublic = await resolvePublicHost(finalUrl.hostname, dnsResolver);
        if (!finalPublic) return { status: "UNAVAILABLE" };
      }

      const rawTitle = extractHtmlTitle(outcome.html);
      const rawText = extractMainHtmlText(outcome.html);
      const cleaned = sanitizeWebText(rawText, WEB_PAGE_MAX_CHARS + 1);
      const truncated = cleaned.length > WEB_PAGE_MAX_CHARS;
      const text = truncated ? `${cleaned.slice(0, WEB_PAGE_MAX_CHARS - 1).trimEnd()}…` : cleaned;
      if (!text) return { status: "UNAVAILABLE" };

      return {
        status: "PAGE",
        url: finalUrl.href,
        title: sanitizeWebText(rawTitle, TITLE_MAX),
        text,
        truncated,
      };
    },
  };
}
