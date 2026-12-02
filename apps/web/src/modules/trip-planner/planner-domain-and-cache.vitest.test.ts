import { describe, expect, it, vi } from "vitest";
import { parseBestVisitWindow, retrievePlannerCandidateInventory } from "./planner-candidates";
import { createMemoizedRouteProvider, type RouteProvider } from "./planner-routes";
import { candidate } from "./__fixtures__/planner-fixtures";

describe("Ticket 01: domain fields & bestVisitTime parser", () => {
  it("parses explicit Vietnamese/numeric time ranges and keyword windows from bestVisitTime", () => {
    expect(parseBestVisitWindow("9h–14h khi trời quang, nắng chiếu xuống hẻm")).toEqual({ startMinute: 540, endMinute: 840 });
    expect(parseBestVisitWindow("05:00 - 08:30 sáng sớm săn mây")).toEqual({ startMinute: 300, endMinute: 510 });
    expect(parseBestVisitWindow("Ngắm bình minh và săn mây")).toEqual({ startMinute: 300, endMinute: 510 });
    expect(parseBestVisitWindow("Đẹp nhất vào chiều muộn ngắm hoàng hôn")).toEqual({ startMinute: 900, endMinute: 1080 });
    expect(parseBestVisitWindow("Đi quanh năm tùy thích")).toBeNull();
    expect(parseBestVisitWindow(null)).toBeNull();
  });

  it("maps isMountainPass and bestMonths into PlannerCandidate inventory", async () => {
    const db = {
      destination: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: "pass-1",
            name: "Đèo Mã Pì Lèng",
            description: "Đèo huyền thoại",
            shortDescription: "Đèo huyền thoại",
            area: "Đồng Văn",
            category: "Đèo núi",
            address: null,
            googleMapsUrl: null,
            latitude: 23.24,
            longitude: 105.4,
            visibility: "VISIBLE",
            updatedAt: new Date("2026-12-01T00:00:00Z"),
            contentRevision: 2,
            suggestedDurationMinutes: 60,
            minimumDurationMinutes: 30,
            isOutdoor: true,
            isMountainPass: true,
            bestMonths: [10, 11, 12],
            ticketPrice: null,
            bestVisitTime: "05:00-09:00 săn mây",
            visitNotes: null,
            media: [],
            openingDays: [],
          },
        ]),
      },
    };
    const inv = await retrievePlannerCandidateInventory(db as never);
    expect(inv.candidates).toHaveLength(1);
    expect(inv.candidates[0]).toMatchObject({
      id: "pass-1",
      isOutdoor: true,
      isMountainPass: true,
      bestMonths: [10, 11, 12],
      bestVisitTime: "05:00-09:00 săn mây",
    });
  });
});

describe("Ticket 01: request-scoped memoized route provider", () => {
  it("caches VERIFIED legs per (from, to, transport) and never caches transient failures", async () => {
    const a = candidate("a", { latitude: 23.0, longitude: 105.0 });
    const b = candidate("b", { latitude: 23.1, longitude: 105.1 });
    let routeCalls = 0;
    let coordCalls = 0;
    const base: Required<RouteProvider> = {
      async route(pair) {
        routeCalls += 1;
        if (pair.transport === "CAR" && routeCalls === 2) {
          return { fromDestinationId: pair.from.id, toDestinationId: pair.to.id, status: "INSUFFICIENT_DATA", reason: "TIMEOUT", durationSeconds: null, distanceMeters: null, provider: null };
        }
        return { fromDestinationId: pair.from.id, toDestinationId: pair.to.id, status: "VERIFIED", reason: null, durationSeconds: 1800, distanceMeters: 12_000, provider: "STADIA_MAPS" };
      },
      async coordinateRoute() {
        coordCalls += 1;
        if (coordCalls === 1) {
          return { status: "INSUFFICIENT_DATA", reason: "UNAVAILABLE", durationSeconds: null, distanceMeters: null, provider: null };
        }
        return { status: "VERIFIED", reason: null, durationSeconds: 2400, distanceMeters: 16_000, provider: "STADIA_MAPS" };
      },
    };

    const memo = createMemoizedRouteProvider(base);
    const sig = new AbortController().signal;

    // 1) MOTORCYCLE verified -> cached on 2nd call
    const r1 = await memo.route({ from: a, to: b, transport: "MOTORCYCLE" }, sig);
    const r2 = await memo.route({ from: a, to: b, transport: "MOTORCYCLE" }, sig);
    expect(r1.status).toBe("VERIFIED");
    expect(r2).toEqual(r1);
    expect(routeCalls).toBe(1);

    // 2) CAR first call fails with TIMEOUT -> NOT cached -> next call retries and succeeds
    const r3 = await memo.route({ from: a, to: b, transport: "CAR" }, sig);
    expect(r3.status).toBe("INSUFFICIENT_DATA");
    const r4 = await memo.route({ from: a, to: b, transport: "CAR" }, sig);
    expect(r4.status).toBe("VERIFIED");
    const r5 = await memo.route({ from: a, to: b, transport: "CAR" }, sig);
    expect(r5.status).toBe("VERIFIED");
    expect(routeCalls).toBe(3);

    // 3) coordinateRoute failure is not cached; verified result IS cached
    const c1 = await memo.coordinateRoute!({ from: a, to: b, transport: "MOTORCYCLE" }, sig);
    expect(c1.status).toBe("INSUFFICIENT_DATA");
    const c2 = await memo.coordinateRoute!({ from: a, to: b, transport: "MOTORCYCLE" }, sig);
    const c3 = await memo.coordinateRoute!({ from: a, to: b, transport: "MOTORCYCLE" }, sig);
    expect(c2.status).toBe("VERIFIED");
    expect(c3).toEqual(c2);
    expect(coordCalls).toBe(2);
  });
});

