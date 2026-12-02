import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import {
  googleFlightsUrl,
  readTripsageResultTurns,
  skyscannerUrl,
  travelokaFlightsUrl,
  TripsageResultCards,
} from "../../components/tripsage-chat/tripsage-result-cards";
import { createInMemoryCrawlerStore } from "./crawler-store";
import { CRAWLED_FLIGHTS_CATALOG } from "./crawled-flights-catalog.generated";
import {
  crawledFlightsCatalogSchema,
  FLIGHT_CORRIDORS,
  FLIGHT_ORIGIN_CODES,
} from "./flights-contract";
import { computeLowestAllInFlightTotalVnd, createCrawledFlightLookup } from "./flights-lookup";
import { parseBestPriceFlightHtml } from "./flights-parser";
import { createTripsageExtraTools, type PriorFlightLookupRecord } from "../tripsage-chat/tripsage-extra-tools";
import { parseTripsageChatPriorFlightLookups } from "../tripsage-chat/tripsage-chat-service";
import { buildAccessLeg } from "../tripsage-chat/tripsage-access-leg";

describe("FLIGHTS 8-airport crawler, honest fare cards & cost injection (Ticket 05)", () => {
  it("parses BestPrice per-airline all-in fares and separates tax-excluded monthly calendar floors", () => {
    const html = `
      <div>TẦN SUẤT 67 chuyến/ngày Theo dữ liệu lịch bay</div>
      <p>Chuyến bay sớm nhất và muộn nhất trong ngày cất cánh lúc mấy giờ?</p>
      <p>Chuyến bay sớm nhất trong ngày khởi hành lúc 5h45 của Vietjet Air và chuyến bay muộn nhất khởi hành lúc 22h55 của Vietnam Airlines.</p>
      <table>
        <tr><th>Chủ nhật CN</th><th>Thứ 2 T2</th></tr>
        <tr><td>1 290 .000đ</td><td>2 490 .000đ</td></tr>
      </table>
      <table>
        <tr><td>Khoảng cách chặng</td><td>~ 626 km</td></tr>
        <tr><td>Thời gian bay</td><td>1 tiếng 20 phút</td></tr>
      </table>
      <table>
        <tr><th>Hãng hàng không</th><th>Giá vé một chiều</th><th>Giá vé khứ hồi</th></tr>
        <tr><td>Vietnam Airlines</td><td>1.834.000đ</td><td>3.506.000đ</td></tr>
        <tr><td>Vietjet Air</td><td>1.222.600đ</td><td>2.445.200đ</td></tr>
        <tr><td>Bamboo Airways</td><td>1.288.000đ</td><td>2.986.000đ</td></tr>
      </table>
    `;
    const dad = FLIGHT_CORRIDORS.find(c => c.originCode === "DAD")!;
    const parsed = parseBestPriceFlightHtml({
      html,
      corridor: dad,
      sourceKey: "flights-bestprice-dad",
      sourceUrl: "https://www.bestprice.vn/ve-may-bay/da-nang-di-ha-noi",
      fetchedAt: "2026-12-02T00:00:00.000Z",
    });

    expect(parsed).not.toBeNull();
    expect(parsed!.durationMinutes).toBe(80);
    expect(parsed!.dailyFrequency).toBe("67 chuyến/ngày");
    expect(parsed!.earliestDepartWindow).toBe("05:45");
    expect(parsed!.latestDepartWindow).toBe("22:55");
    expect(parsed!.airlineFares).toHaveLength(3);
    expect(parsed!.airlineFares.every(f => f.taxesIncluded === true)).toBe(true);
    expect(parsed!.lowestAllInOneWayVnd).toBe(1_222_600);
    expect(parsed!.lowestAllInRoundTripVnd).toBe(2_445_200);
    expect(parsed!.calendarDailyFloors).toEqual([
      { dayOfMonth: 1, baseFareVnd: 290_000, taxesIncluded: false },
      { dayOfMonth: 2, baseFareVnd: 490_000, taxesIncluded: false },
    ]);

    // Cost math MUST use all-in per-airline fare (2,445,200 × 2 = 4,890,400), NEVER tax-excluded 290,000!
    expect(computeLowestAllInFlightTotalVnd(parsed!, true, 2)).toBe(4_890_400);
    expect(computeLowestAllInFlightTotalVnd(parsed!, false, 3)).toBe(3_667_800);
  });

  it("covers all 8 domestic corridors to HAN in the bundled static snapshot", () => {
    const codes = new Set(CRAWLED_FLIGHTS_CATALOG.corridors.map(c => c.originCode));
    for (const code of FLIGHT_ORIGIN_CODES) {
      expect(codes.has(code), `Missing airport ${code}`).toBe(true);
    }
    for (const corridor of CRAWLED_FLIGHTS_CATALOG.corridors) {
      expect(corridor.airlineFares.length).toBeGreaterThan(0);
      expect(corridor.lowestAllInOneWayVnd).toBeGreaterThan(300_000);
    }
  });

  it("injects only lowest per-airline all-in fare into searchFlights & prior lookups, renders honest table + quick links + > 3d staleness", async () => {
    const emitted: unknown[] = [];
    const injected: PriorFlightLookupRecord[] = [];
    const lookup = createCrawledFlightLookup({
      now: () => new Date("2027-01-10T00:00:00.000Z"), // > 3 days after generatedAt -> stale
    });

    const tools = createTripsageExtraTools({
      features: new Set(["flights"]),
      flights: () => lookup,
      homeCity: () => "Đà Nẵng",
      emitFlights: part => emitted.push({ type: "data-flights", id: "flights-1", data: part }),
      onFlightLookupResult: rec => injected.push(rec),
      now: () => new Date("2026-12-02T00:00:00.000Z"),
    });

    const result = await tools.searchFlights!.execute!(
      { originAirport: null, departureDate: "2026-12-10", returnDate: "2026-12-14", adults: 2, nonStop: null },
      { toolCallId: "f1", messages: [], context: {} } as never,
    );

    expect(result).toMatchObject({
      ok: true,
      originAirport: "DAD",
      destinationAirport: "HAN",
      roundTrip: true,
      sourceMode: "CRAWLED",
    });

    const dad = CRAWLED_FLIGHTS_CATALOG.corridors.find(c => c.originCode === "DAD")!;
    const expectedAllIn = computeLowestAllInFlightTotalVnd(dad, true, 2)!;
    const minCalFloor = Math.min(...dad.calendarDailyFloors.map(d => d.baseFareVnd));

    expect(injected).toHaveLength(1);
    expect(Number(injected[0]!.cheapestTotal)).toBe(expectedAllIn);
    expect(Number(injected[0]!.cheapestTotal)).toBeGreaterThan(minCalFloor * 2);

    // Cross-turn prior lookup extraction also recovers the all-in total cleanly.
    const parsedPrior = parseTripsageChatPriorFlightLookups({
      messages: [{ id: "a1", role: "assistant", parts: emitted }],
    });
    expect(parsedPrior).toHaveLength(1);
    expect(parsedPrior[0]!.cheapestTotal).toBe(String(expectedAllIn));

    // Render FlightsCard and verify honest fare table + tax-excluded label + quick links + zero fabricated flight codes!
    const { turns } = readTripsageResultTurns([{ id: "m1", role: "assistant", parts: emitted }]);
    const part = turns.get("m1")![0]!;
    expect(part.type).toBe("data-flights");
    if (part.type === "data-flights") {
      expect(googleFlightsUrl(part.data)).toContain("Flights%20from%20DAD%20to%20HAN%20on%202026-12-10%20through%202026-12-14");
      expect(skyscannerUrl(part.data)).toContain("/dad/han/261210/261214/?currency=VND&adultsv2=2");
      expect(travelokaFlightsUrl(part.data)).toContain("ap=DAD.HAN&dt=10-12-2026.14-12-2026&ps=2.0.0");
    }

    const html = renderToStaticMarkup(createElement(TripsageResultCards, { parts: turns.get("m1") ?? [] })).replaceAll("\u00a0", " ");
    expect(html).toContain("Hãng hàng không");
    expect(html).toContain("Vietjet Air");
    expect(html).toContain("Vietnam Airlines");
    expect(html).toContain("chưa gồm thuế phí");
    expect(html).toContain("có thể đã cũ (&gt; 3 ngày)");
    expect(html).toContain("Xem chuyến trên Google Flights ↗");
    expect(html).toContain("Skyscanner ↗");
    expect(html).toContain("Traveloka ↗");
    expect(html).toContain("https://www.vietnamairlines.com/vn/vi/home");
    expect(html).not.toMatch(/\bVN\d{3}\b/u);
    expect(html).not.toContain("SerpApi");
  });

  it("respects Admin Crawler exclusion for flight corridors", async () => {
    const store = createInMemoryCrawlerStore();
    const lock = await store.acquireRunLock({ target: "FLIGHTS", trigger: "ADMIN" });
    expect(lock.ok).toBe(true);
    if (!lock.ok) return;
    await store.publishSnapshot({
      kind: "FLIGHTS",
      jobId: lock.job.id,
      payload: CRAWLED_FLIGHTS_CATALOG,
      schema: crawledFlightsCatalogSchema,
      sourceCount: 8,
      itemCount: 8,
      carriedForwardSources: 0,
      crawledAt: CRAWLED_FLIGHTS_CATALOG.generatedAt,
    });
    await store.addExclusion({
      kind: "FLIGHTS",
      itemKey: "flights:VII-HAN",
      itemLabel: "Vinh (VII) → HAN",
      reason: "Tạm ẩn tuyến",
    });

    const lookup = createCrawledFlightLookup({ store, now: () => new Date(CRAWLED_FLIGHTS_CATALOG.generatedAt) });
    const excluded = await lookup({ origin: "VII", destination: "HAN", departureDate: "2026-12-10", adults: 1 });
    expect(excluded.status).toBe("NO_RESULTS");

    const allowed = await lookup({ origin: "SGN", destination: "HAN", departureDate: "2026-12-10", adults: 1 });
    expect(allowed.status).toBe("RESULTS");
  });

  it("grounds crawled coach/rail fares & durations and flight durations automatically in buildAccessLeg", () => {
    const leg = buildAccessLeg(
      {
        hubId: "HA_GIANG_CITY",
        outbound: [
          { mode: "TRAIN", from: "Đà Nẵng", to: "Hà Nội", durationMinutes: 0, priceVndPerPerson: 0 },
          { mode: "SLEEPER_BUS", from: "Hà Nội", to: "TP Hà Giang", durationMinutes: 0, priceVndPerPerson: 0 },
        ],
        return: [
          { mode: "SLEEPER_BUS", from: "TP Hà Giang", to: "Hà Nội", durationMinutes: 0, priceVndPerPerson: 0 },
          { mode: "TRAIN", from: "Hà Nội", to: "Đà Nẵng", durationMinutes: 0, priceVndPerPerson: 0 },
        ],
      },
      "Đà Nẵng",
      2,
    );
    expect(leg.missingPriceSegments).toBeUndefined();
    expect(leg.outbound[0]!.priceSource).toBe("ESTIMATE");
    expect(leg.outbound[0]!.priceVndPerPerson).toBeGreaterThan(300_000);
    expect(leg.outbound[0]!.durationMinutes).toBeGreaterThanOrEqual(900);
    expect(leg.outbound[1]!.durationMinutes).toBeGreaterThanOrEqual(300);

    const hpBus = buildAccessLeg(
      {
        hubId: "HA_GIANG_CITY",
        outbound: [{ mode: "SLEEPER_BUS", from: "Hải Phòng", to: "TP Hà Giang", durationMinutes: 0, priceVndPerPerson: 0 }],
        return: [{ mode: "SLEEPER_BUS", from: "TP Hà Giang", to: "Hải Phòng", durationMinutes: 0, priceVndPerPerson: 0 }],
      },
      "Hải Phòng",
      2,
    );
    expect(hpBus.missingPriceSegments).toBeUndefined();
    expect(hpBus.outbound[0]!.priceSource).toBe("ESTIMATE");
    expect(hpBus.outbound[0]!.durationMinutes).toBeGreaterThanOrEqual(400);
  });
});
