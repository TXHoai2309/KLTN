"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { travelerButtonClassName } from "@/components/traveler-ui/traveler-button";
import type { PlannerResult } from "@/modules/trip-planner/planner-contract";
import type { AccessLegPart } from "@/modules/tripsage-chat/tripsage-access-leg";
import type { TripsageTripInfo } from "@/modules/tripsage-chat/tripsage-chat-context";
import { chatSavePlan, createChatSaveController, mergeLatestCostForSave, type ChatSaveView, type SaveRecoveryAction } from "@/modules/tripsage-chat/tripsage-chat-save";
import type { CostPart } from "@/modules/tripsage-chat/tripsage-cost";
import { chosenLodgingMapToList, type ChosenLodgingMap, type TimelineSuggestion } from "@/modules/tripsage-chat/tripsage-timeline";
import type { PinnedItem } from "@/modules/trip-save/trip-pin-contract";
import type { SaveState } from "@/modules/trip-save/trip-save-state";
import { uncheckedItemLabel } from "@/modules/trip-save/unchecked-checks";
import { blockingAssumedFields, formatAssumedConfirmationMessage } from "@/modules/trip-validation/trip-proposal-contract";

export type SaveStatusNotice = {
  tone: "warn" | "error" | "info";
  text: string;
  recovery?: SaveRecoveryAction[];
};

/**
 * Bug 10: computes the single unified status notice to render full-width below `.tripsage-panel-header`
 * (never inside `.tripsage-panel-header-actions`).
 */
export function resolveSaveStatusNotice(input: {
  result: PlannerResult;
  tripInfo?: TripsageTripInfo | null;
  outdatedReason?: string | null;
  noticePresent?: boolean;
  saveView?: ChatSaveView | null;
  savedTripId?: string | null;
}): SaveStatusNotice | null {
  if (input.outdatedReason) {
    return { tone: "warn", text: input.outdatedReason };
  }
  if (input.saveView?.state === "failed" && input.saveView.message) {
    return { tone: "error", text: input.saveView.message, recovery: input.saveView.recovery };
  }
  if (input.saveView?.state === "unknown" && input.saveView.message) {
    return { tone: "warn", text: input.saveView.message };
  }
  if (input.savedTripId || (input.saveView?.state === "success" && input.saveView.tripId)) {
    if (input.saveView?.state === "success" && input.saveView.unchecked.length > 0) {
      return {
        tone: "info",
        text: `Hành trình được lưu kèm ${input.saveView.unchecked.length} mục chưa kiểm; các mục này không được tính là đã đạt.`,
      };
    }
    return null;
  }
  const currentAssumed = input.tripInfo ? input.tripInfo.assumedFields : input.result.assumedFields;
  const blockingAssumed = blockingAssumedFields(currentAssumed);
  if (blockingAssumed.length > 0) {
    return { tone: "warn", text: formatAssumedConfirmationMessage(blockingAssumed) };
  }
  if (input.noticePresent) {
    return { tone: "info", text: "Lịch trình chưa được lưu." };
  }
  const effectiveResult: PlannerResult = input.result.assumedFields?.length
    ? {
        ...input.result,
        assumedFields: currentAssumed?.length ? [...currentAssumed] : undefined,
        eligibleForFinalConfirmation: input.result.status === "PROPOSAL_READY" && Boolean(input.result.requirement.startDate),
      }
    : input.result;
  if (!chatSavePlan(effectiveResult)) {
    return { tone: "warn", text: "Lịch này có mục chưa được kiểm tra hoặc chưa đạt, nên chưa thể lưu." };
  }
  if (input.saveView?.state === "success" && input.saveView.unchecked.length > 0) {
    return {
      tone: "info",
      text: `Hành trình được lưu kèm ${input.saveView.unchecked.length} mục chưa kiểm; các mục này không được tính là đã đạt.`,
    };
  }
  return null;
}

/**
 * Save box under a chat itinerary. An all-PASS schedule saves with one click. A schedule whose only gaps are unchecked data of
 * places outside the catalogue (Ticket 09) lists each unchecked item and saves only after an explicit tick; the server
 * re-validates, compares the list and records the items as unchecked. An Assumed draft with unconfirmed origin or startDate
 * (ADR-44) cannot be saved until those fields are confirmed. A FAILED check never reaches this button.
 */
export function TripsageSaveSection({
  result,
  tripInfo,
  chosenLodgings,
  suggestions,
  pinnedItems,
  latestCost,
  accessLeg,
  primaryLabel = "Lưu hành trình",
  buttonSize = "md",
  outdatedReason,
  hideInlineMessages = false,
  describedById,
  initialView,
  savedTripId = null,
  onSaved,
  onStateChange,
  onViewChange,
  onRequestFix,
  conversationId,
}: {
  result: PlannerResult;
  tripInfo?: TripsageTripInfo | null;
  chosenLodgings?: ChosenLodgingMap;
  /** ADR-45: all suggestions of the conversation; only ACTIVITY/EVENING places are saved with the trip. */
  suggestions?: readonly TimelineSuggestion[];
  /** ADR-47: items pinned before saving; they are stored with the trip. */
  pinnedItems?: readonly PinnedItem[];
  /** ADR-58 (Q1, Q5): latest conversation cost estimate auto-attached on save when matching current itinerary & accessLeg. */
  latestCost?: CostPart | null;
  accessLeg?: AccessLegPart | null;
  primaryLabel?: string;
  buttonSize?: "md" | "lg";
  /** Bug 7: when trip requirements changed after this plan was generated, lock Save with a clear reason. */
  outdatedReason?: string | null;
  /** Bug 10: when mounted inside `.tripsage-panel-header-actions`, render only the compact button/link and lift status notices out. */
  hideInlineMessages?: boolean;
  /** Accessible description id linking a disabled Save button to the full-width status strip below the header. */
  describedById?: string;
  /** Test seam for rendering saved / pending / failed / unknown states cleanly. */
  initialView?: ChatSaveView;
  /** Point 6: server-verified Trip id when this exact proposal was already saved (restored on reload). */
  savedTripId?: string | null;
  onSaved?: (tripId: string) => void;
  onStateChange?: (state: SaveState) => void;
  onViewChange?: (view: ChatSaveView) => void;
  /** Recovery callback when save fails validation so the traveler can ask the assistant to fix it in one tap. */
  onRequestFix?: (prompt: string) => void;
  /** Ticket 05: lets the server refuse a plan its conversation marks stale. */
  conversationId?: string | null;
}) {
  const controllerRef = useRef<ReturnType<typeof createChatSaveController> | null>(null);
  controllerRef.current ??= createChatSaveController();
  const [view, setView] = useState<ChatSaveView>(
    () => initialView ?? { state: "idle", message: "", tripId: null, unchecked: [] },
  );
  const [confirmed, setConfirmed] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  const resolvedSavedTripId = view.state === "success" && view.tripId ? view.tripId : savedTripId;
  if (resolvedSavedTripId && !outdatedReason) {
    return (
      <div className="tripsage-save tripsage-save--saved" aria-live="polite" data-testid="tripsage-save-saved">
        <span role="status" className="tripsage-save-status">Đã lưu</span>
        <Link
          className={travelerButtonClassName({ variant: buttonSize === "lg" ? "primary" : "link", size: buttonSize })}
          href={`/trips/${encodeURIComponent(resolvedSavedTripId)}`}
        >
          Mở chuyến đi
        </Link>
        {!hideInlineMessages && view.unchecked.length > 0 && (
          <p role="note" className="tripsage-save-note">
            Hành trình được lưu kèm {view.unchecked.length} mục chưa kiểm; các mục này không được tính là đã đạt.
          </p>
        )}
      </div>
    );
  }

  if (outdatedReason) {
    return (
      <div className="tripsage-save" aria-live="polite">
        <button
          type="button"
          className={travelerButtonClassName({ variant: "primary", size: buttonSize })}
          disabled
          title={outdatedReason}
          aria-describedby={describedById}
        >
          {primaryLabel}
        </button>
        {!hideInlineMessages && <p role="note" className="tripsage-save-note">{outdatedReason}</p>}
      </div>
    );
  }

  const currentAssumed = tripInfo ? tripInfo.assumedFields : result.assumedFields;
  const blockingAssumed = blockingAssumedFields(currentAssumed);
  if (blockingAssumed.length > 0) {
    const assumedMsg = formatAssumedConfirmationMessage(blockingAssumed);
    return (
      <div className="tripsage-save" aria-live="polite">
        <button
          type="button"
          className={travelerButtonClassName({ variant: "primary", size: buttonSize })}
          disabled
          title={assumedMsg}
          aria-describedby={describedById}
        >
          {primaryLabel}
        </button>
        {!hideInlineMessages && <p role="note" className="tripsage-save-note">{assumedMsg}</p>}
      </div>
    );
  }
  const effectiveResult: PlannerResult = result.assumedFields?.length
    ? {
        ...result,
        assumedFields: currentAssumed?.length ? [...currentAssumed] : undefined,
        eligibleForFinalConfirmation: result.status === "PROPOSAL_READY" && Boolean(result.requirement.startDate),
      }
    : result;

  const plan = chatSavePlan(effectiveResult);
  if (!plan) {
    const unsaveableMsg = "Lịch này có mục chưa được kiểm tra hoặc chưa đạt, nên chưa thể lưu.";
    if (hideInlineMessages) {
      return (
        <div className="tripsage-save" aria-live="polite">
          <button
            type="button"
            className={travelerButtonClassName({ variant: "primary", size: buttonSize })}
            disabled
            title={unsaveableMsg}
            aria-describedby={describedById}
          >
            {primaryLabel}
          </button>
        </div>
      );
    }
    return <p role="note" className="assistant-muted">{unsaveableMsg}</p>;
  }
  const controller = controllerRef.current;
  // After the server refused a confirmation, its list replaces ours and must be confirmed again.
  const items = view.unchecked.length ? view.unchecked : plan.unchecked;
  const names = new Map(effectiveResult.days.flatMap(day => day.stops.map(stop => [stop.destination.id, stop.destination.name] as const)));

  async function save() {
    if (controller.view.state === "pending" || controller.view.state === "success") return;
    if (items.length > 0 && !confirmed) return;
    abortRef.current = new AbortController();
    const pendingView: ChatSaveView = { state: "pending", message: "Đang lưu hành trình…", tripId: null, unchecked: items };
    setView(pendingView);
    onViewChange?.(pendingView);
    onStateChange?.("pending");
    const chosenList = chosenLodgings ? chosenLodgingMapToList(chosenLodgings) : [];
    const nearbyList = (suggestions ?? []).flatMap(item => (item.kind === "ACTIVITY" || item.kind === "EVENING") && item.place?.placeId
      ? [{ slotId: item.slotId, kind: item.kind, placeId: item.place.placeId, name: item.place.name, distanceKm: item.place.distanceKm }]
      : []);
    const effectivePinnedItems = mergeLatestCostForSave({
      pinnedItems,
      latestCost,
      accessLeg,
      proposal: effectiveResult,
    });
    const next = await controller.save(effectiveResult, abortRef.current.signal, {
      confirmUnchecked: confirmed,
      ...(chosenList.length ? { chosenLodgings: chosenList } : {}),
      ...(nearbyList.length ? { nearbySuggestions: nearbyList } : {}),
      ...(effectivePinnedItems.length ? { pinnedItems: effectivePinnedItems } : {}),
      conversationId,
    });
    if (next.state === "failed" && next.unchecked.length) setConfirmed(false);
    const snapshot = { ...next };
    setView(snapshot);
    onViewChange?.(snapshot);
    onStateChange?.(next.state);
    if (next.state === "success" && next.tripId) onSaved?.(next.tripId);
  }

  if (view.state === "success" && view.tripId) {
    return (
      <div className="tripsage-save tripsage-save--saved" aria-live="polite">
        <span role="status" className="tripsage-save-status">Đã lưu</span>
        <Link
          className={travelerButtonClassName({ variant: buttonSize === "lg" ? "primary" : "link", size: buttonSize })}
          href={`/trips/${encodeURIComponent(view.tripId)}`}
        >
          Mở chuyến đi
        </Link>
        {!hideInlineMessages && view.unchecked.length > 0 && (
          <p role="note" className="tripsage-save-note">
            Hành trình được lưu kèm {view.unchecked.length} mục chưa kiểm; các mục này không được tính là đã đạt.
          </p>
        )}
      </div>
    );
  }
  const unresolved = items.length > 0;
  return (
    <div className="tripsage-save" aria-live="polite">
      {unresolved && (
        <div role="group" aria-label="Các mục chưa kiểm" className="tripsage-unchecked">
          <p><strong>Có mục chưa kiểm.</strong> KLTN chưa kiểm tra được các mục sau; chúng không được tính là đã đạt:</p>
          <ul>
            {items.map(item => <li key={`${item.check}|${item.reasonCode}|${item.placeId}`}>{names.get(item.placeId) ?? "Địa điểm ngoài danh mục"} (ngoài danh mục) — {uncheckedItemLabel(item)}</li>)}
          </ul>
          <label>
            <input type="checkbox" checked={confirmed} disabled={view.state === "pending"} onChange={event => setConfirmed(event.target.checked)} />{" "}
            Tôi hiểu các mục trên chưa được KLTN kiểm tra và hành trình sẽ được lưu kèm nhãn &quot;chưa kiểm&quot;.
          </label>
        </div>
      )}
      <button
        type="button"
        className={travelerButtonClassName({ variant: "primary", size: buttonSize })}
        disabled={view.state === "pending" || (unresolved && !confirmed)}
        aria-describedby={describedById}
        onClick={() => void save()}
      >
        {view.state === "pending" ? "Đang lưu…" : view.state === "unknown" ? "Kiểm tra lại kết quả lưu" : unresolved ? "Xác nhận và lưu hành trình" : primaryLabel}
      </button>
      {!hideInlineMessages && view.state === "failed" && (
        <div role="alert" className="tripsage-save-error">
          <p>{view.message}</p>
          {onRequestFix && view.recovery && view.recovery.length > 0 && (
            <div className="tripsage-save-recovery">
              {view.recovery.map((action) => (
                <button
                  key={action.label}
                  type="button"
                  className={travelerButtonClassName({ variant: "secondary", size: "sm" })}
                  onClick={() => onRequestFix(action.prompt)}
                >
                  {action.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {!hideInlineMessages && view.state === "unknown" && <p role="status" className="tripsage-save-note">{view.message}</p>}
    </div>
  );
}
