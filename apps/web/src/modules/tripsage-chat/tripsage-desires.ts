import type { PlannerCandidate } from "../trip-planner/planner-candidates";
import type { PlannerResult } from "../trip-planner/planner-contract";
import { openingFor } from "../trip-planner/planner-engine";
import { foldSignalText } from "./tripsage-relax-signals";

/**
 * Ticket 13 (Q16): what the traveler wishes for, mapped to destination experience tags (ticket 12). Each wish needs at
 * least one block in the plan, or a stated reason. Missing tag data is reported as "cannot confirm", never as met.
 */
import { DESIRED_EXPERIENCES, type DesiredExperience } from "./tripsage-chat-context";
export { DESIRED_EXPERIENCES, type DesiredExperience };
export const DESIRE_LABELS: Record<DesiredExperience, string> = {
  CLOUD_SUNRISE: "Săn mây", MARKET_DAY: "Chợ phiên", BOAT: "Đi thuyền", CRAFT_WORKSHOP: "Làng nghề", CULTURE: "Văn hóa bản địa", VIEWPOINT: "Ngắm cảnh",
};
/** Experience tags (ticket 12) that satisfy each wish. */
export const DESIRE_TAGS: Record<DesiredExperience, readonly string[]> = {
  CLOUD_SUNRISE: ["CLOUD_SUNRISE"], MARKET_DAY: ["MARKET_DAY"], BOAT: ["BOAT"], CRAFT_WORKSHOP: ["CRAFT_WORKSHOP"], CULTURE: [], VIEWPOINT: ["VIEWPOINT_ROADSIDE"],
};

const PATTERNS: [DesiredExperience, RegExp][] = [
  ["CLOUD_SUNRISE", /\b(?:san may|bien may|ngam may|binh minh)\b/u],
  ["MARKET_DAY", /\bcho phien\b/u],
  ["BOAT", /\b(?:di thuyen|thuyen|nho que)\b/u],
  ["CRAFT_WORKSHOP", /\b(?:det lanh|lang nghe|tho cam)\b/u],
  ["CULTURE", /\b(?:van hoa|dan toc|ban lang|ban dia)\b/u],
  ["VIEWPOINT", /\b(?:ngam canh|check in|chup anh|view dep)\b/u],
];

export function extractDesiredExperiences(texts: readonly string[]): DesiredExperience[] {
  const folded = texts.map(foldSignalText).join(" \n ");
  return DESIRED_EXPERIENCES.filter(desire => PATTERNS.find(([d]) => d === desire)![1].test(folded));
}

/** Seasonal chance of a cloud sea at dawn in Hà Giang (estimate; the assistant must say it is not certain). */
const CLOUD_CHANCE_BY_MONTH = ["CAO", "CAO", "VỪA", "VỪA", "THẤP", "THẤP", "THẤP", "THẤP", "VỪA", "CAO", "CAO", "CAO"] as const;
export function cloudChance(dateIso: string | null | undefined): { level: (typeof CLOUD_CHANCE_BY_MONTH)[number]; source: string } | null {
  const month = Number(/^\d{4}-(\d{2})/u.exec(dateIso ?? "")?.[1] ?? 0);
  return month >= 1 && month <= 12 ? { level: CLOUD_CHANCE_BY_MONTH[month - 1]!, source: "lịch mùa ước tính, phụ thuộc thời tiết từng ngày" } : null;
}

type Candidate = Pick<PlannerCandidate, "id" | "name" | "category" | "openingDays"> & { experienceTags?: string[]; visitWindows?: string[] };
export type DesireStatus = { desire: DesiredExperience; label: string; met: boolean; by?: string; reason?: string; certainty?: string };

const hasTag = (c: Candidate | undefined, desire: DesiredExperience) => Boolean(c?.experienceTags?.some(tag => DESIRE_TAGS[desire].includes(tag)));
const looksLike = (c: Candidate, desire: DesiredExperience) => {
  const text = foldSignalText(`${c.name} ${c.category}`);
  if (desire === "CULTURE") return /\b(?:van hoa|ban lang|lang|pho co|dinh|di tich)\b/u.test(text);
  if (desire === "MARKET_DAY") return /\bcho phien\b/u.test(text);
  if (desire === "BOAT") return /\b(?:thuyen|nho que)\b/u.test(text);
  if (desire === "CRAFT_WORKSHOP") return /\b(?:det|lang nghe)\b/u.test(text);
  if (desire === "VIEWPOINT") return /\b(?:ngam canh|deo|doc)\b/u.test(text);
  return false;
};

/**
 * Whether each wish has a block: a scheduled visit carrying the tag (a market only on a day it opens; clouds only for a
 * visit before 08:00 or a sunrise window), or a soft block of the same kind in the day design.
 */
export function evaluateDesires(plan: PlannerResult, desires: readonly DesiredExperience[], candidates: readonly Candidate[]): DesireStatus[] {
  const byId = new Map(candidates.map(c => [c.id, c]));
  const visits = plan.days.flatMap(day => day.stops.map(stop => ({ day, stop, c: byId.get(stop.destination.id) })));
  const soft = (plan.dayDesigns ?? []).flatMap(day => day.softBlocks.map(block => ({ day: day.day, block })));
  return desires.map(desire => {
    const label = DESIRE_LABELS[desire];
    if (desire === "CLOUD_SUNRISE") {
      const visit = visits.find(v => hasTag(v.c, desire) && ((v.stop.arrivalMinute ?? 1440) <= 480 || v.c?.visitWindows?.includes("SUNRISE")));
      const blocks = soft.filter(s => s.block.kind === "CLOUD");
      const chance = cloudChance(plan.days[0]?.date);
      if (visit || blocks.length) return { desire, label, met: true, by: visit ? `${visit.stop.destination.name} (ngày ${visit.day.day})` : blocks.map(b => `${b.block.title} (ngày ${b.day})`).join(", "), ...(chance ? { certainty: `Khả năng có mây: ${chance.level} (${chance.source})` } : {}) };
      return { desire, label, met: false, reason: "Chưa có khung bình minh nào ở điểm săn mây; thêm khối CLOUD đầu ngày gần nơi ngủ." };
    }
    if (desire === "MARKET_DAY") {
      const visit = visits.find(v => v.c && (hasTag(v.c, desire) || looksLike(v.c, desire)) && openingFor(v.c as PlannerCandidate, v.day.date)?.status === "OPEN");
      if (visit) return { desire, label, met: true, by: `${visit.stop.destination.name} (ngày ${visit.day.day}${visit.day.date ? `, ${visit.day.date.split("-").reverse().slice(0, 2).join("/")}` : ""})` };
      const markets = candidates.filter(c => hasTag(c, desire) || looksLike(c, desire));
      const openDays = plan.days.filter(day => markets.some(m => openingFor(m as PlannerCandidate, day.date)?.status === "OPEN"));
      return { desire, label, met: false, reason: openDays.length ? `Chợ phiên họp vào ngày ${openDays.map(d => d.day).join(", ")} của chuyến nhưng lịch chưa ghé.` : "Các ngày của chuyến không trùng phiên chợ (chợ phiên Đồng Văn, Mèo Vạc họp sáng Chủ nhật)." };
    }
    const visit = visits.find(v => v.c && (hasTag(v.c, desire) || looksLike(v.c, desire)));
    const block = soft.find(s => (desire === "VIEWPOINT" && s.block.kind === "VIEWPOINT") || (desire === "CULTURE" && s.block.kind === "EXPERIENCE"));
    if (visit) return { desire, label, met: true, by: `${visit.stop.destination.name} (ngày ${visit.day.day})` };
    if (block) return { desire, label, met: true, by: `${block.block.title} (ngày ${block.day}, gợi ý)` };
    return { desire, label, met: false, reason: candidates.some(c => hasTag(c, desire) || looksLike(c, desire)) ? "Có điểm phù hợp trong danh mục nhưng lịch chưa xếp." : "Chưa có điểm nào trong danh mục được gắn nhãn cho mong muốn này." };
  });
}

/** Hints for the designer: dates a market opens, and places tagged for sunrise clouds. */
export function desireHints(desires: readonly DesiredExperience[], candidates: readonly Candidate[], dates: readonly (string | null)[]) {
  const hints: string[] = [];
  if (desires.includes("MARKET_DAY")) {
    for (const m of candidates.filter(c => hasTag(c, "MARKET_DAY") || looksLike(c, "MARKET_DAY"))) {
      const open = dates.flatMap((date, i) => (openingFor(m as PlannerCandidate, date)?.status === "OPEN" ? [`ngày ${i + 1}`] : []));
      if (open.length) hints.push(`${m.name} họp ${open.join(", ")}: xếp buổi sáng.`);
    }
  }
  if (desires.includes("CLOUD_SUNRISE")) {
    const spots = candidates.filter(c => hasTag(c, "CLOUD_SUNRISE") || c.visitWindows?.includes("SUNRISE")).map(c => c.name);
    if (spots.length) hints.push(`Điểm săn mây bình minh: ${spots.slice(0, 5).join(", ")}; đặt khối CLOUD đầu ngày gần nơi ngủ.`);
  }
  return hints;
}
