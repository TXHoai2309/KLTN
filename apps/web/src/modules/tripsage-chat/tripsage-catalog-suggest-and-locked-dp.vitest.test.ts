import { describe, expect, it } from "vitest";
import type { PlannerCandidate } from "../trip-planner/planner-candidates";
import type { PlannerResult } from "../trip-planner/planner-contract";
import type { RouteProvider } from "../trip-planner/planner-routes";
import { TRIPSAGE_CHAT_INSTRUCTIONS } from "./tripsage-chat-service";
import { createTripsageChatTools, type TripsagePlanningDeps } from "./tripsage-chat-tools";
import { pruneChosenLodgings } from "./tripsage-timeline";
import { applyPlanProgress } from "./tripsage-chat-parts";

const openAllWeek = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"].map(dayOfWeek => ({
  dayOfWeek,
  status: "OPEN",
  intervals: [{ opensAtMinute: 420, closesAtMinute: 1140 }],
}));

const stop = (
  id: string,
  name: string,
  area: string,
  latitude: number,
  longitude: number,
  suggested = 75,
  minimum = 45,
): PlannerCandidate => ({
  id,
  name,
  description: `Điểm đến Khám phá ${name}`,
  area,
  category: "thiên nhiên",
  address: area,
  latitude,
  longitude,
  image: null,
  visibility: "VISIBLE",
  revision: "1",
  suggestedDurationMinutes: suggested,
  minimumDurationMinutes: minimum,
  isOutdoor: true,
  ticketPrice: null,
  openingDays: openAllWeek,
});

const CATALOG: PlannerCandidate[] = [
  stop("quan-ba", "Cổng trời Quản Bạ", "Quản Bạ", 23.0645, 104.9928),
  stop("lung-cu", "Cột cờ Lũng Cú", "Đồng Văn", 23.3615, 105.3195, 90, 60),
  stop("dong-van", "Phố cổ Đồng Văn", "Đồng Văn", 23.2785, 105.3621, 90, 60),
  stop("nha-vuong", "Dinh họ Vương", "Đồng Văn", 23.2612, 105.2536, 75, 45),
  stop("ma-pi-leng", "Đèo Mã Pì Lèng", "Mèo Vạc", 23.2389, 105.4194, 60, 30),
];

const km = (a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) =>
  Math.hypot((a.latitude - b.latitude) * 111, (a.longitude - b.longitude) * 102);

const routes: RouteProvider = {
  route: async ({ from, to }) => {
    const roadKm = Math.max(2, km(from, to) * 1.8);
    return {
      fromDestinationId: from.id,
      toDestinationId: to.id,
      status: "VERIFIED",
      reason: null,
      distanceMeters: Math.round(roadKm * 1000),
      durationSeconds: Math.max(300, Math.round((roadKm / 35) * 3600)),
      provider: "STADIA_MAPS",
    };
  },
  coordinateRoute: async ({ from, to }) => {
    const roadKm = Math.max(5, km(from, to) * 1.5);
    return {
      status: "VERIFIED",
      reason: null,
      distanceMeters: Math.round(roadKm * 1000),
      durationSeconds: Math.max(900, Math.round((roadKm / 40) * 3600)),
      provider: "STADIA_MAPS",
    };
  },
};

describe("Catalog nearby suggestions (PostGIS KNN), lockedDays Stage 1 DP & chat UI ref stability", () => {
  it("listDestinations ranks major catalog destinations nearest to nearDestinationId via PostGIS nearbyLookup and excludes scheduled stops", async () => {
    const planning: TripsagePlanningDeps = {
      candidates: async () => CATALOG,
      routes,
      now: () => new Date("2026-12-02T00:00:00Z"),
      nearbyLookup: () => async () => ({
        source: "POSTGIS",
        radiusMeters: 60_000,
        expandedToFullCatalog: false,
        items: [
          { id: "dong-van", distanceMeters: 10_200 },
          { id: "nha-vuong", distanceMeters: 13_100 },
          { id: "ma-pi-leng", distanceMeters: 17_400 },
          { id: "quan-ba", distanceMeters: 46_800 },
        ],
      }),
    };

    const tools = createTripsageChatTools({
      planning,
      emitItinerary: () => {},
      currentItinerary: {
        days: [
          { day: 1, stops: [{ id: "quan-ba", name: "Cổng trời Quản Bạ", arrivalMinute: 540, departureMinute: 615 }] },
          { day: 2, stops: [{ id: "lung-cu", name: "Cột cờ Lũng Cú", arrivalMinute: 795, departureMinute: 945 }] },
          { day: 3, stops: [{ id: "ma-pi-leng", name: "Đèo Mã Pì Lèng", arrivalMinute: 540, departureMinute: 630 }] },
        ],
      },
    });

    const res = await tools.listDestinations.execute!(
      { nearDestinationId: "Cột cờ Lũng Cú", excludeScheduled: true },
      { toolCallId: "tc-near", messages: [] } as never,
    ) as {
      ok: boolean;
      nearAnchor?: string;
      spatialSource?: string;
      destinations: { id: string; distanceKm?: number; alreadyInItinerary?: boolean }[];
    };

    expect(res.ok).toBe(true);
    expect(res.nearAnchor).toBe("Cột cờ Lũng Cú");
    expect(res.spatialSource).toBe("POSTGIS");
    // Scheduled stops (quan-ba, lung-cu, ma-pi-leng) are excluded; closest unscheduled catalog stops come first.
    expect(res.destinations.map(d => d.id)).toEqual(["dong-van", "nha-vuong"]);
    expect(res.destinations[0]!.distanceKm).toBe(10.2);
    expect(res.destinations[1]!.distanceKm).toBe(13.1);
  });

  it("ranks on-route low-detour stops ahead of opposite-direction detours and pushes closed weekday stops to the bottom", async () => {
    const sundayOnly = openAllWeek.map(d =>
      d.dayOfWeek === "SUNDAY" ? d : { dayOfWeek: d.dayOfWeek, status: "CLOSED", intervals: [] },
    );
    const poolWithMarketAndOpposite: PlannerCandidate[] = [
      ...CATALOG,
      // Right next to Lũng Cú (~1 km) but CLOSED on Saturday (2026-12-06 is Sunday, 2026-12-05 is Saturday -> Day 1=Fri 2026-12-04, Day 2=Sat 2026-12-05)
      { ...stop("cho-phien-cn", "Chợ phiên Chủ nhật", "Đồng Văn", 23.362, 105.325), openingDays: sundayOnly },
      // Slightly closer radially to Lũng Cú (~7 km North-West) than Đồng Văn (~10 km South-East),
      // but opposite to the corridor Lũng Cú -> Mã Pì Lèng so its detourMinutes is much larger.
      stop("diem-nguoc-chieu", "Bản Cực Bắc Tây", "Đồng Văn", 23.41, 105.27),
    ];

    const planning: TripsagePlanningDeps = {
      candidates: async () => poolWithMarketAndOpposite,
      routes,
      now: () => new Date("2026-12-02T00:00:00Z"),
    };

    const tools = createTripsageChatTools({
      planning,
      emitItinerary: () => {},
      tripInfo: { transport: "MOTORCYCLE", startDate: "2026-12-04", durationDays: 3 },
      currentItinerary: {
        days: [
          { day: 1, stops: [{ id: "quan-ba", name: "Cổng trời Quản Bạ", arrivalMinute: 540, departureMinute: 615 }] },
          { day: 2, stops: [{ id: "lung-cu", name: "Cột cờ Lũng Cú", arrivalMinute: 795, departureMinute: 945 }] },
          { day: 3, stops: [{ id: "ma-pi-leng", name: "Đèo Mã Pì Lèng", arrivalMinute: 540, departureMinute: 630 }] },
        ],
      },
    });

    const res = await tools.listDestinations.execute!(
      { nearDestinationId: "Cột cờ Lũng Cú", forDay: 2, excludeScheduled: true },
      { toolCallId: "tc-corridor", messages: [] } as never,
    ) as {
      ok: boolean;
      targetDate?: string;
      destinations: { id: string; detourMinutes?: number; onRoute?: boolean; openOnTargetDay?: boolean | null; alongCorridor?: string }[];
    };

    expect(res.ok).toBe(true);
    expect(res.targetDate).toBe("2026-12-05"); // Saturday
    const ids = res.destinations.map(d => d.id);
    // Phố cổ Đồng Văn (on-route Lũng Cú -> Mã Pì Lèng) must rank strictly ahead of the opposite-direction stop.
    expect(ids.indexOf("dong-van")).toBeLessThan(ids.indexOf("diem-nguoc-chieu"));
    const dongVan = res.destinations.find(d => d.id === "dong-van")!;
    const opposite = res.destinations.find(d => d.id === "diem-nguoc-chieu")!;
    expect(dongVan.onRoute).toBe(true);
    expect(dongVan.detourMinutes!).toBeLessThan(opposite.detourMinutes!);
    expect(dongVan.alongCorridor).toContain("Lũng Cú");
    // Sunday-only market closed on Saturday must be marked openOnTargetDay=false and pushed to the bottom.
    const market = res.destinations.find(d => d.id === "cho-phien-cn")!;
    expect(market.openOnTargetDay).toBe(false);
    expect(ids.at(-1)).toBe("cho-phien-cn");
  });

  it("prompt instructs assistant to recommend catalog destinations (listDestinations nearDestinationId) rather than Google Maps side-suggestions when filling an open day", () => {
    expect(TRIPSAGE_CHAT_INSTRUCTIONS).toContain("listDestinations với nearDestinationId");
    expect(TRIPSAGE_CHAT_INSTRUCTIONS).toContain("excludeScheduled = true");
    expect(TRIPSAGE_CHAT_INSTRUCTIONS).toContain("điểm đến lớn trong danh mục Khám phá");
  });

  it("proposeItinerary with lockedDays still runs Stage 1 Bitmask DP intra-day and emits optimizationTrace without moving stops across days", async () => {
    const emitted: PlannerResult[] = [];
    const planning: TripsagePlanningDeps = {
      candidates: async () => CATALOG,
      routes,
      now: () => new Date("2026-12-02T00:00:00Z"),
    };
    const tools = createTripsageChatTools({
      planning,
      journey: {
        origin: { label: "TP Hà Giang", latitude: 22.8233, longitude: 104.9839, source: "MANUAL", confirmed: true },
        departureMinute: 420,
        returnDepartureMinute: null,
      },
      tripInfo: { travelers: 2, transport: "MOTORCYCLE", startDate: "2026-12-05", durationDays: 3 },
      emitItinerary: r => emitted.push(r),
    });

    const res = await tools.proposeItinerary.execute!(
      {
        selection: { days: [["quan-ba"], ["lung-cu", "dong-van"], ["ma-pi-leng"]] },
        lockedDays: [2],
      },
      { toolCallId: "tc-locked-dp", messages: [] } as never,
    ) as { ok: boolean; optimizationTrace?: { mode: string; dpStatesEvaluated: number } };

    expect(res.ok).toBe(true);
    expect(res.optimizationTrace).toBeDefined();
    expect(res.optimizationTrace!.mode).toBe("v2");
    expect(res.optimizationTrace!.dpStatesEvaluated).toBeGreaterThan(0);

    const plan = emitted.at(-1)!;
    // Exact per-day membership is strictly preserved (no cross-day relocate/fill).
    expect(plan.days[0]!.stops.map(s => s.destination.id)).toEqual(["quan-ba"]);
    expect(new Set(plan.days[1]!.stops.map(s => s.destination.id))).toEqual(new Set(["lung-cu", "dong-van"]));
    expect(plan.days[2]!.stops.map(s => s.destination.id)).toEqual(["ma-pi-leng"]);
  });

  it("pruneChosenLodgings and applyPlanProgress preserve object references when unchanged to prevent React update-depth loops", () => {
    const empty = {};
    expect(pruneChosenLodgings(empty, 3)).toBe(empty);

    const populated = { 1: { placeId: "p1", name: "Homestay A" } };
    expect(pruneChosenLodgings(populated, 3)).toBe(populated);

    const snap1 = applyPlanProgress(null, { step: "SELECT", state: "running" });
    const snap2 = applyPlanProgress(snap1, { step: "SELECT", state: "running" });
    expect(snap2).toBe(snap1);
  });

  it("rescues an infeasible lockedDays [6, 0, 1] plan by spilling overflow stops into the empty Day 2 (regression 7b95ae7e)", async () => {
    const emitted: PlannerResult[] = [];
    const sevenStops: PlannerCandidate[] = [
      stop("nho-que", "Sông Nho Quế", "Mèo Vạc", 23.2201, 105.4332, 180, 120),
      stop("ma-pi-leng", "Đèo Mã Pì Lèng", "Mèo Vạc", 23.2415, 105.4168, 90, 45),
      stop("lung-cu", "Cột cờ Lũng Cú", "Đồng Văn", 23.3619, 105.3186, 90, 60),
      stop("sung-la", "Sủng Là", "Đồng Văn", 23.2185, 105.2371, 75, 45),
      stop("chin-khoanh", "Dốc Chín Khoanh", "Đồng Văn", 23.2082, 105.231, 45, 30),
      stop("tham-ma", "Dốc Thẩm Mã", "Yên Minh", 23.1684, 105.2115, 45, 30),
      stop("du-gia", "Thác Du Già", "Yên Minh", 22.9056, 105.2159, 90, 60),
    ];
    const tools = createTripsageChatTools({
      planning: { candidates: async () => sevenStops, routes, now: () => new Date("2026-12-02T00:00:00Z") },
      journey: {
        origin: { label: "TP Hà Giang", latitude: 22.8233, longitude: 104.9839, source: "MANUAL", confirmed: true },
        departureMinute: 420,
        returnDepartureMinute: null,
      },
      tripInfo: {
        travelers: 2,
        transport: "MOTORCYCLE",
        startDate: "2026-12-05",
        durationDays: 3,
        mustIncludeDestinationIds: ["ma-pi-leng", "lung-cu"],
      },
      emitItinerary: r => emitted.push(r),
    });

    const res = await tools.proposeItinerary.execute!(
      {
        selection: { days: [["nho-que", "ma-pi-leng", "lung-cu", "sung-la", "chin-khoanh", "tham-ma"], [], ["du-gia"]] },
        lockedDays: [1],
      },
      { toolCallId: "tc-rescue-601", messages: [] } as never,
    ) as { ok: boolean };

    expect(res.ok).toBe(true);
    const plan = emitted.at(-1)!;
    // Day 2 must be populated to relieve the 6-stop Day 1 overflow, with zero UNSCHEDULED stops.
    expect(plan.days[1]!.stops.length).toBeGreaterThan(0);
    expect(plan.days[0]!.stops.length).toBeLessThan(6);
    const unplanned = plan.days.flatMap(d => d.stops).filter(s => s.scheduleState !== "PLANNED");
    expect(unplanned).toHaveLength(0);
  });
});

