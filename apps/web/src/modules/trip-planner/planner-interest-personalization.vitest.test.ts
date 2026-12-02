import { describe, expect, it } from "vitest";
import { tripRequirementInputSchema } from "../trip-requirement/trip-requirement-contract";
import { interestScore, matchedCandidateInterests, type PlannerCandidate } from "./planner-candidates";
import { pickPlannerStops } from "./planner-order";
import { stopValue } from "./planner-route";
import { computeInterestAlignment } from "../tripsage-chat/tripsage-chat-tools";

const openAllWeek = () =>
  ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"].map(dayOfWeek => ({
    dayOfWeek,
    status: "OPEN",
    intervals: [{ opensAtMinute: 420, closesAtMinute: 1080 }],
  }));

const makeStop = (
  id: string,
  name: string,
  opts: Partial<PlannerCandidate> & { lat: number; lng: number },
): PlannerCandidate => ({
  id,
  name,
  description: name,
  area: "Đồng Văn",
  category: opts.category ?? "thiên nhiên",
  address: "Hà Giang",
  latitude: opts.lat,
  longitude: opts.lng,
  image: null,
  visibility: "VISIBLE",
  revision: "1",
  suggestedDurationMinutes: 90,
  minimumDurationMinutes: 45,
  openingDays: openAllWeek(),
  ...opts,
});

describe("Ticket 03: Explore-aligned soft interest personalization", () => {
  const maPiLeng = makeStop("s-mpl", "Đèo Mã Pì Lèng", {
    lat: 23.246,
    lng: 105.405,
    category: "thiên nhiên, khám phá",
    interests: ["NATURE", "ADVENTURE"],
  });
  const lungCu = makeStop("s-lc", "Cột cờ Lũng Cú", {
    lat: 23.363,
    lng: 105.317,
    category: "thiên nhiên, văn hóa - lịch sử",
    interests: ["NATURE", "CULTURE_HISTORY"],
  });
  const thonTha = makeStop("s-tt", "Làng du lịch cộng đồng thôn Tha", {
    lat: 22.84,
    lng: 104.96,
    category: "bản làng dân tộc, thư giãn",
    interests: ["ETHNIC_VILLAGES", "RELAXATION"],
  });
  const namDam = makeStop("s-nd", "Làng văn hóa cộng đồng Nậm Đăm", {
    lat: 23.06,
    lng: 104.99,
    category: "văn hóa - lịch sử, bản làng dân tộc",
    interests: ["CULTURE_HISTORY", "ETHNIC_VILLAGES"],
  });
  const loLoChai = makeStop("s-llc", "Làng Lô Lô Chải", {
    lat: 23.36,
    lng: 105.32,
    category: "văn hóa - lịch sử, bản làng dân tộc",
    interests: ["CULTURE_HISTORY", "ETHNIC_VILLAGES"],
  });

  it("reads canonical candidate.interests directly and falls back to category text when interests is absent", () => {
    expect(matchedCandidateInterests(thonTha, ["ETHNIC_VILLAGES", "RELAXATION"])).toEqual([
      "ETHNIC_VILLAGES",
      "RELAXATION",
    ]);
    expect(interestScore(thonTha, ["ETHNIC_VILLAGES"])).toBe(1);
    expect(interestScore(maPiLeng, ["ETHNIC_VILLAGES"])).toBe(0);

    // Legacy candidate without explicit `interests` array still matches via `category`
    const legacy = makeStop("s-leg", "Bản cổ", { lat: 23.1, lng: 105.1, category: "bản làng dân tộc" });
    delete (legacy as { interests?: unknown }).interests;
    expect(interestScore(legacy, ["ETHNIC_VILLAGES"])).toBe(1);
  });

  it("prioritizes matching Explore destinations over unrelated featured stops in stopValue and pickPlannerStops", () => {
    const req = tripRequirementInputSchema.parse({
      startDate: "2026-12-06",
      durationDays: 2,
      transport: "MOTORCYCLE",
      pace: "MODERATE",
      interests: ["ETHNIC_VILLAGES"],
    });

    // Non-featured matching village outranks non-matching featured mountain pass when traveler chose ETHNIC_VILLAGES
    expect(stopValue(thonTha, req.interests)).toBeGreaterThan(stopValue(maPiLeng, req.interests));

    const picked3 = pickPlannerStops(req, [maPiLeng, lungCu, thonTha, namDam, loLoChai], 3);
    expect(picked3.map(s => s.id).sort()).toEqual([loLoChai.id, namDam.id, thonTha.id].sort());
  });

  it("gracefully supplements with outside destinations when matched Explore destinations are fewer than budget", () => {
    const req = tripRequirementInputSchema.parse({
      startDate: "2026-12-06",
      durationDays: 3,
      transport: "MOTORCYCLE",
      pace: "MODERATE",
      interests: ["RELAXATION"],
    });

    // Only 1 stop matches RELAXATION (thonTha), budget is 3 -> keeps thonTha FIRST and supplements 2 featured stops!
    const picked = pickPlannerStops(req, [maPiLeng, lungCu, thonTha, namDam], 3);
    expect(picked).toHaveLength(3);
    expect(picked[0]!.id).toBe(thonTha.id);
    expect(picked.some(s => s.id === maPiLeng.id || s.id === lungCu.id)).toBe(true);
  });

  it("builds transparent interestAlignment separating matched stops from supplemented outside stops", () => {
    const alignment = computeInterestAlignment([thonTha, loLoChai, maPiLeng], ["ETHNIC_VILLAGES"]);
    expect(alignment).toEqual({
      requestedInterests: ["Bản làng dân tộc"],
      matchedStops: ["Làng du lịch cộng đồng thôn Tha", "Làng Lô Lô Chải"],
      supplementedStops: ["Đèo Mã Pì Lèng"],
    });
  });
});

