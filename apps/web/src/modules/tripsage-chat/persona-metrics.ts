import { seasonalSunsetMinute } from "../trip-planner/planner-daylight";
import type { PlannerResult } from "../trip-planner/planner-contract";
import { weekdayOf } from "../trip-planner/planner-engine";
import type { AccessLegPart } from "./tripsage-access-leg";
import { addCalendarDaysIso } from "./tripsage-chat-context";
import type { CostPart } from "./tripsage-cost";
import type { TimelinePart } from "./tripsage-timeline";

/**
 * Ticket 01 (spec bước 0): deterministic persona metrics over one planning outcome. Pure; used by the persona
 * harness to record numbers before and after each ticket. A metric that lacks its input reports `null`, never a pass.
 */

export const LUNCH_LATEST_START_MINUTE = 13 * 60 + 30;
export const LUNCH_EARLIEST_START_MINUTE = 11 * 60;

export type PersonaDesire = "CLOUD_SUNRISE" | "MARKET_DAY" | "CULTURE";
export type PersonaQuestionField = "rentalTier" | "startDate" | "travelers" | "transport" | "childAge" | "rooms" | "durationDays";

export type PersonaOutcome = {
  plan: PlannerResult | null;
  timeline: TimelinePart | null;
  cost: CostPart | null;
  accessLeg: AccessLegPart | null;
  tripStartDate?: string | null;
  tripEndDate?: string | null;
  /** Ids the planner reported back to the traveler as dropped with a reason (structured, not prose). */
  explainedDroppedIds: readonly string[];
  /** Questions and chips the assistant would show at the end of the turn. */
  questions: readonly string[];
};

export type PersonaExpectations = {
  highPriorityIds: readonly string[];
  desires: readonly PersonaDesire[];
  /** Catalog tags used by the desire metric (fixture data until destination tags exist). */
  tagsById: Readonly<Record<string, readonly string[]>>;
  categoryById: Readonly<Record<string, string>>;
  knownFields: readonly PersonaQuestionField[];
  expectedNights?: number;
  expectedRooms?: number;
};

export type PersonaMetrics = {
  lateLunchDays: number[];
  afterDarkDays: number[];
  maxDailyDriveMinutes: number | null;
  accessLeg: { arrivalDayUsed: boolean; startsAfterArrival: boolean; departureDayUsed: boolean; endsBeforeDeparture: boolean } | null;
  highPriorityDroppedUnexplained: string[];
  unmetDesires: PersonaDesire[];
  cloudSunriseBlocks: number;
  repeatedQuestions: string[];
  nights: number | null;
  rooms: number | null;
  nightsRoomsCorrect: boolean | null;
};

const ACTIVE_KINDS = new Set(["VISIT", "LUNCH", "FREE_TIME", "DRIVE", "DEPART"]);

/** Lunch must start in [11:00, 13:30] on any day whose activities span noon. */
export function lateLunchDays(timeline: TimelinePart | null): number[] {
  if (!timeline) return [];
  const out: number[] = [];
  for (const day of timeline.days) {
    const starts = day.items.map(item => item.startMinute).filter((v): v is number => v !== null);
    const ends = day.items.map(item => item.endMinute ?? item.startMinute).filter((v): v is number => v !== null);
    if (!starts.length || Math.min(...starts) > 12 * 60 || Math.max(...ends) < 13 * 60) continue;
    const lunch = day.items.find(item => item.kind === "LUNCH" && item.startMinute !== null);
    if (!lunch || lunch.startMinute! > LUNCH_LATEST_START_MINUTE || lunch.startMinute! < LUNCH_EARLIEST_START_MINUTE) out.push(day.day);
  }
  return out;
}

/** Days whose last movement (visit, drive, arrival home) ends after that date's sunset. */
export function afterDarkDays(timeline: TimelinePart | null): number[] {
  if (!timeline) return [];
  const out: number[] = [];
  for (const day of timeline.days) {
    const sunset = seasonalSunsetMinute(day.date);
    if (sunset === null) continue;
    const end = Math.max(-1, ...day.items.filter(item => ACTIVE_KINDS.has(item.kind) || item.kind === "ARRIVE_HOME")
      .map(item => item.endMinute ?? item.startMinute ?? -1));
    if (end > sunset) out.push(day.day);
  }
  return out;
}

/** Longest total driving time of any day (transfers plus outbound/return legs), from routed seconds only. */
export function maxDailyDriveMinutes(plan: PlannerResult | null): number | null {
  if (!plan) return null;
  const perDay = plan.days.map(day => {
    const legs = plan.journeyPlan?.legs.filter(leg => leg.day === day.day) ?? [];
    const seconds = legs.length
      ? legs.reduce((sum, leg) => sum + (leg.route.durationSeconds ?? 0), 0)
      : day.stops.reduce((sum, stop) => sum + (stop.inbound?.durationSeconds ?? 0), 0);
    return Math.round(seconds / 60);
  });
  return perDay.length ? Math.max(...perDay) : null;
}

const clockOf = (hhmm?: string) => {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Arrival date/minute of the outbound access leg and departure date/minute of the return leg, from segment clocks. */
export function accessLegClocks(leg: AccessLegPart, tripStartDate: string, tripEndDate: string) {
  const walk = (segments: AccessLegPart["outbound"]) => {
    let cursor: number | null = null;
    let dayOffset = 0;
    for (const seg of segments) {
      const dep: number | null = clockOf(seg.departTime) ?? cursor;
      if (dep === null) return null;
      if (cursor !== null && dep < cursor) dayOffset += 1;
      const end: number = dep + seg.durationMinutes;
      dayOffset += Math.floor(end / 1440);
      cursor = end % 1440;
    }
    return { dayOffset, endMinute: cursor };
  };
  const outbound = walk(leg.outbound);
  const back = walk(leg.return);
  if (!outbound || !back) return null;
  return {
    arrivalDate: addCalendarDaysIso(tripStartDate, outbound.dayOffset),
    arrivalMinute: outbound.endMinute,
    // The return bus leaves on the date that, plus its overnight offset, lands on the trip end date.
    departureDate: addCalendarDaysIso(tripEndDate, -back.dayOffset),
    departureMinute: clockOf(leg.return[0]?.departTime),
  };
}

/** Whether the itinerary uses the arrival and departure days and stays inside the bus clocks. */
export function accessLegFit(outcome: Pick<PersonaOutcome, "timeline" | "accessLeg" | "tripStartDate" | "tripEndDate">) {
  if (!outcome.accessLeg || !outcome.timeline || !outcome.tripStartDate || !outcome.tripEndDate) return null;
  const clocks = accessLegClocks(outcome.accessLeg, outcome.tripStartDate, outcome.tripEndDate);
  if (!clocks || clocks.arrivalMinute === null) return null;
  const activities = (date: string) => outcome.timeline!.days.filter(day => day.date === date)
    .flatMap(day => day.items.filter(item => item.kind === "VISIT" || item.kind === "LUNCH" || item.kind === "FREE_TIME"));
  const arrival = activities(clocks.arrivalDate);
  const departure = activities(clocks.departureDate);
  const starts = arrival.map(item => item.startMinute).filter((v): v is number => v !== null);
  const ends = departure.map(item => item.endMinute ?? item.startMinute).filter((v): v is number => v !== null);
  return {
    arrivalDayUsed: arrival.length > 0,
    startsAfterArrival: starts.every(start => start >= clocks.arrivalMinute!),
    departureDayUsed: departure.length > 0,
    endsBeforeDeparture: clocks.departureMinute === null || ends.every(end => end <= clocks.departureMinute! - 60),
  };
}

export function highPriorityDroppedUnexplained(plan: PlannerResult | null, highPriorityIds: readonly string[], explainedIds: readonly string[]): string[] {
  if (!plan) return [...highPriorityIds];
  const scheduled = new Set(plan.days.flatMap(day => day.stops.map(stop => stop.destination.id)));
  const explained = new Set(explainedIds);
  return highPriorityIds.filter(id => !scheduled.has(id) && !explained.has(id));
}

/** Timeline blocks that start before 07:30 at a place tagged for sunrise clouds. */
export function cloudSunriseBlocks(plan: PlannerResult | null, timeline: TimelinePart | null, tagsById: PersonaExpectations["tagsById"]): number {
  if (!plan || !timeline) return 0;
  let count = 0;
  for (const day of timeline.days) {
    const stops = plan.days.find(item => item.day === day.day)?.stops ?? [];
    for (const item of day.items) {
      if (item.startMinute === null || item.startMinute > 7 * 60 + 30) continue;
      if (item.kind === "VISIT") {
        const index = Number(/visit-(\d+)$/.exec(item.slotId)?.[1] ?? 0) - 1;
        const id = stops[index]?.destination.id;
        if (id && tagsById[id]?.includes("CLOUD_SUNRISE")) count += 1;
      } else if (/mây/iu.test(item.label)) count += 1;
    }
  }
  return count;
}

export function unmetDesires(outcome: Pick<PersonaOutcome, "plan" | "timeline">, expect: Pick<PersonaExpectations, "desires" | "tagsById" | "categoryById">): PersonaDesire[] {
  const stops = outcome.plan?.days.flatMap(day => day.stops.map(stop => ({ id: stop.destination.id, date: day.date }))) ?? [];
  return expect.desires.filter(desire => {
    if (desire === "CLOUD_SUNRISE") return cloudSunriseBlocks(outcome.plan, outcome.timeline, expect.tagsById) === 0;
    if (desire === "MARKET_DAY") return !stops.some(stop => expect.tagsById[stop.id]?.includes("MARKET_DAY") && stop.date && weekdayOf(stop.date) === "SUNDAY");
    return !stops.some(stop => /v[aă]n\s*h[oó]a|b[aả]n\s*l[aà]ng/iu.test(expect.categoryById[stop.id] ?? ""));
  });
}

const QUESTION_FIELD_PATTERNS: [PersonaQuestionField, RegExp][] = [
  ["rentalTier", /t[uự]\s*l[aá]i|t[aà]i\s*x[eế]/iu],
  ["startDate", /ng[aà]y\s*(?:n[aà]o|đi|kh[oở]i\s*h[aà]nh)|đi\s*ng[aà]y\s*n[aà]o|th[aá]ng\s*m[aấ]y/iu],
  ["travelers", /m[aấ]y\s*ng[uư][oờ]i|bao\s*nhi[eê]u\s*ng[uư][oờ]i/iu],
  ["transport", /xe\s*m[aá]y\s*hay\s*[oô]\s*t[oô]|[oô]\s*t[oô]\s*hay\s*xe\s*m[aá]y/iu],
  ["childAge", /b[eé]\s*m[aấ]y\s*tu[oổ]i/iu],
  ["rooms", /m[aấ]y\s*ph[oò]ng/iu],
  ["durationDays", /đi\s*m[aấ]y\s*ng[aà]y|bao\s*nhi[eê]u\s*ng[aà]y/iu],
];

export function questionField(text: string): PersonaQuestionField | null {
  return QUESTION_FIELD_PATTERNS.find(([, re]) => re.test(text))?.[0] ?? null;
}

/** Questions or chips that ask again about a field the traveler already gave. */
export function repeatedQuestions(questions: readonly string[], knownFields: readonly PersonaQuestionField[]): string[] {
  const known = new Set(knownFields);
  return questions.filter(text => { const field = questionField(text); return field !== null && known.has(field); });
}

/** Lodging nights and rooms read from the server cost line basis ("N đêm × R phòng × …"). */
export function lodgingNightsAndRooms(cost: CostPart | null): { nights: number | null; rooms: number | null } {
  const basis = cost?.lines.find(line => line.category === "lodging")?.basis ?? "";
  const nights = /(\d+)\s*đêm/u.exec(basis);
  const rooms = /(\d+)\s*phòng/u.exec(basis);
  return { nights: nights ? Number(nights[1]) : cost ? 0 : null, rooms: rooms ? Number(rooms[1]) : null };
}

export function computePersonaMetrics(outcome: PersonaOutcome, expect: PersonaExpectations): PersonaMetrics {
  const { nights, rooms } = lodgingNightsAndRooms(outcome.cost);
  const nightsRoomsCorrect = expect.expectedNights === undefined || nights === null
    ? null
    : nights === expect.expectedNights && (expect.expectedRooms === undefined || rooms === expect.expectedRooms);
  return {
    lateLunchDays: lateLunchDays(outcome.timeline),
    afterDarkDays: afterDarkDays(outcome.timeline),
    maxDailyDriveMinutes: maxDailyDriveMinutes(outcome.plan),
    accessLeg: accessLegFit(outcome),
    highPriorityDroppedUnexplained: highPriorityDroppedUnexplained(outcome.plan, expect.highPriorityIds, outcome.explainedDroppedIds),
    unmetDesires: unmetDesires(outcome, expect),
    cloudSunriseBlocks: cloudSunriseBlocks(outcome.plan, outcome.timeline, expect.tagsById),
    repeatedQuestions: repeatedQuestions(outcome.questions, expect.knownFields),
    nights,
    rooms,
    nightsRoomsCorrect,
  };
}

/** The seven criteria of report 19 §2, for the trend-only LLM judge (never gates a release). */
export const PERSONA_JUDGE_CRITERIA = [
  "Hiểu yêu cầu, ngữ cảnh, cá nhân hóa",
  "Địa điểm, cung đường, giờ giấc, nghỉ ngơi",
  "Độ chính xác, đầy đủ của bảng chi phí",
  "Mức phù hợp với từng thành viên",
  "Trải nghiệm, văn hóa, săn mây, tính khả thi",
  "Chủ động tư vấn, giải thích, phương án dự phòng",
  "Trình bày, timeline, bản đồ, UX",
] as const;

export function buildPersonaJudgePrompt(input: { request: string; itineraryText: string; costText: string }): string {
  return [
    "Bạn là giám khảo du lịch. Chấm lịch trình dưới đây theo 7 tiêu chí, mỗi tiêu chí 1-10, trả JSON {\"scores\":[...7 số],\"notes\":\"...\"}.",
    ...PERSONA_JUDGE_CRITERIA.map((c, i) => `${i + 1}. ${c}`),
    `Yêu cầu của khách: ${input.request}`,
    `Lịch trình:\n${input.itineraryText}`,
    `Chi phí:\n${input.costText}`,
  ].join("\n");
}
