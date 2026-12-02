"use client";

import { useMemo, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Plus, Redo2, Trash2, Undo2, Wand2 } from "lucide-react";

import AddVisitDrawer from "@/app/trips/[id]/edit/add-visit-drawer";
import { createClientVisitId } from "@/modules/trip-edit/add-visit-helper";
import type { EditCandidate } from "@/modules/trip-edit/edit-candidate";
import type { PublicLocation } from "@/modules/destination/public-destination-query";
import {
  addVisitToEditSession,
  createEditSession,
  moveVisitDownInEditSession,
  moveVisitToDayInEditSession,
  moveVisitUpInEditSession,
  removeVisitFromEditSession,
  setVisitDurationInEditSession,
  setVisitTimeInEditSession,
} from "@/modules/trip-edit/edit-session";
import { autoFixItinerarySchedule } from "@/modules/trip-edit/edit-workspace-checks";
import { applyWorkspaceDraft, createWorkspaceState, redoWorkspaceDraft, undoWorkspaceDraft } from "@/modules/trip-edit/edit-workspace-state";
import type { DraftPreviewLeg } from "@/modules/trip-save/trip-save-contract";
import type { TripProposal } from "@/modules/trip-validation/trip-proposal-contract";
import type { TripValidation } from "@/modules/trip-validation/trip-validation";
import { candidateToProposal, drivingTotals, findingsForDay, findingsForVisit, fixSuggestion, legMetricsFor, proposalToCandidate } from "./planner-draft";

const clock = (minute: number | null | undefined) => minute == null ? "" : `${String(Math.floor(minute / 60) % 24).padStart(2, "0")}:${String(Math.round(minute) % 60).padStart(2, "0")}`;
const toMinute = (value: string) => {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};
const addDays = (date: string | null, days: number) => {
  if (!date) return null;
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};

type Fix = { candidate: EditCandidate; changes: { visitId: string; from: number; to: number }[]; overflowDays: number[]; released: string[] };

/**
 * Manual editing of a proposal before Save. Every change goes through the same pure edit operations as a saved trip, the
 * caller re-runs the Validator on the result, and a time or duration the traveler typed is locked: only "Tối ưu lại giờ"
 * moves other times, after a preview, and it can be undone.
 */
export function PlannerDraftEditor({ base, validation, legs, checking, placeNames, onChange, onAddPlace, saveButton, notice, disabled = false, dayEndMinute }: {
  base: TripProposal;
  /** End of each day's sightseeing window, so "Tối ưu lại giờ" can say when a day still does not fit. */
  dayEndMinute?: (dayIndex: number) => number;
  validation: TripValidation | null;
  legs: readonly DraftPreviewLeg[];
  checking: boolean;
  placeNames: ReadonlyMap<string, string>;
  onChange: (proposal: TripProposal | null) => void;
  /** A place added from the catalogue, so the plan above can draw it once the changes are applied. */
  onAddPlace?: (place: PublicLocation) => void;
  /** "Lưu tạm", last in the toolbar, and its message under the summary. */
  saveButton?: ReactNode;
  notice?: ReactNode;
  disabled?: boolean;
}) {
  const [workspace, setWorkspace] = useState(() => createWorkspaceState("draft", proposalToCandidate(base)));
  const [locked, setLocked] = useState<ReadonlySet<string>>(new Set());
  const [userDurations, setUserDurations] = useState<ReadonlySet<string>>(new Set());
  const [addedNames, setAddedNames] = useState<ReadonlyMap<string, string>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [fix, setFix] = useState<Fix | null>(null);
  const [addingDay, setAddingDay] = useState<number | null>(null);
  const draft = workspace.workingDraft;
  const names = useMemo(() => new Map([...placeNames, ...addedNames]), [placeNames, addedNames]);
  const nameOf = (destinationId: string) => names.get(destinationId) ?? "Địa điểm";
  const totals = drivingTotals(legs);

  function publish(next: EditCandidate, nextDurations = userDurations) {
    onChange(candidateToProposal(next, base, nextDurations));
  }
  function commit(next: EditCandidate, extra?: { lock?: string; duration?: string }) {
    setError(null);
    setFix(null);
    const nextLocked = extra?.lock ? new Set([...locked, extra.lock]) : locked;
    const nextDurations = extra?.duration ? new Set([...userDurations, extra.duration]) : userDurations;
    setLocked(nextLocked);
    setUserDurations(nextDurations);
    setWorkspace(applyWorkspaceDraft(workspace, next));
    publish(next, nextDurations);
  }
  function run(operation: () => EditCandidate, extra?: { lock?: string; duration?: string }) {
    try { commit(operation(), extra); } catch (cause) { setError(cause instanceof Error ? cause.message : "Không thể áp dụng thay đổi này."); }
  }
  const session = () => createEditSession(draft);

  function setJourneyClock(field: "departureMinute" | "returnDepartureMinute", value: string) {
    if (!draft.journey) return;
    const minute = value === "" && field === "returnDepartureMinute" ? null : toMinute(value);
    if (minute === null && field === "departureMinute") return;
    commit({ ...draft, journey: { ...draft.journey, [field]: minute } });
  }

  function previewFix() {
    const result = autoFixItinerarySchedule({ candidate: draft, legMetrics: legMetricsFor(draft, legs), lockedVisitIds: locked, dayEndMinute });
    const before = new Map(draft.days.flatMap(day => day.visits).map(visit => [visit.visitId, visit.startMinute]));
    const changes = result.candidate.days.flatMap(day => day.visits)
      .filter(visit => before.get(visit.visitId) !== visit.startMinute)
      .map(visit => ({ visitId: visit.visitId, from: before.get(visit.visitId)!, to: visit.startMinute }));
    setFix({ candidate: result.candidate, changes, overflowDays: result.overflowDays, released: result.releasedVisitIds });
  }

  function undo() { setFix(null); const next = undoWorkspaceDraft(workspace); setWorkspace(next); publish(next.workingDraft); }
  function redo() { setFix(null); const next = redoWorkspaceDraft(workspace); setWorkspace(next); publish(next.workingDraft); }
  function reset() { setFix(null); setLocked(new Set()); setUserDurations(new Set()); setWorkspace(createWorkspaceState("draft", proposalToCandidate(base))); onChange(null); }

  const legInto = (dayIndex: number, destinationId: string) => legs.find(leg => leg.day === dayIndex && leg.toDestinationId === destinationId);
  const visitById = new Map(draft.days.flatMap(day => day.visits).map(visit => [visit.visitId, visit]));

  return (
    <section className="planner-draft" aria-labelledby="planner-draft-heading">
      <div className="planner-draft-head">
        <h2 id="planner-draft-heading">Chỉnh sửa lịch trước khi lưu</h2>
        <div className="planner-draft-tools">
          <button type="button" onClick={undo} disabled={disabled || !workspace.undoStack.length} aria-label="Hoàn tác"><Undo2 size={14} aria-hidden="true" /> Hoàn tác</button>
          <button type="button" onClick={redo} disabled={disabled || !workspace.redoStack.length} aria-label="Làm lại"><Redo2 size={14} aria-hidden="true" /> Làm lại</button>
          <button type="button" onClick={previewFix} disabled={disabled}><Wand2 size={14} aria-hidden="true" /> Tối ưu lại giờ</button>
          <button type="button" onClick={reset} disabled={disabled || !workspace.undoStack.length} title="Bỏ mọi chỉnh sửa, quay về lịch hệ thống đã xếp">Bỏ mọi thay đổi</button>
          {saveButton}
        </div>
      </div>
      <p className="planner-draft-summary" role="status" aria-live="polite">
        {checking ? <span>Đang kiểm tra lại…</span> : <>
          <span>Tổng quãng đường <strong>{totals.distanceKm} km</strong></span>
          <span>Lái khoảng <strong>{Math.floor(totals.drivingMinutes / 60)} giờ {totals.drivingMinutes % 60} phút</strong>{totals.complete ? "" : " (còn chặng chưa có dữ liệu)"}</span>
        </>}
        {locked.size > 0 && <span>{locked.size} giờ bạn đã chỉnh được giữ nguyên</span>}
      </p>
      {notice}
      {error && <p role="alert" className="planner-draft-error">{error}</p>}

      {fix && (
        <div className="planner-draft-fix" role="group" aria-label="Xem trước tối ưu lại giờ">
          {fix.changes.length === 0
            ? <p>Không cần đổi giờ nào (các giờ bạn đã chỉnh được giữ nguyên).</p>
            : <>
              <p>Sẽ đổi {fix.changes.length} giờ{fix.released.length ? ":" : ", giữ nguyên các giờ bạn đã chỉnh:"}</p>
              <ul>{fix.changes.map(change => <li key={change.visitId}>
                {nameOf(visitById.get(change.visitId)?.destinationId ?? "")}: {clock(change.from)} → {clock(change.to)}
                {fix.released.includes(change.visitId) && " (giờ bạn đã chỉnh, phải đổi để vừa khung ngày)"}
              </li>)}</ul>
            </>}
          {fix.overflowDays.map(dayIndex => (
            <p key={dayIndex} role="alert" className="planner-draft-error">
              Ngày {dayIndex} có quá nhiều thời gian dừng: dù xếp sát nhau vẫn kết thúc sau {clock(dayEndMinute?.(dayIndex))}. Hãy rút thời lượng dừng, bỏ bớt một điểm hoặc chuyển điểm sang ngày khác.
            </p>
          ))}
          <div className="planner-draft-tools">
            {fix.changes.length > 0 && <button type="button" onClick={() => {
              commit(fix.candidate);
              setLocked(current => new Set([...current].filter(id => !fix.released.includes(id))));
            }}>Áp dụng</button>}
            <button type="button" onClick={() => setFix(null)}>Bỏ</button>
          </div>
        </div>
      )}

      {draft.days.map(day => (
        <div key={day.dayIndex} className="planner-draft-day">
          <h3>Ngày {day.dayIndex}{draft.startDate ? ` · ${addDays(draft.startDate, day.dayIndex - 1)!.split("-").reverse().join("/")}` : ""}</h3>
          {validation && <IssueList issues={findingsForDay(validation, day.dayIndex)} />}
          {day.dayIndex === 1 && draft.journey && (
            <label className="planner-draft-clock">Giờ khởi hành
              <input type="time" value={clock(draft.journey.departureMinute)} disabled={disabled} onChange={e => setJourneyClock("departureMinute", e.target.value)} />
            </label>
          )}
          <ol>
            {day.visits.map((visit, index) => {
              const leg = legInto(day.dayIndex, visit.destinationId);
              const issues = validation ? findingsForVisit(validation, visit.destinationId) : [];
              return (
                <li key={visit.visitId} className={issues.some(issue => issue.status === "VIOLATION") ? "planner-draft-visit has-error" : "planner-draft-visit"}>
                  {leg && <p className="planner-draft-leg">↳ {leg.durationSeconds === null ? "chưa có thời gian di chuyển" : `${Math.round(leg.durationSeconds / 60)} phút lái · ${Math.round((leg.distanceMeters ?? 0) / 1000)} km`}</p>}
                  <div className="planner-draft-row">
                    <strong>{nameOf(visit.destinationId)}</strong>
                    <label>Bắt đầu
                      <input type="time" value={clock(visit.startMinute)} disabled={disabled}
                        onChange={e => e.target.value && run(() => setVisitTimeInEditSession(session(), visit.visitId, e.target.value).candidate, { lock: visit.visitId })} />
                    </label>
                    <label>Dừng (phút)
                      <input type="number" min={1} max={1440} value={visit.plannedDurationMinutes} disabled={disabled}
                        onChange={e => run(() => setVisitDurationInEditSession(session(), visit.visitId, e.target.value).candidate, { lock: visit.visitId, duration: visit.visitId })} />
                    </label>
                    <span className="planner-draft-actions">
                      <button type="button" aria-label={`Đưa ${nameOf(visit.destinationId)} lên`} disabled={disabled || index === 0} onClick={() => run(() => moveVisitUpInEditSession(session(), visit.visitId).candidate)}><ArrowUp size={14} aria-hidden="true" /></button>
                      <button type="button" aria-label={`Đưa ${nameOf(visit.destinationId)} xuống`} disabled={disabled || index === day.visits.length - 1} onClick={() => run(() => moveVisitDownInEditSession(session(), visit.visitId).candidate)}><ArrowDown size={14} aria-hidden="true" /></button>
                      <select aria-label={`Chuyển ${nameOf(visit.destinationId)} sang ngày`} value={day.dayIndex} disabled={disabled}
                        onChange={e => run(() => moveVisitToDayInEditSession(session(), visit.visitId, Number(e.target.value)).candidate)}>
                        {draft.days.map(target => <option key={target.dayIndex} value={target.dayIndex}>Ngày {target.dayIndex}</option>)}
                      </select>
                      <button type="button" aria-label={`Xóa ${nameOf(visit.destinationId)}`} disabled={disabled} onClick={() => run(() => removeVisitFromEditSession(session(), visit.visitId).candidate)}><Trash2 size={14} aria-hidden="true" /></button>
                    </span>
                  </div>
                  <IssueList issues={issues} />
                </li>
              );
            })}
          </ol>
          <button type="button" className="planner-draft-add" disabled={disabled} onClick={() => setAddingDay(day.dayIndex)}><Plus size={14} aria-hidden="true" /> Thêm điểm vào Ngày {day.dayIndex}</button>
          {day.dayIndex === draft.durationDays && draft.journey && (
            <label className="planner-draft-clock">Giờ bắt đầu về (để trống: về sau điểm cuối)
              <input type="time" value={clock(draft.journey.returnDepartureMinute)} disabled={disabled} onChange={e => setJourneyClock("returnDepartureMinute", e.target.value)} />
            </label>
          )}
        </div>
      ))}

      <AddVisitDrawer
        open={addingDay !== null}
        targetDayIndex={addingDay}
        targetLocalDate={addingDay ? addDays(draft.startDate, addingDay - 1) : null}
        targetDayVisits={draft.days.find(day => day.dayIndex === addingDay)?.visits ?? []}
        onClose={() => setAddingDay(null)}
        onConfirmAdd={input => {
          setAddingDay(null);
          setAddedNames(current => new Map([...current, [input.destination.id, input.destination.name]]));
          onAddPlace?.(input.destination);
          const visitId = createClientVisitId(input.destination.id);
          run(() => addVisitToEditSession(session(), input.dayIndex, { visitId, destinationId: input.destination.id, startMinute: input.startMinute, plannedDurationMinutes: input.plannedDurationMinutes }).candidate, { lock: visitId });
        }}
      />
    </section>
  );
}

function IssueList({ issues }: { issues: readonly { status: string; reasonCode: string; message: string }[] }) {
  if (!issues.length) return null;
  return (
    <ul className="planner-draft-issues">
      {issues.map((issue, index) => (
        <li key={`${issue.reasonCode}-${index}`} className={issue.status === "VIOLATION" ? "is-violation" : "is-notice"}>
          <span>{issue.status === "VIOLATION" ? "Lỗi" : issue.status === "INSUFFICIENT_DATA" ? "Chưa đủ dữ liệu" : "Lưu ý"}: {issue.message}</span>
          {fixSuggestion(issue.reasonCode) && !issue.message.includes("Hãy") && <span className="planner-draft-hint"> Gợi ý: {fixSuggestion(issue.reasonCode)}</span>}
        </li>
      ))}
    </ul>
  );
}
