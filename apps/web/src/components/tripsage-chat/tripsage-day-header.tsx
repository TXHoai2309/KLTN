"use client";

import { CloudRain, Sparkles } from "lucide-react";
import { seasonalSunriseMinute, seasonalSunsetMinute } from "@/modules/trip-planner/planner-daylight";
import { dayDriveMinutes } from "@/modules/trip-planner/planner-red-lines";
import type { PlannerResult } from "@/modules/trip-planner/planner-contract";
import { desireCoverage } from "@/modules/tripsage-chat/tripsage-advice";
import type { TripsageTripInfo } from "@/modules/tripsage-chat/tripsage-chat-context";

/** Ticket 16 (ADR-61 §2): panel header chips, per-day summary, daylight bar, plan B and the day's soft blocks. */
const clock = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(Math.round(m) % 60).padStart(2, "0")}`;
const hours = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} giờ${m % 60 ? ` ${m % 60} phút` : ""}` : `${m} phút`);
export const mapsLinkForPlace = (placeId: string) => `https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(placeId)}`;
const SOFT_LABEL: Record<string, string> = { MEAL: "Ăn uống", REST: "Nghỉ", VIEWPOINT: "Dừng ngắm", CLOUD: "Săn mây", EXPERIENCE: "Trải nghiệm", FREE: "Tự do", MARKET: "Chợ" };

export function TripsageProfileChips({ proposal, tripInfo, onAsk }: { proposal: PlannerResult; tripInfo: TripsageTripInfo | null; onAsk?: (prompt: string) => void }) {
  const party = tripInfo?.party;
  const chips: string[] = [];
  if (party) {
    if (party.adults) chips.push(`${party.adults} người lớn`);
    for (const child of party.children ?? []) chips.push(child.ageAssumed ? "Bé (tạm hiểu dưới 6 tuổi)" : `Bé ${child.age} tuổi`);
    if (party.seniors) chips.push(`${party.seniors} người cao tuổi`);
  } else if (tripInfo?.travelers) chips.push(`${tripInfo.travelers} người`);
  if (tripInfo?.roomPlan?.rooms) chips.push(`${tripInfo.roomPlan.rooms} phòng`);
  if (tripInfo?.budget?.capVnd) chips.push(`Tối đa ${Math.round(tripInfo.budget.capVnd / 100_000) / 10} tr`);
  chips.push(proposal.requirement.pace === "RELAXED" ? "Nhịp thong thả" : proposal.requirement.pace === "MODERATE" ? "Nhịp vừa" : "Nhịp dày");
  const desires = desireCoverage(proposal, tripInfo?.desiredExperiences ?? []);
  const assumedChild = party?.children?.some(child => child.ageAssumed);
  return (
    <div className="tripsage-profile" data-testid="panel-profile">
      <ul className="tripsage-profile-chips" aria-label="Hồ sơ đoàn">{chips.map(chip => <li key={chip}>{chip}</li>)}</ul>
      {assumedChild && onAsk && <button type="button" className="tripsage-profile-fix" onClick={() => onAsk("Bé mấy tuổi?")}>Sửa tuổi bé</button>}
      {desires.length > 0 && (
        <p className="tripsage-profile-desires">
          Mong muốn: {desires.map((d, i) => <span key={d.desire}>{i ? " · " : ""}{d.label} {d.met ? "(đã có trong lịch)" : "(chưa có)"}</span>)}
        </p>
      )}
    </div>
  );
}

export function TripsageDayHeader({ proposal, day }: { proposal: PlannerResult; day: PlannerResult["days"][number] }) {
  const design = proposal.dayDesigns?.find(d => d.day === day.day);
  const drive = dayDriveMinutes(proposal, day.day);
  const legs = proposal.journeyPlan?.legs.filter(leg => leg.day === day.day) ?? [];
  const start = legs[0]?.startMinute ?? day.stops[0]?.arrivalMinute ?? null;
  const end = legs.find(l => l.kind === "RETURN")?.endMinute ?? day.stops.at(-1)?.departureMinute ?? null;
  const sunrise = seasonalSunriseMinute(day.date);
  const sunset = seasonalSunsetMinute(day.date);
  const afterDark = proposal.redLines?.find(r => r.key === "DAYLIGHT")?.issues.some(i => i.day === day.day && i.code === "ARRIVE_AFTER_DARK");
  const span = sunrise !== null && sunset !== null ? { from: Math.min(sunrise, start ?? sunrise) - 30, to: Math.max(sunset, end ?? sunset) + 30 } : null;
  const pct = (m: number) => (span ? `${Math.max(0, Math.min(100, ((m - span.from) / (span.to - span.from)) * 100))}%` : "0%");
  return (
    <section className="tripsage-day-head" aria-label={`Tóm tắt ngày ${day.day}`} data-testid={`day-head-${day.day}`}>
      {design?.theme && <h3 className="tripsage-day-theme">{design.theme}</h3>}
      {design?.why && <p className="tripsage-day-why">{design.why}</p>}
      <dl className="tripsage-day-metrics">
        <div><dt>Giờ lái</dt><dd>{drive ? hours(drive.total) : "chưa đủ dữ liệu"}</dd></div>
        <div><dt>Chặng dài nhất</dt><dd>{drive ? hours(drive.longest) : "chưa đủ dữ liệu"}</dd></div>
        <div><dt>Tới nơi / trời tối</dt><dd>{end !== null && sunset !== null ? `${clock(end)} / ${clock(sunset)}${afterDark ? " · sau khi tối" : ""}` : "chưa đủ dữ liệu"}</dd></div>
      </dl>
      {span && sunrise !== null && sunset !== null && start !== null && end !== null && (
        <div className="tripsage-daylight" role="img" aria-label={`Trời sáng ${clock(sunrise)}–${clock(sunset)}; hoạt động ${clock(start)}–${clock(end)}${end > sunset ? ", kết thúc sau khi trời tối" : ""}`}>
          <span className="tripsage-daylight-sun" style={{ left: pct(sunrise), right: `calc(100% - ${pct(sunset)})` }} />
          <span className="tripsage-daylight-active" style={{ left: pct(start), right: `calc(100% - ${pct(end)})` }} />
        </div>
      )}
      {design?.planB && (
        <div className="tripsage-day-planb">
          <CloudRain size={14} aria-hidden="true" />
          <p><strong>Nếu mưa, sương dày hoặc bé mệt:</strong> {design.planB}</p>
        </div>
      )}
      {design && design.softBlocks.length > 0 && (
        <ul className="tripsage-day-soft" aria-label="Gợi ý trong ngày">
          {design.softBlocks.map((block, i) => (
            <li key={`${block.kind}-${i}`} className="tripsage-day-soft-item">
              <Sparkles size={12} aria-hidden="true" /> <span className="tripsage-timeline-soft-badge">Gợi ý · {SOFT_LABEL[block.kind]}</span> {block.title} <span className="assistant-muted">· khoảng {block.minutes} phút</span>
              {block.placeId && <a className="tripsage-maps-link" href={mapsLinkForPlace(block.placeId)} target="_blank" rel="noopener noreferrer">Mở Google Maps</a>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
