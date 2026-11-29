"use client";

import { CheckCircle2, CircleAlert, Info } from "lucide-react";
import type { PlannerResult } from "@/modules/trip-planner/planner-contract";
import type { TripsageTripInfo } from "@/modules/tripsage-chat/tripsage-chat-context";
import type { CostPart } from "@/modules/tripsage-chat/tripsage-cost";
import { buildAdviceSections, buildChecklist, planMetrics } from "@/modules/tripsage-chat/tripsage-advice";

/** Ticket 15 (canvas artboard 4): advice tab — measured fit, what was left out on purpose, context sections, checklist. */
export function TripsageAdviceTab({ proposal, tripInfo, cost, renting, checklist, onChecklistChange, onAsk }: {
  proposal: PlannerResult;
  tripInfo: TripsageTripInfo | null;
  cost: CostPart | null;
  renting: boolean;
  checklist: { label: string; done: boolean }[] | null;
  onChecklistChange?: (items: { label: string; done: boolean }[]) => void;
  /** Sends a chat request, e.g. adding back a place that was left out. */
  onAsk?: (prompt: string) => void;
}) {
  const sections = buildAdviceSections({ plan: proposal, tripInfo, cost, renting });
  const desireSections = sections.filter(s => s.id.startsWith("desire-"));
  const metrics = planMetrics(proposal, desireSections.map(s => ({ met: s.items[0]?.source === "Dữ liệu điểm" })));
  const items = checklist ?? buildChecklist(sections).map(label => ({ label, done: false }));
  const budgetPercent = cost?.budgetCap ? Math.round((cost.total / cost.budgetCap) * 100) : null;
  const facts: [string, string][] = [
    ["Giờ lái dài nhất trong ngày", metrics.longestDriveMinutes === null ? "chưa đủ dữ liệu" : `${Math.floor(metrics.longestDriveMinutes / 60)} giờ ${metrics.longestDriveMinutes % 60} phút`],
    ["Ngày tới chỗ ngủ trước khi tối", metrics.daysBeforeDark === null ? "chưa đủ dữ liệu" : `${metrics.daysBeforeDark}/${metrics.totalDays}`],
    ["Số lần đổi chỗ ngủ", metrics.lodgingChanges === null ? "chưa đủ dữ liệu" : String(metrics.lodgingChanges)],
    ["Mong muốn đã có khối đáp ứng", metrics.desiresTotal ? `${metrics.desiresMet}/${metrics.desiresTotal}` : "khách chưa nêu"],
    ["Phần ngân sách đã dùng", budgetPercent === null ? "chưa có trần ngân sách" : `${budgetPercent}%${budgetPercent > 100 ? " · vượt trần" : ""}`],
  ];
  return (
    <div className="tripsage-advice" data-testid="advice-tab">
      <section className="tripsage-advice-card" aria-label="Lịch hợp với đoàn đến đâu">
        <h3>Lịch hợp với đoàn đến đâu</h3>
        <p className="assistant-muted">Số liệu tính từ lịch, không phải điểm tự chấm.</p>
        <dl className="tripsage-advice-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      </section>
      {proposal.excluded && proposal.excluded.length > 0 && (
        <section className="tripsage-advice-card" aria-label="Mình chủ động không đưa vào">
          <h3>Mình chủ động không đưa vào</h3>
          <ul className="tripsage-advice-excluded">
            {proposal.excluded.map(item => (
              <li key={item.name}>
                <p><strong>{item.name}</strong>: {item.reason}</p>
                {onAsk && <button type="button" className="tripsage-advice-readd" onClick={() => onAsk(`Thêm ${item.name} vào lịch giúp mình.`)}>Thêm lại</button>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {sections.map(section => (
        <section key={section.id} className="tripsage-advice-card" aria-label={section.title}>
          <h3>{section.title}</h3>
          <ol className="tripsage-advice-items">
            {section.items.map((item, index) => (
              <li key={`${section.id}-${index}`}>
                <p className="tripsage-advice-title">{item.title}</p>
                <p>{item.why}</p>
                {item.avoid && <p className="tripsage-advice-avoid"><CircleAlert size={13} aria-hidden="true" /> Nên tránh: {item.avoid}</p>}
                <p className="tripsage-advice-meta">
                  {item.certainty === "Chắc chắn" ? <CheckCircle2 size={12} aria-hidden="true" /> : <Info size={12} aria-hidden="true" />} {item.certainty} · {item.source}
                </p>
              </li>
            ))}
          </ol>
        </section>
      ))}
      <section className="tripsage-advice-card" aria-label="Checklist chuẩn bị">
        <h3>Checklist chuẩn bị</h3>
        <p className="assistant-muted">Được lưu cùng chuyến khi bạn bấm Lưu chuyến.</p>
        <ul className="tripsage-advice-checklist">
          {items.map((item, index) => {
            const id = `advice-check-${index}`;
            return (
              <li key={item.label}>
                <input id={id} type="checkbox" checked={item.done} onChange={event => onChecklistChange?.(items.map((it, i) => (i === index ? { ...it, done: event.target.checked } : it)))} />
                <label htmlFor={id}>{item.label}</label>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
