import { randomUUID } from "node:crypto";
import { createUIMessageStream, createUIMessageStreamResponse } from "ai";
import type { Database, Prisma } from "@KLTN/db";

import { AppError } from "@/server/http/app-error";
import { cleanTravelerDisplay, cleanTravelerProse } from "../../lib/traveler-display-clean";
import { visibleDestinationWhere } from "../destination/destination-eligibility";
import { destinationScheduleRulesSelect } from "../destination/destination-visit-timing";
import type { StructuredLlmClient } from "../preference-extraction/preference-extraction-client";
import type { PlacesSearch } from "../tripsage-chat/tripsage-places";
import { externalPlaceView } from "../trip-read/external-place-cache";
import { savedJourneySchema } from "../trip-origin/journey-saved-contract";
import { assertJourneyBeforeDeparture } from "../trip-origin/journey-cutoff";
import type { TripJourney } from "../trip-origin/trip-origin-contract";
import type { UncheckedItem } from "../trip-save/unchecked-checks";
import type { ForecastOptions } from "../trip-weather/forecast";
import type { TripValidation } from "../trip-validation/trip-validation";
import {
  applySuggestedDurationsToPlan,
  applyWorkspaceOperations,
  IMMUTABLE_FRAME_ADVICE,
  isTripFrameEditRequest,
  MAX_AI_CHOICES,
  planToPrimaryEditIntent,
  resolveWorkspacePlan,
  type AdvisoryCitation,
  type AdvisoryKnowledgePart,
  type AiChatHistoryTurn,
  type VerifiedWorkspacePlan,
  type WorkspacePromptJourneyContext,
} from "./ai-workspace-plan";
import {
  buildTwoStepGroundedAdvisory,
  gatherWeatherAndSunDigest,
  type AdviceSuggestionCard,
  type AdvisoryCatalogDestination,
  type AdvisoryDayWeatherDigest,
} from "./saved-trip-advisory";
import { parseRestBufferRequest, runRestAndCompoundScenario } from "./saved-trip-rest-scenario";
import {
  parseDestinationRecommendRequest,
  runDestinationRecommendationScenario,
  type UnavailableDraftStop,
} from "./saved-trip-recommend";
import {
  answerLocalKnowledgeQuestion,
  parseInterleavedQaRequest,
  runInterleavedQaScenario,
  type SavedTripQaLookupFn,
} from "./saved-trip-interleaved-qa";
import {
  runTripAssistantAgent,
  streamTripAssistantAgent,
  type TripAssistantAgentContext,
  type TripAssistantAgentModelSource,
  type TripAssistantAgentOutcome,
  type TripAssistantStatusPart,
  type TripAssistantStepsPart,
} from "./trip-assistant-agent";
import {
  parseLocationDependentRequest,
  runOngoingLocationScenario,
} from "./saved-trip-location-guidance";
import {
  formatLocationSharedClockVi,
  isInTripLocationFresh,
  type InTripLocation,
} from "../in-trip/in-trip-location";
import { effectiveTripStatus } from "../trip-read/trip-status";
import { vietnamDateOf } from "../trip-requirement/trip-requirement-readiness";
import {
  createEditCandidate,
  diffEditCandidate,
  type EditCandidate,
  type EditCandidateDiff,
  type SavedTripForEdit,
} from "./edit-candidate";
import {
  minuteClockLabel,
  rescheduleDraftFromOrigin,
  type PreviewJourneySummary,
} from "./edit-journey-helper";
import {
  assertResolutionReferencesServerData,
  createEditClarification,
  type EditClarification,
  type EditClarificationContext,
  type EditResolution,
} from "./edit-clarification";
import type {
  EditIntentClarificationReason,
  EditIntentResult,
} from "./edit-intent-contract";
import {
  MAX_EDIT_INTENT_DESTINATIONS,
  MAX_EDIT_INTENT_MESSAGE_LENGTH,
} from "./edit-intent-prompt";
import { recognizeWorkspaceEditPlan } from "./edit-intent-service";
import { classifyOngoingCompletedVisits, assertOngoingCompletedVisitsUnchanged } from "./edit-ongoing";
import { externalPlaceDestinationId, isExternalPlaceId } from "./edit-unchecked";
import {
  assertCandidateMatchesTrip,
  assertTripEditable,
  extractOwnedExternalPlaces,
  previewEdit,
  tripExternalPlaceSelect,
  type EditPlaceDetail,
  type OwnedExternalPlace,
  type PreviewEditResult,
  type PreviewLegMetric,
  type TripEditRouteProvider,
} from "./trip-edit-service";

const aiEditTripSelect = {
  id: true,
  userId: true,
  startDate: true,
  durationDays: true,
  transport: true,
  updatedAt: true,
  manuallyCompletedAt: true,
  journeySnapshot: true,
  days: {
    orderBy: [{ dayIndex: "asc" }, { id: "asc" }],
    select: {
      dayIndex: true,
      visits: {
        orderBy: [{ order: "asc" }, { id: "asc" }],
        select: {
          id: true,
          order: true,
          startMinute: true,
          plannedDurationMinutes: true,
          externalPlace: { select: tripExternalPlaceSelect },
          destination: {
            select: {
              id: true,
              name: true,
              area: true,
              visibility: true,
              deletedAt: true,
            },
          },
        },
      },
    },
  },
} satisfies Prisma.TripSelect;

type AiEditLoadedTrip = {
  id: string;
  userId: string;
  startDate: Date;
  durationDays: number;
  transport: EditCandidate["transport"];
  updatedAt: Date;
  manuallyCompletedAt?: Date | null;
  journeySnapshot?: unknown;
  days: {
    dayIndex: number;
    visits: {
      id: string;
      order: number;
      startMinute: number;
      plannedDurationMinutes: number;
      externalPlace?: OwnedExternalPlace | null;
      destination: {
        id: string;
        name: string;
        area?: string;
        visibility: string;
        deletedAt?: Date | null;
      } | null;
    }[];
  }[];
};

const eligibleDestinationSelect = {
  id: true,
  name: true,
  area: true,
  category: true,
  latitude: true,
  longitude: true,
  suggestedDurationMinutes: true,
  minimumDurationMinutes: true,
  isOutdoor: true,
  openingDays: {
    select: {
      dayOfWeek: true,
      status: true,
      intervals: { select: { opensAtMinute: true, closesAtMinute: true } },
    },
  },
  scheduleRules: destinationScheduleRulesSelect,
} satisfies Prisma.DestinationSelect;

type EligibleDestinationRow = {
  id: string;
  name: string;
  area?: string;
  category?: string;
  latitude?: number;
  longitude?: number;
  suggestedDurationMinutes: number | null;
  minimumDurationMinutes?: number | null;
  isOutdoor?: boolean;
  openingDays?: AdvisoryCatalogDestination["openingDays"];
  scheduleRules?: AdvisoryCatalogDestination["scheduleRules"];
};

export type AiEditServiceDependencies = {
  database: Database;
  llm: StructuredLlmClient;
  getRoute: TripEditRouteProvider;
  /** Injectable Places search adapter for nearby food/service inquiries while ONGOING. */
  places?: PlacesSearch;
  /** Injectable forecast config for weather-grounded advisory without hitting live Open-Meteo in tests. */
  forecast?: ForecastOptions;
  /** Injectable local-knowledge RAG lookup for deterministic unit/HTTP tests. */
  qaLookup?: SavedTripQaLookupFn;
  /** Injectable only to make generated visit identifiers deterministic in tests. */
  createVisitId?: () => string;
  /** ADR-40 reasoning loop on the AI SDK. Absent: the ADR-38 classifier pipeline answers every turn. */
  agent?: TripAssistantAgentModelSource;
};

export type AiEditRequest = {
  baseRevision: string;
  message: string;
  resolution?: EditResolution;
  draft?: EditCandidate;
  history?: AiChatHistoryTurn[];
  location?: InTripLocation;
  locationReused?: boolean;
};

export type AiEditNeedsLocationResult = {
  status: "NEEDS_LOCATION";
  prompt: string;
  pendingMessage: string;
  aiSummary: string;
};

export type AiEditClarificationResult = {
  status: "NEEDS_CLARIFICATION";
  intent: EditIntentResult;
  reason: EditIntentClarificationReason;
  clarification: EditClarification;
  aiSummary?: string;
};

export type AiEditAdvisedResult = {
  status: "ADVISED";
  intent: EditIntentResult;
  advice: string;
  validation: TripValidation;
  aiSummary: string;
  saveEligibility?: PreviewEditResult["saveEligibility"];
  suggestions?: AdviceSuggestionCard[];
  knowledgeParts?: AdvisoryKnowledgePart[];
  citations?: AdvisoryCitation[];
  correctionNote?: string;
};

export type AiEditProposalResult = {
  status: "PROPOSED";
  candidate: EditCandidate;
  intent: EditIntentResult;
  diff: EditCandidateDiff;
  validation: TripValidation;
  aiSummary?: string;
  changedVisitIds?: {
    added: string[];
    updated: string[];
    shifted: string[];
    removedCount: number;
  };
  legs?: PreviewLegMetric[];
  saveEligibility?: PreviewEditResult["saveEligibility"];
  uncheckedItems?: UncheckedItem[];
  journeySummary?: PreviewJourneySummary;
  addedPlaceDetails?: Record<string, EditPlaceDetail>;
  correctionNote?: string;
};

export type AiEditServiceResult =
  | AiEditClarificationResult
  | AiEditProposalResult
  | AiEditAdvisedResult
  | AiEditNeedsLocationResult;

function tripNotFound(): AppError {
  return new AppError("TRIP_NOT_FOUND", "Không tìm thấy chuyến đi.", 404);
}

function revisionConflict(): AppError {
  return new AppError(
    "TRIP_REVISION_CONFLICT",
    "Hành trình đã thay đổi. Hãy tải lại trước khi tạo đề xuất chỉnh sửa.",
    409,
  );
}

function formatStartTime(startMinute: number): string {
  const hours = Math.floor(startMinute / 60).toString().padStart(2, "0");
  const minutes = (startMinute % 60).toString().padStart(2, "0");
  return `${hours}:${minutes}`;
}

function savedTripShapeFromLoaded(trip: AiEditLoadedTrip): SavedTripForEdit & { manuallyCompletedAt?: Date | null } {
  return {
    startDate: trip.startDate,
    durationDays: trip.durationDays,
    transport: trip.transport,
    manuallyCompletedAt: trip.manuallyCompletedAt ?? null,
    days: trip.days.map((day) => ({
      dayIndex: day.dayIndex,
      visits: day.visits.map((visit) => {
        if (visit.destination) {
          return {
            id: visit.id,
            destinationId: visit.destination.id,
            startMinute: visit.startMinute,
            plannedDurationMinutes: visit.plannedDurationMinutes,
            order: visit.order,
          };
        }
        if (visit.externalPlace) {
          return {
            id: visit.id,
            destinationId: externalPlaceDestinationId(visit.externalPlace.providerPlaceId),
            startMinute: visit.startMinute,
            plannedDurationMinutes: visit.plannedDurationMinutes,
            order: visit.order,
          };
        }
        throw new AppError("INVALID_TRIP_STATE", "Lượt tham quan thiếu địa điểm.", 500);
      }),
    })),
  };
}

function candidateFromSavedShape(
  savedTrip: SavedTripForEdit,
  journeySnapshot: unknown,
): EditCandidate {
  const candidate = createEditCandidate(savedTrip);
  const parsedJourney = savedJourneySchema.safeParse(journeySnapshot);
  if (parsedJourney.success) {
    candidate.journey = parsedJourney.data.journey;
  }
  return candidate;
}

async function readEligibleDestinations(
  database: Pick<Database, "destination">,
): Promise<EligibleDestinationRow[]> {
  return database.destination.findMany({
    where: visibleDestinationWhere,
    select: eligibleDestinationSelect,
    orderBy: [{ name: "asc" }, { id: "asc" }],
    take: MAX_EDIT_INTENT_DESTINATIONS,
  }) as Promise<EligibleDestinationRow[]>;
}

async function readMissingDraftDestinations(
  database: Pick<Database, "destination">,
  missingIds: readonly string[],
): Promise<EligibleDestinationRow[]> {
  if (missingIds.length === 0) return [];
  return database.destination.findMany({
    where: { ...visibleDestinationWhere, id: { in: [...missingIds] } },
    select: eligibleDestinationSelect,
  }) as Promise<EligibleDestinationRow[]>;
}

function cleanDestDisplayName(raw: string): string {
  return cleanTravelerDisplay(raw) || raw;
}

function sanitizeAdviceSuggestions(suggestions: AdviceSuggestionCard[] | undefined): AdviceSuggestionCard[] | undefined {
  if (!suggestions) return undefined;
  return suggestions.map((s) => ({
    ...s,
    title: cleanTravelerProse(s.title) || s.title,
    summary: cleanTravelerProse(s.summary) || s.summary,
    diffSummaryLines: s.diffSummaryLines.map((line) => cleanTravelerProse(line) || line),
    ...(s.addedPlaceDetails
      ? {
          addedPlaceDetails: Object.fromEntries(
            Object.entries(s.addedPlaceDetails).map(([id, detail]) => [
              id,
              { ...detail, name: cleanDestDisplayName(detail.name) },
            ]),
          ),
        }
      : {}),
  }));
}

function sanitizeAiEditResult<T extends AiEditServiceResult>(result: T): T {
  if (result.status === "NEEDS_LOCATION") {
    return {
      ...result,
      prompt: cleanTravelerProse(result.prompt) || result.prompt,
      aiSummary: cleanTravelerProse(result.aiSummary) || result.aiSummary,
    };
  }
  if (result.status === "NEEDS_CLARIFICATION") {
    return {
      ...result,
      clarification: {
        ...result.clarification,
        prompt: cleanTravelerProse(result.clarification.prompt) || result.clarification.prompt,
        ...(result.clarification.choices
          ? {
              choices: result.clarification.choices.map((c) => ({
                ...c,
                label: cleanTravelerDisplay(c.label) || c.label,
              })),
            }
          : {}),
      },
      ...(result.aiSummary ? { aiSummary: cleanTravelerProse(result.aiSummary) || result.aiSummary } : {}),
    };
  }
  if (result.status === "ADVISED") {
    const cleanAdvice = cleanTravelerProse(result.advice) || result.advice;
    const cleanSummary = cleanTravelerProse(result.aiSummary) || result.aiSummary;
    const cleanSuggestions = sanitizeAdviceSuggestions(result.suggestions);
    return {
      ...result,
      advice: cleanAdvice,
      aiSummary: cleanSummary,
      ...(cleanSuggestions ? { suggestions: cleanSuggestions } : {}),
      ...(result.knowledgeParts
        ? {
            knowledgeParts: result.knowledgeParts.map((part) => ({
              ...part,
              text: cleanTravelerProse(part.text) || part.text,
            })),
          }
        : {}),
      ...(result.correctionNote
        ? { correctionNote: cleanTravelerProse(result.correctionNote) || result.correctionNote }
        : {}),
    };
  }
  return {
    ...result,
    ...(result.aiSummary ? { aiSummary: cleanTravelerProse(result.aiSummary) || result.aiSummary } : {}),
    ...(result.correctionNote
      ? { correctionNote: cleanTravelerProse(result.correctionNote) || result.correctionNote }
      : {}),
    ...(result.addedPlaceDetails
      ? {
          addedPlaceDetails: Object.fromEntries(
            Object.entries(result.addedPlaceDetails).map(([id, detail]) => [
              id,
              { ...detail, name: cleanDestDisplayName(detail.name) },
            ]),
          ),
        }
      : {}),
  };
}

function buildPlaceNameLookup(
  trip: AiEditLoadedTrip,
  destinations: readonly EligibleDestinationRow[],
  timeReference: Date,
): Map<string, string> {
  const names = new Map<string, string>();
  for (const dest of destinations) {
    names.set(dest.id, cleanDestDisplayName(dest.name));
  }
  for (const day of trip.days) {
    for (const visit of day.visits) {
      if (visit.externalPlace) {
        const view = externalPlaceView(visit.externalPlace, timeReference, true);
        names.set(view.id, cleanDestDisplayName(view.name));
        continue;
      }
      if (visit.destination) {
        const available = visit.destination.visibility === "VISIBLE" && !visit.destination.deletedAt;
        names.set(
          visit.destination.id,
          available ? cleanDestDisplayName(visit.destination.name) : "Điểm đến không còn khả dụng",
        );
      }
    }
  }
  return names;
}

function buildAdvisoryPlaceDetails(
  trip: AiEditLoadedTrip,
  destinations: readonly EligibleDestinationRow[],
  timeReference: Date,
): Map<string, { isOutdoor?: boolean; availability?: string; external?: boolean }> {
  const details = new Map<string, { isOutdoor?: boolean; availability?: string; external?: boolean }>();
  for (const dest of destinations) {
    details.set(dest.id, {
      isOutdoor: Boolean(dest.isOutdoor),
      availability: "AVAILABLE",
      external: false,
    });
  }
  for (const day of trip.days) {
    for (const visit of day.visits) {
      if (visit.externalPlace) {
        const view = externalPlaceView(visit.externalPlace, timeReference, true);
        details.set(view.id, {
          isOutdoor: false,
          availability: "AVAILABLE",
          external: true,
        });
        continue;
      }
      if (visit.destination) {
        const available = visit.destination.visibility === "VISIBLE" && !visit.destination.deletedAt;
        const prev = details.get(visit.destination.id);
        details.set(visit.destination.id, {
          isOutdoor: prev?.isOutdoor ?? false,
          availability: available ? "AVAILABLE" : "UNAVAILABLE",
          external: false,
        });
      }
    }
  }
  return details;
}

function collectUnavailableDraftStops(
  candidate: EditCandidate,
  catalogById: ReadonlyMap<string, EligibleDestinationRow>,
  trip: AiEditLoadedTrip,
): UnavailableDraftStop[] {
  const areaByDestId = new Map<string, string>();
  for (const day of trip.days) {
    for (const visit of day.visits) {
      if (visit.destination?.area) {
        areaByDestId.set(visit.destination.id, visit.destination.area);
      }
    }
  }
  const unavailable: UnavailableDraftStop[] = [];
  for (const day of candidate.days) {
    for (const visit of day.visits) {
      if (isExternalPlaceId(visit.destinationId)) continue;
      if (catalogById.has(visit.destinationId)) continue;
      unavailable.push({
        visitId: visit.visitId,
        destinationId: visit.destinationId,
        dayIndex: day.dayIndex,
        startMinute: visit.startMinute,
        ...(areaByDestId.has(visit.destinationId)
          ? { area: areaByDestId.get(visit.destinationId) }
          : {}),
      });
    }
  }
  return unavailable;
}

function buildUnavailableBaselinePreview(
  baseRevision: string,
  candidate: EditCandidate,
  unavailableStops: readonly UnavailableDraftStop[],
  timeReference: Date,
): PreviewEditResult {
  return {
    baseRevision,
    candidate,
    validation: {
      timeReference: timeReference.toISOString(),
      groups: {
        openingHours: {
          status: "VIOLATION",
          findings: unavailableStops.map((u) => ({
            group: "openingHours",
            status: "VIOLATION",
            reasonCode: "DESTINATION_UNAVAILABLE",
            message: `Lượt tham quan lúc ${minuteClockLabel(u.startMinute)} Ngày ${u.dayIndex} đang trỏ tới Điểm đến không còn khả dụng.`,
            affectedVisitId: u.visitId,
          })),
        },
        minimumDuration: { status: "SATISFIED", findings: [] },
        travelTime: { status: "SATISFIED", findings: [] },
        scheduleConflict: { status: "SATISFIED", findings: [] },
      },
      canConfirm: false,
    },
    eligibleForConfirmation: false,
    legs: [],
    saveEligibility: "BLOCKED",
  };
}

function buildClarificationContext(
  candidate: EditCandidate,
  placeNames: ReadonlyMap<string, string>,
  destinations: readonly EligibleDestinationRow[],
  lockedVisitIds: ReadonlySet<string>,
): EditClarificationContext {
  return {
    visits: candidate.days.flatMap((day) =>
      day.visits
        .filter((visit) => !lockedVisitIds.has(visit.visitId))
        .map((visit) => ({
          visitId: visit.visitId,
          destinationId: visit.destinationId,
          destinationName: placeNames.get(visit.destinationId) ?? "Điểm đến không còn khả dụng",
          dayIndex: day.dayIndex,
          startMinute: visit.startMinute,
        })),
    ),
    eligibleDestinations: destinations.map((d) => ({ id: d.id, name: cleanDestDisplayName(d.name) })),
    dayIndexes: candidate.days.map((d) => d.dayIndex).sort((a, b) => a - b),
  };
}

function buildAddedPlaceDetails(
  diff: EditCandidateDiff,
  destinationsById: ReadonlyMap<string, EligibleDestinationRow>,
): Record<string, EditPlaceDetail> | undefined {
  const touchedDestIds = new Set<string>();
  for (const added of diff.added) touchedDestIds.add(added.destinationId);
  for (const upd of diff.updated) {
    if (upd.changedFields.includes("destinationId")) {
      touchedDestIds.add(upd.after.destinationId);
    }
  }
  if (touchedDestIds.size === 0) return undefined;

  const details: Record<string, EditPlaceDetail> = {};
  for (const destId of touchedDestIds) {
    const dest = destinationsById.get(destId);
    if (!dest) continue;
    details[dest.id] = {
      id: dest.id,
      name: cleanDestDisplayName(dest.name),
      area: dest.area ? (cleanTravelerDisplay(dest.area) || dest.area) : "",
      ...(typeof dest.category === "string" ? { category: dest.category } : {}),
      ...(typeof dest.latitude === "number" ? { latitude: dest.latitude } : {}),
      ...(typeof dest.longitude === "number" ? { longitude: dest.longitude } : {}),
      suggestedDurationMinutes: dest.suggestedDurationMinutes ?? null,
      minimumDurationMinutes: dest.minimumDurationMinutes ?? null,
      ...(typeof dest.isOutdoor === "boolean" ? { isOutdoor: dest.isOutdoor } : {}),
      availability: "AVAILABLE",
      external: false,
    };
  }
  return Object.keys(details).length > 0 ? details : undefined;
}

function validateRequest(request: AiEditRequest): void {
  if ([...request.message].length > MAX_EDIT_INTENT_MESSAGE_LENGTH) {
    throw new AppError("VALIDATION_ERROR", "Yêu cầu chỉnh sửa quá dài.", 400, {
      fieldErrors: { message: `Tối đa ${MAX_EDIT_INTENT_MESSAGE_LENGTH} ký tự.` },
    });
  }
  if (!request.message.trim()) {
    throw new AppError("VALIDATION_ERROR", "Hãy nhập yêu cầu chỉnh sửa hành trình.", 400, {
      fieldErrors: { message: "Yêu cầu không được để trống." },
    });
  }
}

type PreparedAiEditContext = {
  tripId: string;
  userId: string;
  request: AiEditRequest;
  dependencies: AiEditServiceDependencies;
  found: AiEditLoadedTrip;
  savedShape: SavedTripForEdit & { manuallyCompletedAt?: Date | null };
  baseCandidate: EditCandidate;
  lockedVisitIds: ReadonlySet<string>;
  eligibleDestinations: EligibleDestinationRow[];
  allCatalogDestinations: EligibleDestinationRow[];
  catalogById: Map<string, EligibleDestinationRow>;
  placeNames: Map<string, string>;
  externalPlaceCoords: Map<string, { latitude: number; longitude: number }>;
  clarificationData: EditClarificationContext;
  parsedSavedJourney: ReturnType<typeof savedJourneySchema.safeParse>;
  currentJourney: TripJourney | null;
  isBeforeDeparture: boolean;
  journeyState: WorkspacePromptJourneyContext;
  timeReference: Date;
};

type AgentInvocation = {
  ctx: TripAssistantAgentContext;
  baselinePreview: PreviewEditResult;
  catalogById: Map<string, EligibleDestinationRow>;
};

async function buildAgentInvocation(
  prepared: PreparedAiEditContext,
  agent: TripAssistantAgentModelSource,
  signal?: AbortSignal,
): Promise<AgentInvocation | null> {
  const { request, dependencies, found, baseCandidate, timeReference } = prepared;
  const tripStatus = effectiveTripStatus(
    found.startDate.toISOString().slice(0, 10),
    found.durationDays,
    vietnamDateOf(timeReference),
    prepared.savedShape.manuallyCompletedAt ?? null,
  ).status;
  // GPS-dependent in-trip turns keep the dedicated location flow.
  if (
    tripStatus === "ONGOING" &&
    parseLocationDependentRequest({ message: request.message, mode: "ADVISED", topic: "GENERAL" }).needsCurrentLocation
  ) {
    return null;
  }

  const hiddenTripDestIds = new Set<string>();
  for (const day of found.days) {
    for (const visit of day.visits) {
      if (visit.destination && (visit.destination.visibility !== "VISIBLE" || visit.destination.deletedAt != null)) {
        hiddenTripDestIds.add(visit.destination.id);
      }
    }
  }
  const publicEligible = prepared.eligibleDestinations.filter((d) => !hiddenTripDestIds.has(d.id));
  const publicCatalog = prepared.allCatalogDestinations.filter((d) => !hiddenTripDestIds.has(d.id));
  const catalogById = new Map(publicCatalog.map((d) => [d.id, d]));

  const safeGetRoute: TripEditRouteProvider = async (routeInput) => {
    try {
      return await dependencies.getRoute(routeInput);
    } catch {
      return { kind: "unavailable" };
    }
  };
  const runPreview = (candidate: EditCandidate) =>
    previewEdit(
      prepared.tripId,
      prepared.userId,
      request.baseRevision,
      candidate,
      { database: dependencies.database, getRoute: safeGetRoute },
      timeReference,
    );

  let baselinePreview: PreviewEditResult;
  try {
    baselinePreview = await runPreview(baseCandidate);
  } catch (error) {
    const unavailableStops = collectUnavailableDraftStops(baseCandidate, catalogById, found);
    if (error instanceof AppError && error.code === "DESTINATION_UNAVAILABLE" && unavailableStops.length > 0) {
      baselinePreview = buildUnavailableBaselinePreview(request.baseRevision, baseCandidate, unavailableStops, timeReference);
    } else {
      throw error;
    }
  }

  const placeDetailsById = buildAdvisoryPlaceDetails(found, publicCatalog, timeReference);
  let weatherDigest: Promise<AdvisoryDayWeatherDigest[]> | undefined;
  const ctx: TripAssistantAgentContext = {
    model: agent,
    message: request.message,
    history: request.history ?? [],
    tripStatus,
    baseCandidate,
    savedShape: prepared.savedShape,
    placeNames: prepared.placeNames,
    placeDetailsById,
    catalog: publicEligible,
    lockedVisitIds: prepared.lockedVisitIds,
    baselinePreview,
    runPreview,
    journeyEditable: Boolean(prepared.currentJourney?.origin?.confirmed) && prepared.isBeforeDeparture,
    createVisitId: dependencies.createVisitId ?? randomUUID,
    weather: () =>
      (weatherDigest ??= gatherWeatherAndSunDigest({
        candidate: baseCandidate,
        placeNames: prepared.placeNames,
        catalogById,
        database: dependencies.database,
        forecast: dependencies.forecast,
        now: timeReference,
      })),
    knowledge: async (question, destinationId) => {
      const answer = await answerLocalKnowledgeQuestion({
        message: question,
        targetDestinationId: destinationId,
        history: request.history ?? [],
        baseCandidate,
        placeNames: prepared.placeNames,
        placeDetailsById,
        catalogDestinations: publicCatalog,
        baselinePreview,
        database: dependencies.database,
        llm: dependencies.llm,
        qaLookup: dependencies.qaLookup,
        timeReference,
      });
      return answer.kind === "ADVISED"
        ? { advice: answer.advice, knowledgeParts: answer.knowledgeParts, citations: answer.citations }
        : null;
    },
    addedPlaceDetails: (diff) => buildAddedPlaceDetails(diff, catalogById),
    timeReference,
    signal,
  };

  return { ctx, baselinePreview, catalogById };
}

function mapAgentOutcomeToServiceResult(
  outcome: TripAssistantAgentOutcome,
  baselinePreview: PreviewEditResult,
  catalogById: ReadonlyMap<string, EligibleDestinationRow>,
): AiEditServiceResult {
  if (outcome.kind === "PROPOSED") {
    const sim = outcome.simulation;
    const added = buildAddedPlaceDetails(sim.diff, catalogById);
    return {
      status: "PROPOSED",
      candidate: sim.candidate,
      intent: sim.intent,
      diff: sim.diff,
      validation: sim.preview.validation,
      aiSummary: outcome.reply,
      changedVisitIds: sim.changedVisitIds,
      ...(sim.preview.legs ? { legs: sim.preview.legs } : {}),
      ...(sim.preview.saveEligibility ? { saveEligibility: sim.preview.saveEligibility } : {}),
      ...(sim.preview.uncheckedItems ? { uncheckedItems: sim.preview.uncheckedItems } : {}),
      ...(sim.preview.journeySummary ? { journeySummary: sim.preview.journeySummary } : {}),
      ...(added ? { addedPlaceDetails: added } : {}),
      ...(outcome.correctionNote ? { correctionNote: outcome.correctionNote } : {}),
    };
  }
  return {
    status: "ADVISED",
    intent: planToPrimaryEditIntent({
      mode: "ADVISED",
      operations: [],
      candidateVisitIds: [],
      candidateDestinationIds: [],
      clarificationReason: null,
      adviceFocus: { dayIndex: null, topic: "GENERAL" },
    }),
    advice: outcome.reply,
    validation: baselinePreview.validation,
    aiSummary: outcome.reply,
    ...(baselinePreview.saveEligibility ? { saveEligibility: baselinePreview.saveEligibility } : {}),
    ...(outcome.suggestions.length > 0 ? { suggestions: outcome.suggestions } : {}),
    ...(outcome.knowledgeParts ? { knowledgeParts: outcome.knowledgeParts } : {}),
    ...(outcome.citations ? { citations: outcome.citations } : {}),
    ...(outcome.correctionNote ? { correctionNote: outcome.correctionNote } : {}),
  };
}

/** Deterministic preflight checks (ownership, revision, lifecycle, draft, resolution). */
async function prepareAiEditContext(
  tripId: string,
  userId: string,
  request: AiEditRequest,
  dependencies: AiEditServiceDependencies,
  timeReference: Date,
): Promise<PreparedAiEditContext> {
  validateRequest(request);

  const rawFound = await dependencies.database.trip.findFirst({
    where: { id: tripId, userId },
    select: aiEditTripSelect,
  });
  if (!rawFound) throw tripNotFound();
  const found = rawFound as unknown as AiEditLoadedTrip;

  const baseRevision = found.updatedAt.toISOString();
  if (request.baseRevision !== baseRevision) throw revisionConflict();
  assertTripEditable(found, timeReference);

  const savedShape = savedTripShapeFromLoaded(found);
  const ownedExternalPlaces = extractOwnedExternalPlaces(found);
  const ownedExternalIds = new Set(
    ownedExternalPlaces.map((ext) => externalPlaceDestinationId(ext.providerPlaceId)),
  );
  const externalPlaceCoords = new Map<string, { latitude: number; longitude: number }>();
  for (const ext of ownedExternalPlaces) {
    const view = externalPlaceView(ext, timeReference, true);
    if (typeof view.latitude === "number" && typeof view.longitude === "number") {
      externalPlaceCoords.set(view.id, { latitude: view.latitude, longitude: view.longitude });
    }
  }

  let baseCandidate: EditCandidate;
  if (request.draft) {
    assertCandidateMatchesTrip(found, request.draft);
    assertOngoingCompletedVisitsUnchanged(savedShape, request.draft, timeReference);
    for (const day of request.draft.days) {
      for (const visit of day.visits) {
        if (isExternalPlaceId(visit.destinationId) && !ownedExternalIds.has(visit.destinationId)) {
          throw new AppError(
            "DESTINATION_UNAVAILABLE",
            "Có điểm đến không còn công khai hoặc không thuộc chuyến đi này.",
            422,
          );
        }
      }
    }
    baseCandidate = request.draft;
  } else {
    baseCandidate = candidateFromSavedShape(savedShape, found.journeySnapshot);
  }

  const completedInfo = classifyOngoingCompletedVisits(savedShape, timeReference);
  const lockedVisitIds = new Set(completedInfo.completedVisitIds);

  const eligibleDestinations = (await readEligibleDestinations(dependencies.database)).map((d) => ({
    ...d,
    name: cleanDestDisplayName(d.name),
    ...(d.area ? { area: cleanTravelerDisplay(d.area) || d.area } : {}),
  }));
  const eligibleIds = new Set(eligibleDestinations.map((d) => d.id));
  const extraDraftCatalogIds = [
    ...new Set(
      baseCandidate.days.flatMap((day) =>
        day.visits
          .map((v) => v.destinationId)
          .filter((id) => !isExternalPlaceId(id) && !eligibleIds.has(id)),
      ),
    ),
  ];
  const extraDraftCatalog = (
    await readMissingDraftDestinations(dependencies.database, extraDraftCatalogIds)
  ).map((d) => ({
    ...d,
    name: cleanDestDisplayName(d.name),
    ...(d.area ? { area: cleanTravelerDisplay(d.area) || d.area } : {}),
  }));
  const allCatalogDestinations = [...eligibleDestinations, ...extraDraftCatalog];
  const catalogById = new Map(allCatalogDestinations.map((d) => [d.id, d]));

  const placeNames = buildPlaceNameLookup(found, allCatalogDestinations, timeReference);
  const clarificationData = buildClarificationContext(
    baseCandidate,
    placeNames,
    eligibleDestinations,
    lockedVisitIds,
  );
  assertResolutionReferencesServerData(request.resolution, clarificationData);

  const parsedSavedJourney = savedJourneySchema.safeParse(found.journeySnapshot);
  const currentJourney: TripJourney | null =
    baseCandidate.journey !== undefined
      ? baseCandidate.journey
      : parsedSavedJourney.success
        ? parsedSavedJourney.data.journey
        : null;
  let isBeforeDeparture = true;
  try {
    assertJourneyBeforeDeparture(
      {
        startDate: found.startDate,
        manuallyCompletedAt: savedShape.manuallyCompletedAt ?? null,
        journeySnapshot: found.journeySnapshot,
      },
      timeReference,
    );
  } catch {
    isBeforeDeparture = false;
  }
  const journeyState: WorkspacePromptJourneyContext = {
    hasOrigin: Boolean(currentJourney?.origin?.confirmed),
    isBeforeDeparture,
    departureTime: currentJourney?.departureMinute != null ? minuteClockLabel(currentJourney.departureMinute) : null,
    returnDepartureTime: currentJourney?.returnDepartureMinute != null ? minuteClockLabel(currentJourney.returnDepartureMinute) : null,
  };

  return {
    tripId,
    userId,
    request,
    dependencies,
    found,
    savedShape,
    baseCandidate,
    lockedVisitIds,
    eligibleDestinations,
    allCatalogDestinations,
    catalogById,
    placeNames,
    externalPlaceCoords,
    clarificationData,
    parsedSavedJourney,
    currentJourney,
    isBeforeDeparture,
    journeyState,
    timeReference,
  };
}

/** Build a verified read-only AI edit proposal against live workingDraft (or saved Trip). */
export async function createAiEditProposal(
  tripId: string,
  userId: string,
  request: AiEditRequest,
  dependencies: AiEditServiceDependencies,
  timeReference: Date,
  signal?: AbortSignal,
): Promise<AiEditServiceResult> {
  const prepared = await prepareAiEditContext(tripId, userId, request, dependencies, timeReference);

  if (dependencies.agent && !request.resolution && !isTripFrameEditRequest(request.message)) {
    const invocation = await buildAgentInvocation(prepared, dependencies.agent, signal);
    if (invocation) {
      const outcome = await runTripAssistantAgent(invocation.ctx);
      if (outcome) {
        return sanitizeAiEditResult(
          mapAgentOutcomeToServiceResult(outcome, invocation.baselinePreview, invocation.catalogById),
        );
      }
    }
  }

  return sanitizeAiEditResult(await executeAiEditFallback(prepared));
}

/**
 * Streaming counterpart of `createAiEditProposal` (ADR-40 Ticket 02).
 * Runs all deterministic preflight checks BEFORE opening the SSE stream so
 * 400/404/409/422 errors still return JSON errors with their HTTP status.
 */
export async function streamAiEditProposal(
  tripId: string,
  userId: string,
  request: AiEditRequest,
  dependencies: AiEditServiceDependencies,
  timeReference: Date,
  signal?: AbortSignal,
  onSettled?: (outcome: { failed: boolean }) => void,
): Promise<Response> {
  const prepared = await prepareAiEditContext(tripId, userId, request, dependencies, timeReference);
  let settled = false;
  let failed = false;
  const finish = () => {
    if (settled) return;
    settled = true;
    onSettled?.({ failed });
  };
  signal?.addEventListener("abort", finish, { once: true });

  const stream = createUIMessageStream({
    execute: async ({ writer }) => {
      if (signal?.aborted) return;
      writer.write({ type: "start" });
      writer.write({
        type: "data-status",
        data: { kind: "start", label: "Đang xem lịch của bạn…" } satisfies TripAssistantStatusPart,
        transient: true,
      });
      writer.write({
        type: "data-steps",
        id: "steps",
        data: { steps: ["Xem lịch"] } satisfies TripAssistantStepsPart,
      });

      if (dependencies.agent && !request.resolution && !isTripFrameEditRequest(request.message)) {
        const invocation = await buildAgentInvocation(prepared, dependencies.agent, signal);
        if (signal?.aborted) return;
        if (invocation) {
          const outcome = await streamTripAssistantAgent(invocation.ctx, writer);
          if (signal?.aborted) return;
          if (outcome) {
            const serviceResult = sanitizeAiEditResult(
              mapAgentOutcomeToServiceResult(
                outcome,
                invocation.baselinePreview,
                invocation.catalogById,
              ),
            );
            if (outcome.correctionNote) {
              writer.write({
                type: "data-correction-note",
                id: "correction-note",
                data: { note: outcome.correctionNote },
              });
            }
            writer.write({
              type: "data-trip-assistant-result",
              id: "result",
              data: serviceResult,
            });
            writer.write({ type: "finish" });
            return;
          }
        }
      }

      if (signal?.aborted) return;
      const fallbackResult = sanitizeAiEditResult(await executeAiEditFallback(prepared));
      if (signal?.aborted) return;
      writer.write({
        type: "data-trip-assistant-result",
        id: "result",
        data: fallbackResult,
      });
      writer.write({ type: "finish" });
    },
    onError: () => {
      failed = true;
      return "Không thể tạo đề xuất chỉnh sửa bằng AI. Bạn vẫn có thể chỉnh sửa thủ công.";
    },
    onFinish: finish,
  });

  return createUIMessageStreamResponse({
    stream,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Accel-Buffering": "no",
    },
  });
}

async function executeAiEditFallback(prepared: PreparedAiEditContext): Promise<AiEditServiceResult> {
  const {
    tripId,
    userId,
    request,
    dependencies,
    found,
    savedShape,
    baseCandidate,
    lockedVisitIds,
    eligibleDestinations,
    allCatalogDestinations,
    catalogById,
    placeNames,
    externalPlaceCoords,
    clarificationData,
    parsedSavedJourney,
    currentJourney,
    isBeforeDeparture,
    journeyState,
    timeReference,
  } = prepared;

  const liveTripStatus = effectiveTripStatus(
    found.startDate.toISOString().slice(0, 10),
    found.durationDays,
    vietnamDateOf(timeReference),
    savedShape.manuallyCompletedAt ?? null,
  ).status;

  const preLocationParsed = !isTripFrameEditRequest(request.message)
    ? parseLocationDependentRequest({
        message: request.message,
        mode: "ADVISED",
        topic: "GENERAL",
      })
    : { needsCurrentLocation: false, intentMode: "TRAFFIC_RECOVER" as const };

  const freshLocation =
    request.location && isInTripLocationFresh(request.location, timeReference.getTime())
      ? request.location
      : undefined;
  const expiredClock =
    request.location && !freshLocation
      ? formatLocationSharedClockVi(request.location.capturedAt)
      : "";
  const needsLocationPrompt =
    request.location && !freshLocation
      ? expiredClock
        ? `Vị trí bạn chia sẻ lúc ${expiredClock} đã quá 15 phút. Bạn hãy chia sẻ lại GPS một lần hoặc chọn vị trí thủ công trên bản đồ.`
        : "Vị trí bạn chia sẻ đã quá 15 phút. Bạn hãy chia sẻ lại GPS một lần hoặc chọn vị trí thủ công trên bản đồ."
      : "Yêu cầu này cần biết vị trí bạn đang đứng để tính chính xác quãng đường và thời gian tới các điểm còn lại. Bạn hãy chia sẻ GPS một lần hoặc chọn vị trí thủ công trên bản đồ.";

  if (preLocationParsed.needsCurrentLocation && liveTripStatus === "ONGOING" && !freshLocation) {
    return {
      status: "NEEDS_LOCATION",
      prompt: needsLocationPrompt,
      pendingMessage: request.message,
      aiSummary: needsLocationPrompt,
    };
  }

  const bypassEditPlanRecognition =
    preLocationParsed.needsCurrentLocation &&
    (preLocationParsed.intentMode === "NEXT_VISIT_ETA" ||
      preLocationParsed.intentMode === "NEARBY_SERVICES");

  const recognizedPlan: VerifiedWorkspacePlan = bypassEditPlanRecognition
    ? {
        mode: "ADVISED",
        operations: [],
        adviceFocus: { dayIndex: null, topic: "LOCATION_GUIDANCE" },
        candidateVisitIds: [],
        candidateDestinationIds: [],
        clarificationReason: null,
      }
    : await recognizeWorkspaceEditPlan(
        {
          message: request.message,
          itinerary: baseCandidate.days.map((day) => ({
            dayIndex: day.dayIndex,
            visits: day.visits.map((visit) => ({
              visitId: visit.visitId,
              destinationName: placeNames.get(visit.destinationId) ?? "Điểm đến không còn khả dụng",
              startTime: formatStartTime(visit.startMinute),
              durationMinutes: visit.plannedDurationMinutes,
            })),
          })),
          eligibleDestinations: eligibleDestinations.map((destination) => ({
            id: destination.id,
            name: destination.name,
          })),
          ...(request.history && request.history.length > 0 ? { history: request.history } : {}),
          journeyState,
        },
        { llm: dependencies.llm },
      );

  const safeGetRoute: TripEditRouteProvider = async (input) => {
    try {
      return await dependencies.getRoute(input);
    } catch {
      return { kind: "unavailable" };
    }
  };

  const resolvedPlan = resolveWorkspacePlan(recognizedPlan, request.resolution, clarificationData);
  const hydratedPlan = applySuggestedDurationsToPlan(resolvedPlan, allCatalogDestinations);

  // Defense-in-depth: exclude any destination marked unavailable in loaded trip snapshot
  const hiddenTripDestIds = new Set<string>();
  for (const day of found.days) {
    for (const visit of day.visits) {
      if (visit.destination && (visit.destination.visibility !== "VISIBLE" || visit.destination.deletedAt != null)) {
        hiddenTripDestIds.add(visit.destination.id);
      }
    }
  }
  const publicEligibleDestinations = eligibleDestinations.filter((d) => !hiddenTripDestIds.has(d.id));
  const publicCatalogDestinations = allCatalogDestinations.filter((d) => !hiddenTripDestIds.has(d.id));
  const publicCatalogById = new Map(publicCatalogDestinations.map((d) => [d.id, d]));

  const unavailableStops = collectUnavailableDraftStops(baseCandidate, publicCatalogById, found);
  const locationParsed = !isTripFrameEditRequest(request.message)
    ? parseLocationDependentRequest({
        message: request.message,
        mode: hydratedPlan.mode,
        topic: hydratedPlan.adviceFocus?.topic ?? "GENERAL",
      })
    : { needsCurrentLocation: false, intentMode: "TRAFFIC_RECOVER" as const };
  const locationSignal = locationParsed.needsCurrentLocation;

  const interleavedParsed = !locationSignal && !isTripFrameEditRequest(request.message)
    ? parseInterleavedQaRequest({
        message: request.message,
        mode: hydratedPlan.mode,
        focusDayIndex: hydratedPlan.adviceFocus?.dayIndex ?? null,
        topic: hydratedPlan.adviceFocus?.topic ?? "GENERAL",
        baseCandidate,
        catalogDestinations: publicCatalogDestinations,
        placeNames,
      })
    : { kind: "NOT_APPLICABLE" as const };
  const interleavedSignal = interleavedParsed.kind !== "NOT_APPLICABLE";

  const recommendSignal =
    !locationSignal &&
    !interleavedSignal &&
    !isTripFrameEditRequest(request.message) &&
    parseDestinationRecommendRequest({
      message: request.message,
      mode: hydratedPlan.mode,
      focusDayIndex: hydratedPlan.adviceFocus?.dayIndex ?? null,
      topic: hydratedPlan.adviceFocus?.topic ?? "GENERAL",
      hasUnavailableStops: unavailableStops.length > 0,
    }).isRecommendScenario;

  const restFallbackSignal =
    !locationSignal &&
    !interleavedSignal &&
    !isTripFrameEditRequest(request.message) &&
    hydratedPlan.mode === "UNSUPPORTED" &&
    parseRestBufferRequest(request.message, null, "GENERAL").isRestScenario;

  const conversationalFollowupSignal =
    !locationSignal &&
    !interleavedSignal &&
    !isTripFrameEditRequest(request.message) &&
    Boolean(request.history && request.history.length > 0) &&
    hydratedPlan.mode === "NEEDS_CLARIFICATION" &&
    hydratedPlan.clarificationReason === "OUT_OF_SCOPE" &&
    hydratedPlan.candidateVisitIds.length === 0 &&
    hydratedPlan.candidateDestinationIds.length === 0;

  if (locationSignal && liveTripStatus === "ONGOING" && !freshLocation) {
    return {
      status: "NEEDS_LOCATION",
      prompt: needsLocationPrompt,
      pendingMessage: request.message,
      aiSummary: needsLocationPrompt,
    };
  }

  if (
    hydratedPlan.mode === "ADVISED" ||
    locationSignal ||
    interleavedSignal ||
    recommendSignal ||
    restFallbackSignal ||
    conversationalFollowupSignal ||
    (hydratedPlan.mode === "UNSUPPORTED" && isTripFrameEditRequest(request.message)) ||
    (hydratedPlan.mode === "NEEDS_CLARIFICATION" &&
      hydratedPlan.clarificationReason === "OUT_OF_SCOPE" &&
      isTripFrameEditRequest(request.message))
  ) {
    const isFrameImmutable =
      hydratedPlan.adviceFocus?.topic === "FRAME_IMMUTABLE" ||
      (hydratedPlan.mode === "UNSUPPORTED" &&
        !restFallbackSignal &&
        !recommendSignal &&
        !interleavedSignal &&
        !locationSignal &&
        !conversationalFollowupSignal) ||
      isTripFrameEditRequest(request.message);
    const runPreview = (cand: EditCandidate) =>
      previewEdit(
        tripId,
        userId,
        request.baseRevision,
        cand,
        { database: dependencies.database, getRoute: safeGetRoute },
        timeReference,
      );
    let validationPreview: PreviewEditResult;
    try {
      validationPreview = await runPreview(baseCandidate);
    } catch (error) {
      if (error instanceof AppError && error.code === "DESTINATION_UNAVAILABLE" && unavailableStops.length > 0) {
        validationPreview = buildUnavailableBaselinePreview(
          request.baseRevision,
          baseCandidate,
          unavailableStops,
          timeReference,
        );
      } else {
        throw error;
      }
    }
    if (isFrameImmutable) {
      return {
        status: "ADVISED",
        intent: planToPrimaryEditIntent(hydratedPlan),
        advice: IMMUTABLE_FRAME_ADVICE,
        validation: validationPreview.validation,
        aiSummary: IMMUTABLE_FRAME_ADVICE,
        ...(validationPreview.saveEligibility ? { saveEligibility: validationPreview.saveEligibility } : {}),
      };
    }

    const placeDetailsById = buildAdvisoryPlaceDetails(found, publicCatalogDestinations, timeReference);
    if (locationSignal) {
      const locationOutcome = await runOngoingLocationScenario({
        message: request.message,
        mode: "ADVISED",
        tripStatus: liveTripStatus,
        location: freshLocation,
        locationReused: request.locationReused,
        baseCandidate,
        savedShape,
        placeNames,
        placeDetailsById,
        externalPlaceCoords,
        eligibleDestinations: publicEligibleDestinations,
        allCatalogDestinations: publicCatalogDestinations,
        lockedVisitIds,
        baselinePreview: validationPreview,
        runPreview,
        getRoute: safeGetRoute,
        places: dependencies.places,
        createVisitId: dependencies.createVisitId ?? randomUUID,
        database: dependencies.database,
        llm: dependencies.llm,
        forecast: dependencies.forecast,
        focusDayIndex: hydratedPlan.adviceFocus?.dayIndex ?? null,
        topic: "LOCATION_GUIDANCE",
        timeReference,
      });
      if (locationOutcome.kind === "NEEDS_LOCATION") {
        return {
          status: "NEEDS_LOCATION",
          prompt: locationOutcome.prompt,
          pendingMessage: locationOutcome.pendingMessage,
          aiSummary: locationOutcome.prompt,
        };
      }
      if (locationOutcome.kind === "ADVISED") {
        return {
          status: "ADVISED",
          intent: planToPrimaryEditIntent(hydratedPlan),
          advice: locationOutcome.advice,
          validation: validationPreview.validation,
          aiSummary: locationOutcome.advice,
          ...(validationPreview.saveEligibility ? { saveEligibility: validationPreview.saveEligibility } : {}),
          ...(locationOutcome.suggestions.length > 0 ? { suggestions: locationOutcome.suggestions } : {}),
        };
      }
    }
    const effectiveTopic = interleavedSignal
      ? interleavedParsed.kind
      : recommendSignal
        ? unavailableStops.length > 0
          ? "HIDDEN_UNAVAILABLE"
          : "RECOMMEND_DESTINATION"
        : restFallbackSignal
          ? "REST_BUFFER"
          : hydratedPlan.adviceFocus?.topic ?? "GENERAL";

    if (interleavedSignal) {
      const qaResult = await runInterleavedQaScenario({
        message: request.message,
        mode: "ADVISED",
        tripStatus: liveTripStatus,
        history: request.history ?? [],
        baseCandidate,
        savedShape,
        placeNames,
        placeDetailsById,
        eligibleDestinations: publicEligibleDestinations,
        allCatalogDestinations: publicCatalogDestinations,
        lockedVisitIds,
        baselinePreview: validationPreview,
        runPreview,
        database: dependencies.database,
        llm: dependencies.llm,
        forecast: dependencies.forecast,
        qaLookup: dependencies.qaLookup,
        focusDayIndex: hydratedPlan.adviceFocus?.dayIndex ?? null,
        topic: effectiveTopic,
        timeReference,
      });
      if (qaResult.kind === "ADVISED") {
        return {
          status: "ADVISED",
          intent: planToPrimaryEditIntent(hydratedPlan),
          advice: qaResult.advice,
          validation: validationPreview.validation,
          aiSummary: qaResult.advice,
          ...(validationPreview.saveEligibility ? { saveEligibility: validationPreview.saveEligibility } : {}),
          ...(qaResult.suggestions.length > 0 ? { suggestions: qaResult.suggestions } : {}),
          ...(qaResult.knowledgeParts ? { knowledgeParts: qaResult.knowledgeParts } : {}),
          ...(qaResult.citations ? { citations: qaResult.citations } : {}),
        };
      }
    }

    if (recommendSignal || (unavailableStops.length > 0 && effectiveTopic !== "REST_BUFFER" && effectiveTopic !== "COMPOUND_EVALUATE_FIX")) {
      const recommendResult = await runDestinationRecommendationScenario({
        message: request.message,
        mode: recommendSignal ? "ADVISED" : hydratedPlan.mode,
        baseCandidate,
        savedShape,
        placeNames,
        placeDetailsById,
        eligibleDestinations: publicEligibleDestinations,
        allCatalogDestinations: publicCatalogDestinations,
        unavailableStops,
        candidateVisitIds: hydratedPlan.candidateVisitIds,
        lockedVisitIds,
        baselinePreview: validationPreview,
        runPreview,
        createVisitId: dependencies.createVisitId ?? randomUUID,
        database: dependencies.database,
        llm: dependencies.llm,
        forecast: dependencies.forecast,
        focusDayIndex: hydratedPlan.adviceFocus?.dayIndex ?? null,
        topic: effectiveTopic,
        timeReference,
      });
      if (recommendResult.kind === "ADVISED") {
        return {
          status: "ADVISED",
          intent: planToPrimaryEditIntent(hydratedPlan),
          advice: recommendResult.advice,
          validation: validationPreview.validation,
          aiSummary: recommendResult.advice,
          ...(validationPreview.saveEligibility ? { saveEligibility: validationPreview.saveEligibility } : {}),
          ...(recommendResult.suggestions.length > 0 ? { suggestions: recommendResult.suggestions } : {}),
        };
      }
    }

    const restResult = await runRestAndCompoundScenario({
      message: request.message,
      baseCandidate,
      savedShape,
      placeNames,
      placeDetailsById,
      catalogDestinations: publicCatalogDestinations,
      lockedVisitIds,
      baselinePreview: validationPreview,
      runPreview,
      database: dependencies.database,
      llm: dependencies.llm,
      forecast: dependencies.forecast,
      focusDayIndex: hydratedPlan.adviceFocus?.dayIndex ?? null,
      topic: effectiveTopic,
      timeReference,
    });
    if (restResult.kind === "APPLY_DIRECT") {
      const card = restResult.suggestion;
      return {
        status: "PROPOSED",
        candidate: card.candidate,
        intent: planToPrimaryEditIntent(hydratedPlan, card.diff),
        diff: card.diff,
        validation: card.validation,
        aiSummary: restResult.analysisSummary,
        changedVisitIds: card.changedVisitIds,
        ...(card.legs ? { legs: card.legs } : {}),
        ...(card.saveEligibility ? { saveEligibility: card.saveEligibility } : {}),
        ...(card.uncheckedItems ? { uncheckedItems: card.uncheckedItems } : {}),
        ...(card.journeySummary ? { journeySummary: card.journeySummary } : {}),
      };
    }
    if (restResult.kind === "ADVISED") {
      return {
        status: "ADVISED",
        intent: planToPrimaryEditIntent(hydratedPlan),
        advice: restResult.advice,
        validation: validationPreview.validation,
        aiSummary: restResult.advice,
        ...(validationPreview.saveEligibility ? { saveEligibility: validationPreview.saveEligibility } : {}),
        ...(restResult.suggestions.length > 0 ? { suggestions: restResult.suggestions } : {}),
      };
    }

    const twoStep = await buildTwoStepGroundedAdvisory({
      message: request.message,
      history: request.history,
      tripStatus: liveTripStatus,
      baseCandidate,
      savedShape,
      placeNames,
      placeDetailsById,
      catalogDestinations: publicCatalogDestinations,
      lockedVisitIds,
      validationPreview,
      runPreview,
      database: dependencies.database,
      llm: dependencies.llm,
      forecast: dependencies.forecast,
      focusDayIndex: hydratedPlan.adviceFocus?.dayIndex ?? null,
      topic: effectiveTopic,
      timeReference,
    });
    return {
      status: "ADVISED",
      intent: planToPrimaryEditIntent(hydratedPlan),
      advice: twoStep.advice,
      validation: validationPreview.validation,
      aiSummary: twoStep.advice,
      ...(validationPreview.saveEligibility ? { saveEligibility: validationPreview.saveEligibility } : {}),
      ...(twoStep.suggestions.length > 0 ? { suggestions: twoStep.suggestions } : {}),
    };
  }

  if (hydratedPlan.mode === "CHANGE_ORIGIN_CLOCKS") {
    if (!currentJourney || !currentJourney.origin) {
      const validationPreview = await previewEdit(
        tripId,
        userId,
        request.baseRevision,
        baseCandidate,
        { database: dependencies.database, getRoute: safeGetRoute },
        timeReference,
      );
      const advice =
        "Chuyến đi hiện chưa có điểm xuất phát (Trip origin). Hãy nhấn '+ Bổ sung nơi xuất phát' trong khung Hành trình xuất phát & trở về để chọn tọa độ trên bản đồ trước khi đặt giờ đi hoặc hạn về.";
      return {
        status: "ADVISED",
        intent: planToPrimaryEditIntent(hydratedPlan),
        advice,
        validation: validationPreview.validation,
        aiSummary: advice,
        ...(validationPreview.saveEligibility ? { saveEligibility: validationPreview.saveEligibility } : {}),
      };
    }

    if (!isBeforeDeparture) {
      const savedBaselineCandidate: EditCandidate = {
        ...baseCandidate,
        journey: parsedSavedJourney.success ? parsedSavedJourney.data.journey : undefined,
      };
      const validationPreview = await previewEdit(
        tripId,
        userId,
        request.baseRevision,
        savedBaselineCandidate,
        { database: dependencies.database, getRoute: safeGetRoute },
        timeReference,
      );
      const advice =
        "Chuyến đi đã qua mốc giờ khởi hành nên điểm xuất phát và giờ đi/về đã được cố định, không thể chỉnh sửa trên bản nháp.";
      return {
        status: "ADVISED",
        intent: planToPrimaryEditIntent(hydratedPlan),
        advice,
        validation: validationPreview.validation,
        aiSummary: advice,
        ...(validationPreview.saveEligibility ? { saveEligibility: validationPreview.saveEligibility } : {}),
      };
    }

    const clocks = hydratedPlan.originClocks!;
    const updatedJourney: TripJourney = {
      ...currentJourney,
      departureMinute: clocks.departureMinute ?? currentJourney.departureMinute,
      returnDepartureMinute: clocks.returnDepartureMinute ?? currentJourney.returnDepartureMinute,
    };
    let nextCandidate: EditCandidate = { ...baseCandidate, journey: updatedJourney };
    let validationPreview = await previewEdit(
      tripId,
      userId,
      request.baseRevision,
      nextCandidate,
      { database: dependencies.database, getRoute: safeGetRoute },
      timeReference,
    );
    if (clocks.rescheduleDayOne && lockedVisitIds.size === 0 && validationPreview.journeySummary) {
      const rescheduled = rescheduleDraftFromOrigin(
        nextCandidate,
        validationPreview.journeySummary,
        validationPreview.legs ?? [],
      );
      if (rescheduled.candidate !== nextCandidate) {
        nextCandidate = rescheduled.candidate;
        validationPreview = await previewEdit(
          tripId,
          userId,
          request.baseRevision,
          nextCandidate,
          { database: dependencies.database, getRoute: safeGetRoute },
          timeReference,
        );
      }
    }
    const diff = diffEditCandidate(baseCandidate, nextCandidate);
    const clockParts: string[] = [];
    if (clocks.departureMinute !== null) {
      clockParts.push(`giờ khởi hành ${minuteClockLabel(clocks.departureMinute)}`);
    }
    if (clocks.returnDepartureMinute !== null) {
      clockParts.push(`giờ bắt đầu về ${minuteClockLabel(clocks.returnDepartureMinute)}`);
    }
    const aiSummary = `AI đã cập nhật ${clockParts.join(", ")} cho lộ trình xuất phát trên bản nháp.`;
    return {
      status: "PROPOSED",
      candidate: nextCandidate,
      intent: planToPrimaryEditIntent(hydratedPlan, diff),
      diff,
      validation: validationPreview.validation,
      aiSummary,
      changedVisitIds: {
        added: [],
        updated: diff.updated.map((u) => u.visitId),
        shifted: [],
        removedCount: 0,
      },
      ...(validationPreview.legs ? { legs: validationPreview.legs } : {}),
      ...(validationPreview.saveEligibility ? { saveEligibility: validationPreview.saveEligibility } : {}),
      ...(validationPreview.uncheckedItems ? { uncheckedItems: validationPreview.uncheckedItems } : {}),
      ...(validationPreview.journeySummary ? { journeySummary: validationPreview.journeySummary } : {}),
    };
  }

  if (hydratedPlan.mode !== "APPLY_BATCH") {
    const reason =
      hydratedPlan.clarificationReason ??
      (hydratedPlan.mode === "UNSUPPORTED" ? "OUT_OF_SCOPE" : "MISSING_TARGET");
    const clarificationObj = createEditClarification(
      reason,
      planToPrimaryEditIntent(hydratedPlan),
      clarificationData,
      {
        candidateVisitIds: hydratedPlan.candidateVisitIds,
        candidateDestinationIds: hydratedPlan.candidateDestinationIds,
        maxChoices: MAX_AI_CHOICES,
      },
    );
    return {
      status: "NEEDS_CLARIFICATION",
      intent: { ...planToPrimaryEditIntent(hydratedPlan), needsClarification: true, clarificationReason: reason },
      reason,
      clarification: clarificationObj,
      aiSummary: clarificationObj.prompt,
    };
  }

  const makeVisitId = dependencies.createVisitId ?? randomUUID;
  const applied = applyWorkspaceOperations({
    original: baseCandidate,
    plan: hydratedPlan,
    destinations: allCatalogDestinations,
    lockedVisitIds,
    createVisitId: makeVisitId,
  });

  if (applied.kind === "CLARIFY") {
    const clarificationObj = createEditClarification(
      applied.reason,
      applied.intent,
      clarificationData,
      {
        candidateVisitIds: hydratedPlan.candidateVisitIds,
        candidateDestinationIds: hydratedPlan.candidateDestinationIds,
        maxChoices: MAX_AI_CHOICES,
      },
    );
    return {
      status: "NEEDS_CLARIFICATION",
      intent: { ...applied.intent, needsClarification: true, clarificationReason: applied.reason },
      reason: applied.reason,
      clarification: clarificationObj,
      aiSummary: clarificationObj.prompt,
    };
  }

  const validationPreview = await previewEdit(
    tripId,
    userId,
    request.baseRevision,
    applied.candidate,
    {
      database: dependencies.database,
      getRoute: safeGetRoute,
    },
    timeReference,
  );

  const addedPlaceDetails = buildAddedPlaceDetails(applied.diff, catalogById);

  return {
    status: "PROPOSED",
    candidate: applied.candidate,
    intent: applied.intent,
    diff: applied.diff,
    validation: validationPreview.validation,
    aiSummary: applied.aiSummary,
    changedVisitIds: applied.changedVisitIds,
    ...(validationPreview.legs ? { legs: validationPreview.legs } : {}),
    ...(validationPreview.saveEligibility ? { saveEligibility: validationPreview.saveEligibility } : {}),
    ...(validationPreview.uncheckedItems ? { uncheckedItems: validationPreview.uncheckedItems } : {}),
    ...(validationPreview.journeySummary ? { journeySummary: validationPreview.journeySummary } : {}),
    ...(addedPlaceDetails ? { addedPlaceDetails } : {}),
  };
}
