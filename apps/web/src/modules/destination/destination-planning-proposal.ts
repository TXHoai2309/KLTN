import type { DestinationPlanning, EffortLevel, ExperienceTag, VisitWindow } from "./destination-planning-contract";
import { EXPERIENCE_TAGS, VISIT_WINDOWS } from "./destination-planning-contract";

/**
 * Ticket 12: deterministic first draft of a destination's planning data from text the admin already reviewed
 * (name, category, best visit time, visit notes, description). It is only a proposal: nothing is stored until an
 * admin approves it. Fields with no evidence stay unknown (null / empty), never guessed.
 */
const fold = (text: string) => text.normalize("NFKD").toLowerCase().replace(/[\p{M}\p{Cf}]/gu, "").replace(/đ/gu, "d");

const TAG_RULES: [ExperienceTag, RegExp][] = [
  ["CLOUD_SUNRISE", /\b(?:san may|bien may|ngam may|binh minh|mat troi moc)\b/u],
  ["BOAT", /\b(?:thuyen|di thuyen|ben thuyen|cano)\b/u],
  ["HIKE_STEEP", /\b(?:trekking|leo nui|leo doc|duong doc dung|hiking)\b/u],
  ["LONG_STAIRS", /\b(?:bac thang|bac da|\d{2,4} bac|leo bac)\b/u],
  ["MARKET_DAY", /\bcho phien\b/u],
  ["CRAFT_WORKSHOP", /\b(?:det lanh|lang nghe|hop tac xa det|ren dao|lam giay)\b/u],
];
const WINDOW_RULES: [VisitWindow, RegExp][] = [
  ["SUNRISE", /\b(?:binh minh|sang som|mat troi moc)\b/u],
  ["MORNING", /\b(?:buoi sang|sang|truoc trua)\b/u],
  ["MIDDAY", /\b(?:buoi trua|giua trua|trua)\b/u],
  ["AFTERNOON", /\b(?:buoi chieu|chieu)\b/u],
  ["SUNSET", /\b(?:hoang hon|chieu muon|mat troi lan)\b/u],
];

export type PlanningProposalInput = { name: string; category: string; bestVisitTime?: string | null; visitNotes?: string | null; description?: string | null; featured: boolean };
export type PlanningProposal = DestinationPlanning & { evidence: string[] };

export function proposeDestinationPlanning(input: PlanningProposalInput): PlanningProposal {
  const name = fold(input.name);
  const category = fold(input.category);
  const text = fold([input.name, input.category, input.bestVisitTime, input.visitNotes, input.description].filter(Boolean).join(" \n "));
  const timing = fold([input.bestVisitTime, input.visitNotes].filter(Boolean).join(" \n "));
  const evidence: string[] = [];
  const tags = new Set<ExperienceTag>();
  for (const [tag, re] of TAG_RULES) { const hit = re.exec(text); if (hit) { tags.add(tag); evidence.push(`${tag}: "${hit[0]}"`); } }
  const roadside = /\b(?:ngam canh|diem ngam)\b/u.test(category) || /^(?:doc|deo|cot moc)\b/u.test(name);
  if (roadside) { tags.add("VIEWPOINT_ROADSIDE"); tags.add("ROADSIDE_PARKING"); evidence.push("VIEWPOINT_ROADSIDE: điểm ngắm/dốc/đèo theo danh mục hoặc tên"); }
  const windows = new Set<VisitWindow>();
  for (const [window, re] of WINDOW_RULES) { const hit = re.exec(timing); if (hit) { windows.add(window); evidence.push(`${window}: "${hit[0]}"`); } }
  const effortLevel: EffortLevel | null = tags.has("HIKE_STEEP") ? "HARD" : tags.has("LONG_STAIRS") ? "MODERATE" : roadside || tags.has("MARKET_DAY") || /\b(?:pho co|cho|lang|ban|dinh|thi tran)\b/u.test(name) ? "EASY" : null;
  if (effortLevel) evidence.push(`effortLevel ${effortLevel}: suy từ nhãn/tên`);
  const priority = input.featured ? 1 : /\bthi tran\b/u.test(name) ? 3 : 2;
  evidence.push(`priority ${priority}: ${input.featured ? "nằm trong danh sách nổi bật cũ" : "mặc định, cần admin xem"}`);
  return {
    priority,
    experienceTags: EXPERIENCE_TAGS.filter(tag => tags.has(tag)),
    effortLevel,
    visitWindows: VISIT_WINDOWS.filter(window => windows.has(window)),
    evidence,
  };
}
