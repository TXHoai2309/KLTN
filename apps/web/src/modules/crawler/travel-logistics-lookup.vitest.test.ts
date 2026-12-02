import { describe, expect, it, beforeEach } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createInMemoryCrawlerStore } from "./crawler-store";
import { invalidateCrawlerCache } from "./crawler-cache";
import { crawledRentalsCatalogSchema } from "./rentals-contract";
import { CRAWLED_RENTALS_CATALOG } from "./crawled-rentals-catalog.generated";
import { crawledActivitiesCatalogSchema } from "./activities-contract";
import { CRAWLED_ACTIVITIES_CATALOG } from "./crawled-activities-catalog.generated";
import { crawledTransitCatalogSchema } from "../transit-catalog/transit-catalog-contract";
import { CRAWLED_TRANSIT_CATALOG } from "../transit-catalog/crawled-transit-catalog.generated";
import { lookupTravelLogistics } from "./travel-logistics-lookup";
import { readLivePriceReferenceTransportSection } from "../tripsage-chat/tripsage-price-reference";
import { createTripsageChatTools } from "../tripsage-chat/tripsage-chat-tools";
import {
  applyTransportSelectionToAccessLeg,
  buildAccessLeg,
  extractRequestedCarriersFromText,
  formatAccessLegCostBasis,
} from "../tripsage-chat/tripsage-access-leg";
import { TripsageAccessLegCard } from "../../components/tripsage-chat/tripsage-access-leg-card";
import type { PlannerCandidate } from "../trip-planner/planner-candidates";

const dummyCandidate: PlannerCandidate = {
  id: "hg-seed-du-gia",
  name: "Thác Du Già",
  description: "Thác nước mát trong lành ở Du Già.",
  area: "Du Già",
  category: "thiên nhiên",
  address: "Du Già, Yên Minh, Hà Giang",
  latitude: 22.927,
  longitude: 105.224,
  suggestedDurationMinutes: 90,
  minimumDurationMinutes: 60,
  openingDays: [],
  visibility: "VISIBLE",
  revision: "rev-1",
  image: null,
  ticketPrice: null,
  isOutdoor: true,
  isMountainPass: false,
  bestMonths: [],
  interests: ["NATURE"],
};

describe("Phase 1 & 2: Zero-API live snapshot reference & lookupTravelLogistics", () => {
  beforeEach(() => {
    invalidateCrawlerCache();
  });

  it("reads live DB snapshots and respects Admin exclusions in lookupTravelLogistics(TRANSIT)", async () => {
    const store = createInMemoryCrawlerStore();
    const customTransit = structuredClone(CRAWLED_TRANSIT_CATALOG);
    const haNoi = customTransit.coachCorridors.find(c => c.provinceId === "ha-noi")!;
    haNoi.operators.unshift({
      name: "Nhà xe LiveTest Express",
      hotline: "0999888777",
      minVnd: 260_000,
      maxVnd: 320_000,
      outboundClocks: ["20:30", "21:30"],
      returnClocks: ["20:00"],
      vehicleTypes: ["Cabin đơn"],
      pickupSummary: "Bến xe Mỹ Đình",
      sourceUrl: "https://example.test/livetest",
    });
    const pub = await store.publishSnapshot({
      kind: "TRANSIT",
      jobId: "job-transit-1",
      payload: customTransit,
      schema: crawledTransitCatalogSchema,
      itemCount: customTransit.coachCorridors.length + customTransit.railCorridors.length,
      sourceCount: 1,
      carriedForwardSources: 0,
      crawledAt: "2026-12-02T06:00:00Z",
    });
    expect(pub.ok).toBe(true);
    await store.addExclusion({
      kind: "TRANSIT",
      itemKey: "coach:hai-phong",
      itemLabel: "Hải Phòng",
      reason: "Test hide",
      excludedById: "admin-1",
    });
    const secondHaNoiOp = haNoi.operators[1];
    if (secondHaNoiOp) {
      const slug = secondHaNoiOp.name
        .normalize("NFKD")
        .replace(/[\p{M}\p{Cf}]/gu, "")
        .replace(/đ/gu, "d")
        .replace(/Đ/gu, "D")
        .toLowerCase()
        .replace(/[^a-z0-9]+/gu, "-")
        .replace(/^-+|-+$/gu, "");
      await store.addExclusion({
        kind: "TRANSIT",
        itemKey: `coach:ha-noi:${slug}`,
        itemLabel: secondHaNoiOp.name,
        reason: "Admin operator hide",
        excludedById: "admin-1",
      });
    }

    const haNoiRes = await lookupTravelLogistics(
      { kind: "TRANSIT", origin: "Cầu Giấy, Hà Nội", transitMode: "COACH" },
      { store, now: () => new Date("2026-12-02T12:00:00Z") },
    );
    expect(haNoiRes.ok).toBe(true);
    expect(haNoiRes.kind).toBe("TRANSIT");
    if (haNoiRes.kind !== "TRANSIT") throw new Error("unexpected kind");
    expect(haNoiRes.source).toBe("DB");
    expect(haNoiRes.coaches).toHaveLength(1);
    expect(haNoiRes.coaches[0]!.operators[0]!.name).toBe("Nhà xe LiveTest Express");
    if (secondHaNoiOp) {
      expect(haNoiRes.coaches[0]!.operators.some(o => o.name === secondHaNoiOp.name)).toBe(false);
    }
    expect(haNoiRes.rails).toHaveLength(0);

    const haiPhongRes = await lookupTravelLogistics(
      { kind: "TRANSIT", origin: "Hải Phòng", transitMode: "COACH" },
      { store, now: () => new Date("2026-12-02T12:00:00Z") },
    );
    if (haiPhongRes.kind !== "TRANSIT") throw new Error("unexpected kind");
    expect(haiPhongRes.coaches).toHaveLength(0);

    const unlisted = await lookupTravelLogistics(
      { kind: "TRANSIT", origin: "Cà Mau" },
      { store, now: () => new Date("2026-12-02T12:00:00Z") },
    );
    if (unlisted.kind !== "TRANSIT") throw new Error("unexpected kind");
    expect(unlisted.matchedOrigin).toBeNull();
    expect(unlisted.coaches).toHaveLength(0);
    expect(unlisted.note).toContain("Chưa có dữ liệu");
  });

  it("filters RENTALS by area, earlyRestOnly, and honors Crawler exclusions", async () => {
    const store = createInMemoryCrawlerStore();
    const firstEarlyShop = CRAWLED_RENTALS_CATALOG.items.find(i => i.earlyRestFree)!;
    const pub = await store.publishSnapshot({
      kind: "RENTALS",
      jobId: "job-rentals-1",
      payload: CRAWLED_RENTALS_CATALOG,
      schema: crawledRentalsCatalogSchema,
      itemCount: CRAWLED_RENTALS_CATALOG.items.length,
      sourceCount: 1,
      carriedForwardSources: 0,
      crawledAt: "2026-12-02T06:00:00Z",
    });
    expect(pub.ok).toBe(true);
    await store.addExclusion({
      kind: "RENTALS",
      itemKey: firstEarlyShop.itemKey,
      itemLabel: firstEarlyShop.name,
      reason: "Temporarily closed",
      excludedById: "admin-1",
    });

    const res = await lookupTravelLogistics(
      { kind: "RENTALS", area: "TP Hà Giang", earlyRestOnly: true },
      { store, now: () => new Date("2026-12-02T12:00:00Z") },
    );
    expect(res.ok).toBe(true);
    if (res.kind !== "RENTALS") throw new Error("unexpected kind");
    expect(res.source).toBe("DB");
    expect(res.shops.length).toBeGreaterThan(0);
    expect(res.shops.every(s => s.earlyRestFree)).toBe(true);
    expect(res.shops.some(s => s.name === firstEarlyShop.name)).toBe(false);
  });

  it("filters ACTIVITIES highland markets by weekday and flags reference-only boundary", async () => {
    const store = createInMemoryCrawlerStore();
    const pub = await store.publishSnapshot({
      kind: "ACTIVITIES",
      jobId: "job-act-1",
      payload: CRAWLED_ACTIVITIES_CATALOG,
      schema: crawledActivitiesCatalogSchema,
      itemCount: CRAWLED_ACTIVITIES_CATALOG.items.length,
      sourceCount: 1,
      carriedForwardSources: 0,
      crawledAt: "2026-12-02T06:00:00Z",
    });
    expect(pub.ok).toBe(true);

    const fridayMarkets = await lookupTravelLogistics(
      { kind: "ACTIVITIES", dayOfWeek: "FRIDAY", marketsOnly: true },
      { store, now: () => new Date("2026-12-02T12:00:00Z") },
    );
    expect(fridayMarkets.ok).toBe(true);
    if (fridayMarkets.kind !== "ACTIVITIES") throw new Error("unexpected kind");
    expect(fridayMarkets.spots.every(s => s.kind === "MARKET")).toBe(true);
    expect(fridayMarkets.note).toContain("KHÔNG đưa vào proposeItinerary");
    if (fridayMarkets.spots.length > 0) {
      expect(fridayMarkets.spots.some(s => /du gi[aà]/iu.test(s.name))).toBe(true);
    }
  });

  it("readLivePriceReferenceTransportSection reflects live DB snapshot updates & exclusions immediately", async () => {
    const store = createInMemoryCrawlerStore();
    const customRentals = structuredClone(CRAWLED_RENTALS_CATALOG);
    customRentals.items.unshift({
      ...customRentals.items[0]!,
      itemKey: "crawled:rental:tp-ha-giang:live-db-bike",
      name: "LiveDB Motorbike Rental HG",
      clusterId: "tp-ha-giang",
      clusterName: "TP Hà Giang",
      earlyRestFree: true,
    });
    const pub = await store.publishSnapshot({
      kind: "RENTALS",
      jobId: "job-rentals-2",
      payload: customRentals,
      schema: crawledRentalsCatalogSchema,
      itemCount: customRentals.items.length,
      sourceCount: 1,
      carriedForwardSources: 0,
      crawledAt: "2026-12-02T06:00:00Z",
    });
    expect(pub.ok).toBe(true);

    const section = await readLivePriceReferenceTransportSection({
      store,
      now: () => new Date("2026-12-02T12:00:00Z"),
    });
    expect(section).toContain("LiveDB Motorbike Rental HG");
    expect(section).toContain("lookupTravelLogistics");
  });

  it("wires lookupTravelLogistics inside createTripsageChatTools with server-resolved destination coordinates", async () => {
    const store = createInMemoryCrawlerStore();
    const tools = createTripsageChatTools({
      planning: {
        candidates: async () => [dummyCandidate],
        routes: { route: async () => { throw new Error("not used"); } },
        now: () => new Date("2026-12-02T12:00:00Z"),
      },
      emitItinerary: () => undefined,
      crawlerStore: () => store,
    });

    const out = await tools.lookupTravelLogistics.execute!(
      { kind: "ACTIVITIES", nearDestinationId: dummyCandidate.id, area: null, dayOfWeek: null, earlyRestOnly: null, marketsOnly: null, origin: null, transitMode: null, vehicleKind: null },
      { toolCallId: "t-log-1", messages: [], context: {} as never },
    ) as { ok: boolean; kind: string; near?: string };

    expect(out.ok).toBe(true);
    expect(out.kind).toBe("ACTIVITIES");
    expect(out.near).toBe("Thác Du Già");
  });

  it("extracts & binds requested coach operator (Quang Tuyến), train (SE1), and airline (Vietnam Airlines) into AccessLeg & Cost basis", () => {
    const req = extractRequestedCarriersFromText("lập lịch từ Đà Nẵng với tàu SE1, nhà xe quang tuyến và hãng vietnam airlines");
    expect(req.coachOperator).toContain("Quang Tuyến");
    expect(req.trainCode).toBe("SE1");
    expect(req.airline).toBe("Vietnam Airlines");

    const coachLeg = buildAccessLeg(
      {
        hubId: "HA_GIANG_CITY",
        outbound: [{ mode: "SLEEPER_BUS", from: "Hà Nội (bến xe Mỹ Đình)", to: "TP Hà Giang", durationMinutes: 0, priceVndPerPerson: 0 }],
        return: [{ mode: "SLEEPER_BUS", from: "TP Hà Giang", to: "Hà Nội (bến xe Mỹ Đình)", durationMinutes: 0, priceVndPerPerson: 0 }],
      },
      "Hà Nội",
      2,
      null,
      null,
      { preferredCoachOperator: req.coachOperator, autoFillDefaultCarrier: true },
    );
    expect(coachLeg.outbound[0]!.operatorName).toContain("Quang Tuyến");
    expect(coachLeg.outbound[0]!.operatorHotline).toBe("0588.235.235");
    expect(coachLeg.outbound[0]!.fareMinVnd).toBeGreaterThan(0);
    expect(formatAccessLegCostBasis(coachLeg)).toContain("Quang Tuyến");

    const railAndFlightLeg = buildAccessLeg(
      {
        hubId: "HA_GIANG_CITY",
        outbound: [
          { mode: "TRAIN", from: "Đà Nẵng", to: "Ga Hà Nội", durationMinutes: 0, priceVndPerPerson: 0 },
          { mode: "SLEEPER_BUS", from: "Hà Nội", to: "TP Hà Giang", durationMinutes: 0, priceVndPerPerson: 0 },
        ],
        return: [
          { mode: "SLEEPER_BUS", from: "TP Hà Giang", to: "Hà Nội", durationMinutes: 0, priceVndPerPerson: 0 },
          { mode: "FLIGHT", from: "Nội Bài (HAN)", to: "Đà Nẵng (DAD)", durationMinutes: 0, priceVndPerPerson: 0 },
        ],
      },
      "Đà Nẵng",
      2,
      null,
      null,
      { preferredTrainCode: "SE1", preferredAirline: "Vietnam Airlines", autoFillDefaultCarrier: true },
    );
    expect(railAndFlightLeg.outbound[0]!.trainCode).toBe("SE1");
    expect(railAndFlightLeg.outbound[0]!.operatorName).toContain("SE1");
    expect(railAndFlightLeg.return[1]!.operatorName).toBe("Vietnam Airlines");
    expect(railAndFlightLeg.return[1]!.priceVndPerPerson).toBeGreaterThan(0);
  });

  it("applyTransportSelectionToAccessLeg updates coach/train/flight & recalculates totalVnd, and TripsageAccessLegCard renders Chọn buttons", () => {
    const baseLeg = buildAccessLeg(
      {
        hubId: "HA_GIANG_CITY",
        outbound: [{ mode: "SLEEPER_BUS", from: "Hà Nội (bến xe Mỹ Đình)", to: "TP Hà Giang", departTime: "21:00", durationMinutes: 375, priceVndPerPerson: 0 }],
        return: [{ mode: "SLEEPER_BUS", from: "TP Hà Giang", to: "Hà Nội (bến xe Mỹ Đình)", departTime: "20:30", durationMinutes: 375, priceVndPerPerson: 0 }],
      },
      "Hà Nội",
      2,
      null,
      null,
      { preferredCoachOperator: "Quang Tuyến", autoFillDefaultCarrier: true },
    );
    const switched = applyTransportSelectionToAccessLeg(baseLeg, {
      kind: "COACH",
      direction: "both",
      operatorName: "Nhà xe Bằng Phấn",
      hotline: "0917.898.898",
      vehicleType: "Cabin đơn",
      departTime: "21:30",
      fareMinVnd: 250_000,
      fareMaxVnd: 300_000,
    });
    expect(switched.outbound[0]!.operatorName).toBe("Nhà xe Bằng Phấn");
    expect(switched.outbound[0]!.operatorHotline).toBe("0917.898.898");
    expect(switched.outbound[0]!.departTime).toBe("21:30");
    expect(switched.outbound[0]!.priceVndPerPerson).toBe(275_000);
    expect(switched.totalVnd).toBe(275_000 * 2 * 2);

    const html = renderToStaticMarkup(
      createElement(TripsageAccessLegCard, {
        leg: switched,
        only: "outbound",
        departDate: "2026-12-05",
        returnDate: "2026-12-08",
        onSelectOption: () => undefined,
      }),
    );
    expect(html).toContain("Nhà xe Bằng Phấn");
    expect(html).toContain("0917.898.898");
    expect(html).toContain("Đang chọn");
    expect(html).toContain("Chọn");
  });
});
