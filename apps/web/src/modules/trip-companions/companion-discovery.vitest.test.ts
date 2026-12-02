import type { Database } from "@KLTN/db";
import { describe, expect, it, vi } from "vitest";
import { companionListQuerySchema, companionListSchema } from "./companion-contract";
import { companionEmptyListFixture, companionListFixture, companionListQueryFixture } from "./companion-fixtures";
import { listMyCompanionPublications, listPublicCompanions } from "./companion-discovery-service";
import { companionCollectionResponse } from "./companion-http";

const now = new Date("2030-11-14T16:59:59Z");
function fixture(actor: string | null = "owner", role = "TRAVELER", status = "ACTIVE") {
  const count = vi.fn(async () => 0), findMany = vi.fn(async () => []);
  const transaction = vi.fn(async (run: any) => run({ tripCompanionPublication: { count, findMany }, $queryRaw: async () => [] }));
  const resolveSession = vi.fn(async () => actor ? { user: { id: actor, role: "ADMIN" } } : null);
  return {
    count, findMany, transaction, resolveSession,
    deps: {
      database: { user: { findUnique: async () => ({ id: actor, role, status }) }, $transaction: transaction } as unknown as Database,
      resolveSession, now: () => now,
    },
  };
}
const request = (query = "") => new Request(`http://localhost/api/trip-companions${query}`);

describe("TC-02 discovery contract and HTTP", () => {
  it("shares raw URL filters and strict public list fixtures", () => {
    expect(companionListQuerySchema.parse({})).toEqual({ q: "", availableOnly: false, limit: 12 });
    expect(companionListQuerySchema.parse(companionListQueryFixture)).toMatchObject({ availableOnly: true, limit: 12 });
    expect(companionListSchema.parse(companionListFixture)).toEqual(companionListFixture);
    expect(companionListSchema.parse(companionEmptyListFixture)).toEqual(companionEmptyListFixture);
    expect(companionListSchema.safeParse({ ...companionListFixture, items: [{ ...companionListFixture.items[0], tripId: "private" }] }).success).toBe(false);
  });
  it.each([
    { userId: "owner" }, { hostId: "owner" }, { scope: "mine" }, { page: "1" },
    { departureFrom: "2030-02-30" }, { departureTo: "2030-2-3" }, { departureFrom: "2030-11-16", departureTo: "2030-11-15" },
    { transport: "BIKE" }, { availableOnly: "1" }, { limit: "0" }, { limit: "51" }, { limit: "12.5" }, { limit: "" },
    { q: "x".repeat(201) }, { cursor: "a=b" }, { cursor: "" },
  ])("rejects invalid query before database reads: %j", async query => {
    const f = fixture();
    await expect(listPublicCompanions(query, f.deps)).rejects.toMatchObject({ code: "INVALID_COMPANION_QUERY", status: 400 });
    expect(f.transaction).not.toHaveBeenCalled();
  });
  it("public reads never resolve an actor and use no-store ordinary envelopes", async () => {
    const f = fixture(null);
    const response = await companionCollectionResponse(request(), f.deps, "public");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, data: companionEmptyListFixture });
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(f.resolveSession).not.toHaveBeenCalled();
    expect(f.transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "RepeatableRead" });
  });
  it.each([[null, "TRAVELER", "ACTIVE", 401], ["owner", "TRAVELER", "LOCKED", 403]])("own collection rejects %s/%s/%s", async (actor, role, status, http) => {
    const f = fixture(actor as string | null, role as string, status as string);
    const response = await companionCollectionResponse(request(), f.deps, "mine");
    expect(response.status).toBe(http);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(f.transaction).not.toHaveBeenCalled();
  });
  it.each(["TRAVELER", "ADMIN"])("scopes current %s to their own posts and combines filters", async role => {
    const f = fixture("owner", role);
    await listMyCompanionPublications(new Headers(), companionListQueryFixture, f.deps);
    expect(f.count.mock.calls[0]).toMatchObject([{ where: {
      trip: { userId: "owner", startDate: { gte: new Date("2030-11-15"), lte: new Date("2030-11-15") }, transport: "MOTORCYCLE" },
      additionalCapacity: { gt: 0 },
    } }]);
  });
  it("rejects repeated params, unknown parameters and malformed cursor without reading", async () => {
    const f = fixture();
    for (const query of ["?transport=CAR&transport=MOTORCYCLE", "?userId=owner", "?cursor=eyJmb28iOjF9", "?__proto__=x"]) {
      const response = await companionCollectionResponse(request(query), f.deps, "public");
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ success: false, error: { code: "INVALID_COMPANION_QUERY" } });
    }
    expect(f.transaction).not.toHaveBeenCalled();
  });
  describe("public search ranked by match score", () => {
    const place = (id: string, name: string) => ({ destination: { id, name, visibility: "VISIBLE", deletedAt: null, media: [] } });
    const row = (id: string, date: string, transport: "CAR" | "MOTORCYCLE", stops: string[], capacity: number, members = 0) => ({
      id, title: `Trip ${id}`, introduction: "Intro", additionalCapacity: capacity, imageMediaId: null, visibility: "PUBLIC", recruitmentOpen: true, canceledAt: null,
      _count: { memberships: members },
      trip: { startDate: new Date(date), durationDays: 2, transport, manuallyCompletedAt: null, user: { name: "Host", image: null },
        days: [{ visits: stops.map(stop => place(stop, stop === "quan-ba" ? "Quản Bạ" : "Đồng Văn")) }] },
    });
    // Request: 20–22/12, xe máy, Quản Bạ + Đồng Văn, 2 người. D fits best but is full.
    const rows = [
      row("D", "2030-12-21", "MOTORCYCLE", ["quan-ba", "dong-van"], 2, 2),
      row("B", "2030-12-24", "MOTORCYCLE", ["dong-van"], 2),
      row("C", "2030-12-21", "CAR", ["quan-ba", "dong-van"], 1),
      row("A", "2030-12-21", "MOTORCYCLE", ["quan-ba", "dong-van"], 3),
    ];
    const search = { departureFrom: "2030-12-20", departureTo: "2030-12-22", transport: "MOTORCYCLE", destinations: "quan-ba,dong-van,hidden-place", travelers: "2" };
    function ranked() {
      const findMany = vi.fn(async (_args: { where: unknown }) => rows), count = vi.fn(async () => rows.length);
      const destinations = vi.fn(async (_args: unknown) => [{ id: "dong-van", name: "Đồng Văn" }, { id: "quan-ba", name: "Quản Bạ" }]);
      const transaction = vi.fn(async (run: any) => run({ tripCompanionPublication: { count, findMany }, destination: { findMany: destinations }, $queryRaw: async () => [] }));
      return { findMany, destinations, deps: { database: { $transaction: transaction } as unknown as Database, resolveSession: vi.fn(), now: () => now } };
    }

    it("scores before paging: A, C, B, then the full trip last, with scores and reasons", async () => {
      const f = ranked();
      const first = await listPublicCompanions({ ...search, limit: "2" }, f.deps);
      expect(first.total).toBe(4);
      expect(first.items.map(item => [item.publicationId, item.match?.score])).toEqual([["A", 100], ["C", 70]]);
      const second = await listPublicCompanions({ ...search, limit: "2", cursor: first.nextCursor! }, f.deps);
      expect(second.items.map(item => [item.publicationId, item.match?.score])).toEqual([["B", 59], ["D", 90]]);
      expect(second.nextCursor).toBeNull();
      expect(second.items[1]?.match?.reasons).toContain("Đã đủ người");
      expect(second.items[1]?.recruitmentStatus).toBe("FULL");
      // Date and transport no longer filter; a hidden destination id is not counted.
      expect(f.findMany.mock.calls[0]).toMatchObject([{ where: { trip: { startDate: { gt: expect.any(Date) } } } }]);
      expect(JSON.stringify(f.findMany.mock.calls[0]?.[0].where)).not.toMatch(/"gte"|"lte"|"transport"/);
      expect(f.findMany.mock.calls[0]?.[0]).not.toHaveProperty("take");
      expect(f.destinations.mock.calls[0]).toMatchObject([{ where: { id: { in: ["quan-ba", "dong-van", "hidden-place"] } } }]);
    });

    it("keeps departure order without scores when no criterion is given, and rejects a ranked cursor there", async () => {
      const f = ranked();
      const plain = await listPublicCompanions({ limit: "2" }, f.deps);
      expect(plain.items.every(item => item.match === undefined)).toBe(true);
      expect(f.findMany.mock.calls[0]).toMatchObject([{ take: 3, orderBy: [{ trip: { startDate: "asc" } }, { id: "asc" }] }]);
      const scored = await listPublicCompanions({ ...search, limit: "2" }, f.deps);
      await expect(listPublicCompanions({ limit: "2", cursor: scored.nextCursor! }, f.deps)).rejects.toMatchObject({ code: "INVALID_COMPANION_QUERY" });
    });

    it.each([{ destinations: "a,,b" }, { destinations: "a b" }, { travelers: "0" }, { travelers: "21" }])("rejects malformed match input %j", async query => {
      await expect(listPublicCompanions(query, ranked().deps)).rejects.toMatchObject({ code: "INVALID_COMPANION_QUERY" });
    });
  });

  it("technical read failures return 500 and never masquerade as an empty list or write status", async () => {
    const f = fixture(), log = vi.spyOn(console, "error").mockImplementation(() => {});
    f.transaction.mockRejectedValueOnce(new Error("synthetic read outage"));
    try {
      const response = await companionCollectionResponse(request(), f.deps, "public");
      expect(response.status).toBe(500);
      const result = await response.json();
      expect(result).toMatchObject({ success: false, error: { code: "INTERNAL_SERVER_ERROR" } });
      expect(result).not.toHaveProperty("operationStatus");
    } finally { log.mockRestore(); }
  });
});
