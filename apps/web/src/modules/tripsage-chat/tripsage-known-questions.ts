import type { TripsageTripInfo } from "./tripsage-chat-context";
import type { CostPart } from "./tripsage-cost";

/**
 * Ticket 04 (ADR-60 §6): deterministic "never ask again" layer. A closing question or a chip about a field the traveler
 * already gave is dropped or replaced by the next most useful question (date → party → transport), else an invitation to save.
 * Pure and client-safe.
 */
export type KnownQuestionField = "rentalTier" | "startDate" | "travelers" | "transport" | "childAge" | "rooms" | "durationDays";

const QUESTION_PATTERNS: [KnownQuestionField, RegExp][] = [
  ["rentalTier", /t[uự]\s*l[aá]i|t[aà]i\s*x[eế]|easy\s*rider/iu],
  ["startDate", /ng[aà]y\s*(?:n[aà]o|đi|kh[oở]i\s*h[aà]nh)|đi\s*ng[aà]y\s*n[aà]o|th[aá]ng\s*m[aấ]y/iu],
  ["travelers", /m[aấ]y\s*ng[uư][oờ]i|bao\s*nhi[eê]u\s*ng[uư][oờ]i/iu],
  ["transport", /xe\s*m[aá]y\s*hay\s*[oô]\s*t[oô]|[oô]\s*t[oô]\s*hay\s*xe\s*m[aá]y/iu],
  ["childAge", /b[eé]\s*m[aấ]y\s*tu[oổ]i/iu],
  ["rooms", /m[aấ]y\s*ph[oò]ng/iu],
  ["durationDays", /đi\s*m[aấ]y\s*ng[aà]y|bao\s*nhi[eê]u\s*ng[aà]y/iu],
];

/** Chips that only answer a question about one field ("Tự lái", "Thuê tài xế", "Xe máy", "3 người"). */
const ANSWER_CHIP_PATTERNS: [KnownQuestionField, RegExp][] = [
  ["rentalTier", /^(?:t[uự]\s*l[aá]i|(?:thu[eê]\s*)?(?:xe\s*)?c[oó]\s*t[aà]i\s*x[eế]|thu[eê]\s*t[aà]i\s*x[eế]|easy\s*rider)(?![\p{L}\p{N}])/iu],
  ["transport", /^(?:đi\s*)?(?:xe\s*m[aá]y|[oô]\s*t[oô])$/iu],
  ["travelers", /^\d{1,2}\s*ng[uư][oờ]i$/iu],
  ["durationDays", /^\d{1,2}\s*ng[aà]y$/iu],
  ["rooms", /^\d{1,2}\s*ph[oò]ng$/iu],
  ["childAge", /^b[eé]\s*m[aấ]y\s*tu[oổ]i\??$/iu],
];

export function questionField(text: string): KnownQuestionField | null {
  return QUESTION_PATTERNS.find(([, re]) => re.test(text))?.[0] ?? null;
}

const fold = (text: string) => text.normalize("NFKD").toLowerCase().replace(/[\p{M}\p{Cf}]/gu, "").replace(/đ/gu, "d");

/** Fields the traveler gave in `tripInfo`, in the cost choices or in their own words (assumed values are not known). */
export function knownTripFields(input: { tripInfo: TripsageTripInfo | null; cost?: CostPart | null; userTexts?: readonly string[] }): Set<KnownQuestionField> {
  const info = input.tripInfo ?? {};
  const assumed = new Set(info.assumedFields ?? []);
  const known = new Set<KnownQuestionField>();
  if (info.startDate && !assumed.has("startDate")) known.add("startDate");
  if (info.durationDays && !assumed.has("durationDays")) known.add("durationDays");
  if (info.transport && !assumed.has("transport")) known.add("transport");
  if (info.travelers || info.party) known.add("travelers");
  if (info.roomPlan?.rooms) known.add("rooms");
  if (info.party?.children?.length && info.party.children.every(child => child.age !== undefined)) known.add("childAge");
  const said = (input.userTexts ?? []).map(fold).join(" \n ");
  if (/\bt[u]\s*lai\b|\btai\s*xe\b|easy\s*rider/u.test(said)) known.add("rentalTier");
  return known;
}

/** The next most useful question when the model's closing question repeats a known field (ADR-60 §6 order). */
export function nextPriorityQuestion(known: ReadonlySet<KnownQuestionField>, info: TripsageTripInfo | null): { question: string; replies: string[] } | null {
  if (!known.has("startDate")) return { question: "Bạn dự định đi ngày nào?", replies: ["Cuối tuần này", "Tuần sau", "Chưa chốt ngày"] };
  if (info?.party?.children?.some(child => child.ageAssumed)) return { question: "Bé mấy tuổi để mình chỉnh nhịp cho hợp?", replies: ["Dưới 3 tuổi", "3–5 tuổi", "6 tuổi trở lên"] };
  if (!known.has("travelers")) return { question: "Đoàn mình đi mấy người?", replies: ["2 người", "3–4 người", "5 người trở lên"] };
  if (!known.has("transport")) return { question: "Bạn muốn đi xe máy hay ô tô ở Hà Giang?", replies: ["Xe máy", "Ô tô"] };
  return null;
}

export const SAVE_INVITATION = "Lưu chuyến này nhé?";

/**
 * Replaces a closing line that asks again about a known field. Returns the line unchanged when it is fine, the next
 * priority question when there is one, the save invitation when a plan exists, or "" to drop the line.
 */
export function replaceRepeatedQuestion(line: string, known: ReadonlySet<KnownQuestionField>, info: TripsageTripInfo | null, hasItinerary: boolean): { line: string; replies: string[] | null } {
  const trimmed = line.trim();
  if (!/[?？]\s*$/u.test(trimmed)) return { line, replies: null };
  const field = questionField(trimmed);
  if (!field || !known.has(field)) return { line, replies: null };
  const next = nextPriorityQuestion(known, info);
  if (next) return { line: next.question, replies: next.replies };
  return hasItinerary ? { line: SAVE_INVITATION, replies: ["Lưu chuyến", "Xem bảng chi phí"] } : { line: "", replies: null };
}

/** Drops chips that ask about, or only answer, a field the traveler already gave. */
export function filterKnownFieldReplies(replies: readonly string[], known: ReadonlySet<KnownQuestionField>): string[] {
  return replies.filter(reply => {
    const asked = questionField(reply);
    if (asked && known.has(asked) && /[?？]\s*$/u.test(reply.trim())) return false;
    const answered = ANSWER_CHIP_PATTERNS.find(([, re]) => re.test(reply.trim()))?.[0];
    return !(answered && known.has(answered));
  });
}
