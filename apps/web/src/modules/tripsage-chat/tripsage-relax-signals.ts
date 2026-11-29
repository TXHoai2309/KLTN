import type { TripPace } from "../trip-requirement/trip-requirement-contract";

/**
 * Deterministic Vietnamese/ASCII signal detection for S14 (relax-on-add-day) and S6 (gentle/family overnight rules).
 * Never alters `tripInfoSchema`, DB schema, or Constraint Validator invariants.
 */

export function foldSignalText(raw: string): string {
  return raw
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .replace(/đ/gu, "d")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

const NON_CHILD_BE_COMPOUNDS =
  /\b(?:ban\s+be|be\s+ban|be\s+boi|be\s+mat|be\s+tong|be\s+thui|thit\s+be|be\s+day|be\s+rong|be\s+ngang|be\s+nuoc|be\s+ca|be\s+phao|be\s+suoi|(?:xe|duong|phong|quan|nha|ban|cho|ho|thac|nui|hang|lang|cong|san|cua|lo|ngach|ngo)\s+be)\b/gu;

const NEGATED_CHILD_CLAUSES =
  /\b(?:khong|ko|k|chua)\s+(?:co|di\s+cung|dan(?:\s+theo)?|mang(?:\s+theo)?|kem(?:\s+theo)?)\s+(?:tre\s+em|tre\s+nho|con\s+nho|em\s+be|be)\b/gu;

/**
 * Detects whether any traveler message indicates young children in the group:
 * "bé", "con nhỏ", "trẻ em", "trẻ nhỏ", "em bé", or "X tuổi" with X <= 10.
 * Accent-insensitive with guards against non-child compounds ("bạn bè", "bể bơi", "đường bé") and negations.
 */
export function hasYoungChildSignal(texts: readonly string[]): boolean {
  for (const raw of texts) {
    if (!raw?.trim()) continue;
    const cleaned = foldSignalText(raw)
      .replace(NEGATED_CHILD_CLAUSES, " ")
      .replace(NON_CHILD_BE_COMPOUNDS, " ")
      .replace(/\s+/gu, " ")
      .trim();
    if (!cleaned) continue;

    if (/\b(?:con\s+nho|tre\s+em|tre\s+nho|em\s+be)\b/u.test(cleaned)) {
      return true;
    }

    // Check explicit "X tuổi" with X <= 10 (excluding "trên 10 tuổi" / "10 tuổi trở lên")
    for (const match of cleaned.matchAll(/\b(\d{1,2})\s*tuoi\b/gu)) {
      const age = Number(match[1]);
      if (Number.isInteger(age) && age >= 1 && age <= 10) {
        const before = cleaned.slice(Math.max(0, (match.index ?? 0) - 12), match.index ?? 0);
        const after = cleaned.slice((match.index ?? 0) + match[0].length, (match.index ?? 0) + match[0].length + 14);
        if (!/\b(?:tren|hon|tu)\s*$/u.test(before) && !/^\s*tro\s+len\b/u.test(after)) {
          return true;
        }
      }
    }

    // Standalone "bé" (already stripped of "bạn bè", "bể bơi", "xe bé", negated "không có bé", etc.).
    // Folding merges bé/bẻ/bề/bệ/bế into "be", so also require the accented "bé" in the raw text ("bề thế", "bẻ lái" are not children).
    if (/\bbe\b/u.test(cleaned) && /(?<![\p{L}\p{N}])bé(?![\p{L}\p{N}])/u.test(raw.normalize("NFC").toLowerCase())) {
      return true;
    }
  }
  return false;
}

const NEGATED_RELAX_CLAUSES =
  /\b(?:khong|ko|k|chua|dung)\s+(?:can|phai|muon|thich|ngai|so)\s+(?:di\s+)?(?:thu\s+tha|thong\s+tha|do\s+met|nhe\s+nhang|ve\s+som(?:\s+hon)?|gian\s+lich|muon|khuya)\b/gu;

const RELAX_REASON_PATTERN =
  /\b(?:thu\s+tha|thong\s+tha|do\s+met|bot\s+met|nhe\s+nhang|ve\s+som(?:\s+hon)?|muon\s+qua|qua\s+muon|khuya\s+qua|gian\s+(?:lich|ra|bot|nhip))\b/u;

const GENTLE_PACE_WORDING_PATTERN =
  /\b(?:di\s+thu\s+tha|di\s+thong\s+tha|di\s+nhe\s+nhang|nhe\s+nhang|nhip\s+nhe|it\s+leo\s+treo)\b/u;

/**
 * Detects whether a traveler message asks to relax / slow down / reduce fatigue / return earlier.
 * Explicitly does NOT trigger on casual phrases like "không vội cũng được" or negated clauses like "không cần về sớm".
 */
export function hasRelaxReasonSignal(text: string): boolean {
  if (!text?.trim()) return false;
  const cleaned = foldSignalText(text)
    .replace(NEGATED_RELAX_CLAUSES, " ")
    .replace(/\s+/gu, " ")
    .trim();
  if (!cleaned) return false;
  return RELAX_REASON_PATTERN.test(cleaned);
}

/**
 * Detects explicit gentle-pace wording in conversation history when `tripInfo.pace` has not been explicitly set.
 * Does NOT trigger on "không vội cũng được" or negated phrases.
 */
export function hasGentlePaceWording(texts: readonly string[]): boolean {
  for (const raw of texts) {
    if (!raw?.trim()) continue;
    const cleaned = foldSignalText(raw)
      .replace(NEGATED_RELAX_CLAUSES, " ")
      .replace(/\s+/gu, " ")
      .trim();
    if (cleaned && GENTLE_PACE_WORDING_PATTERN.test(cleaned)) {
      return true;
    }
  }
  return false;
}

const NUMBER_WORDS: Record<string, number> = { mot: 1, hai: 2, ba: 3, bon: 4, nam: 5, sau: 6, bay: 7, tam: 8, chin: 9, muoi: 10 };
const toCount = (token: string | undefined): number | null => {
  if (!token) return null;
  if (/^\d+$/u.test(token)) return Number(token);
  return NUMBER_WORDS[token] ?? null;
};
const COUNT = "(\\d{1,2}|mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi)";

export type PartyProfileSignals = {
  /** Children found in the text; `ageAssumed` means "bé" with no age, read as under 6 (ADR-60 §2). */
  children: { age?: number; ageAssumed?: true }[];
  /** True when the traveler said there are no children ("không có trẻ em"). */
  noChildren: boolean;
  seniors: number;
  adults: number | null;
  motionSickness: boolean;
  rooms: number | null;
  familyRoom: boolean;
  budgetCapVnd: number | null;
  budgetStyle: "SAVING" | "STANDARD" | "COMFORT" | null;
};

/**
 * Ticket 02 (ADR-60 §1–2): deterministic safety net that reads the party profile from traveler messages. It never
 * overrides what the model recorded; the caller only fills missing fields. Later messages win over earlier ones.
 */
export function extractPartyProfileSignals(texts: readonly string[]): PartyProfileSignals {
  const out: PartyProfileSignals = { children: [], noChildren: false, seniors: 0, adults: null, motionSickness: false, rooms: null, familyRoom: false, budgetCapVnd: null, budgetStyle: null };
  for (const raw of texts) {
    if (!raw?.trim()) continue;
    const folded = foldSignalText(raw);
    const negated = NEGATED_CHILD_CLAUSES.test(folded);
    NEGATED_CHILD_CLAUSES.lastIndex = 0;
    const cleaned = folded.replace(NEGATED_CHILD_CLAUSES, " ").replace(NON_CHILD_BE_COMPOUNDS, " ").replace(/\s+/gu, " ").trim();
    if (negated && !hasYoungChildSignal([raw])) { out.noChildren = true; out.children = []; }

    const childAges: number[] = [];
    let seniorAges = 0;
    for (const match of cleaned.matchAll(/\b(\d{1,3})\s*(tuoi|thang)\b/gu)) {
      const value = Number(match[1]);
      const before = cleaned.slice(Math.max(0, (match.index ?? 0) - 12), match.index ?? 0);
      if (/\b(?:tren|hon|tu)\s*$/u.test(before)) continue;
      // "N tháng" is an infant only right after a child word ("bé 8 tháng"), never a date ("ngày 1 tháng sau").
      if (match[2] === "thang") { if (value <= 24 && /\b(?:be|chau|con|em\s+be)\s*$/u.test(before)) childAges.push(0); }
      else if (match[2] === "tuoi" && value <= 12) childAges.push(value);
      else if (match[2] === "tuoi" && value >= 60) seniorAges += 1;
    }
    const counted = /\b(?:co\s+)?(\d{1,2}|hai|ba|bon)\s+(?:be|chau|con\s+nho|tre(?:\s+(?:em|nho))?)\b/u.exec(cleaned);
    const childCount = Math.max(childAges.length, toCount(counted?.[1]) ?? 0, hasYoungChildSignal([raw]) ? 1 : 0);
    if (childCount > 0) {
      out.noChildren = false;
      out.children = Array.from({ length: childCount }, (_, i) => (childAges[i] !== undefined ? { age: childAges[i]! } : { ageAssumed: true as const }));
    }

    const seniorWords = /\b(?:ong\s+ba|bo\s+me\s+(?:gia|lon\s+tuoi|cao\s+tuoi|(?:\S+\s+){0,3}\d{2}\s*tuoi))\b/u.test(cleaned) ? 2
      : /\b(?:ong\s+noi|ong\s+ngoai|ba\s+noi|ba\s+ngoai|nguoi\s+gia|nguoi\s+lon\s+tuoi|nguoi\s+cao\s+tuoi|cu\s+gia)\b/u.test(cleaned) ? 1 : 0;
    const seniors = Math.max(seniorWords, seniorAges);
    if (seniors > 0) out.seniors = seniors;

    const couple = /\b(?:2|hai)\s+vo\s+chong\b|\bvo\s+chong\s+(?:minh|toi|anh|em)\b/u.test(cleaned) ? 2 : null;
    const adults = toCount(new RegExp(`\\b${COUNT}\\s+nguoi\\s+lon\\b`, "u").exec(cleaned)?.[1]) ?? couple;
    if (adults !== null) out.adults = adults;

    if (/\bsay\s+xe\b/u.test(cleaned) && !/\b(?:khong|ko|chua)\s+(?:bi\s+)?say\s+xe\b/u.test(cleaned)) out.motionSickness = true;

    const rooms = toCount(new RegExp(`\\b${COUNT}\\s+phong\\b`, "u").exec(cleaned)?.[1]);
    if (rooms !== null && rooms >= 1 && rooms <= 20) out.rooms = rooms;
    if (/\bphong\s+gia\s+dinh\b/u.test(cleaned)) out.familyRoom = true;

    const cap = /\b(?:toi\s+da|khong\s+qua|duoi|ngan\s+sach(?:\s+(?:khoang|tam|la|co))?|tong\s+(?:khoang|tam))\s+(\d{1,3}(?:[.,]\d)?)\s*(?:trieu|tr)\b/u.exec(cleaned)
      ?? /\b(\d{1,3}(?:[.,]\d)?)\s*(?:trieu|tr)\s+(?:thoi|do\s+lai|tro\s+xuong)\b/u.exec(cleaned);
    if (cap) out.budgetCapVnd = Math.round(Number(cap[1]!.replace(",", ".")) * 1_000_000);
    if (/\b(?:tiet\s+kiem|binh\s+dan|gia\s+re|it\s+tien)\b/u.test(cleaned)) out.budgetStyle = "SAVING";
    else if (/\b(?:thoai\s+mai|cao\s+cap|sang\s+trong|nghi\s+duong)\b/u.test(cleaned)) out.budgetStyle = "COMFORT";
  }
  return out;
}

const MUST_VISIT_CUE =/\b(?:nhat\s+dinh|phai\s+co|bat\s+buoc|khong\s+the\s+thieu|khong\s+duoc\s+bo)\b/u;

/**
 * R1: catalog places the traveler names in a "must" sentence ("nhất định phải có cột cờ Lũng Cú, đèo Mã Pì Lèng và sông Nho Quế").
 * Deterministic so a must-visit place never depends on the model remembering to record it. Parenthetical name parts are ignored.
 */
export function findMustVisitIds(text: string, candidates: readonly { id: string; name: string }[]): string[] {
  const sentences = (text ?? "").split(/[.!?\n;]+/u).map(foldSignalText).filter(sentence => MUST_VISIT_CUE.test(sentence));
  if (sentences.length === 0) return [];
  return candidates
    .filter(candidate => {
      const name = foldSignalText(candidate.name.replace(/\([^)]*\)/gu, " "));
      return name.length >= 4 && sentences.some(sentence => ` ${sentence} `.includes(` ${name} `));
    })
    .map(candidate => candidate.id);
}

export type RelaxAndFamilySignals = {
  hasYoungChild: boolean;
  hasRelaxReason: boolean;
  isRelaxedPace: boolean;
  /** S6: group has young children or relaxed/gentle pace. */
  gentleFamily: boolean;
  /** S14: durationDays increased AND (hasRelaxReason || isRelaxedPace || hasYoungChild). */
  relaxAddDayMode: boolean;
};

export function detectRelaxAndFamilySignals(input: {
  latestUserText: string;
  userTexts: readonly string[];
  recordedPace?: TripPace;
  effectivePace?: TripPace;
  durationIncreased: boolean;
}): RelaxAndFamilySignals {
  const hasYoungChild = hasYoungChildSignal(input.userTexts);
  const hasRelaxReason = hasRelaxReasonSignal(input.latestUserText);
  const isRelaxedPace =
    input.recordedPace === "RELAXED"
    || input.effectivePace === "RELAXED"
    || (input.recordedPace === undefined && hasGentlePaceWording(input.userTexts));
  const gentleFamily = hasYoungChild || isRelaxedPace;
  const relaxAddDayMode = input.durationIncreased && (hasRelaxReason || isRelaxedPace || hasYoungChild);
  return {
    hasYoungChild,
    hasRelaxReason,
    isRelaxedPace,
    gentleFamily,
    relaxAddDayMode,
  };
}
