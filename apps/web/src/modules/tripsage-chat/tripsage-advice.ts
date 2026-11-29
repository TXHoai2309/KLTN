import type { PlannerResult } from "../trip-planner/planner-contract";
import type { DesiredExperience, TripsageTripInfo } from "./tripsage-chat-context";
import type { CostPart } from "./tripsage-cost";

/**
 * Ticket 15 (Q30, Q35–Q40): the "Tư vấn" tab. Sections come from the context (party, wishes, vehicle, season, budget); every
 * item says why it suits this party, what to avoid and how sure it is. Place facts come from the plan's catalog data; general
 * advice is labelled "Kiến thức chung". Metrics are measured from the plan, never self-scored. Pure and client-safe.
 */
export type AdviceSource = "Dữ liệu điểm" | "Kiến thức chung";
export type AdviceItem = { title: string; why: string; avoid?: string; certainty: "Chắc chắn" | "Nên kiểm tra lại" | "Ước tính"; source: AdviceSource };
export type AdviceSection = { id: string; title: string; items: AdviceItem[] };
export type AdviceInput = { plan: PlannerResult; tripInfo: TripsageTripInfo | null; cost: CostPart | null; renting: boolean };

/** Ticket 14/15: measured figures for the plan; unknown stays null. */
export function planMetrics(plan: PlannerResult, desires: readonly { met: boolean }[]) {
  const legsByDay = plan.days.map(day => {
    const legs = plan.journeyPlan?.legs.filter(leg => leg.day === day.day) ?? [];
    const seconds = legs.length ? legs.map(leg => leg.route.durationSeconds) : day.stops.filter(s => s.inbound).map(s => s.inbound!.durationSeconds);
    return seconds.some(v => v === null) ? null : Math.round((seconds as number[]).reduce((a, b) => a + b, 0) / 60);
  });
  const daylight = plan.redLines?.find(r => r.key === "DAYLIGHT");
  const darkDays = new Set(daylight?.issues.filter(i => i.code === "ARRIVE_AFTER_DARK").map(i => i.day) ?? []);
  const towns = plan.days.slice(0, -1).map(day => plan.dayDesigns?.find(d => d.day === day.day)?.overnightTown ?? plan.journeyPlan?.overnightStays?.find(s => s.day === day.day)?.area ?? null);
  return {
    longestDriveMinutes: legsByDay.some(v => v === null) ? null : Math.max(0, ...(legsByDay as number[])),
    daysBeforeDark: daylight && daylight.status !== "INSUFFICIENT_DATA" ? plan.days.length - darkDays.size : null,
    totalDays: plan.days.length,
    lodgingChanges: towns.every(Boolean) ? towns.filter((town, i) => i > 0 && town !== towns[i - 1]).length : null,
    desiresMet: desires.filter(d => d.met).length,
    desiresTotal: desires.length,
  };
}

const fold = (text: string) => text.normalize("NFKD").toLowerCase().replace(/[\p{M}]/gu, "").replace(/đ/gu, "d");
const CLOUD_CHANCE = ["CAO", "CAO", "VỪA", "VỪA", "THẤP", "THẤP", "THẤP", "THẤP", "VỪA", "CAO", "CAO", "CAO"] as const;

/** Which plan blocks answer a wish (stops by name/category, soft blocks by kind). */
function blocksFor(plan: PlannerResult, desire: DesiredExperience): string[] {
  const stops = plan.days.flatMap(day => day.stops.map(stop => ({ day: day.day, name: stop.destination.name, text: fold(`${stop.destination.name} ${stop.destination.category}`) })));
  const soft = (plan.dayDesigns ?? []).flatMap(day => day.softBlocks.map(block => ({ day: day.day, block })));
  const softKind = { CLOUD_SUNRISE: "CLOUD", MARKET_DAY: "MARKET", BOAT: null, CRAFT_WORKSHOP: null, CULTURE: "EXPERIENCE", VIEWPOINT: "VIEWPOINT" }[desire];
  const re = { CLOUD_SUNRISE: /\b(?:cong troi|lung cu|ma pi leng|nui doi)\b/u, MARKET_DAY: /\bcho phien\b/u, BOAT: /\b(?:nho que|thuyen)\b/u, CRAFT_WORKSHOP: /\b(?:det|lang nghe)\b/u, CULTURE: /\b(?:van hoa|ban lang|lang|pho co|dinh)\b/u, VIEWPOINT: /\b(?:ngam canh|deo|doc)\b/u }[desire];
  return [...soft.filter(s => s.block.kind === softKind).map(s => `${s.block.title} (ngày ${s.day})`), ...stops.filter(s => re.test(s.text)).map(s => `${s.name} (ngày ${s.day})`)];
}

/** Ticket 16: header line of wishes and whether the plan has a block for each (text, not colour, carries it). */
export function desireCoverage(plan: PlannerResult, desires: readonly DesiredExperience[]) {
  return desires.map(desire => ({ desire, label: DESIRE_TITLES[desire], met: blocksFor(plan, desire).length > 0 }));
}

const DESIRE_TITLES: Record<DesiredExperience, string> = { CLOUD_SUNRISE: "Săn mây", MARKET_DAY: "Chợ phiên", BOAT: "Đi thuyền", CRAFT_WORKSHOP: "Làng nghề", CULTURE: "Văn hóa bản địa", VIEWPOINT: "Ngắm cảnh" };
const DESIRE_AVOID: Record<DesiredExperience, string> = {
  CLOUD_SUNRISE: "Đừng lái đèo khi sương còn dày và trời chưa sáng; chờ tầm nhìn rõ rồi mới đi.",
  MARKET_DAY: "Chợ đông nhất 7–9 giờ; giữ trẻ sát người và để đồ quý trong túi trước.",
  BOAT: "Không đi thuyền khi mưa lớn hoặc nước đục; trẻ nhỏ phải mặc áo phao vừa cỡ.",
  CRAFT_WORKSHOP: "Hỏi trước khi chụp ảnh người làm nghề.",
  CULTURE: "Hỏi trước khi chụp ảnh người dân, nhất là trẻ em và người già.",
  VIEWPOINT: "Chỉ dừng ở chỗ có lề rộng, không dừng ở khúc cua.",
};

export function buildAdviceSections(input: AdviceInput): AdviceSection[] {
  const { plan, tripInfo, cost } = input;
  const party = tripInfo?.party;
  const kids = (party?.children ?? []).some(child => child.ageAssumed || (child.age !== undefined && child.age <= 10));
  const seniors = (party?.seniors ?? 0) > 0;
  const motion = tripInfo?.mobilityConstraints?.includes("MOTION_SICKNESS") ?? false;
  const month = Number(plan.days[0]?.date?.slice(5, 7) ?? 0);
  const sections: AdviceSection[] = [];

  for (const desire of tripInfo?.desiredExperiences ?? []) {
    const found = blocksFor(plan, desire);
    sections.push({ id: `desire-${desire}`, title: DESIRE_TITLES[desire], items: found.length
      ? found.slice(0, 3).map((title, i) => ({ title, why: i === 0 ? "Đã xếp trong lịch, gần nơi ngủ của ngày đó." : "Phương án thêm nếu còn sức.", avoid: DESIRE_AVOID[desire], certainty: desire === "CLOUD_SUNRISE" ? "Ước tính" : "Chắc chắn", source: "Dữ liệu điểm" as const }))
      : [{ title: "Chưa có khối đáp ứng trong lịch", why: "Trợ lý cần nêu lý do hoặc thêm khối.", avoid: DESIRE_AVOID[desire], certainty: "Nên kiểm tra lại", source: "Kiến thức chung" }] });
    if (desire === "CLOUD_SUNRISE" && month) sections.at(-1)!.items.push({ title: `Khả năng có biển mây tháng ${month}: ${CLOUD_CHANCE[month - 1]}`, why: "Theo lịch mùa ước tính; còn phụ thuộc thời tiết từng ngày.", certainty: "Ước tính", source: "Kiến thức chung" });
  }

  if (kids || seniors || motion) {
    sections.push({ id: "prep", title: "Chuẩn bị", items: [
      ...(kids ? [{ title: "Đồ ấm nhiều lớp, mũ len, tất cho bé", why: "Đèo cao lạnh hơn thành phố, nhất là sáng sớm.", certainty: "Chắc chắn" as const, source: "Kiến thức chung" as const }] : []),
      ...(kids && input.renting ? [{ title: "Ghế ngồi ô tô cho trẻ", why: "Đường đèo nhiều khúc cua; hỏi bên cho thuê trước.", avoid: "Không bế bé ngồi ghế trước.", certainty: "Nên kiểm tra lại" as const, source: "Kiến thức chung" as const }] : []),
      ...(kids ? [{ title: "Đồ ăn vặt, nước, khăn ướt", why: "Có chặng dài giữa hai nơi có quán.", certainty: "Chắc chắn" as const, source: "Kiến thức chung" as const }] : []),
      ...(motion || kids ? [{ title: "Thuốc chống say xe", why: "Uống trước chặng đèo khoảng 30 phút.", avoid: "Hỏi dược sĩ về liều cho trẻ.", certainty: "Nên kiểm tra lại" as const, source: "Kiến thức chung" as const }] : []),
      ...(seniors ? [{ title: "Thuốc thường dùng và giấy khám gần nhất", why: "Trạm y tế ở xa trên cao nguyên.", certainty: "Chắc chắn" as const, source: "Kiến thức chung" as const }] : []),
    ] });
  }

  if (input.renting) {
    sections.push({ id: "booking", title: "Đặt xe và chỗ ở", items: [
      { title: "Chọn phòng có nước nóng và chăn ấm", why: party?.children?.length ? "Phòng gia đình hoặc giường lớn để bé ngủ chung." : "Đêm trên cao nguyên lạnh.", certainty: "Chắc chắn", source: "Kiến thức chung" },
      { title: "Kiểm tra xe trước khi nhận", why: "Phanh, lốp, đèn, giấy tờ xe và bảo hiểm.", avoid: "Không đưa giấy tờ gốc làm cọc nếu có cách khác; chụp ảnh xe lúc nhận.", certainty: "Chắc chắn", source: "Kiến thức chung" },
      { title: "Đặt trước cho cuối tuần và mùa hoa", why: "Chỗ ở gần phố cổ Đồng Văn hay hết phòng.", certainty: "Nên kiểm tra lại", source: "Kiến thức chung" },
    ] });
  }

  sections.push({ id: "food", title: "Ăn uống", items: [
    { title: "Bánh cuốn trứng, cháo, phở chua", why: kids ? "Món mềm, dễ ăn cho bé buổi sáng." : "Bữa sáng nhanh trước khi đi.", certainty: "Chắc chắn", source: "Kiến thức chung" },
    { title: "Thắng cố, rượu ngô", why: "Đặc sản vùng cao, thử khi có người lớn đi cùng.", avoid: kids ? "Không cho trẻ nhỏ ăn thắng cố hay uống rượu." : "Không lái xe sau khi uống rượu.", certainty: "Chắc chắn", source: "Kiến thức chung" },
    { title: "Cháo ấu tẩu", why: "Món nổi tiếng nhưng cần nấu đúng cách.", avoid: "Chỉ ăn ở quán quen, không cho trẻ nhỏ và người già ăn.", certainty: "Chắc chắn", source: "Kiến thức chung" },
  ] });

  if (month && ([11, 12, 1, 2].includes(month) || (month >= 5 && month <= 9))) {
    const cold = [11, 12, 1, 2].includes(month);
    sections.push({ id: "weather", title: "Lưu ý thời tiết", items: [cold
      ? { title: "Lạnh và sương mù trên đèo", why: "Sáng sớm có thể dưới 10°C, tầm nhìn kém.", avoid: "Không chạy đèo khi trời tối hoặc sương dày.", certainty: "Ước tính", source: "Kiến thức chung" }
      : { title: "Mưa và nguy cơ sạt lở", why: "Mùa mưa đường đèo có thể sạt.", avoid: "Theo dõi dự báo, không qua đoạn sạt khi mưa lớn.", certainty: "Ước tính", source: "Kiến thức chung" }] });
  }

  if (cost?.budgetCap && cost.total >= cost.budgetCap * 0.85) {
    sections.push({ id: "savings", title: "Mẹo tiết kiệm", items: [
      { title: "Chọn homestay thay khách sạn ở 1–2 đêm", why: "Tab Chi phí có nút đổi hạng và tính lại ngay.", certainty: "Chắc chắn", source: "Dữ liệu điểm" },
      { title: "Ăn ở quán địa phương gần chợ", why: "Rẻ hơn nhà hàng cho khách đoàn.", certainty: "Ước tính", source: "Kiến thức chung" },
    ] });
  }
  return sections;
}

/** Ticket 15 (Q30): the tickable checklist that travels with the trip. */
export function buildChecklist(sections: readonly AdviceSection[]): string[] {
  const prep = sections.find(s => s.id === "prep")?.items.map(i => i.title) ?? [];
  return [...prep, "Giấy tờ tùy thân, bằng lái", "Áo mưa, giày bám đường", "Tiền mặt cho chợ và vé tham quan"].slice(0, 12);
}
