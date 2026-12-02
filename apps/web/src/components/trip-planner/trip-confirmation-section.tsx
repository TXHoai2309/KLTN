"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Calendar, LoaderCircle, RotateCcw, Save, X } from "lucide-react";
import type { PlannerResult, PlannerStop } from "@/modules/trip-planner/planner-contract";
import type { PublicLocation } from "@/modules/destination/public-destination-query";
import { draftApplyBlocked, draftToDisplay } from "./planner-draft";
import { toEditableProposal, toSaveProposal, toUncheckedSavePlan } from "@/modules/trip-save/trip-save-adapter";
import { requestTripValidation, submitTripSave } from "@/modules/trip-save/trip-save-client";
import { isTripSaveNavigationLocked, type SaveState } from "@/modules/trip-save/trip-save-state";
import { uncheckedItemLabel, type UncheckedItem } from "@/modules/trip-save/unchecked-checks";
import type { TripValidation } from "@/modules/trip-validation/trip-validation";
import { TripValidationPanel } from "@/modules/trip-validation/trip-validation-panel";
import type { TripProposal } from "@/modules/trip-validation/trip-proposal-contract";
import type { ChosenLodgingSaveItem, DraftPreviewLeg } from "@/modules/trip-save/trip-save-contract";
import { PlannerDraftEditor } from "./planner-draft-editor";
import { dayWindow } from "@/modules/trip-planner/planner-engine";
import { TripCostPanel } from "@/components/trip-cost/trip-cost-panel";
import { costPlanDays } from "@/modules/trip-cost/trip-cost-client";
import { vietnamDateOf } from "@/modules/trip-requirement/trip-requirement-readiness";
import { formatVietnameseDate } from "@/lib/date-only";

type PreviewState =
  | { signature: string; kind: "loading" }
  | { signature: string; kind: "ready"; validation: TripValidation; legs: DraftPreviewLeg[] }
  | { signature: string; kind: "error"; message: string };

const NO_UNCHECKED: UncheckedItem[] = [];
const NO_LODGINGS: readonly ChosenLodgingSaveItem[] = [];

/**
 * All four groups satisfied, or — when the only gaps are unchecked data of places outside the catalogue — an explicit tick and
 * no violation. Missing data never counts as a pass; the server re-checks both rules on Save.
 */
export function manualSaveReadiness({ validation, unchecked, acknowledged }: { validation: TripValidation; unchecked: readonly UncheckedItem[]; acknowledged: boolean }): boolean {
  if (unchecked.length === 0) return validation.canConfirm;
  return acknowledged && Object.values(validation.groups).every(group => group.status !== "VIOLATION");
}

/** Why "Lưu chuyến đi" is locked, shown next to the button; null when it can be pressed or a save is under way. */
export function saveBlockedReason(input: {
  hasStartDate: boolean;
  disabled: boolean;
  preview: "loading" | "error" | "ready";
  validation?: TripValidation;
  uncheckedCount: number;
  acknowledged: boolean;
  saveState: SaveState;
}): string | null {
  if (input.saveState === "pending" || input.saveState === "success") return null;
  if (input.disabled) return "Đang tạo lại lịch trình…";
  if (!input.hasStartDate) return "Chọn ngày khởi hành để lưu.";
  if (input.preview === "loading") return "Đang kiểm tra lịch trình…";
  if (input.preview === "error" || !input.validation) return "Chưa kiểm tra được lịch trình. Hãy thử lại.";
  const statuses = Object.values(input.validation.groups).map(group => group.status);
  if (statuses.includes("VIOLATION")) return "Còn vi phạm ở mục Kiểm tra hành trình.";
  if (input.uncheckedCount > 0 && !input.acknowledged) return "Hãy xác nhận các mục chưa kiểm ở trên.";
  if (!input.validation.canConfirm && input.uncheckedCount === 0) return "Còn mục chưa đủ dữ liệu ở Kiểm tra hành trình.";
  return null;
}

export function TripConfirmationSection({
  result,
  onSaved,
  onSaveStateChange,
  onUpdateStartDate,
  secondaryActions,
  onBack,
  onRegenerate,
  disabled = false,
  budgetVnd = null,
  onApply,
  chosenLodgings = NO_LODGINGS,
}: {
  result: PlannerResult;
  onSaved: (tripId: string) => void;
  onSaveStateChange?: (state: SaveState) => void;
  onUpdateStartDate?: (newDate: string) => void;
  secondaryActions?: ReactNode;
  onBack?: () => void;
  onRegenerate?: () => void;
  disabled?: boolean;
  budgetVnd?: number | null;
  /** "Lưu tạm": the edited plan to show above, or null to show the planner's plan again. */
  onApply?: (shown: PlannerResult | null) => void;
  /** Homestays chosen per night in the planner; saved with the trip. */
  chosenLodgings?: readonly ChosenLodgingSaveItem[];
}) {
  const plan = useMemo(() => {
    const checked = toSaveProposal(result);
    if (checked) return { proposal: checked, unchecked: NO_UNCHECKED };
    const uncheckedPlan = toUncheckedSavePlan(result);
    if (uncheckedPlan) return uncheckedPlan;
    // A plan that still fails a check is shown, checked and editable; the fresh Validator keeps Save blocked until it passes.
    const editable = toEditableProposal(result);
    return editable ? { proposal: editable, unchecked: NO_UNCHECKED } : null;
  }, [result]);
  // The traveler's edited copy, when they changed something; Save and the Validator then use it instead of the planner's.
  const [draft, setDraft] = useState<TripProposal | null>(null);
  const [editing, setEditing] = useState(false);
  // Places added in the editor, the signature of the draft last shown above, and the message next to "Lưu tạm".
  const [addedPlaces, setAddedPlaces] = useState<ReadonlyMap<string, PlannerStop["destination"]>>(new Map());
  const [appliedSignature, setAppliedSignature] = useState<string | null>(null);
  const [applyNote, setApplyNote] = useState<{ error: boolean; text: string } | null>(null);
  useEffect(() => { setDraft(null); setEditing(false); setAddedPlaces(new Map()); setAppliedSignature(null); setApplyNote(null); }, [result]);
  const proposal = draft ?? plan?.proposal ?? null;
  const unchecked = useMemo(() => {
    const items = plan?.unchecked ?? NO_UNCHECKED;
    if (!draft || !items.length) return items;
    const kept = new Set(draft.days.flatMap(day => day.visits.map(visit => visit.destinationId)));
    return items.filter(item => kept.has(item.placeId));
  }, [plan, draft]);
  const signature = JSON.stringify(proposal);
  const [acknowledged, setAcknowledged] = useState(false);
  // A new key whenever the proposal or the confirmed list changes; a retry of the same attempt reuses it.
  const keySignature = JSON.stringify({ signature, acknowledged: acknowledged ? unchecked : null, chosenLodgings });
  const [attempt, setAttempt] = useState(0);
  const [preview, setPreview] = useState<PreviewState>({ signature, kind: "loading" });
  const [selectedDate, setSelectedDate] = useState("");
  const [datePopoverOpen, setDatePopoverOpen] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [saveMessage, setSaveMessage] = useState("");
  const keyRef = useRef<{ signature: string; key: string } | null>(null);
  const pendingRef = useRef<AbortController | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!proposal) return;
    const controller = new AbortController();
    setPreview({ signature, kind: "loading" });
    setAcknowledged(false);
    // Debounce while the traveler is typing in the editor; the planner's own proposal is checked at once.
    const timer = setTimeout(() => {
      void requestTripValidation(proposal, controller.signal).then((response) => {
        if (controller.signal.aborted) return;
        setPreview(
          response.ok
            ? { signature, kind: "ready", validation: response.validation, legs: response.legs }
            : { signature, kind: "error", message: response.message },
        );
      });
    }, draft ? 400 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [proposal, signature, attempt, draft]);

  // Click outside to close date popover
  useEffect(() => {
    if (!datePopoverOpen) return;
    function handleClickOutside(e: MouseEvent) {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setDatePopoverOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [datePopoverOpen]);

  const isLocked = isTripSaveNavigationLocked(saveState);

  async function handleConfirmAndSave() {
    if (
      disabled ||
      !proposal ||
      !proposal.startDate ||
      pendingRef.current ||
      saveState === "pending" ||
      saveState === "success"
    ) {
      return;
    }
    if (preview.kind !== "ready" || !manualSaveReadiness({ validation: preview.validation, unchecked, acknowledged })) return;

    if (keyRef.current?.signature !== keySignature) {
      keyRef.current = { signature: keySignature, key: crypto.randomUUID() };
    }
    const controller = new AbortController();
    pendingRef.current = controller;
    setSaveState("pending");
    onSaveStateChange?.("pending");
    setSaveMessage("Đang xác nhận và lưu chuyến đi…");

    const response = await submitTripSave(proposal, keyRef.current.key, controller.signal, fetch, unchecked.length ? unchecked : undefined, chosenLodgings.length ? chosenLodgings : undefined);
    if (controller.signal.aborted) return;
    pendingRef.current = null;

    if (response.status === "SUCCESS") {
      setSaveState("success");
      onSaveStateChange?.("success");
      setSaveMessage("Lưu chuyến đi thành công.");
      onSaved(response.tripId);
    } else if (response.status === "FAILED") {
      setSaveState("failed");
      onSaveStateChange?.("failed");
      setSaveMessage(response.message);
    } else {
      setSaveState("unknown");
      onSaveStateChange?.("unknown");
      setSaveMessage(response.message);
    }
  }

  const hasStartDate = Boolean(result.requirement.startDate);
  const isValidationReady = preview.signature === signature && preview.kind === "ready";
  // Bước 3: the cost follows the same checked legs (km per day) once the preview of this proposal is back.
  const costBase = useMemo(() => {
    if (!proposal || preview.signature !== signature || preview.kind === "loading") return null;
    return { requirement: result.requirement, plan: {
      days: costPlanDays(proposal.days, preview.kind === "ready" ? preview.legs : null), accessLeg: result.accessLeg ?? null,
      chosenLodgings: chosenLodgings.map(({ nightIndex, placeId }) => ({ nightIndex, placeId })),
    } };
  }, [proposal, preview, signature, result.requirement, result.accessLeg, chosenLodgings]);
  const canConfirm = isValidationReady && manualSaveReadiness({ validation: preview.validation, unchecked, acknowledged });
  const placeNames = new Map(result.days.flatMap(day => day.stops.map(stop => [stop.destination.id, stop.destination.name] as const)));
  const canSave = Boolean(proposal) && canConfirm && !disabled && saveState !== "pending" && saveState !== "success";
  const blockedReason = canSave ? null : saveBlockedReason({
    hasStartDate, disabled,
    preview: preview.signature !== signature || preview.kind === "loading" ? "loading" : preview.kind,
    ...(preview.kind === "ready" ? { validation: preview.validation } : {}),
    uncheckedCount: unchecked.length, acknowledged, saveState,
  });

  function changeDraft(next: TripProposal | null) {
    setDraft(next);
    setApplyNote(null);
    if (!next) { setAppliedSignature(null); onApply?.(null); }
  }
  function addPlace(place: PublicLocation) {
    // shortcut: a catalogue place without coordinates is not drawn above (the map needs them); the editor and Save still keep it.
    if (place.latitude === null || place.longitude === null) return;
    const destination = { id: place.id, name: place.name, description: "", area: place.area, address: null, category: place.category, latitude: place.latitude, longitude: place.longitude, image: place.image ? { url: place.image.url, alt: place.image.alt, author: null, sourceUrl: null } : null };
    setAddedPlaces(current => new Map([...current, [place.id, destination]]));
  }
  function applyDraft() {
    if (!draft) return;
    const ready = preview.signature === signature && preview.kind === "ready" ? preview : null;
    const blocked = draftApplyBlocked(ready?.validation ?? null);
    if (blocked || !ready) { setApplyNote({ error: true, text: blocked ?? "" }); return; }
    onApply?.(draftToDisplay(result, draft, ready.legs, ready.validation, addedPlaces));
    setAppliedSignature(signature);
    setApplyNote({ error: false, text: "Đã cập nhật lịch phía trên." });
  }
  const unapplied = Boolean(draft) && appliedSignature !== signature;

  const totalStops = result.days.reduce((acc, d) => acc + d.stops.length, 0);
  const endDate = result.days.at(-1)?.date;
  const dateSummary = result.requirement.startDate
    ? `${formatVietnameseDate(result.requirement.startDate)}${endDate ? ` – ${formatVietnameseDate(endDate)}` : ""}`
    : null;

  return (
    <>
    {plan?.proposal && (
      <div className="planner-validation-block">
        {editing ? (
          <>
            {unapplied && <p className="planner-draft-note" role="note">Bấm “Lưu tạm” để lịch phía trên hiện bản bạn đang sửa. “Lưu chuyến đi” luôn lưu bản đang sửa.</p>}
            <PlannerDraftEditor
              key={JSON.stringify(plan.proposal)}
              base={plan.proposal}
              validation={isValidationReady ? preview.validation : null}
              legs={isValidationReady ? preview.legs : []}
              checking={!isValidationReady}
              placeNames={placeNames}
              onChange={changeDraft}
              onAddPlace={addPlace}
              dayEndMinute={dayIndex => dayWindow(result.requirement, dayIndex - 1).endMinute}
              disabled={disabled || isLocked}
              saveButton={<button type="button" className="planner-draft-save" onClick={applyDraft} disabled={!unapplied || disabled || isLocked}><Save size={14} aria-hidden="true" /> Lưu tạm</button>}
              notice={applyNote && <p className={applyNote.error ? "planner-draft-error" : "planner-draft-applied"} role={applyNote.error ? "alert" : "status"}>{applyNote.text}</p>}
            />
          </>
        ) : (
          <button type="button" className="planner-btn-secondary planner-draft-open" onClick={() => setEditing(true)} disabled={disabled || isLocked}>
            Chỉnh sửa lịch trước khi lưu
          </button>
        )}
      </div>
    )}
    <div className="planner-validation-block">
      {isValidationReady && (
        <>
        <TripValidationPanel validation={preview.validation} hideAction placeNames={placeNames} />
        {unchecked.length > 0 && (
          <div role="group" aria-label="Các mục chưa kiểm" className="planner-unchecked">
            <p>Lịch có địa điểm ngoài danh mục nên một số điều kiện chưa kiểm được. Các mục này không được tính là đã đạt:</p>
            <ul>
              {unchecked.map(item => (
                <li key={`${item.check}|${item.reasonCode}|${item.placeId}`}>
                  {placeNames.get(item.placeId) ?? "Địa điểm ngoài danh mục"} (ngoài danh mục) — {uncheckedItemLabel(item)}
                </li>
              ))}
            </ul>
            <label>
              <input
                type="checkbox"
                checked={acknowledged}
                disabled={disabled || isLocked}
                onChange={e => setAcknowledged(e.target.checked)}
              />{" "}
              Tôi đã đọc và vẫn muốn lưu với các mục chưa kiểm
            </label>
          </div>
        )}
        </>
      )}
    {/* 2026-12-02: in the page flow right under "Kiểm tra hành trình" (no longer fixed to the viewport). */}
    <footer className="planner-save-bar" aria-label="Thao tác lưu và điều chỉnh lịch trình">
      <div className="planner-bar-content">
        {/* Left Side: Summary / Date prompt / Guidance */}
        <div className="planner-bar-left">
          <div className="planner-bar-trip-info">
            <strong>{result.requirement.durationDays} ngày · {totalStops} điểm</strong>
            {dateSummary && (
              <>
                <span className="planner-bar-dot">·</span>
                <span className="planner-bar-date-text">{dateSummary}</span>
              </>
            )}
          </div>

          {!hasStartDate ? (
            <div className="planner-date-prompt-compact" ref={popoverRef}>
              <span className="planner-date-missing-hint">Chưa chọn ngày khởi hành</span>
              <button
                type="button"
                className="planner-pick-date-btn"
                onClick={() => setDatePopoverOpen((open) => !open)}
              >
                <Calendar size={13} aria-hidden="true" />
                <span>Chọn ngày</span>
              </button>

              {/* Accessible text for server tests */}
              <span className="sr-only">
                Chưa thể xác nhận và lưu phương án này. Chọn ngày khởi hành để lưu chuyến đi.
              </span>

              {/* Floating Date Popover */}
              {datePopoverOpen && (
                <div className="planner-date-popover" role="dialog" aria-label="Chọn ngày bắt đầu chuyến đi">
                  <div className="planner-date-popover-head">
                    <strong>Chọn ngày khởi hành</strong>
                    <button
                      type="button"
                      className="planner-date-popover-close"
                      onClick={() => setDatePopoverOpen(false)}
                      aria-label="Đóng"
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  </div>
                  <div className="planner-date-popover-body">
                    <input
                      type="date"
                      min={vietnamDateOf(new Date())}
                      value={selectedDate}
                      onChange={(e) => setSelectedDate(e.target.value)}
                      className="planner-date-input"
                      aria-label="Ngày bắt đầu chuyến đi"
                    />
                    <button
                      type="button"
                      className="planner-date-apply-btn"
                      disabled={!selectedDate || disabled}
                      onClick={() => {
                        if (selectedDate && onUpdateStartDate) {
                          onUpdateStartDate(selectedDate);
                          setDatePopoverOpen(false);
                        }
                      }}
                    >
                      Áp dụng
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : preview.signature !== signature || preview.kind === "loading" ? (
            <span className="sr-only" role="status" aria-live="polite">
              Đang kiểm tra bốn điều kiện xác nhận trên dữ liệu hiện hành…
            </span>
          ) : saveMessage ? (
            <span
              className={`planner-bar-msg ${saveState === "failed" ? "planner-save-error" : ""}`}
              role={saveState === "failed" ? "alert" : "status"}
              aria-live="polite"
            >
              {saveMessage}
            </span>
          ) : null}
        </div>

        {/* Right Side: Action buttons with strict hierarchy */}
        <div className="planner-bar-actions">
          {secondaryActions ? (
            secondaryActions
          ) : (
            <>
              {onBack && (
                <button
                  type="button"
                  className="planner-btn-tertiary"
                  onClick={onBack}
                  disabled={disabled || isLocked}
                >
                  Chỉnh nhu cầu
                </button>
              )}
              {onRegenerate && (
                <button
                  type="button"
                  className="planner-btn-secondary"
                  onClick={onRegenerate}
                  disabled={disabled || isLocked}
                >
                  <RotateCcw size={14} aria-hidden="true" />
                  <span>{disabled ? "Đang tạo…" : "Tạo lại"}</span>
                </button>
              )}
            </>
          )}

          {blockedReason && <span id="planner-save-reason" className="planner-save-reason">{blockedReason}</span>}
          <button
            type="button"
            className="planner-primary planner-btn-primary"
            disabled={!canSave}
            onClick={handleConfirmAndSave}
            aria-busy={saveState === "pending"}
            aria-describedby={blockedReason ? "planner-save-reason" : undefined}
          >
            {saveState === "pending" && (
              <LoaderCircle className="trip-spinner" size={14} aria-hidden="true" />
            )}
            <span>
              {saveState === "pending"
                ? "Đang lưu…"
                : saveState === "unknown"
                  ? "Kiểm tra lại kết quả"
                  : "Lưu chuyến đi"}
            </span>
          </button>
        </div>
      </div>
    </footer>
      {isValidationReady && <TripCostPanel base={costBase} initialBudgetVnd={budgetVnd} />}
    </div>
    </>
  );
}
