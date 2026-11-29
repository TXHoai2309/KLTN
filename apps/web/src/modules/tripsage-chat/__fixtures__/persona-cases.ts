import type { TripJourney } from "../../trip-origin/trip-origin-contract";
import type { PlannerResult } from "../../trip-planner/planner-contract";
import { computePersonaMetrics, type PersonaDesire, type PersonaMetrics, type PersonaQuestionField } from "../persona-metrics";
import type { AccessLegInput, AccessLegPart } from "../tripsage-access-leg";
import { buildDayTimeline } from "../tripsage-timeline";
import { createTripsageChatTools, type TripsageToolContext } from "../tripsage-chat-tools";
import type { TripsageTripInfo } from "../tripsage-chat-context";
import type { CostPart, LodgingTier, MealTier, RentalTier } from "../tripsage-cost";
import { filterKnownFieldReplies, knownTripFields, replaceRepeatedQuestion } from "../tripsage-known-questions";
import { PERSONA_CATEGORIES, PERSONA_HIGH_PRIORITY, PERSONA_TAGS, personaPlanningDeps } from "./persona-catalog";

/**
 * Ticket 01: six persona requests plus the 06a4bbcf-15df-4ed9-9708-f16cd8409a64 reference case. `selection` / `design`
 * are what a planning model would send; the harness runs the real tools offline with the persona catalog.
 */
export type PersonaCase = {
  id: string;
  label: string;
  request: string;
  userTexts: string[];
  tripInfo: TripsageTripInfo;
  origin: "HA_NOI" | "HA_GIANG_CITY";
  accessLeg?: AccessLegInput;
  selection: string[][];
  /** Optional day design (ticket 09); absent means the legacy id-list proposal. */
  design?: unknown;
  costs: { lodgingTier: LodgingTier; mealTier: MealTier; rentalTier?: RentalTier; budgetCap?: number };
  desires: PersonaDesire[];
  knownFields: PersonaQuestionField[];
  /** Questions a model asked at the end of a turn in the recorded or typical conversation. */
  modelQuestions: string[];
  expectedNights?: number;
  expectedRooms?: number;
};

const HUBS = {
  HA_NOI: { label: "Hà Nội (bến xe Mỹ Đình)", latitude: 21.0287, longitude: 105.7782 },
  HA_GIANG_CITY: { label: "TP Hà Giang (bến xe phía Nam)", latitude: 22.8036, longitude: 104.9783 },
} as const;

const bus = (departTime: string, from: string, to: string, durationMinutes = 390): AccessLegInput["outbound"][number] =>
  ({ mode: "SLEEPER_BUS", from, to, departTime, durationMinutes, priceVndPerPerson: 325_000 });

export const PERSONA_CASES: PersonaCase[] = [
  {
    id: "06a4bbcf",
    label: "Ca 06a4bbcf: 2 người lớn + bé 4 tuổi, xe khách + thuê ô tô",
    request: "Nhà mình 2 vợ chồng và bé 4 tuổi, đi từ 96 Định Công Hà Nội khoảng 5 ngày tính cả di chuyển, đi xe khách lên Hà Giang rồi thuê ô tô tự lái, muốn săn mây, đi được nhiều nơi, văn hóa, ngân sách khoảng 10 triệu.",
    userTexts: [
      "Nhà mình 2 vợ chồng và bé 4 tuổi, đi từ 96 Định Công Hà Nội khoảng 5 ngày tính cả di chuyển, đi xe khách lên Hà Giang rồi thuê ô tô tự lái, muốn săn mây, đi được nhiều nơi, văn hóa, ngân sách khoảng 10 triệu.",
      "Đi tháng 12 nhé, thuê ô tô tự lái",
      "nhà anh ở 1 phòng thôi, đổi sang xe 3h30 sáng, về chuyến 13h30",
    ],
    tripInfo: { homeCity: "Hà Nội", travelers: 3, transport: "CAR", startDate: "2026-12-05", durationDays: 3, tripStartDate: "2026-12-04", tripEndDate: "2026-12-08", interests: ["NATURE", "CULTURE_HISTORY", "ETHNIC_VILLAGES"] },
    origin: "HA_GIANG_CITY",
    accessLeg: { hubId: "HA_GIANG_CITY", outbound: [bus("03:30", "Hà Nội", "TP Hà Giang")], return: [bus("13:30", "TP Hà Giang", "Hà Nội")] },
    // Ticket 10: with the 03:30 bus and the 13:30 return, 4/12 and 8/12 are days of the plan (5 days).
    selection: [["nui-cam", "quan-ba"], ["nui-doi", "yen-minh", "tham-ma", "sung-la", "nha-vuong"], ["cho-dong-van", "lung-cu", "dong-van"], ["ma-pi-leng", "lung-tam"], ["bac-sum"]],
    // Ticket 09: what a designing model sends for this family (gentle pace, lunch and nap blocks, two nights in Đồng Văn).
    design: { days: [
      { theme: "Tới nơi, đi nhẹ", why: "Xe tới 10:00: nhận xe, ăn trưa, nghỉ trưa rồi lên Quản Bạ.", overnightTown: "Quản Bạ", planB: "Mưa hoặc bé mệt: ngủ lại TP Hà Giang, sáng mai lên Quản Bạ sớm.", blocks: [
        { kind: "VISIT", ref: "nui-cam" }, { kind: "MEAL", title: "Ăn trưa ở TP Hà Giang", minutes: 60 }, { kind: "REST", title: "Nghỉ trưa cho bé", minutes: 45 }, { kind: "VISIT", ref: "quan-ba" },
      ] },
      { theme: "Thung lũng và dinh thự", overnightTown: "Đồng Văn", blocks: [
        { kind: "CLOUD", title: "Săn mây ở Cổng trời Quản Bạ", minutes: 45 }, { kind: "VISIT", ref: "nui-doi" }, { kind: "VISIT", ref: "yen-minh" }, { kind: "MEAL", title: "Ăn trưa ở Yên Minh", minutes: 60 }, { kind: "VISIT", ref: "tham-ma" }, { kind: "VISIT", ref: "sung-la" }, { kind: "VISIT", ref: "nha-vuong" },
      ] },
      { theme: "Chợ phiên Chủ nhật và cực Bắc", overnightTown: "Đồng Văn", blocks: [
        { kind: "VISIT", ref: "cho-dong-van" }, { kind: "VISIT", ref: "lung-cu" }, { kind: "MEAL", title: "Ăn trưa ở Đồng Văn", minutes: 60 }, { kind: "REST", title: "Nghỉ trưa cho bé", minutes: 45 }, { kind: "VISIT", ref: "dong-van" }, { kind: "FREE", title: "Dạo phố cổ buổi tối", minutes: 60 },
      ] },
      { theme: "Đèo và đường về", overnightTown: "Quản Bạ", blocks: [
        { kind: "CLOUD", title: "Săn mây ở đèo Mã Pì Lèng", minutes: 45 }, { kind: "VISIT", ref: "ma-pi-leng" }, { kind: "MEAL", title: "Ăn trưa trên đường về", minutes: 60 }, { kind: "VISIT", ref: "lung-tam" },
      ] },
      { theme: "Về TP Hà Giang bắt xe", blocks: [
        { kind: "VISIT", ref: "bac-sum" }, { kind: "MEAL", title: "Ăn trưa sớm trước giờ xe", minutes: 45 },
      ] },
    ] },
    costs: { lodgingTier: "HOMESTAY", mealTier: "BUDGET", rentalTier: "CAR_SELF_DRIVE", budgetCap: 10_000_000 },
    desires: ["CLOUD_SUNRISE", "MARKET_DAY", "CULTURE"],
    knownFields: ["rentalTier", "startDate", "travelers", "transport", "childAge", "rooms", "durationDays"],
    modelQuestions: ["Anh muốn tự lái hay thuê xe có tài xế?", "Ngày đầu đi nhẹ hay nghỉ ngơi?"],
    expectedNights: 4,
    expectedRooms: 1,
  },
  {
    id: "family-under6",
    label: "Gia đình có trẻ dưới 6 tuổi, ô tô riêng từ Hà Nội",
    request: "Hai vợ chồng với con nhỏ 3 tuổi tự lái ô tô từ Hà Nội, 4 ngày từ 12/12, muốn săn mây và ngắm cảnh nhẹ nhàng.",
    userTexts: ["Hai vợ chồng với con nhỏ 3 tuổi tự lái ô tô từ Hà Nội, 4 ngày từ 12/12, muốn săn mây và ngắm cảnh nhẹ nhàng."],
    tripInfo: { homeCity: "Hà Nội", travelers: 3, transport: "CAR", startDate: "2026-12-12", durationDays: 4, interests: ["NATURE", "PHOTOGRAPHY"] },
    origin: "HA_NOI",
    selection: [["nui-cam"], ["quan-ba", "nui-doi", "tham-ma"], ["lung-cu", "ma-pi-leng", "dong-van"], ["du-gia"]],
    costs: { lodgingTier: "HOMESTAY", mealTier: "STANDARD" },
    desires: ["CLOUD_SUNRISE"],
    knownFields: ["startDate", "travelers", "transport", "childAge", "durationDays"],
    modelQuestions: ["Bé mấy tuổi để mình xếp nhịp cho hợp?"],
    expectedNights: 3,
    expectedRooms: 1,
  },
  {
    id: "senior-motion-sick",
    label: "Bố mẹ trên 65 tuổi, hay say xe, xe khách đêm + ô tô có tài xế",
    request: "Mình đưa bố mẹ đã 70 tuổi đi Hà Giang, mẹ hay say xe, đi xe khách đêm 21h rồi thuê ô tô có tài xế, 3 ngày từ 19/12, 4 người.",
    userTexts: ["Mình đưa bố mẹ đã 70 tuổi đi Hà Giang, mẹ hay say xe, đi xe khách đêm 21h rồi thuê ô tô có tài xế, 3 ngày từ 19/12, 4 người."],
    tripInfo: { homeCity: "Hà Nội", travelers: 4, transport: "CAR", startDate: "2026-12-19", durationDays: 3, interests: ["NATURE", "CULTURE_HISTORY"] },
    origin: "HA_GIANG_CITY",
    accessLeg: { hubId: "HA_GIANG_CITY", outbound: [bus("21:00", "Hà Nội", "TP Hà Giang")], return: [bus("21:00", "TP Hà Giang", "Hà Nội")] },
    selection: [["quan-ba", "yen-minh", "nha-vuong"], ["dong-van", "ma-pi-leng"], ["lung-tam", "nui-cam"]],
    costs: { lodgingTier: "HOTEL", mealTier: "STANDARD", rentalTier: "CAR_DRIVER" },
    desires: ["CULTURE"],
    knownFields: ["rentalTier", "startDate", "travelers", "transport", "durationDays"],
    modelQuestions: ["Bạn muốn tự lái hay thuê xe có tài xế?"],
    expectedNights: 2,
    expectedRooms: 2,
  },
  {
    id: "moto-riders",
    label: "Nhóm 4 bạn phượt xe máy",
    request: "4 đứa bạn phượt xe máy từ Hà Nội, 4 ngày từ 9/1/2027, thích cung đèo, mạo hiểm, chụp ảnh.",
    userTexts: ["4 đứa bạn phượt xe máy từ Hà Nội, 4 ngày từ 9/1/2027, thích cung đèo, mạo hiểm, chụp ảnh."],
    tripInfo: { homeCity: "Hà Nội", travelers: 4, transport: "MOTORCYCLE", startDate: "2027-01-09", durationDays: 4, interests: ["NATURE", "ADVENTURE", "PHOTOGRAPHY"] },
    origin: "HA_NOI",
    selection: [["nui-cam"], ["quan-ba", "tham-ma", "nha-vuong"], ["lung-cu", "ma-pi-leng", "nho-que"], ["du-gia"]],
    costs: { lodgingTier: "HOMESTAY", mealTier: "STANDARD", rentalTier: "OWN_VEHICLE" },
    desires: ["CULTURE"],
    knownFields: ["startDate", "travelers", "transport", "durationDays"],
    modelQuestions: [],
    expectedNights: 3,
    expectedRooms: 2,
  },
  {
    id: "budget-couple",
    label: "Cặp đôi ngân sách thấp, xe khách đêm + xe máy",
    request: "Hai đứa mình đi tiết kiệm, tối đa 4 triệu, xe khách đêm lên Hà Giang rồi thuê xe máy, 3 ngày từ 16/1/2027.",
    userTexts: ["Hai đứa mình đi tiết kiệm, tối đa 4 triệu, xe khách đêm lên Hà Giang rồi thuê xe máy, 3 ngày từ 16/1/2027."],
    tripInfo: { homeCity: "Hà Nội", travelers: 2, transport: "MOTORCYCLE", startDate: "2027-01-16", durationDays: 3, interests: ["NATURE", "ETHNIC_VILLAGES"] },
    origin: "HA_GIANG_CITY",
    accessLeg: { hubId: "HA_GIANG_CITY", outbound: [bus("21:00", "Hà Nội", "TP Hà Giang")], return: [bus("21:00", "TP Hà Giang", "Hà Nội")] },
    selection: [["quan-ba", "yen-minh", "sung-la"], ["lung-cu", "lo-lo-chai", "dong-van"], ["ma-pi-leng", "nho-que"]],
    costs: { lodgingTier: "HOMESTAY", mealTier: "BUDGET", rentalTier: "SEMI_AUTO", budgetCap: 4_000_000 },
    desires: ["MARKET_DAY", "CULTURE"],
    knownFields: ["startDate", "travelers", "transport", "durationDays"],
    modelQuestions: ["Hai bạn đi mấy người?"],
    expectedNights: 2,
    expectedRooms: 1,
  },
  {
    id: "group-8",
    label: "Đoàn 8 người lớn, ô tô thuê có tài xế",
    request: "Công ty mình 8 người, đi xe khách đêm rồi thuê xe 16 chỗ có tài xế, 3 ngày từ 27/12.",
    userTexts: ["Công ty mình 8 người, đi xe khách đêm rồi thuê xe 16 chỗ có tài xế, 3 ngày từ 27/12."],
    tripInfo: { homeCity: "Hà Nội", travelers: 8, transport: "CAR", startDate: "2026-12-27", durationDays: 3, interests: ["NATURE", "CULTURE_HISTORY"] },
    origin: "HA_GIANG_CITY",
    accessLeg: { hubId: "HA_GIANG_CITY", outbound: [bus("21:00", "Hà Nội", "TP Hà Giang")], return: [bus("21:00", "TP Hà Giang", "Hà Nội")] },
    selection: [["quan-ba", "tham-ma", "nha-vuong"], ["cho-dong-van", "lung-cu", "dong-van"], ["ma-pi-leng", "nho-que"]],
    costs: { lodgingTier: "HOTEL", mealTier: "STANDARD", rentalTier: "CAR_DRIVER" },
    desires: ["MARKET_DAY", "CULTURE"],
    knownFields: ["rentalTier", "startDate", "travelers", "transport", "durationDays"],
    modelQuestions: ["Đoàn mình bao nhiêu người?"],
    expectedNights: 2,
    expectedRooms: 4,
  },
  {
    id: "hcm-flyer",
    label: "Khách TP.HCM bay ra Hà Nội, xe khách lên Hà Giang, thuê ô tô",
    request: "Mình ở TP.HCM, hai vợ chồng bay ra Hà Nội rồi đi xe khách lên Hà Giang, thuê ô tô tự lái, 4 ngày từ 2/1/2027, thích văn hóa và săn mây.",
    userTexts: ["Mình ở TP.HCM, hai vợ chồng bay ra Hà Nội rồi đi xe khách lên Hà Giang, thuê ô tô tự lái, 4 ngày từ 2/1/2027, thích văn hóa và săn mây."],
    tripInfo: { homeCity: "TP Hồ Chí Minh", travelers: 2, transport: "CAR", startDate: "2027-01-02", durationDays: 4, interests: ["CULTURE_HISTORY", "NATURE"] },
    origin: "HA_GIANG_CITY",
    accessLeg: {
      hubId: "HA_GIANG_CITY",
      outbound: [{ mode: "FLIGHT", from: "TP Hồ Chí Minh", to: "Hà Nội", departTime: "06:00", durationMinutes: 130, priceVndPerPerson: 1_500_000 }, bus("21:00", "Hà Nội", "TP Hà Giang")],
      return: [bus("21:00", "TP Hà Giang", "Hà Nội"), { mode: "FLIGHT", from: "Hà Nội", to: "TP Hồ Chí Minh", departTime: "10:00", durationMinutes: 130, priceVndPerPerson: 1_500_000 }],
    },
    selection: [["quan-ba", "nui-doi", "yen-minh"], ["sung-la", "nha-vuong", "dong-van"], ["lung-cu", "ma-pi-leng"], ["nho-que", "du-gia"]],
    costs: { lodgingTier: "HOMESTAY", mealTier: "STANDARD", rentalTier: "CAR_SELF_DRIVE" },
    desires: ["CLOUD_SUNRISE", "CULTURE"],
    knownFields: ["rentalTier", "startDate", "travelers", "transport", "durationDays"],
    modelQuestions: ["Bạn đi ngày nào để mình canh chợ phiên?"],
    expectedNights: 3,
    expectedRooms: 1,
  },
];

export type PersonaRun = {
  persona: PersonaCase;
  plan: PlannerResult | null;
  cost: CostPart | null;
  accessLeg: AccessLegPart | null;
  tripInfo: TripsageTripInfo;
  proposeResult: Record<string, unknown> | null;
  quickReplies: string[];
  metrics: PersonaMetrics;
};

/** Hook a later ticket supplies to filter the end-of-turn questions; identity until then. */
export type PersonaQuestionFilter = (questions: readonly string[], tripInfo: TripsageTripInfo, cost: CostPart | null) => string[];

/** The chat service's own filter (ticket 04): closing questions are rewritten, answered chips dropped. */
export const productionQuestionFilter = (userTexts: readonly string[], hasItinerary: boolean): PersonaQuestionFilter => (questions, tripInfo, cost) => {
  const known = knownTripFields({ tripInfo, cost, userTexts });
  const chips = filterKnownFieldReplies(questions.filter(q => !/[?？]\s*$/u.test(q.trim())), known);
  const asked = questions.filter(q => /[?？]\s*$/u.test(q.trim())).map(q => replaceRepeatedQuestion(q, known, tripInfo, hasItinerary).line).filter(Boolean);
  return [...asked, ...chips];
};

export async function runPersona(persona: PersonaCase, options: { filterQuestions?: PersonaQuestionFilter; operators?: TripsageToolContext["operators"] } = {}): Promise<PersonaRun> {
  const hub = HUBS[persona.origin];
  const journey: TripJourney = {
    origin: { label: hub.label, latitude: hub.latitude, longitude: hub.longitude, source: "MANUAL", confirmed: true },
    departureMinute: 420, returnDeadlineMinute: 1080, returnDepartureMinute: null,
  };
  const plans: PlannerResult[] = [];
  const costs: CostPart[] = [];
  const legs: AccessLegPart[] = [];
  const quickReplies: string[] = [];
  let tripInfo = { ...persona.tripInfo };
  const context: TripsageToolContext = {
    planning: personaPlanningDeps(),
    journey,
    tripInfo,
    latestUserText: persona.userTexts.at(-1),
    userHistoryTexts: persona.userTexts.slice(0, -1),
    emitItinerary: r => plans.push(r),
    emitCost: c => costs.push(c),
    emitAccessLeg: l => legs.push(l),
    emitTripInfo: info => { tripInfo = info; },
    emitQuickReplies: replies => { quickReplies.splice(0, quickReplies.length, ...replies); },
    ...(options.operators ? { operators: options.operators } : {}),
  };
  const tools = createTripsageChatTools(context);
  const opts = { toolCallId: `persona-${persona.id}`, messages: [] } as never;
  if (persona.accessLeg) await tools.planAccessLeg.execute!(persona.accessLeg, opts);
  const proposeInput = persona.design ? { design: persona.design } : { selection: { days: persona.selection } };
  const proposeResult = (await tools.proposeItinerary.execute!(proposeInput as never, opts)) as Record<string, unknown>;
  await tools.estimateCosts.execute!(persona.costs, opts);
  const plan = plans.at(-1) ?? null;
  const cost = costs.at(-1) ?? null;
  const accessLeg = legs.at(-1) ?? null;
  const timeline = plan ? buildDayTimeline(plan) : null;
  const brief = proposeResult?.planningBrief as { dropped?: { id: string }[] } | undefined;
  const rawQuestions = [...persona.modelQuestions, ...quickReplies];
  const questions = (options.filterQuestions ?? productionQuestionFilter(persona.userTexts, Boolean(plan)))(rawQuestions, tripInfo, cost);
  const metrics = computePersonaMetrics(
    { plan, timeline, cost, accessLeg, tripStartDate: tripInfo.tripStartDate ?? tripInfo.startDate, tripEndDate: tripInfo.tripEndDate ?? null, explainedDroppedIds: brief?.dropped?.map(d => d.id) ?? [], questions },
    { highPriorityIds: PERSONA_HIGH_PRIORITY, desires: persona.desires, tagsById: PERSONA_TAGS, categoryById: PERSONA_CATEGORIES, knownFields: persona.knownFields, expectedNights: persona.expectedNights, expectedRooms: persona.expectedRooms },
  );
  return { persona, plan, cost, accessLeg, tripInfo, proposeResult, quickReplies, metrics };
}

const fmt = (m: number | null) => (m === null ? "—" : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`);

/** One markdown row per persona, for report 19 (before/after tables). */
export function personaReportRow(run: PersonaRun): string {
  const m = run.metrics;
  const leg = m.accessLeg ? `${m.accessLeg.arrivalDayUsed ? "✓" : "✗"} đến · ${m.accessLeg.departureDayUsed ? "✓" : "✗"} về · ${m.accessLeg.startsAfterArrival && m.accessLeg.endsBeforeDeparture ? "khớp giờ" : "lệch giờ"}` : "—";
  return `| ${run.persona.id} | ${m.lateLunchDays.length} | ${m.afterDarkDays.length} | ${fmt(m.maxDailyDriveMinutes)} | ${leg} | ${m.highPriorityDroppedUnexplained.length} | ${m.unmetDesires.join(", ") || "0"} | ${m.cloudSunriseBlocks} | ${m.repeatedQuestions.length} | ${m.nights ?? "—"} đêm × ${m.rooms ?? "—"} phòng ${m.nightsRoomsCorrect === null ? "" : m.nightsRoomsCorrect ? "✓" : "✗"} |`;
}

export const PERSONA_REPORT_HEADER = [
  "| Nhân vật | Ngày ăn trưa sai khung | Ngày tới nơi sau khi tối | Giờ lái dài nhất/ngày | Chặng xe khách | Điểm ưu tiên cao bị bỏ không giải thích | Mong muốn chưa đáp ứng | Khung săn mây | Câu hỏi lặp | Đêm × phòng |",
  "|---|---|---|---|---|---|---|---|---|---|",
].join("\n");
