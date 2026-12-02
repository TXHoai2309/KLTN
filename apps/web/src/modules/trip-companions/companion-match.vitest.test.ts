import { describe, expect, it } from "vitest";
import { compareCompanionMatches, hasMatchCriteria, scoreCompanion, type CompanionMatchTrip, type CompanionWanted } from "./companion-match";

const QUAN_BA = { id: "quan-ba", name: "Quản Bạ" }, DONG_VAN = { id: "dong-van", name: "Đồng Văn" };
const wanted: CompanionWanted = { departureFrom: "2026-12-20", departureTo: "2026-12-22", transport: "MOTORCYCLE", destinations: [QUAN_BA, DONG_VAN], travelers: 2 };
const trips: Record<"A" | "B" | "C", CompanionMatchTrip> = {
  A: { startDate: "2026-12-21", transport: "MOTORCYCLE", destinationIds: ["quan-ba", "dong-van"], availablePlaces: 3 },
  B: { startDate: "2026-12-24", transport: "MOTORCYCLE", destinationIds: ["dong-van"], availablePlaces: 2 },
  C: { startDate: "2026-12-21", transport: "CAR", destinationIds: ["quan-ba", "dong-van"], availablePlaces: 1 },
};
const rank = (search: CompanionWanted, list: Record<string, CompanionMatchTrip>) => Object.entries(list)
  .map(([id, trip]) => ({ id, trip, match: scoreCompanion(search, trip)! }))
  .sort(compareCompanionMatches);

describe("companion match score", () => {
  it("scores the reference trips A 100, B about 59, C 70 and ranks them A, C, B", () => {
    expect(scoreCompanion(wanted, trips.A)?.score).toBe(100);
    expect(scoreCompanion(wanted, trips.B)?.score).toBe(59);
    expect(scoreCompanion(wanted, trips.C)?.score).toBe(70);
    expect(rank(wanted, trips).map(item => item.id)).toEqual(["A", "C", "B"]);
  });
  it("gives each trip short Vietnamese reasons", () => {
    expect(scoreCompanion(wanted, trips.B)?.reasons).toEqual([
      "Khởi hành 24/12, lệch 2 ngày", "Cùng đi xe máy", "Có 1/2 điểm bạn muốn: Đồng Văn", "Còn 2 chỗ, đủ cho 2 người",
    ]);
    expect(scoreCompanion(wanted, trips.C)?.reasons).toContain("Còn 1 chỗ, chưa đủ cho 2 người");
  });
  it("drops empty criteria and renormalises the remaining weights", () => {
    // Only transport + destinations: B = (0.2·1 + 0.35·0.5) / 0.55 ≈ 68%.
    expect(scoreCompanion({ transport: "MOTORCYCLE", destinations: [QUAN_BA, DONG_VAN] }, trips.B)?.score).toBe(68);
    // Only a start bound: a trip 5 days before it is out of tolerance.
    expect(scoreCompanion({ departureFrom: "2026-12-26" }, trips.A)?.score).toBe(0);
    expect(scoreCompanion({ departureTo: "2026-12-30" }, trips.B)?.score).toBe(100);
  });
  it("returns no score when nothing was asked for", () => {
    expect(hasMatchCriteria({})).toBe(false);
    expect(hasMatchCriteria({ destinations: [] })).toBe(false);
    expect(scoreCompanion({}, trips.A)).toBeNull();
  });
  it("keeps a full trip, says it is full, and ranks it last even with the best score", () => {
    const full = { ...trips.A, availablePlaces: 0 };
    const match = scoreCompanion(wanted, full)!;
    expect(match.reasons).toContain("Đã đủ người");
    expect(match.reasons.some(reason => reason.startsWith("Còn"))).toBe(false);
    expect(rank(wanted, { full, B: trips.B }).map(item => item.id)).toEqual(["B", "full"]);
  });
  it("breaks a tie with the nearer departure", () => {
    const later = { ...trips.A, startDate: "2026-12-22" };
    expect(rank({ transport: "MOTORCYCLE" }, { later, A: trips.A }).map(item => item.id)).toEqual(["A", "later"]);
  });
});
