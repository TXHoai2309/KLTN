"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  OVERNIGHT_TOWNS,
  PACE_LABEL,
  REFERENCE_MAX_DAYS,
  REFERENCE_MAX_STOPS_PER_DAY,
  REFERENCE_PACES,
  REFERENCE_THEMES,
  REFERENCE_TRANSPORTS,
  THEME_LABEL,
  TRANSPORT_LABEL,
  type ReferenceItineraryDto,
} from "@/modules/reference-itinerary/reference-itinerary-contract";
import { clockOf, minuteOf, newIdempotencyKey, referenceRead, referenceWrite } from "@/lib/reference-itinerary-client";

type DestinationOption = { id: string; name: string; area: string; visible: boolean; suggestedDurationMinutes: number | null };
type StopDraft = { destinationId: string; duration: string };
type DayDraft = { overnightTown: string; note: string; start: string; end: string; stops: StopDraft[] };
type CheckResult = {
  passes: boolean;
  issues: { message: string; status: string }[];
  unavailable: { destinationId: string; name: string }[];
  days: { day: number; date: string | null; stops: { name: string; arrivalMinute: number | null; departureMinute: number | null; scheduleState: string }[] }[];
  daySummary?: DaySummaryRow[];
  coach?: {
    return: { arrivalAtHubMinute: number | null; departMinute: number | null; nextMorning: boolean; label: string | null };
  } | null;
};
type DaySummaryRow = {
  day: number;
  date: string | null;
  stopCount: number;
  startMinute: number | null;
  endMinute: number | null;
  idleBefore17Minutes: number | null;
  returnCoachLabel?: string | null;
};

/** The per-day summary recorded with the last publish, if any (older publishes have none). */
function recordedDaySummary(value: unknown): { rows: DaySummaryRow[]; sampleStartDate: string | null } | null {
  if (!value || typeof value !== "object") return null;
  const record = value as { daySummary?: unknown; sampleStartDate?: unknown };
  if (!Array.isArray(record.daySummary) || record.daySummary.length === 0) return null;
  const rows = record.daySummary.filter((row): row is DaySummaryRow => Boolean(row) && typeof row === "object" && typeof (row as DaySummaryRow).day === "number" && typeof (row as DaySummaryRow).stopCount === "number");
  return rows.length ? { rows, sampleStartDate: typeof record.sampleStartDate === "string" ? record.sampleStartDate : null } : null;
}

const durationText = (minutes: number) => minutes >= 60 ? `${Math.floor(minutes / 60)} giờ${minutes % 60 ? ` ${minutes % 60} phút` : ""}` : `${minutes} phút`;

/** Spec S4 + T9: stops, first and last clock, free time before 17:00 and coach return (from Hà Nội) on the sample date. Informational only, never blocks. */
function DaySummaryTable({ rows, caption, coachReturn }: { rows: readonly DaySummaryRow[]; caption: string; coachReturn?: { arrivalAtHubMinute: number | null; label: string | null } | null }) {
  const summaryCoach = coachReturn?.label ?? rows.at(-1)?.returnCoachLabel ?? null;
  return (
    <div className="ri-summary-wrap">
      <table className="ri-summary">
        <caption>{caption}</caption>
        <thead><tr><th scope="col">Ngày</th><th scope="col">Số điểm</th><th scope="col">Bắt đầu</th><th scope="col">Kết thúc</th><th scope="col">Trống trước 17:00</th><th scope="col">Chuyến về (xe khách từ Hà Nội)</th></tr></thead>
        <tbody>
          {rows.map((row, index) => {
            const isLast = index === rows.length - 1;
            const coachCell = isLast ? (row.returnCoachLabel ?? summaryCoach ?? "—") : "—";
            return (
              <tr key={row.day}>
                <th scope="row">Ngày {row.day}{row.date ? ` · ${row.date.split("-").reverse().slice(0, 2).join("/")}` : ""}</th>
                <td>{row.stopCount}</td>
                <td>{row.startMinute == null ? "--:--" : clockOf(row.startMinute)}</td>
                <td>{row.endMinute == null ? "--:--" : clockOf(row.endMinute)}</td>
                <td>{row.idleBefore17Minutes == null ? "—" : row.idleBefore17Minutes === 0 ? "Không" : durationText(row.idleBefore17Minutes)}</td>
                <td>{coachCell}</td>
              </tr>
            );
          })}
          {summaryCoach && (
            <tr>
              <th scope="row" colSpan={5}>Chuyến về (xe khách từ Hà Nội){coachReturn?.arrivalAtHubMinute != null ? ` · về bến TP Hà Giang ~${clockOf(coachReturn.arrivalAtHubMinute)}` : ""}</th>
              <td><strong>{summaryCoach}</strong></td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

const emptyDay = (): DayDraft => ({ overnightTown: "", note: "", start: "", end: "", stops: [{ destinationId: "", duration: "" }] });
function draftOf(initial: ReferenceItineraryDto | null) {
  return {
    title: initial?.title ?? "", slug: initial?.slug ?? "", summary: initial?.summary ?? "",
    transports: initial?.transports ?? ["MOTORCYCLE"], themes: initial?.themes ?? [], pace: initial?.pace ?? "MODERATE",
    bestMonths: initial?.bestMonths ?? [], sourceNote: initial?.sourceNote ?? "Nhóm biên soạn; tham khảo: ", reviewedAt: initial?.reviewedAt ?? "",
    days: initial?.days.map(day => ({
      overnightTown: day.overnightTown ?? "", note: day.note ?? "", start: clockOf(day.startMinute), end: clockOf(day.endMinute),
      stops: day.stops.map(stop => ({ destinationId: stop.destinationId, duration: stop.plannedDurationMinutes == null ? "" : String(stop.plannedDurationMinutes) })),
    })) ?? [emptyDay(), emptyDay()],
  };
}
type Draft = ReturnType<typeof draftOf>;

function payloadOf(draft: Draft) {
  return {
    slug: draft.slug.trim(), title: draft.title.trim(), summary: draft.summary.trim(), durationDays: draft.days.length,
    transports: draft.transports, themes: draft.themes, pace: draft.pace, bestMonths: [...draft.bestMonths].sort((a, b) => a - b),
    sourceNote: draft.sourceNote.trim() || null, reviewedAt: draft.reviewedAt || null,
    days: draft.days.map((day, index) => ({
      dayIndex: index + 1,
      overnightTown: index === draft.days.length - 1 ? null : day.overnightTown || null,
      note: day.note.trim() || null,
      startMinute: minuteOf(day.start), endMinute: minuteOf(day.end),
      stops: day.stops.filter(stop => stop.destinationId).map(stop => ({ destinationId: stop.destinationId, plannedDurationMinutes: stop.duration.trim() ? Number(stop.duration) : null })),
    })),
  };
}

function nextSunday() {
  const date = new Date(Date.now() + 7 * 864e5);
  date.setUTCDate(date.getUTCDate() + ((7 - date.getUTCDay()) % 7));
  return date.toISOString().slice(0, 10);
}

export default function ReferenceEditor({ initial, destinations }: { initial: ReferenceItineraryDto | null; destinations: DestinationOption[] }) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft>(() => draftOf(initial));
  const [saved, setSaved] = useState<ReferenceItineraryDto | null>(initial);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [sample, setSample] = useState({ date: nextSunday(), transport: (initial?.transports[0] ?? "MOTORCYCLE") as (typeof REFERENCE_TRANSPORTS)[number] });
  const [check, setCheck] = useState<CheckResult | null>(null);
  // One key per logical write; kept while the outcome is UNKNOWN so a retry replays the same request.
  const keys = useRef(new Map<string, { key: string; body: string }>());
  const keyFor = (op: string, body: unknown) => {
    const serialized = JSON.stringify(body);
    const current = keys.current.get(op);
    if (current && current.body === serialized) return current.key;
    const key = newIdempotencyKey();
    keys.current.set(op, { key, body: serialized });
    return key;
  };
  const byId = useMemo(() => new Map(destinations.map(d => [d.id, d])), [destinations]);
  const set = <K extends keyof Draft>(field: K, value: Draft[K]) => setDraft(current => ({ ...current, [field]: value }));
  const setDay = (index: number, change: Partial<DayDraft>) => setDraft(current => ({ ...current, days: current.days.map((day, i) => i === index ? { ...day, ...change } : day) }));
  const setStop = (dayIndex: number, stopIndex: number, change: Partial<StopDraft>) =>
    setDay(dayIndex, { stops: draft.days[dayIndex]!.stops.map((stop, i) => i === stopIndex ? { ...stop, ...change } : stop) });
  const moveStop = (dayIndex: number, stopIndex: number, delta: number) => {
    const stops = [...draft.days[dayIndex]!.stops];
    const target = stopIndex + delta;
    if (target < 0 || target >= stops.length) return;
    [stops[stopIndex], stops[target]] = [stops[target]!, stops[stopIndex]!];
    setDay(dayIndex, { stops });
  };
  const toggle = <T,>(list: readonly T[], value: T, max = Infinity): T[] => list.includes(value) ? list.filter(item => item !== value) : list.length >= max ? [...list] : [...list, value];

  function report(outcome: { status: string; error?: { message: string; details?: unknown } }) {
    const details = outcome.error?.details;
    if (Array.isArray(details)) setErrors(details.map(item => (item as { message?: string }).message ?? String(item)));
    else if (details && typeof details === "object" && "issues" in details) setCheck(details as CheckResult);
    toast.error(outcome.error?.message ?? "Không thực hiện được.", { position: "bottom-right" });
  }

  async function save() {
    setBusy(true); setErrors([]);
    const body = payloadOf(draft);
    const url = saved ? `/api/admin/reference-itineraries/${encodeURIComponent(saved.id)}` : "/api/admin/reference-itineraries";
    const outcome = await referenceWrite<ReferenceItineraryDto>(url, saved ? "PUT" : "POST", body, keyFor(saved ? `update:${saved.id}` : "create", body));
    setBusy(false);
    if (outcome.status === "SUCCESS") {
      keys.current.delete(saved ? `update:${saved.id}` : "create");
      setSaved(outcome.data); setCheck(null);
      toast.success(saved?.visibility === "VISIBLE" ? "Đã lưu. Lịch đã được ẩn, hãy kiểm tra và xuất bản lại." : "Đã lưu lịch.", { position: "bottom-right" });
      if (!saved) router.replace(`/admin/reference-itineraries/${outcome.data.id}` as Route);
    } else if (outcome.status === "UNKNOWN") toast.warning(outcome.error.message, { position: "bottom-right" });
    else report(outcome);
  }

  async function runCheck() {
    if (!saved) return;
    setBusy(true);
    const result = await referenceRead<CheckResult>(`/api/admin/reference-itineraries/${encodeURIComponent(saved.id)}/check`, { method: "POST", body: { sampleStartDate: sample.date, transport: sample.transport } });
    setBusy(false);
    if (result.ok) setCheck(result.data); else toast.error(result.error.message, { position: "bottom-right" });
  }

  async function lifecycle(action: "publish" | "hide" | "delete") {
    if (!saved) return;
    if (action === "delete" && !window.confirm("Xóa lịch này? Chuyến khách đã sao chép vẫn giữ nguyên.")) return;
    setBusy(true);
    const base = `/api/admin/reference-itineraries/${encodeURIComponent(saved.id)}`;
    const body = action === "publish" ? { sampleStartDate: sample.date, transport: sample.transport } : {};
    const outcome = await referenceWrite<ReferenceItineraryDto>(action === "delete" ? base : `${base}/${action}`, action === "delete" ? "DELETE" : "POST", body, keyFor(`${action}:${saved.id}:${saved.updatedAt}`, body));
    setBusy(false);
    if (outcome.status === "SUCCESS") {
      if (action === "delete") { toast.success("Đã xóa lịch.", { position: "bottom-right" }); router.push("/admin/reference-itineraries" as Route); return; }
      setSaved(outcome.data);
      toast.success(action === "publish" ? "Đã xuất bản." : "Đã ẩn lịch.", { position: "bottom-right" });
    } else if (outcome.status === "UNKNOWN") toast.warning(outcome.error.message, { position: "bottom-right" });
    else report(outcome);
  }

  const lastIndex = draft.days.length - 1;
  const recordedSummary = saved?.visibility === "VISIBLE" ? recordedDaySummary(saved.publishedValidation) : null;
  return (
    <main className="af-root ri-admin">
      <nav className="ri-crumbs"><Link href={"/admin/reference-itineraries" as Route}>Lịch trình tham khảo</Link> / <span>{saved ? saved.title : "Lịch mới"}</span></nav>
      <header className="ri-admin-head">
        <h1>{saved ? "Sửa lịch tham khảo" : "Tạo lịch tham khảo"}</h1>
        {saved && <span className={`ri-badge ri-badge--${saved.visibility === "VISIBLE" ? "on" : "off"}`}>{saved.visibility === "VISIBLE" ? "Đang hiện" : "Đang ẩn"}</span>}
      </header>

      <section className="af-section ri-grid">
        <label className="ri-field"><span>Tiêu đề</span><input className="af-input" value={draft.title} maxLength={200} onChange={e => set("title", e.target.value)} /></label>
        <label className="ri-field"><span>Slug (đường dẫn)</span><input className="af-input" value={draft.slug} maxLength={120} placeholder="san-may-dong-van-3-ngay" onChange={e => set("slug", e.target.value.toLowerCase())} /></label>
        <label className="ri-field ri-span"><span>Tóm tắt</span><textarea className="af-textarea" rows={3} maxLength={2000} value={draft.summary} onChange={e => set("summary", e.target.value)} /></label>
        <fieldset className="ri-field"><legend>Phương tiện</legend>
          <div className="ri-chips">{REFERENCE_TRANSPORTS.map(t => <label key={t} className="ri-chip"><input type="checkbox" checked={draft.transports.includes(t)} onChange={() => set("transports", toggle(draft.transports, t))} />{TRANSPORT_LABEL[t]}</label>)}</div>
        </fieldset>
        <fieldset className="ri-field"><legend>Chủ đề (tối đa 2)</legend>
          <div className="ri-chips">{REFERENCE_THEMES.map(t => <label key={t} className="ri-chip"><input type="checkbox" checked={draft.themes.includes(t)} onChange={() => set("themes", toggle(draft.themes, t, 2))} />{THEME_LABEL[t]}</label>)}</div>
        </fieldset>
        <label className="ri-field"><span>Nhịp độ</span>
          <select className="af-input" value={draft.pace} onChange={e => set("pace", e.target.value as Draft["pace"])}>{REFERENCE_PACES.map(p => <option key={p} value={p}>{PACE_LABEL[p]}</option>)}</select>
        </label>
        <label className="ri-field"><span>Ngày rà soát nội dung</span><input className="af-input" type="date" value={draft.reviewedAt} onChange={e => set("reviewedAt", e.target.value)} /></label>
        <fieldset className="ri-field ri-span"><legend>Tháng nên đi</legend>
          <div className="ri-chips">{Array.from({ length: 12 }, (_, i) => i + 1).map(m => <label key={m} className="ri-chip"><input type="checkbox" checked={draft.bestMonths.includes(m)} onChange={() => set("bestMonths", toggle(draft.bestMonths, m))} />T{m}</label>)}</div>
        </fieldset>
        <label className="ri-field ri-span"><span>Ghi chú nguồn</span><input className="af-input" value={draft.sourceNote} maxLength={1000} onChange={e => set("sourceNote", e.target.value)} /></label>
      </section>

      {draft.days.map((day, dayIndex) => (
        <section key={dayIndex} className="af-section ri-day">
          <header className="ri-day-head">
            <h2>Ngày {dayIndex + 1}</h2>
            {draft.days.length > 1 && <button type="button" className="af-btn" onClick={() => set("days", draft.days.filter((_, i) => i !== dayIndex))}><Trash2 size={14} aria-hidden="true" /> Bỏ ngày</button>}
          </header>
          <div className="ri-grid">
            <label className="ri-field"><span>Bắt đầu tham quan (để trống = 08:00)</span><input className="af-input" placeholder="05:00" value={day.start} onChange={e => setDay(dayIndex, { start: e.target.value })} /></label>
            <label className="ri-field"><span>Kết thúc (để trống = mặc định)</span><input className="af-input" placeholder="18:00" value={day.end} onChange={e => setDay(dayIndex, { end: e.target.value })} /></label>
            {dayIndex !== lastIndex && (
              <label className="ri-field"><span>Ngủ đêm tại</span>
                <select className="af-input" value={day.overnightTown} onChange={e => setDay(dayIndex, { overnightTown: e.target.value })}>
                  <option value="">Chưa chọn</option>{OVERNIGHT_TOWNS.map(town => <option key={town} value={town}>{town}</option>)}
                </select>
              </label>
            )}
            <label className="ri-field ri-span"><span>Ghi chú của ngày (chặng ngoài danh mục, ăn trưa…)</span><textarea className="af-textarea" rows={2} maxLength={1000} value={day.note} onChange={e => setDay(dayIndex, { note: e.target.value })} /></label>
          </div>
          <ol className="ri-stops">
            {day.stops.map((stop, stopIndex) => {
              const option = byId.get(stop.destinationId);
              return (
                <li key={stopIndex} className="ri-stop">
                  <select className="af-input" aria-label={`Điểm ghé ${stopIndex + 1}`} value={stop.destinationId} onChange={e => setStop(dayIndex, stopIndex, { destinationId: e.target.value })}>
                    <option value="">Chọn điểm đến</option>
                    {destinations.map(d => <option key={d.id} value={d.id}>{d.name}{d.visible ? "" : " (đang ẩn)"} · {d.area}</option>)}
                  </select>
                  <input className="af-input ri-duration" inputMode="numeric" aria-label="Thời lượng (phút)" placeholder={option?.suggestedDurationMinutes ? `${option.suggestedDurationMinutes} phút` : "phút"} value={stop.duration} onChange={e => setStop(dayIndex, stopIndex, { duration: e.target.value.replace(/\D/g, "") })} />
                  <button type="button" className="af-btn" aria-label="Lên" onClick={() => moveStop(dayIndex, stopIndex, -1)}><ArrowUp size={14} aria-hidden="true" /></button>
                  <button type="button" className="af-btn" aria-label="Xuống" onClick={() => moveStop(dayIndex, stopIndex, 1)}><ArrowDown size={14} aria-hidden="true" /></button>
                  <button type="button" className="af-btn" aria-label="Bỏ điểm" onClick={() => setDay(dayIndex, { stops: day.stops.filter((_, i) => i !== stopIndex) })}><Trash2 size={14} aria-hidden="true" /></button>
                  {option && !option.visible && <small className="ri-warn">Điểm đang ẩn: lịch sẽ không xuất bản được.</small>}
                </li>
              );
            })}
          </ol>
          {day.stops.length < REFERENCE_MAX_STOPS_PER_DAY && <button type="button" className="af-btn" onClick={() => setDay(dayIndex, { stops: [...day.stops, { destinationId: "", duration: "" }] })}><Plus size={14} aria-hidden="true" /> Thêm điểm</button>}
        </section>
      ))}
      <div className="ri-actions">
        {draft.days.length < REFERENCE_MAX_DAYS && <button type="button" className="af-btn" onClick={() => set("days", [...draft.days, emptyDay()])}><Plus size={14} aria-hidden="true" /> Thêm ngày</button>}
        <button type="button" className="af-btn af-btn-primary" disabled={busy} onClick={save}>{saved ? "Lưu thay đổi" : "Tạo lịch"}</button>
      </div>
      {errors.length > 0 && <ul className="af-error ri-errors">{errors.map((message, i) => <li key={i}>{message}</li>)}</ul>}

      {saved && (
        <section className="af-section ri-publish">
          <h2>Kiểm tra và xuất bản</h2>
          <p>Hệ thống xếp giờ đúng thứ tự đã soạn rồi chạy bộ kiểm tra với ngày mẫu. Còn lỗi hoặc thiếu dữ liệu thì không xuất bản được; lưu ý không chặn.</p>
          <div className="ri-grid">
            <label className="ri-field"><span>Ngày mẫu</span><input className="af-input" type="date" value={sample.date} onChange={e => setSample(s => ({ ...s, date: e.target.value }))} /></label>
            <label className="ri-field"><span>Phương tiện mẫu</span>
              <select className="af-input" value={sample.transport} onChange={e => setSample(s => ({ ...s, transport: e.target.value as typeof s.transport }))}>{saved.transports.map(t => <option key={t} value={t}>{TRANSPORT_LABEL[t]}</option>)}</select>
            </label>
          </div>
          <div className="ri-actions">
            <button type="button" className="af-btn" disabled={busy} onClick={runCheck}>Kiểm tra</button>
            <button type="button" className="af-btn af-btn-primary" disabled={busy} onClick={() => lifecycle("publish")}>Xuất bản</button>
            {saved.visibility === "VISIBLE" && <button type="button" className="af-btn" disabled={busy} onClick={() => lifecycle("hide")}>Ẩn</button>}
            <button type="button" className="af-btn ri-danger" disabled={busy} onClick={() => lifecycle("delete")}>Xóa</button>
          </div>
          {!check && recordedSummary && (
            <DaySummaryTable rows={recordedSummary.rows} caption={`Tóm tắt từng ngày lúc xuất bản${recordedSummary.sampleStartDate ? ` (ngày mẫu ${recordedSummary.sampleStartDate.split("-").reverse().join("/")})` : ""}`} />
          )}
          {check && (
            <div className={`ri-check ri-check--${check.passes ? "ok" : "bad"}`} role="status">
              <strong>{check.passes ? "Qua kiểm tra" : "Chưa qua kiểm tra"}</strong>
              {check.unavailable.length > 0 && <p>Điểm không còn công khai: {check.unavailable.map(u => u.name).join(", ")}.</p>}
              {check.issues.length > 0 && <ul>{check.issues.map((issue, i) => <li key={i}>{issue.message}</li>)}</ul>}
              {check.daySummary && check.daySummary.length > 0 && (
                <DaySummaryTable
                  rows={check.daySummary}
                  coachReturn={check.coach?.return ?? null}
                  caption={`Tóm tắt từng ngày theo ngày mẫu ${sample.date.split("-").reverse().join("/")}`}
                />
              )}
              <ol className="ri-preview">
                {check.days.map(day => (
                  <li key={day.day}><b>Ngày {day.day}{day.date ? ` · ${day.date}` : ""}</b>
                    <ul>{day.stops.map((stop, i) => <li key={i}>{stop.arrivalMinute == null ? "--:--" : clockOf(stop.arrivalMinute)}–{stop.departureMinute == null ? "--:--" : clockOf(stop.departureMinute)} {stop.name}{stop.scheduleState !== "PLANNED" ? " (chưa xếp được)" : ""}</li>)}</ul>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </section>
      )}
    </main>
  );
}
