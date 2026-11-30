import { describe, expect, it } from "vitest";

import type { PlannerCandidate } from "../trip-planner/planner-candidates";
import type { PlannerResult } from "../trip-planner/planner-contract";
import type { RouteProvider } from "../trip-planner/planner-routes";
import { createTripsageChatTools, type TripsagePlanningDeps } from "./tripsage-chat-tools";

// Regression for conversation 79120404: "ngày 1 chỉ Núi Cấm, chiều mới đi; ngày 5 thêm 1–2 điểm" was ignored for 5 versions
// because the server re-split the days, filled Day 1's free time and had no Day 1 start clock.
const openAllWeek = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"].map(dayOfWeek => ({
  dayOfWeek, status: "OPEN", intervals: [{ opensAtMinute: 360, closesAtMinute: 1110 }],
}));
const stop = (id: string, name: string, area: string, latitude: number, longitude: number, suggested = 60, minimum = 30): PlannerCandidate => ({
  id, name, description: name, area, category: "thiên nhiên", address: area, latitude, longitude, image: null, visibility: "VISIBLE",
  revision: "1", suggestedDurationMinutes: suggested, minimumDurationMinutes: minimum, isOutdoor: true, ticketPrice: null, openingDays: openAllWeek,
});
const STOPS: PlannerCandidate[] = [
  stop("nui-cam", "Núi Cấm", "TP Hà Giang", 22.824, 104.9782, 45, 30),
  stop("ha-thanh", "Làng Hạ Thành", "TP Hà Giang", 22.84, 104.95, 120, 60),
  stop("quan-ba", "Cổng trời Quản Bạ", "Quản Bạ", 23.0645, 104.9928, 45, 30),
  stop("nui-doi", "Núi Đôi Quản Bạ", "Quản Bạ", 23.071, 104.996, 45, 25),
  stop("yen-minh", "Rừng thông Yên Minh", "Yên Minh", 23.1167, 105.15),
  stop("nha-vuong", "Dinh họ Vương", "Đồng Văn", 23.2612, 105.2536, 75, 45),
  stop("lung-cu", "Cột cờ Lũng Cú", "Đồng Văn", 23.3615, 105.3195, 90, 60),
  stop("dong-van", "Phố cổ Đồng Văn", "Đồng Văn", 23.2785, 105.3621, 90, 60),
  stop("ma-pi-leng", "Đèo Mã Pì Lèng", "Mèo Vạc", 23.2389, 105.4194, 45, 30),
  stop("nho-que", "Sông Nho Quế", "Mèo Vạc", 23.2195, 105.429, 180, 120),
];
const km = (a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) =>
  Math.hypot((a.latitude - b.latitude) * 111, (a.longitude - b.longitude) * 102);
const routes: RouteProvider = {
  route: async ({ from, to }) => {
    const roadKm = Math.max(2, km(from, to) * 2);
    return { fromDestinationId: from.id, toDestinationId: to.id, status: "VERIFIED", reason: null, distanceMeters: Math.round(roadKm * 1000), durationSeconds: Math.max(300, Math.round((roadKm / 35) * 3600)), provider: "STADIA_MAPS" };
  },
  coordinateRoute: async ({ from, to }) => {
    const roadKm = Math.max(5, km(from, to) * 1.6);
    return { status: "VERIFIED", reason: null, distanceMeters: Math.round(roadKm * 1000), durationSeconds: Math.max(900, Math.round((roadKm / 40) * 3600)), provider: "STADIA_MAPS" };
  },
};

function setup(tripInfo: Record<string, unknown>) {
  const emitted: PlannerResult[] = [];
  const planning: TripsagePlanningDeps = { candidates: async () => STOPS, routes, now: () => new Date("2026-11-30T00:00:00Z") };
  const tools = createTripsageChatTools({
    planning,
    // Hub already in Hà Giang so Day 1 arrives in the morning and would otherwise be filled.
    journey: { origin: { label: "TP Hà Giang", latitude: 22.8233, longitude: 104.9839, source: "MANUAL", confirmed: true }, departureMinute: 420, returnDeadlineMinute: 1080, returnDepartureMinute: null },
    tripInfo: { travelers: 4, transport: "MOTORCYCLE", startDate: "2026-12-12", durationDays: 5, ...tripInfo },
    emitItinerary: r => emitted.push(r),
  });
  return { tools, emitted, opts: { toolCallId: "tc-79", messages: [] } as never };
}
const days = [["nui-cam"], ["quan-ba", "nui-doi", "yen-minh"], ["nha-vuong", "lung-cu", "dong-van"], ["ma-pi-leng", "nho-que"], ["ha-thanh"]];
const ids = (r: PlannerResult, day: number) => r.days.find(d => d.day === day)!.stops.map(s => s.destination.id);

describe("Regression 79120404: traveler-locked days and Day 1 start clock", () => {
  it("keeps a locked Day 1 to exactly the stated stop and starts it from the Day 1 clock", async () => {
    const { tools, emitted, opts } = setup({ firstDayStartMinute: 840 });
    const res = await tools.proposeItinerary.execute!({ selection: { days }, lockedDays: [1, 5] }, opts) as { ok: boolean; note: string };
    expect(res.ok).toBe(true);
    const plan = emitted.at(-1)!;
    expect(ids(plan, 1)).toEqual(["nui-cam"]);
    expect(plan.days[0]!.stops[0]!.arrivalMinute).toBeGreaterThanOrEqual(840);
    expect(ids(plan, 5).length).toBeGreaterThan(0);
    expect(plan.checks.find(c => c.key === "TRAVEL_TIME")?.status).not.toBe("VIOLATION");
    expect(res.note).toContain("Ngày 1 giữ đúng yêu cầu");
  });

  it("without locks the server still re-splits and may fill Day 1 (ADR-55 default unchanged)", async () => {
    const { tools, emitted, opts } = setup({});
    await tools.proposeItinerary.execute!({ selection: { days } }, opts);
    expect(emitted.at(-1)!.days[0]!.stops[0]!.arrivalMinute).toBeLessThan(840);
  });
});
