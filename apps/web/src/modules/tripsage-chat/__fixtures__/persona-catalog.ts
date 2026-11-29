import type { PlannerCandidate } from "../../trip-planner/planner-candidates";
import type { RouteProvider } from "../../trip-planner/planner-routes";
import type { TripsagePlanningDeps } from "../tripsage-chat-tools";

/**
 * Ticket 01: offline Hà Giang catalog for the persona harness. Coordinates are approximate real positions; road
 * timings are a deterministic winding-factor model (the same one the c6be04d7 regression uses), never live routing.
 */
const WEEK = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"] as const;
const openAllWeek = WEEK.map(dayOfWeek => ({ dayOfWeek, status: "OPEN", intervals: [{ opensAtMinute: 330, closesAtMinute: 1110 }] }));
const sundayMarket = WEEK.map(dayOfWeek => dayOfWeek === "SUNDAY"
  ? { dayOfWeek, status: "OPEN", intervals: [{ opensAtMinute: 360, closesAtMinute: 720 }] }
  : { dayOfWeek, status: "CLOSED", intervals: [] });

type Extra = Partial<Pick<PlannerCandidate, "ticketPrice" | "openingDays" | "bestVisitTime" | "visitNotes">> & { tags?: string[]; priority?: number };

function stop(id: string, name: string, area: string, lat: number, lng: number, suggested: number, minimum: number, category: string, extra: Extra = {}): PlannerCandidate & { tags: string[]; priority: number } {
  const { tags = [], priority = 2, ...rest } = extra;
  return {
    id, name, description: `${name} — mô tả danh mục.`, area, category, address: area, latitude: lat, longitude: lng, image: null,
    visibility: "VISIBLE", revision: "1", suggestedDurationMinutes: suggested, minimumDurationMinutes: minimum, isOutdoor: true,
    ticketPrice: null, openingDays: openAllWeek, ...rest, tags, priority,
  };
}

export const PERSONA_CATALOG = [
  stop("nui-cam", "Núi Cấm", "TP Hà Giang", 22.824, 104.9782, 45, 30, "thiên nhiên – điểm ngắm cảnh", { tags: ["VIEWPOINT_ROADSIDE"] }),
  stop("bac-sum", "Dốc Bắc Sum", "Quản Bạ", 22.9882, 104.9359, 20, 10, "thiên nhiên – điểm ngắm cảnh", { tags: ["VIEWPOINT_ROADSIDE", "ROADSIDE_PARKING"] }),
  stop("quan-ba", "Cổng trời Quản Bạ", "Quản Bạ", 23.0645, 104.9928, 45, 30, "thiên nhiên – điểm ngắm cảnh", { tags: ["CLOUD_SUNRISE", "VIEWPOINT_ROADSIDE"], priority: 1 }),
  stop("nui-doi", "Núi Đôi Quản Bạ", "Quản Bạ", 23.071, 104.996, 45, 25, "thiên nhiên – điểm ngắm cảnh", { tags: ["CLOUD_SUNRISE"] }),
  stop("nam-dam", "Làng văn hóa Nặm Đăm", "Quản Bạ", 23.045, 104.98, 60, 30, "làng du lịch – bản làng"),
  stop("lung-tam", "Làng dệt lanh Lùng Tám", "Quản Bạ", 23.05, 105.03, 60, 45, "văn hóa – làng nghề", { tags: ["CRAFT_WORKSHOP"] }),
  stop("yen-minh", "Rừng thông Yên Minh", "Yên Minh", 23.1167, 105.15, 60, 30, "thiên nhiên", { tags: ["ROADSIDE_PARKING"] }),
  stop("tham-ma", "Dốc Thẩm Mã", "Phố Bảng", 23.169, 105.1942, 20, 10, "thiên nhiên – điểm ngắm cảnh", { tags: ["VIEWPOINT_ROADSIDE"], priority: 1 }),
  stop("sung-la", "Thung lũng Sủng Là", "Đồng Văn", 23.2253, 105.2283, 60, 30, "làng du lịch – bản làng"),
  stop("nha-vuong", "Dinh thự họ Vương", "Sà Phìn", 23.2612, 105.2536, 75, 45, "văn hóa – di tích", { ticketPrice: "30.000đ", priority: 1 }),
  stop("lung-cu", "Cột cờ Lũng Cú", "Đồng Văn", 23.3615, 105.3195, 90, 60, "văn hóa – di tích", { tags: ["CLOUD_SUNRISE", "LONG_STAIRS"], ticketPrice: "25.000đ", priority: 1 }),
  stop("lo-lo-chai", "Làng Lô Lô Chải", "Đồng Văn", 23.36, 105.315, 60, 30, "làng du lịch – bản làng"),
  stop("dong-van", "Phố cổ Đồng Văn", "Đồng Văn", 23.2785, 105.3621, 90, 60, "văn hóa – phố cổ", { priority: 1 }),
  stop("cho-dong-van", "Chợ phiên Đồng Văn", "Đồng Văn", 23.2791, 105.3612, 60, 40, "văn hóa – chợ phiên", { tags: ["MARKET_DAY"], openingDays: sundayMarket }),
  stop("ma-pi-leng", "Đèo Mã Pì Lèng", "Mèo Vạc", 23.2389, 105.4194, 45, 30, "thiên nhiên – điểm ngắm cảnh", { tags: ["CLOUD_SUNRISE", "VIEWPOINT_ROADSIDE"], priority: 1 }),
  stop("nho-que", "Sông Nho Quế", "Mèo Vạc", 23.2195, 105.429, 180, 120, "thiên nhiên", { tags: ["BOAT"], ticketPrice: "150.000đ", priority: 1 }),
  stop("pa-vi-thuong", "Pả Vi Thượng", "Mèo Vạc", 23.18, 105.405, 90, 60, "làng du lịch – trekking", { tags: ["HIKE_STEEP"] }),
  stop("meo-vac", "Thị trấn Mèo Vạc", "Mèo Vạc", 23.158, 105.407, 60, 30, "văn hóa – thị trấn"),
  stop("cho-meo-vac", "Chợ phiên Mèo Vạc", "Mèo Vạc", 23.156, 105.409, 60, 40, "văn hóa – chợ phiên", { tags: ["MARKET_DAY"], openingDays: sundayMarket }),
  stop("du-gia", "Thác Du Già", "Du Già", 22.9255, 105.1977, 90, 45, "thiên nhiên"),
] as const;

export const PERSONA_TAGS: Record<string, readonly string[]> = Object.fromEntries(PERSONA_CATALOG.map(c => [c.id, c.tags]));
export const PERSONA_CATEGORIES: Record<string, string> = Object.fromEntries(PERSONA_CATALOG.map(c => [c.id, c.category]));
export const PERSONA_HIGH_PRIORITY = PERSONA_CATALOG.filter(c => c.priority === 1).map(c => c.id);

const roadKm = (a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }, factor: number, floor: number) =>
  Math.max(floor, Math.hypot((a.latitude - b.latitude) * 111, (a.longitude - b.longitude) * 102) * factor);

export const personaRoutes: RouteProvider = {
  route: async ({ from, to }) => {
    const km = roadKm(from, to, 2.0, 2);
    return { fromDestinationId: from.id, toDestinationId: to.id, status: "VERIFIED", reason: null, distanceMeters: Math.round(km * 1000), durationSeconds: Math.max(300, Math.round((km / 35) * 3600)), provider: "STADIA_MAPS" };
  },
  coordinateRoute: async ({ from, to }) => {
    const km = roadKm(from, to, 1.3, 5);
    return { status: "VERIFIED", reason: null, distanceMeters: Math.round(km * 1000), durationSeconds: Math.max(900, Math.round((km / 50) * 3600)), provider: "STADIA_MAPS" };
  },
};

export function personaPlanningDeps(now = new Date("2026-11-29T00:00:00Z")): TripsagePlanningDeps {
  const catalog: PlannerCandidate[] = PERSONA_CATALOG.map(({ tags: _tags, priority: _priority, ...c }) => c);
  return {
    candidates: async () => catalog,
    routes: personaRoutes,
    travelLookup: async () => ({
      windingFactor: 2.0,
      lookup: (fromId, toId) => {
        const from = catalog.find(s => s.id === fromId);
        const to = catalog.find(s => s.id === toId);
        if (!from || !to) return null;
        const km = roadKm(from, to, 2.0, 2);
        return { distanceMeters: Math.round(km * 1000), durationSeconds: Math.max(300, Math.round((km / 35) * 3600)), provider: "STADIA_MAPS" as const };
      },
    }),
    now: () => now,
  };
}
