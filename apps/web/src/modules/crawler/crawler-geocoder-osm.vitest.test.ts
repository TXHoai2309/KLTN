import { describe, expect, it, vi } from "vitest";
import { formatSuggestionPlaceMeta } from "@/components/tripsage-chat/tripsage-timeline-view";
import {
  buildPlacePreviewEmbedUrl,
  buildPlacePreviewExternalUrl,
  type PlacePreviewTarget,
} from "@/lib/place-preview-url";
import { PoliteFetcher } from "../transit-crawler/polite-fetcher";
import { matchClusterInText } from "./ha-giang-clusters";
import {
  buildCrawledGoogleMapsUrl,
  buildGeocodeQueries,
  enrichCrawledPlacesWithGeocoding,
  extractGoogleMapsFromHtml,
  isJunkCrawledPlaceName,
  matchLocalOsmPoi,
  resolveAdminGoogleMapsOverride,
  selectBestGooglePlaceCandidate,
  stripEditorialTagline,
  validateGeocodeCandidate,
  type GeocodableCrawledPlace,
} from "./crawler-geocoder";
import { applyItemOverridesToPayload } from "./crawler-cache";
import {
  removeCrawlerItemOverride,
  upsertCrawlerItemOverride,
} from "./crawler-orchestrator";
import { createInMemoryCrawlerStore } from "./crawler-store";
import {
  fetchHaGiangOsmPois,
  osmPoisToActivityItems,
  osmPoisToDiningItems,
  osmPoisToLodgingItems,
  osmPoisToRentalItems,
  parseOverpassHaGiangPayload,
} from "./osm-overpass";
import { LODGING_SOURCE_DEFINITIONS, runLodgingCrawl } from "./lodging-runner";

describe("ADR-71: OpenStreetMap Overpass parser & failover", () => {
  it("parses valid Hà Giang POIs across 4 domains while filtering CJK border names, generic noise, and Explore duplicates", () => {
    const raw = {
      elements: [
        {
          type: "node",
          id: 101,
          lat: 23.11763,
          lon: 105.14284,
          tags: {
            tourism: "guest_house",
            name: "Yen Minh Eco Homestay",
            phone: "0979682322",
            "addr:street": "Trần Hưng Đạo",
            "addr:district": "Yên Minh",
          },
        },
        {
          type: "node",
          id: 102,
          lat: 22.7541,
          lon: 105.2882,
          tags: {
            amenity: "restaurant",
            name: "Quán Cá Suối Sông Gâm",
            opening_hours: "Mo-Su 07:00-21:00",
            cuisine: "vietnamese",
          },
        },
        {
          type: "way",
          id: 103,
          center: { lat: 23.2791, lon: 105.3622 },
          tags: {
            tourism: "viewpoint",
            name: "Đồn Cao Đồng Văn",
          },
        },
        {
          type: "node",
          id: 104,
          lat: 23.2783,
          lon: 105.3614,
          tags: {
            tourism: "attraction",
            name: "Phố cổ Đồng Văn", // canonical Explore destination -> must be dropped in ACTIVITIES
          },
        },
        {
          type: "node",
          id: 105,
          lat: 22.81862,
          lon: 104.98585,
          tags: {
            shop: "motorcycle_rental",
            name: "Bong Motorbike Rental",
            phone: "0888526606",
            opening_hours: "24/7",
          },
        },
        {
          type: "node",
          id: 106,
          lat: 23.39,
          lon: 105.35,
          tags: {
            tourism: "hotel",
            name: "麻栗坡大酒店", // Chinese border hotel -> must be dropped
          },
        },
        {
          type: "node",
          id: 107,
          lat: 22.82365,
          lon: 104.9856,
          tags: {
            amenity: "bar",
            name: "Bia Hoi", // generic noise -> must be dropped
          },
        },
        {
          type: "node",
          id: 108,
          lat: 23.06589,
          lon: 104.99039,
          tags: {
            amenity: "marketplace",
            name: "Market", // generic noise -> must be dropped
          },
        },
      ],
    };

    const pois = parseOverpassHaGiangPayload(raw);
    expect(pois).toHaveLength(5);

    const lodgings = osmPoisToLodgingItems(pois, "2026-12-03T00:00:00.000Z");
    expect(lodgings).toHaveLength(1);
    expect(lodgings[0]).toMatchObject({
      name: "Yen Minh Eco Homestay",
      clusterId: "yen-minh",
      latitude: 23.11763,
      longitude: 105.14284,
      coordinateSource: "OSM_OVERPASS",
      phone: "0979.682.322",
    });
    expect(lodgings[0]!.googleMapsUrl).toContain("https://www.google.com/maps/search/?api=1&query=");

    const dining = osmPoisToDiningItems(pois, "2026-12-03T00:00:00.000Z");
    expect(dining).toHaveLength(1);
    expect(dining[0]).toMatchObject({
      name: "Quán Cá Suối Sông Gâm",
      clusterId: "bac-me",
      openingHours: "07:00 – 21:00",
      coordinateSource: "OSM_OVERPASS",
    });

    const activities = osmPoisToActivityItems(pois, "2026-12-03T00:00:00.000Z");
    expect(activities.map(a => a.name)).toEqual(["Đồn Cao Đồng Văn"]);

    const rentals = osmPoisToRentalItems(pois, "2026-12-03T00:00:00.000Z");
    expect(rentals).toHaveLength(1);
    expect(rentals[0]).toMatchObject({
      name: "Bong Motorbike Rental",
      clusterId: "tp-ha-giang",
      openingHours: "Mở cả ngày",
      coordinateSource: "OSM_OVERPASS",
    });
  });

  it("fails over cleanly to the next Overpass mirror when the primary returns HTTP 502", async () => {
    const fakeFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("mirror-1")) {
        return new Response("Bad Gateway", { status: 502 });
      }
      return new Response(
        JSON.stringify({
          elements: [
            {
              type: "node",
              id: 201,
              lat: 23.27781,
              lon: 105.36119,
              tags: { tourism: "hotel", name: "Thien Huong Hotel" },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const outcome = await fetchHaGiangOsmPois({
      fetcher: fakeFetch,
      endpoints: ["https://mirror-1.test/api/interpreter", "https://mirror-2.test/api/interpreter"],
      now: () => new Date("2026-12-03T01:00:00.000Z"),
    });

    expect(outcome.status).toBe("OK");
    if (outcome.status === "OK") {
      expect(outcome.endpoint).toBe("https://mirror-2.test/api/interpreter");
      expect(outcome.pois).toHaveLength(1);
      expect(outcome.pois[0]!.name).toBe("Thien Huong Hotel");
    }
  });
});

describe("ADR-71: Deterministic 4-layer geocoding Sanity Gate, HTML extractor & DB cache", () => {
  it("extracts valid HTML Google Maps coordinates inside cluster radius and rejects out-of-cluster links", () => {
    const htmlGood = `<p>Xem bản đồ: <a href="https://www.google.com/maps/place/Hmong+Village/@23.07013,105.02748,17z">Maps</a></p>`;
    const good = extractGoogleMapsFromHtml(htmlGood, "quan-ba");
    expect(good).toEqual({
      url: "https://www.google.com/maps/place/Hmong+Village/@23.07013,105.02748,17z",
      latitude: 23.07013,
      longitude: 105.02748,
    });

    const htmlFar = `<p><a href="https://www.google.com/maps/@21.0285,105.8542,15z">Hà Nội</a></p>`;
    const far = extractGoogleMapsFromHtml(htmlFar, "dong-van");
    expect(far.latitude).toBeNull();
    expect(far.longitude).toBeNull();
  });

  it("enforces all 4 Sanity Gate checks (bbox, anti-centroid, <= 25km cluster, identity token match)", () => {
    // 1. Rejects locality centroid (real Stadia failure case on "31 Phố Cổ, Đồng Văn")
    expect(
      validateGeocodeCandidate(
        {
          provider: "STADIA",
          latitude: 22.83333,
          longitude: 104.98333,
          name: "Hà Giang",
          displayName: "Hà Giang, Việt Nam",
          layer: "locality",
          precision: "centroid",
        },
        {
          name: "Bánh Cuốn Bà Hà",
          address: "31 Phố Cổ, Đồng Văn, Hà Giang",
          clusterId: "dong-van",
          queryMode: "NAME_AND_ADDRESS",
        },
      ),
    ).toBe(false);

    // 2. Rejects wrong-cluster POI (> 25 km away: Mèo Vạc result for Lũng Cú homestay)
    expect(
      validateGeocodeCandidate(
        {
          provider: "STADIA",
          latitude: 23.16479,
          longitude: 105.40537,
          name: "Cammy Lolo Homestay",
          displayName: "Cammy Lolo Homestay, Meo Vac, Hà Giang",
          layer: "poi",
          precision: "point",
        },
        {
          name: "Lolo Village Homestay",
          address: "Làng Lô Lô Chải, Xã Lũng Cú, Đồng Văn, Hà Giang",
          clusterId: "lung-cu",
          queryMode: "NAME_AND_ADDRESS",
        },
      ),
    ).toBe(false);

    // 3. Rejects different-name neighbor POI in same village
    expect(
      validateGeocodeCandidate(
        {
          provider: "STADIA",
          latitude: 23.36437,
          longitude: 105.30999,
          name: "The lover lôlô Chải",
          displayName: "The lover lôlô Chải, Dong Van, Hà Giang",
          layer: "poi",
          precision: "point",
        },
        {
          name: "Lolo Village Homestay",
          address: "Làng Lô Lô Chải, Xã Lũng Cú, Đồng Văn, Hà Giang",
          clusterId: "lung-cu",
          queryMode: "NAME_AND_ADDRESS",
        },
      ),
    ).toBe(false);

    // 4. Accepts authentic matching POI inside cluster
    expect(
      validateGeocodeCandidate(
        {
          provider: "STADIA",
          latitude: 23.07013,
          longitude: 105.02748,
          name: "H'mong village resort",
          displayName: "H'mong village resort, Quan Ba, Hà Giang",
          layer: "poi",
          precision: "point",
        },
        {
          name: "H'mong Village Resort",
          address: "Khu Tráng Kìm, xã Đông Hà, Quản Bạ, Hà Giang",
          clusterId: "quan-ba",
          queryMode: "NAME_AND_ADDRESS",
        },
      ),
    ).toBe(true);

    // 5. Accepts concrete street match when street appears in raw address
    expect(
      validateGeocodeCandidate(
        {
          provider: "STADIA",
          latitude: 23.2779,
          longitude: 105.3609,
          name: "Nguyễn Trãi",
          displayName: "Nguyễn Trãi, Đồng Văn, Hà Giang",
          layer: "street",
          precision: "point",
          street: "Nguyễn Trãi",
        },
        {
          name: "Cà phê Phố cổ Đồng Văn",
          address: "02 đường Nguyễn Trãi, Đồng Văn, Hà Giang",
          clusterId: "dong-van",
          queryMode: "ADDRESS_ONLY",
        },
      ),
    ).toBe(true);
  });

  it("caches HIT (90d) and MISS (14d) in CrawlerStore so repeat runs make 0 live calls", async () => {
    const store = createInMemoryCrawlerStore({ now: () => new Date("2026-12-03T01:00:00.000Z") });
    let fetchCalls = 0;
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      fetchCalls += 1;
      const parsedUrl = new URL(String(input));
      const textParam = parsedUrl.searchParams.get("text") ?? parsedUrl.searchParams.get("q") ?? "";
      if (parsedUrl.hostname.includes("api.stadiamaps.com") && textParam.includes("H'mong Village")) {
        return new Response(
          JSON.stringify({
            features: [
              {
                geometry: { coordinates: [105.027484, 23.070129] },
                properties: {
                  name: "H'mong village resort",
                  layer: "poi",
                  precision: "point",
                  coarse_location: "Quan Ba, Hà Giang",
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify(parsedUrl.hostname.includes("stadia") ? { features: [] } : []), { status: 200 });
    }) as unknown as typeof fetch;

    const inputItems: GeocodableCrawledPlace[] = [
      {
        itemKey: "lodging:quan-ba:h-mong-village-resort",
        name: "H'mong Village Resort",
        clusterId: "quan-ba",
        clusterName: "Quản Bạ",
        address: "Khu Tráng Kìm, Quản Bạ, Hà Giang",
        latitude: 23.0588,
        longitude: 105.0432,
      },
      {
        itemKey: "lodging:dong-van:unknown-homestay-xyz",
        name: "Unknown Homestay XYZ",
        clusterId: "dong-van",
        clusterName: "Đồng Văn",
        address: null,
        latitude: 23.2783,
        longitude: 105.3614,
      },
    ];

    const first = await enrichCrawledPlacesWithGeocoding({
      items: inputItems,
      store,
      providers: {
        stadiaApiKey: "test-stadia-key",
        nominatimContact: "test@example.com",
        fetcher: mockFetch,
        stadiaDelayMs: 0,
        nominatimDelayMs: 0,
      },
      now: () => new Date("2026-12-03T01:00:00.000Z"),
    });

    expect(first.items[0]).toMatchObject({
      latitude: 23.07013,
      longitude: 105.02748,
      coordinateSource: "STADIA",
    });
    expect(first.items[0]!.googleMapsUrl).toContain("H'mong%20Village%20Resort");
    expect(first.items[1]).toMatchObject({
      latitude: 23.2783,
      longitude: 105.3614,
      coordinateSource: "CLUSTER_FALLBACK",
    });
    expect(first.stats.liveGeocoded).toBe(1);
    expect(first.stats.liveMisses).toBe(1);
    const callsAfterFirst = fetchCalls;
    expect(callsAfterFirst).toBeGreaterThan(0);

    // Second run with same DB cache -> ZERO live HTTP calls!
    const second = await enrichCrawledPlacesWithGeocoding({
      items: inputItems,
      store,
      providers: {
        stadiaApiKey: "test-stadia-key",
        nominatimContact: "test@example.com",
        fetcher: mockFetch,
        stadiaDelayMs: 0,
        nominatimDelayMs: 0,
      },
      now: () => new Date("2026-12-04T01:00:00.000Z"),
    });

    expect(fetchCalls).toBe(callsAfterFirst);
    expect(second.stats.cacheHits).toBe(1);
    expect(second.stats.cacheMisses).toBe(1);
    expect(second.items[0]!.latitude).toBe(23.07013);
    expect(second.items[0]!.coordinateSource).toBe("STADIA");
  });

  it("merges blog pricing with OSM GPS coordinates in runLodgingCrawl", async () => {
    const blogHtml = `
      <html><body>
        <h2>1. Yen Minh Eco Homestay</h2>
        <p>Địa chỉ: Thị trấn Yên Minh, Hà Giang. Giá phòng từ 350.000đ - 600.000đ/đêm. Hotline: 0979.682.322.</p>
      </body></html>
    `;
    const fakeTransport = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/robots.txt")) {
        return new Response("User-agent: *\nAllow: /\n", { status: 200 });
      }
      if (url.includes("atravel.vn/homestay-yen-minh")) {
        return new Response(blogHtml, { status: 200, headers: { "content-type": "text/html" } });
      }
      return new Response("<html><body></body></html>", { status: 200, headers: { "content-type": "text/html" } });
    }) as unknown as typeof fetch;

    const fakeOsmFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          elements: [
            {
              type: "node",
              id: 501,
              lat: 23.11942,
              lon: 105.13911,
              tags: { tourism: "guest_house", name: "Yen Minh Eco Homestay" },
            },
            {
              type: "node",
              id: 502,
              lat: 23.1201,
              lon: 105.1412,
              tags: { tourism: "hotel", name: "Thao Nguyen Hotel Yen Minh" },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    ) as unknown as typeof fetch;

    const fetcher = new PoliteFetcher({ fetcher: fakeTransport, minDelayMs: 0 });
    const disabledOtherSources = new Set(
      LODGING_SOURCE_DEFINITIONS
        .map(s => s.sourceKey)
        .filter(k => k !== "lodging:atravel-yen-minh" && k !== "lodging:osm-overpass-ha-giang"),
    );
    const res = await runLodgingCrawl({
      fetcher,
      disabledSourceKeys: disabledOtherSources,
      enableOsmOverpass: true,
      osmFetcher: fakeOsmFetch,
      now: () => new Date("2026-12-03T02:00:00.000Z"),
    });

    const mergedItem = res.catalog.items.find(i => i.name === "Yen Minh Eco Homestay");
    expect(mergedItem).toBeDefined();
    expect(mergedItem!.minVndPerNight).toBe(350_000);
    expect(mergedItem!.latitude).toBe(23.11942);
    expect(mergedItem!.longitude).toBe(105.13911);
    expect(mergedItem!.coordinateSource).toBe("OSM_OVERPASS");
    expect(mergedItem!.googleMapsUrl).toContain("https://www.google.com/maps/search/?api=1&query=");

    const osmOnly = res.catalog.items.find(i => i.name === "Thao Nguyen Hotel Yen Minh");
    expect(osmOnly).toBeDefined();
    expect(osmOnly!.coordinateSource).toBe("OSM_OVERPASS");
  });

  it("generates clean persisted map URLs and keyless PlacePreview embeds distinguishing exact vs cluster fallback", () => {
    const persisted = buildCrawledGoogleMapsUrl({
      name: "Bánh Cuốn Bà Hà",
      address: "31 Phố Cổ, Đồng Văn, Hà Giang",
      clusterName: "Đồng Văn",
    });
    expect(persisted).toBe(
      "https://www.google.com/maps/search/?api=1&query=B%C3%A1nh%20Cu%E1%BB%91n%20B%C3%A0%20H%C3%A0%2C%2031%20Ph%E1%BB%91%20C%E1%BB%95%2C%20%C4%90%E1%BB%93ng%20V%C4%83n%2C%20H%C3%A0%20Giang",
    );

    const exactTarget: PlacePreviewTarget = {
      kind: "GOOGLE_PLACE",
      name: "H'mong Village Resort",
      placeId: "crawled:lodging:quan-ba:h-mong-village-resort",
      latitude: 23.07013,
      longitude: 105.02748,
      address: "Khu Tráng Kìm, Quản Bạ, Hà Giang",
      verifiedGoogleMapsUrl: persisted,
      coordinatesExact: true,
    };
    expect(buildPlacePreviewEmbedUrl(exactTarget, null)).toBe(
      "https://maps.google.com/maps?q=23.07013%2C105.02748&z=15&output=embed",
    );
    expect(buildPlacePreviewExternalUrl(exactTarget)).toBe(persisted);

    const fallbackTarget: PlacePreviewTarget = {
      kind: "GOOGLE_PLACE",
      name: "Bánh Cuốn Bà Hà",
      placeId: "crawled:dining:dong-van:banh-cuon-ba-ha",
      latitude: 23.2783,
      longitude: 105.3614,
      address: "31 Phố Cổ, Đồng Văn, Hà Giang",
      verifiedGoogleMapsUrl: persisted,
      coordinatesExact: false,
    };
    expect(buildPlacePreviewEmbedUrl(fallbackTarget, null)).toBe(
      "https://maps.google.com/maps?q=B%C3%A1nh%20Cu%E1%BB%91n%20B%C3%A0%20H%C3%A0%2C%2031%20Ph%E1%BB%91%20C%E1%BB%95%2C%20%C4%90%E1%BB%93ng%20V%C4%83n%2C%20H%C3%A0%20Giang&z=15&output=embed",
    );

    // Query cascade works for both address-present (including NAME_AND_CLUSTER fallback) and address-null items
    expect(buildGeocodeQueries({ name: "Động Én", address: null, clusterName: "Bắc Mê" })).toEqual([
      { text: "Động Én, Bắc Mê, Hà Giang", mode: "NAME_AND_CLUSTER" },
    ]);
    const lyQuocThangQueries = buildGeocodeQueries({
      name: "Lý Quốc Thắng Homestay",
      address: "thôn Nặm, Đăm, Quản Bạ, Hà Giang",
      clusterName: "Quản Bạ",
    });
    expect(lyQuocThangQueries.map(q => q.mode)).toEqual(["NAME_AND_ADDRESS", "NAME_AND_CLUSTER", "ADDRESS_ONLY"]);
    expect(lyQuocThangQueries[0]!.text).toContain("thôn Nặm Đăm");
    expect(lyQuocThangQueries[1]!.text).toBe("Lý Quốc Thắng Homestay, Quản Bạ, Hà Giang");
  });

  it("assigns explicit TP Hà Giang wards and Sông Lô to tp-ha-giang without hijacking Đồng Văn streets, and hides artificial 0 km on fallback items", () => {
    expect(matchClusterInText("Nhà hàng Cá Sông Lô Sông Lô, tổ 6, Hà Giang")?.clusterId).toBe("tp-ha-giang");
    expect(matchClusterInText("Nhà hàng Ngói Đỏ Tổ 1, phường Nguyễn Trãi")?.clusterId).toBe("tp-ha-giang");
    expect(matchClusterInText("Nhà hàng Sông Núi Tổ 5, Phường Trần Phú")?.clusterId).toBe("tp-ha-giang");
    expect(matchClusterInText("Quán cô Cúc Đối Diện Bảo Hiểm Xã Hội, Thành Phố Hà Giang")?.clusterId).toBe("tp-ha-giang");
    // Đồng Văn street named Nguyễn Trãi stays in dong-van
    expect(matchClusterInText("Cà phê Phố cổ Đồng Văn 02 đường Nguyễn Trãi, Đồng Văn, Hà Giang")?.clusterId).toBe("dong-van");

    // Artificial 0 km on CLUSTER_FALLBACK hides "0 km" in favor of "cùng khu vực", while real distances render normally
    expect(
      formatSuggestionPlaceMeta("Lý Quốc Thắng Homestay", {
        placeId: "crawled:lodging:quan-ba:ly-quoc-thang",
        name: "Lý Quốc Thắng Homestay",
        distanceKm: 0,
        coordinatesExact: false,
      }),
    ).toBe(" · cùng khu vực");
    expect(
      formatSuggestionPlaceMeta("H'mong Village Resort", {
        placeId: "crawled:lodging:quan-ba:h-mong-village-resort",
        name: "H'mong Village Resort",
        distanceKm: 0.4,
        coordinatesExact: true,
      }),
    ).toBe(" · cách khoảng 0.4 km");
  });
});

describe("ADR-72: Google Places Text Search Pro pins, junk filtering & Admin overrides", () => {
  it("filters junk blog headings / spam OSM nodes, strips editorial taglines, and prevents commune-only OSM cross-matching", () => {
    expect(isJunkCrawledPlaceName("Những Homestay Hà Giang giá rẻ ngay trung tâm 2020")).toBe(true);
    expect(isJunkCrawledPlaceName("Đặc sản bánh cuốn Đồng Văn Hà Giang nổi tiếng")).toBe(true);
    expect(isJunkCrawledPlaceName("1 cave ngay đg")).toBe(true);
    expect(isJunkCrawledPlaceName("100 year old tree")).toBe(true);
    expect(isJunkCrawledPlaceName("Má Lé Homestay")).toBe(false);
    expect(isJunkCrawledPlaceName("Bà Hà - Bánh cuốn nóng")).toBe(false);

    expect(stripEditorialTagline("H’Mong Village – Khu nghỉ dưỡng mang “Tựa Sơn hướng Thủy”")).toBe(
      "H’Mong Village",
    );
    expect(stripEditorialTagline("Bà Hà - Bánh cuốn nóng")).toBe("Bà Hà - Bánh cuốn nóng");

    // Commune-only token overlap ("ma", "le") must NOT merge "Má Lé Homestay" with "Vieille Maison de Ma Lé"
    expect(
      matchLocalOsmPoi(
        { name: "Má Lé Homestay", clusterId: "dong-van" },
        [
          {
            name: "Vieille Maison de Ma Lé",
            clusterId: "dong-van",
            latitude: 23.3078,
            longitude: 105.30301,
          },
        ],
      ),
    ).toBeNull();
  });

  it("ranks main Google Places property ahead of Booking room sub-listings, caches 30d, and falls back to lat,lng on Google miss with OSM coords", async () => {
    const picked = selectBestGooglePlaceCandidate(
      [
        {
          id: "ChIJY5SKR-bjyzYRWXnc5LDcjgg",
          displayName: "Ma Le Homestay - Double Room with Shared Toilet",
          formattedAddress: "Mã Lé, Lũng Cú, Tuyên Quang",
          latitude: 23.30786,
          longitude: 105.30288,
          googleMapsUri: null,
          types: ["lodging", "establishment"],
        },
        {
          id: "ChIJmQg0aejjyzYRUxJLW0fFQkY",
          displayName: "Nhà Nghỉ Trọ Homestay Má Lé",
          formattedAddress: "8852+W4W, Lũng Cú, Tuyên Quang",
          latitude: 23.30985,
          longitude: 105.30034,
          googleMapsUri: null,
          types: ["private_guest_room", "lodging", "establishment"],
        },
      ],
      { name: "Má Lé Homestay", clusterId: "dong-van" },
    );
    expect(picked?.id).toBe("ChIJmQg0aejjyzYRUxJLW0fFQkY");

    const store = createInMemoryCrawlerStore({ now: () => new Date("2026-12-03T04:00:00.000Z") });
    let googleCalls = 0;
    const mockFetch = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      googleCalls += 1;
      const body = JSON.parse(String(init?.body ?? "{}")) as { textQuery?: string };
      if (body.textQuery?.includes("Má Lé")) {
        return new Response(
          JSON.stringify({
            places: [
              {
                id: "ChIJmQg0aejjyzYRUxJLW0fFQkY",
                displayName: { text: "Nhà Nghỉ Trọ Homestay Má Lé" },
                formattedAddress: "8852+W4W, Lũng Cú, Tuyên Quang",
                location: { latitude: 23.3098532, longitude: 105.3003405 },
                types: ["lodging", "establishment"],
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ places: [] }), { status: 200 });
    }) as unknown as typeof fetch;

    const items: GeocodableCrawledPlace[] = [
      {
        itemKey: "lodging:dong-van:ma-le-homestay",
        name: "Má Lé Homestay",
        clusterId: "dong-van",
        clusterName: "Đồng Văn",
        address: "Má Lé, Đồng Văn, Hà Giang",
        latitude: 23.3078,
        longitude: 105.30301,
        coordinateSource: "OSM_OVERPASS",
      },
      {
        itemKey: "dining:bac-me:quan-bi-mat-osm",
        name: "Quán Bí Mật OSM",
        clusterId: "bac-me",
        clusterName: "Bắc Mê",
        address: null,
        latitude: 22.7541,
        longitude: 105.2882,
        coordinateSource: "OSM_OVERPASS",
        sourceKey: "dining:osm-overpass-ha-giang",
      },
    ];

    const first = await enrichCrawledPlacesWithGeocoding({
      items,
      store,
      providers: {
        googleMapsApiKey: "test-google-key",
        stadiaApiKey: null,
        nominatimContact: null,
        fetcher: mockFetch,
        googlePlacesDelayMs: 0,
      },
      now: () => new Date("2026-12-03T04:00:00.000Z"),
    });

    expect(googleCalls).toBe(2);
    expect(first.items[0]).toMatchObject({
      coordinateSource: "GOOGLE_PLACES",
      googlePlaceId: "ChIJmQg0aejjyzYRUxJLW0fFQkY",
      latitude: 23.30985,
      longitude: 105.30034,
    });
    expect(first.items[0]!.googleMapsUrl).toContain("query_place_id=ChIJmQg0aejjyzYRUxJLW0fFQkY");

    // Google miss + precise OSM coords -> direct coordinate pin URL (never zero-result text search!)
    expect(first.items[1]!.coordinateSource).toBe("OSM_OVERPASS");
    expect(first.items[1]!.googleMapsUrl).toBe(
      "https://www.google.com/maps/search/?api=1&query=22.7541,105.2882",
    );

    // Second run hits DB cache -> ZERO live Google Places calls!
    const second = await enrichCrawledPlacesWithGeocoding({
      items,
      store,
      providers: {
        googleMapsApiKey: "test-google-key",
        stadiaApiKey: null,
        nominatimContact: null,
        fetcher: mockFetch,
        googlePlacesDelayMs: 0,
      },
      now: () => new Date("2026-12-10T04:00:00.000Z"),
    });
    expect(googleCalls).toBe(2);
    expect(second.items[0]!.coordinateSource).toBe("GOOGLE_PLACES");
    expect(second.items[0]!.googlePlaceId).toBe("ChIJmQg0aejjyzYRUxJLW0fFQkY");
  });

  it("resolves Admin manual Google Maps pin overrides (including maps.app.goo.gl), applies immediately, and survives re-crawls", async () => {
    const fakeRedirectFetch = vi.fn(async () =>
      new Response(null, {
        status: 302,
        headers: {
          location:
            "https://www.google.com/maps/place/Nh%C3%A0+Ngh%E1%BB%89+Tr%E1%BB%8D+Homestay+M%C3%A1+L%C3%A9/@23.3098532,105.3078093,17z/data=!3m1!1s0x0!8m2!3d23.3098532!4d105.3003405",
        },
      }),
    ) as unknown as typeof fetch;

    const resolved = await resolveAdminGoogleMapsOverride({
      rawUrl: "https://maps.app.goo.gl/abc123XYZ",
      fetcher: fakeRedirectFetch,
    });
    expect(resolved.ok).toBe(true);
    if (resolved.ok) {
      // Prefers !3d...!4d... exact pin over @lat,lng viewport
      expect(resolved.latitude).toBe(23.30985);
      expect(resolved.longitude).toBe(105.30034);
    }

    // Rejects non-Google host (SSRF protection)
    const bad = await resolveAdminGoogleMapsOverride({
      rawUrl: "https://evil.example.com/maps/@23.3,105.3",
    });
    expect(bad.ok).toBe(false);

    // End-to-end store persistence + immediate payload overlay + survival through enrichCrawledPlacesWithGeocoding
    const store = createInMemoryCrawlerStore({ now: () => new Date("2026-12-03T04:10:00.000Z") });
    const upserted = await upsertCrawlerItemOverride({
      store,
      kind: "LODGING",
      itemKey: "lodging:dong-van:ma-le-homestay",
      itemLabel: "Má Lé Homestay",
      googleMapsUrl: "https://maps.app.goo.gl/abc123XYZ",
      note: "Đã xác nhận đúng vị trí",
      actorId: "admin-1",
      fetcher: fakeRedirectFetch,
    });
    expect(upserted.ok).toBe(true);
    if (!upserted.ok) return;

    const overlaid = applyItemOverridesToPayload(
      {
        items: [
          {
            itemKey: "lodging:dong-van:ma-le-homestay",
            name: "Má Lé Homestay",
            latitude: 23.2783,
            longitude: 105.3614,
            coordinateSource: "CLUSTER_FALLBACK",
            googleMapsUrl: "https://www.google.com/maps/search/?api=1&query=old",
          },
        ],
      },
      [upserted.override],
    );
    expect(overlaid.items[0]).toMatchObject({
      coordinateSource: "ADMIN_PIN",
      latitude: 23.30985,
      longitude: 105.30034,
    });

    const enriched = await enrichCrawledPlacesWithGeocoding<GeocodableCrawledPlace>({
      items: [
        {
          itemKey: "lodging:dong-van:ma-le-homestay",
          name: "Má Lé Homestay",
          clusterId: "dong-van",
          clusterName: "Đồng Văn",
          address: "Má Lé, Đồng Văn",
          latitude: 23.2783,
          longitude: 105.3614,
        },
      ],
      overrides: [upserted.override],
      disableLiveGeocoding: true,
    });
    expect(enriched.items[0]!.coordinateSource).toBe("ADMIN_PIN");
    expect(enriched.items[0]!.latitude).toBe(23.30985);
    expect(enriched.stats.adminPinned).toBe(1);

    const removed = await removeCrawlerItemOverride({
      store,
      kind: "LODGING",
      itemKey: "lodging:dong-van:ma-le-homestay",
    });
    expect(removed).toBe(true);
  });
});
