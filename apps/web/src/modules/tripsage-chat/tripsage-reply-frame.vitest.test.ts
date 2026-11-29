import { describe, expect, it } from "vitest";
import type { PlannerResult } from "../trip-planner/planner-contract";
import { profilePace, withTripInfoDefaults, type TripsageTripInfo } from "./tripsage-chat-context";
import { TRIPSAGE_CHAT_INSTRUCTIONS } from "./tripsage-chat-service";
import { createTripsageChatTools } from "./tripsage-chat-tools";
import { buildDayTimeline } from "./tripsage-timeline";
import { personaPlanningDeps } from "./__fixtures__/persona-catalog";

/** Ticket 14 (ADR-60 §3, Q12, Q14, Q31–Q33): pace from the party, the advice frame, one-line why per stop. */
describe("pace follows the party (ticket 14)", () => {
  it("only an adults-only party is dense by default", () => {
    expect(profilePace({})).toBe("PACKED");
    expect(profilePace({ party: { adults: 2, children: [{ age: 4 }] } })).toBe("RELAXED");
    expect(profilePace({ party: { adults: 2, seniors: 2 } })).toBe("RELAXED");
    expect(profilePace({ mobilityConstraints: ["MOTION_SICKNESS"] })).toBe("MODERATE");
    expect(withTripInfoDefaults({ party: { adults: 2, children: [{ ageAssumed: true }] } }).info.pace).toBe("RELAXED");
    expect(withTripInfoDefaults({ pace: "PACKED", party: { adults: 2, children: [{ age: 3 }] } }).info.pace).toBe("PACKED");
  });
});

describe("advice frame (ticket 14)", () => {
  it("the prompt asks for the frame on a new plan, a short reply on a small edit, no 3-sentence cap", () => {
    for (const part of ["Ngày | Đi đâu | Ngủ ở đâu", "những gì không đưa vào", "từng mong muốn", "chi phí đúng một dòng", "phương án dự phòng", "replyMode SHORT", "không chèn link"]) expect(TRIPSAGE_CHAT_INSTRUCTIONS).toContain(part);
    expect(TRIPSAGE_CHAT_INSTRUCTIONS).not.toContain("lời văn tối đa 3 câu ngắn");
  });

  const tripInfo: TripsageTripInfo = { travelers: 3, transport: "CAR", startDate: "2026-12-05", durationDays: 2, interests: ["NATURE"], party: { adults: 2, children: [{ age: 4 }] } };
  const journey = { origin: { label: "TP Hà Giang (bến xe phía Nam)", latitude: 22.8036, longitude: 104.9783, source: "MANUAL" as const, confirmed: true }, departureMinute: 420, returnDeadlineMinute: 1080, returnDepartureMinute: null };
  const design = (secondDay: string) => ({ alternative: "Ngủ 2 đêm ở Đồng Văn", days: [
    { theme: "Lên cao nguyên", why: "Chặng ngắn cho bé.", planB: "Mưa thì ở lại Quản Bạ, xem làng dệt.", overnightTown: "Quản Bạ", blocks: [{ kind: "VISIT" as const, ref: "quan-ba", why: "Cổng trời có chỗ đỗ xe sát đường, bé không phải đi bộ xa." }, { kind: "MEAL" as const, title: "Ăn trưa", minutes: 60 }] },
    { theme: "Về", blocks: [{ kind: "VISIT" as const, ref: secondDay }] },
  ] });

  it("returns a planning brief, FULL for a new plan and SHORT after a one-day change, with a one-tap comeback chip", async () => {
    const plans: PlannerResult[] = []; const replies: string[][] = [];
    const tools = createTripsageChatTools({ planning: personaPlanningDeps(), journey, tripInfo, latestUserText: "lập lịch", emitItinerary: r => plans.push(r), emitQuickReplies: r => replies.push(r) });
    const opts = { toolCallId: "t", messages: [] } as never;
    const first = (await tools.proposeItinerary.execute!({ design: design("nui-cam") }, opts)) as Record<string, unknown> & { planningBrief: { highlights: { day: number; theme?: string; planB?: string; sleep?: string }[]; metrics: Record<string, unknown>; alternative?: string; dropped?: { name: string }[] } };
    expect(first.replyMode).toBe("FULL");
    expect(first.planningBrief.highlights[0]).toMatchObject({ day: 1, theme: "Lên cao nguyên", planB: expect.stringContaining("Mưa"), sleep: "Quản Bạ" });
    expect(first.planningBrief.metrics).toMatchObject({ totalDays: 2 });
    expect(first.planningBrief.alternative).toBe("Ngủ 2 đêm ở Đồng Văn");
    expect(first.planningBrief.dropped?.length).toBeGreaterThan(0);
    expect(replies.at(-1)?.[0]).toMatch(/^Thêm lại /u);
    expect(replies.at(-1)).toContain("Ngủ 2 đêm ở Đồng Văn");
    const second = (await tools.proposeItinerary.execute!({ design: design("bac-sum") }, opts)) as Record<string, unknown>;
    expect(second.replyMode).toBe("SHORT");
  });

  it("the timeline shows the one-line why and folds the catalog text under Xem thêm", async () => {
    const plans: PlannerResult[] = [];
    const tools = createTripsageChatTools({ planning: personaPlanningDeps(), journey, tripInfo, latestUserText: "lập lịch", emitItinerary: r => plans.push(r) });
    await tools.proposeItinerary.execute!({ design: design("nui-cam") }, { toolCallId: "t", messages: [] } as never);
    const visit = buildDayTimeline(plans.at(-1)!).days[0]!.items.find(i => i.kind === "VISIT")!;
    expect(visit.description).toBe("Cổng trời có chỗ đỗ xe sát đường, bé không phải đi bộ xa.");
    expect(visit.details).toContain("Cổng trời Quản Bạ");
  });
});
