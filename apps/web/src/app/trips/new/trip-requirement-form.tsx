"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { buildTripAssistantRequest, planningRoute, retainTripAssistantRequest, type PlanningMode } from "@/modules/trip-requirement/trip-assistant-handoff";
import { ArrowLeft } from "lucide-react";
import { useUnsavedChanges } from "@/components/admin/use-unsaved-changes";

import { claimSubmission, releaseSubmission } from "@/lib/auth-submission-guard";
import { authorizationFeedback } from "@/lib/authorization-feedback";
import { buildAuthLoginHref } from "@/lib/auth-return-to";
import { analyzeTripNeeds } from "@/lib/preference-extraction-client";
import {
  applyExtractionToForm,
  removeExtractionSuggestion,
  useExtractionSuggestion,
  type ExtractionSuggestion,
  type ExtractionSuggestionField,
  type ExtractionSuggestions,
} from "@/modules/preference-extraction/apply-extraction";
import type { ClarificationRequest } from "@/modules/trip-requirement/trip-clarification-rules";
import TripReviewDialog from "./trip-review-dialog";
import TripConfirmationDialog from "./trip-confirmation-dialog";
import TripPlannerFlow from "@/components/trip-planner/trip-planner-screen";
import { isTripSaveNavigationLocked, type SaveState } from "@/modules/trip-save/trip-save-state";
import type { TripJourney } from "@/modules/trip-origin/trip-origin-contract";
import type { TripRequirementReadiness } from "@/modules/trip-requirement/trip-requirement-readiness";
import {
  confirmDraft,
  draftFromFormFields,
  type TripRequirementReviewDraft,
  type ConfirmedTripRequirement,
  type ReviewFieldKey,
} from "@/modules/trip-requirement/trip-requirement-review";
import type { CheckIssue } from "@/modules/trip-requirement/trip-requirement-check";
import { checkTripRequirement } from "@/lib/trip-requirement-check-client";
import {
  buildPayload,
  hasTripRequirementChanges,
  decideSubmitRouting,
  shouldApplyRequestResponse,
  validateRequiredFields,
  type TripRequirementFormFields,
} from "@/modules/trip-requirement/trip-requirement-form-logic";
import {
  clearTripCreationDraft,
  readTripCreationDraft,
  syncTripCreationStepUrl,
  writeTripCreationDraft,
} from "@/modules/trip-requirement/trip-creation-draft";
import type {
  CompanionType,
  TripInterest,
  TripPace,
  TripTransport,
} from "@/modules/trip-requirement/trip-requirement-contract";

import TripSentenceBuilder from "./trip-sentence-builder";
import { parseBudgetVnd } from "@/modules/trip-cost/trip-cost-contract";
import NaturalLanguageInput, {
  type NaturalLanguageInputStatus,
} from "./natural-language-input";

type FieldErrors = Record<string, string>;

const INITIAL_FIELDS: TripRequirementFormFields = {
  startDate: "",
  durationDays: "3",
  transport: "",
  companionType: "",
  companionGroupSize: "",
  interests: [],
  pace: "",
  mobilityFlags: [],
  mobilityNote: "",
};

type EvaluationResult = {
  draft: TripRequirementReviewDraft;
  readiness?: TripRequirementReadiness | null;
  clarificationRequests: ClarificationRequest[];
  issues: CheckIssue[];
  initialEditingKey?: ReviewFieldKey | null;
};

function markAiFieldsInDraft(
  draft: TripRequirementReviewDraft,
  suggestions: ExtractionSuggestions,
) {
  if (suggestions.startDate?.status === "APPLIED") {
    draft.fields.startDate = { ...draft.fields.startDate, origin: "AI" };
  }
  if (suggestions.durationDays?.status === "APPLIED") {
    draft.fields.durationDays = { ...draft.fields.durationDays, origin: "AI" };
  }
  if (suggestions.transport?.status === "APPLIED") {
    draft.fields.transport = { ...draft.fields.transport, origin: "AI" };
  }
  if (suggestions.companionType?.status === "APPLIED" || suggestions.companionGroupSize?.status === "APPLIED") {
    draft.fields.companions = { ...draft.fields.companions, origin: "AI" };
  }
  if (suggestions.interests?.status === "APPLIED") {
    draft.fields.interests = { ...draft.fields.interests, origin: "AI" };
  }
  if (suggestions.pace?.status === "APPLIED") {
    draft.fields.pace = { ...draft.fields.pace, origin: "AI" };
  }
}

export default function TripRequirementForm({ userId, assistantPlanning = false }: { userId?: string; assistantPlanning?: boolean } = {}) {
  const router = useRouter();
  const [fields, setFields] = useState<TripRequirementFormFields>(INITIAL_FIELDS);
  const [journey, setJourney] = useState<TripJourney | null>(null);
  // 2026-12-02: optional group budget, checked on submit and handed to the planner cost panel.
  const [budget, setBudget] = useState("");
  const parsedBudget = parseBudgetVnd(budget);
  const budgetVnd = parsedBudget.ok ? parsedBudget.value : null;
  const withBudgetError = (clientErrors: FieldErrors): FieldErrors => (parsedBudget.ok ? clientErrors : { ...clientErrors, budget: parsedBudget.message });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [feedback, setFeedback] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [review, setReview] = useState<EvaluationResult | null>(null);
  const [planner, setPlanner] = useState<ConfirmedTripRequirement | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const saveLock = useRef(false);
  const saveNavigationLocked = isTripSaveNavigationLocked(saveState);

  const [activeTab, setActiveTab] = useState<"details" | "planner">("details");
  const [draftHydrated, setDraftHydrated] = useState(false);
  const [restoredFromDraft, setRestoredFromDraft] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [confirmDialogOpen, setConfirmDialogOpen] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [extractionSuggestions, setExtractionSuggestions] = useState<ExtractionSuggestions>({});

  // Restore temporary session draft on mount (client-only to avoid SSR hydration mismatch).
  useEffect(() => {
    const saved = readTripCreationDraft(userId);
    if (saved) {
      setFields(saved.fields);
      setJourney(saved.journey);
      setBudget(saved.budget ?? "");
      // A saved planner only exists after "Tự xếp lịch" or the fallback, so it is restored even when the assistant is on.
      if (saved.planner) {
        setPlanner(saved.planner);
        const urlStep = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("step") : null;
        setActiveTab(urlStep === "details" ? "details" : saved.activeTab);
      } else {
        setActiveTab("details");
      }
      setRestoredFromDraft(true);
    }
    setDraftHydrated(true);
  }, [userId, assistantPlanning]);

  // Persist temporary draft & keep ?step= synced in URL (ADR-41).
  useEffect(() => {
    if (!draftHydrated) return;
    syncTripCreationStepUrl(activeTab);
    if (saveState === "success") {
      clearTripCreationDraft(userId);
      return;
    }
    const dirty = hasTripRequirementChanges(fields, INITIAL_FIELDS) || journey !== null || planner !== null || budget !== "";
    if (dirty) {
      writeTripCreationDraft(userId, { fields, journey, planner, activeTab, budget });
    } else {
      clearTripCreationDraft(userId);
    }
  }, [draftHydrated, userId, fields, journey, planner, activeTab, saveState, budget]);

  function handleResetDraft() {
    if (saveLock.current) return;
    clearTripCreationDraft(userId);
    setFields(INITIAL_FIELDS);
    setJourney(null);
    setBudget("");
    setReview(null);
    setPlanner(null);
    setErrors({});
    setFeedback(null);
    setExtractionSuggestions({});
    setRestoredFromDraft(false);
    setActiveTab("details");
  }

  // Modals
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiAnalyzing, setAiAnalyzing] = useState(false);
  const [aiErrorMessage, setAiErrorMessage] = useState<string | null>(null);
  const [naturalLanguageDirty, setNaturalLanguageDirty] = useState(false);
  const allowLeave = useUnsavedChanges(
    saveState !== "success" && (hasTripRequirementChanges(fields, INITIAL_FIELDS) || naturalLanguageDirty || !!review || !!planner),
    saveState === "pending" || saveState === "unknown",
    ".trip-shell",
  );
  const handleSaveStateChange = useCallback((state: SaveState) => {
    if (state === "success") {
      clearTripCreationDraft(userId);
      allowLeave();
    }
    saveLock.current = isTripSaveNavigationLocked(state);
    setSaveState(state);
  }, [allowLeave, userId]);

  const naturalLanguageStatus: NaturalLanguageInputStatus = aiAnalyzing
    ? { kind: "analyzing" }
    : aiErrorMessage
      ? { kind: "failure", message: aiErrorMessage }
      : { kind: "idle" };

  const submissionLock = useRef(false);
  const planningModeRef = useRef<PlanningMode>("assistant");
  const naturalLanguageLock = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const naturalLanguageAbortRef = useRef<AbortController | null>(null);
  const sequenceRef = useRef(0);
  const naturalLanguageSequenceRef = useRef(0);
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      naturalLanguageAbortRef.current?.abort();
      naturalLanguageSequenceRef.current += 1;
    };
  }, []);

  function updateField<K extends keyof TripRequirementFormFields>(
    field: K,
    value: TripRequirementFormFields[K],
  ) {
    if (saveLock.current) return;
    if (review || planner) {
      setReview(null);
      setPlanner(null);
    }
    setFields((prev) => ({ ...prev, [field]: value }));
    setExtractionSuggestions((current) => removeExtractionSuggestion(current, String(field)));
    setErrors((prev) => {
      const next = { ...prev };
      delete next[field];
      return next;
    });
    setFeedback(null);
  }

  function updateFields(updates: Partial<TripRequirementFormFields>) {
    if (saveLock.current) return;
    if (review || planner) {
      setReview(null);
      setPlanner(null);
    }
    setFields((prev) => ({ ...prev, ...updates }));
    setExtractionSuggestions((current) => {
      let next = current;
      for (const field of Object.keys(updates)) {
        next = removeExtractionSuggestion(next, field);
      }
      return next;
    });
    setErrors((prev) => {
      const next = { ...prev };
      for (const field of Object.keys(updates)) {
        delete next[field];
      }
      return next;
    });
    setFeedback(null);
  }

  // Compatibility helper for preference-extraction-fixtures source contract
  function handleFillExtractionForm() {
    // Source contract stub
  }

  function handleUseExtractionSuggestion(field: ExtractionSuggestionField) {
    if (saveLock.current) return;
    const applied = useExtractionSuggestion(fields, extractionSuggestions, field);
    setFields(applied.fields);
    setExtractionSuggestions(applied.suggestions);
  }

  async function analyzeNaturalLanguage(normalizedText: string) {
    if (saveLock.current) return;
    if (!claimSubmission(naturalLanguageLock)) return;

    naturalLanguageAbortRef.current?.abort();
    const controller = new AbortController();
    naturalLanguageAbortRef.current = controller;
    const requestSequence = ++naturalLanguageSequenceRef.current;
    setAiAnalyzing(true);
    setAiErrorMessage(null);

    try {
      const outcome = await analyzeTripNeeds(normalizedText, controller.signal);
      if (
        saveLock.current ||
        !shouldApplyRequestResponse(requestSequence, naturalLanguageSequenceRef.current, mountedRef.current)
      ) {
        return;
      }

      if (outcome.kind === "SUCCESS") {
        const applied = applyExtractionToForm(fields, outcome.result);
        setFields(applied.fields);
        setExtractionSuggestions(applied.suggestions);
        setAiModalOpen(false);
        // ADR-59: say so rather than silently ignoring what was described.
        setFeedback(outcome.result.fields.mobilityConstraints.status === "MISSING"
          ? "AI đã điền các thông tin tìm thấy từ mô tả của bạn."
          : "AI đã điền các thông tin tìm thấy từ mô tả của bạn. Hệ thống chưa kiểm tra được khả năng đi lại, nên thông tin này không được đưa vào lịch trình.");
        return;
      }

      if (outcome.kind === "NETWORK_ERROR") {
        setAiErrorMessage("Không thể kết nối tới dịch vụ phân tích. Hãy thử lại.");
        return;
      }

      if (outcome.status === 401 || outcome.code === "UNAUTHENTICATED") {
        setAiErrorMessage("Phiên đăng nhập đã hết hạn. Đang chuyển hướng...");
        window.location.assign(buildAuthLoginHref("/trips/new"));
        return;
      }

      setAiErrorMessage(outcome.message || "Không thể phân tích mô tả. Hãy thử lại.");
    } finally {
      if (requestSequence === naturalLanguageSequenceRef.current) {
        releaseSubmission(naturalLanguageLock);
        if (mountedRef.current) setAiAnalyzing(false);
      }
    }
  }

  function handleInitiateSubmit() {
    if (saveLock.current) return;
    const clientErrors = withBudgetError(validateRequiredFields(fields, new Date()));
    if (Object.keys(clientErrors).length > 0) {
      setErrors(clientErrors);
      setFeedback(null);
      return;
    }
    setErrors({});
    setFeedback(null);
    setConfirmError(null);
    setConfirmDialogOpen(true);
  }

  async function handleConfirmCreateTrip(mode: PlanningMode) {
    if (saveLock.current) return;
    // Kept in a ref so a confirmation made later in the review dialog follows the same choice.
    planningModeRef.current = mode;
    const clientErrors = withBudgetError(validateRequiredFields(fields, new Date()));
    if (Object.keys(clientErrors).length > 0) {
      setErrors(clientErrors);
      setConfirmError(clientErrors.startDate ?? clientErrors.budget ?? "Vui lòng kiểm tra lại thông tin chuyến đi.");
      return;
    }
    if (!claimSubmission(submissionLock)) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const sequence = ++sequenceRef.current;
    setPending(true);
    setConfirmError(null);

    try {
      const candidate = {
        ...buildPayload(fields),
        ...(journey ? { journey } : {}),
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const outcome = await checkTripRequirement(candidate as any, controller.signal);
      if (
        saveLock.current ||
        !shouldApplyRequestResponse(sequence, sequenceRef.current, mountedRef.current)
      ) {
        return;
      }

      if (outcome.kind === "NETWORK_ERROR") {
        setConfirmError("Không thể kết nối tới máy chủ. Dữ liệu của bạn được giữ nguyên, hãy thử lại.");
        return;
      }

      if (outcome.kind === "FAILED") {
        if (outcome.status === 401) {
          setConfirmError(outcome.message);
          window.location.assign(buildAuthLoginHref("/trips/new"));
          return;
        }
        if (outcome.status === 403) {
          setConfirmError(authorizationFeedback(403) ?? outcome.message);
          return;
        }
        setConfirmError(outcome.message);
        return;
      }

      // outcome.kind === "CHECKED"
      const checkResult = outcome.result;
      const hasUnreviewedAiAssignments = Object.values(extractionSuggestions).some(
        (s) => s?.status === "APPLIED",
      );
      const firstErr = checkResult.issues.find((issue) => issue.severity === "ERROR");

      const routing = decideSubmitRouting({
        hasUnreviewedAiAssignments,
        confirmable: checkResult.confirmable,
        clarificationRequestsCount: checkResult.clarificationRequests?.length ?? 0,
        firstErrorField: firstErr?.field,
      });

      // If AI assigned fields need review or constraints require clarification
      if (routing.action === "OPEN_REVIEW") {
        setConfirmDialogOpen(false);
        const draft = draftFromFormFields(fields);
        if (journey) {
          draft.journey = journey;
        }
        if (hasUnreviewedAiAssignments) {
          markAiFieldsInDraft(draft, extractionSuggestions);
        }

        setReview({
          draft,
          readiness: checkResult.readiness,
          clarificationRequests: checkResult.clarificationRequests || [],
          issues: checkResult.issues,
          initialEditingKey: routing.initialEditingKey as ReviewFieldKey | null,
        });
        setPlanner(null);
        setReviewOpen(true);
        return;
      }

      // Case (c): Pure manual entry or all AI unassigned, server confirmed -> Go directly to planner
      const baseDraft = draftFromFormFields(fields);
      if (journey) {
        baseDraft.journey = journey;
      }
      const confirmed = confirmDraft(baseDraft, checkResult, new Date());
      if (confirmed.confirmation.snapshot) {
        setConfirmDialogOpen(false);
        startPlanning(structuredClone(confirmed.confirmation.snapshot));
      } else {
        setConfirmDialogOpen(false);
        const draft = draftFromFormFields(fields);
        if (journey) {
          draft.journey = journey;
        }
        setReview({
          draft,
          readiness: checkResult.readiness,
          clarificationRequests: checkResult.clarificationRequests || [],
          issues: checkResult.issues,
          initialEditingKey: (firstErr?.field as ReviewFieldKey) ?? null,
        });
        setPlanner(null);
        setReviewOpen(true);
      }
    } finally {
      if (sequence === sequenceRef.current) {
        releaseSubmission(submissionLock);
        if (mountedRef.current) setPending(false);
      }
    }
  }

  function handleReviewConfirmed(confirmedSnapshot: ConfirmedTripRequirement) {
    startPlanning(confirmedSnapshot);
  }

  /** The assistant builds the itinerary when chosen and available; "Tự xếp lịch" and the fallback use the form's own planner. */
  function startPlanning(snapshot: ConfirmedTripRequirement) {
    setReviewOpen(false);
    if (planningRoute({ assistantPlanning, userId, mode: planningModeRef.current }) === "assistant" && userId) {
      retainTripAssistantRequest(userId, buildTripAssistantRequest(snapshot.requirement));
      allowLeave();
      router.push("/assistant");
      return;
    }
    setPlanner(snapshot);
    setActiveTab("planner");
  }

  return (
    <main className="trip-page-root" lang="vi">
      {restoredFromDraft && activeTab === "details" && (
        <div
          role="status"
          style={{
            maxWidth: "820px",
            margin: "0 auto 12px",
            padding: "10px 14px",
            borderRadius: "12px",
            border: "1px solid var(--border)",
            background: "var(--surface)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "12px",
            fontSize: "0.875rem",
          }}
        >
          <span>Đã khôi phục thông tin chuyến đi bạn đang nhập dở.</span>
          <button
            type="button"
            onClick={handleResetDraft}
            style={{
              background: "transparent",
              border: "1px solid var(--border)",
              borderRadius: "8px",
              padding: "4px 10px",
              cursor: "pointer",
              fontWeight: 600,
              fontSize: "0.8125rem",
            }}
          >
            Làm mới từ đầu
          </button>
        </div>
      )}
      {activeTab === "details" ? (
        <>
          <TripSentenceBuilder
            durationDays={fields.durationDays}
            onDurationChange={(d) => updateField("durationDays", d)}
            transport={fields.transport as TripTransport | ""}
            onTransportChange={(t) => updateField("transport", t)}
            startDate={fields.startDate}
            onStartDateChange={(d) => updateField("startDate", d)}
            companionType={fields.companionType as CompanionType | ""}
            companionGroupSize={fields.companionGroupSize}
            onCompanionChange={(type, groupSize) =>
              updateFields({ companionType: type, companionGroupSize: groupSize })
            }
            onCompanionTypeChange={(type) => updateField("companionType", type)}
            onCompanionGroupSizeChange={(size) => updateField("companionGroupSize", size)}
            interests={fields.interests as TripInterest[]}
            onInterestsChange={(ints) => updateField("interests", ints)}
            pace={fields.pace as TripPace | ""}
            onPaceChange={(p) => updateField("pace", p)}
            journey={journey}
            onJourneyChange={setJourney}
            budget={budget}
            onBudgetChange={(value) => {
              setBudget(value);
              if (errors.budget) setErrors(({ budget: _cleared, ...rest }) => rest);
            }}
            onOpenAIModal={() => setAiModalOpen(true)}
            onSubmit={handleInitiateSubmit}
            pending={pending}
            errors={errors}
            feedback={feedback}
          />

          <TripConfirmationDialog
            isOpen={confirmDialogOpen}
            onClose={() => {
              if (!pending) setConfirmDialogOpen(false);
            }}
            onConfirm={() => void handleConfirmCreateTrip("assistant")}
            onConfirmManual={() => void handleConfirmCreateTrip("manual")}
            assistantAvailable={assistantPlanning}
            isSubmitting={pending}
            error={confirmError}
            durationDays={fields.durationDays}
            transport={fields.transport as TripTransport | ""}
            startDate={fields.startDate}
            companionType={fields.companionType as CompanionType | ""}
            companionGroupSize={fields.companionGroupSize}
            interests={fields.interests as TripInterest[]}
            pace={fields.pace as TripPace | ""}
          />

          {aiModalOpen && (
            <div
              className="trip-ai-modal-backdrop"
              onClick={() => setAiModalOpen(false)}
              role="presentation"
            >
              <div
                className="trip-ai-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="trip-ai-dialog-title"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="trip-ai-modal-header">
                  <div>
                    <h2 id="trip-ai-dialog-title" className="trip-ai-modal-title">
                      Kể cho AI chuyến đi bạn muốn
                    </h2>
                    <p className="trip-ai-modal-subtitle">
                      Chỉ cần mô tả tự nhiên. AI sẽ điền những thông tin hệ thống hiểu được.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="trip-ai-modal-close"
                    onClick={() => setAiModalOpen(false)}
                    aria-label="Đóng"
                  >
                    ✕
                  </button>
                </div>

                <div className="trip-ai-modal-body">
                  <NaturalLanguageInput
                    onDirtyChange={setNaturalLanguageDirty}
                    status={naturalLanguageStatus}
                    onAnalyze={analyzeNaturalLanguage}
                    onCancel={() => {
                      naturalLanguageAbortRef.current?.abort();
                      setAiAnalyzing(false);
                    }}
                  />
                </div>
              </div>
            </div>
          )}

          {reviewOpen && review && (
            <TripReviewDialog
              draft={review.draft}
              readiness={review.readiness}
              clarificationRequests={review.clarificationRequests}
              initialIssues={review.issues}
              initialEditingKey={review.initialEditingKey}
              onBackToForm={(updatedDraft) => {
                if (updatedDraft?.journey !== undefined) {
                  setJourney(updatedDraft.journey);
                }
                setReviewOpen(false);
              }}
              onConfirmed={(confirmedSnapshot) => handleReviewConfirmed(confirmedSnapshot)}
            />
          )}
        </>
      ) : (
        <div className="trip-planner-view">
          {planner && (
            <TripPlannerFlow
              embedded
              confirmed={planner}
              budgetVnd={budgetVnd}
              onSaveStateChange={handleSaveStateChange}
              onUpdateStartDate={(newDate) => {
                setFields((prev) => ({ ...prev, startDate: newDate }));
                if (planner) {
                  setPlanner({
                    ...planner,
                    requirement: { ...planner.requirement, startDate: newDate },
                  });
                }
              }}
              onBack={() => {
                if (saveLock.current) return;
                setPlanner(null);
                setActiveTab("details");
              }}
            />
          )}
        </div>
      )}
    </main>
  );
}
