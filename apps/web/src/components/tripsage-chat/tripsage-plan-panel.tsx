"use client";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Calendar, Columns2, Map, Maximize2, PanelRightClose, PanelRightOpen, X } from "lucide-react";

import { travelerButtonClassName } from "@/components/traveler-ui/traveler-button";
import { TravelerDayTabs, type TravelerDayTabItem } from "@/components/traveler-ui/traveler-day-tabs";
import {
  buildDayTimelineTravelLeg,
  DayTimeline,
  resolveDayRouteLabel,
  resolveLegGapBreakdown,
  type DayTimelineDay,
  type DayTimelineNearbyItem,
  type DayTimelineStop,
} from "@/components/trip-timeline/day-timeline";
import { buildDayEveningPlan } from "@/components/trip-timeline/evening-plan";
import { resolveOvernightCheckinPresentation, resolvePreviousOvernightArea } from "@/lib/overnight-anchor";
import { dayLunchMinutes, scenicBufferMinutes } from "@/modules/trip-planner/planner-engine";
import { ItineraryMap } from "@/components/trip-planner/itinerary-map";
import { OptimizationTracePanel } from "@/components/trip-planner/optimization-trace-panel";
import {
  dayDepartureMinute,
  travelOnlyReturnStartMinute,
  ItineraryDayDepartureCard,
  ItineraryOriginDepartureCard,
  ItineraryOriginReturnCard,
  ItineraryValidationPanel,
  isDestinationOutsideHaGiangCity,
  shouldShowHaGiangArrivalPrep,
} from "@/components/trip-planner/planner-presentation";
import { PlacePreviewModal } from "@/components/place-preview/place-preview-modal";
import { buildDataTripTitle, formatTravelerOriginLabel } from "@/lib/traveler-trip-title";
import { canPreviewPlace, type PlacePreviewTarget } from "@/lib/place-preview-url";
import { resolveDay1ArrivalGuard } from "@/lib/clock-format";
import { cleanPlaceDisplayName, cleanTravelerDisplay } from "@/lib/traveler-display-clean";
import type { PlannerResult } from "@/modules/trip-planner/planner-contract";
import type { PinnedItem } from "@/modules/trip-save/trip-pin-contract";
import type { SaveState } from "@/modules/trip-save/trip-save-state";
import {
  accessLegOutboundDistanceKm,
  buildAccessDirectionSchedule,
  collectAccessLegWarnings,
  type AccessLegPart,
  type TransportOptionSelection,
} from "@/modules/tripsage-chat/tripsage-access-leg";
import {
  formatTravelSplitLabel,
  itineraryDistanceKm,
  resolveWholeTripDates,
  type TripsageTripInfo,
} from "@/modules/tripsage-chat/tripsage-chat-context";
import type { CostPart } from "@/modules/tripsage-chat/tripsage-cost";
import {
  dedupeTimelineSuggestions,
  isEligibleLodgingSuggestion,
  resolveDayLunchBreak,
  type ChosenLodgingMap,
  type TimelinePart,
  type TimelineSuggestion,
} from "@/modules/tripsage-chat/tripsage-timeline";
import { isProposalOutdated, STALE_ITINERARY_MESSAGE } from "./tripsage-conversation-state";
import { TripsageAccessLegCard } from "./tripsage-access-leg-card";
import { TripsageCostCard } from "./tripsage-cost-card";
import type { PinControl } from "./tripsage-pin-button";
import type { ChatSaveView } from "@/modules/tripsage-chat/tripsage-chat-save";
import { resolveSaveStatusNotice, TripsageSaveSection } from "./tripsage-save-section";

export type PlanPanelSubTab = "itinerary" | "map" | "cost" | "checks";
export type PlanPanelMode = "collapsed" | "split" | "expanded";
export const PLAN_PANEL_MODE_STORAGE_KEY = "kltn:assistant:plan-panel-mode";

export function readPlanPanelMode(storage?: Pick<Storage, "getItem"> | null): PlanPanelMode {
  try {
    const target = storage ?? (typeof window !== "undefined" ? window.localStorage : null);
    const value = target?.getItem(PLAN_PANEL_MODE_STORAGE_KEY);
    return value === "collapsed" || value === "split" || value === "expanded" ? value : "split";
  } catch {
    return "split";
  }
}

export function writePlanPanelMode(
  storage: Pick<Storage, "setItem"> | null | undefined,
  mode: PlanPanelMode,
): void {
  try {
    const target = storage ?? (typeof window !== "undefined" ? window.localStorage : null);
    target?.setItem(PLAN_PANEL_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota or private-mode security errors.
  }
}

export function resolvePanelModeAfterCardOpen(currentMode: PlanPanelMode): PlanPanelMode {
  return currentMode === "collapsed" ? "split" : currentMode;
}

export interface TripsagePlanPanelProps {
  proposal: PlannerResult;
  timeline?: TimelinePart | null;
  suggestions: readonly TimelineSuggestion[];
  cost?: CostPart | null;
  accessLeg?: AccessLegPart | null;
  travel?: { homeCity: string; hubName: string } | null;
  tripInfo?: TripsageTripInfo | null;
  chosenLodgings: ChosenLodgingMap;
  pinnedItems: readonly PinnedItem[];
  pins?: PinControl;
  busy?: boolean;
  noticePresent?: boolean;
  /** Bug 7: true when trip requirements changed after this proposal was built. */
  isOutdated?: boolean;
  /** Point 6: server-verified Trip id when this exact proposal was already saved. */
  savedTripId?: string | null;
  drawerOpen: boolean;
  panelMode?: PlanPanelMode;
  onPanelModeChange?: (mode: PlanPanelMode) => void;
  initialDayKey?: string;
  onCloseDrawer: () => void;
  onToggleChosenLodging: (nightIndex: number, placeId: string) => void;
  onSelectTransportOption?: (selection: TransportOptionSelection) => void;
  onRequestMeals: (day: number) => void;
  onAskAccess: () => void;
  onSelectSavingsOption: (prompt: string) => void;
  onSaved: (tripId: string) => void;
  onSaveStateChange: (state: SaveState) => void;
}

function shiftIsoDate(iso: string | null | undefined, deltaDays: number): string | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + deltaDays);
  return date.toISOString().slice(0, 10);
}

const shortDayMonth = (iso: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : "");

function previewTargetForStop(stop: PlannerResult["days"][number]["stops"][number]): PlacePreviewTarget | null {
  const cleanName = cleanPlaceDisplayName(stop.destination.name) || stop.destination.name;
  if (stop.destination.id.startsWith("ext:")) {
    const target: PlacePreviewTarget = {
      kind: "GOOGLE_PLACE",
      name: cleanName,
      placeId: stop.destination.id.slice(4),
    };
    return canPreviewPlace(target) ? target : null;
  }
  const target: PlacePreviewTarget = {
    kind: "CATALOG",
    name: cleanName,
    latitude: stop.destination.latitude,
    longitude: stop.destination.longitude,
    address: stop.destination.address ?? null,
    description: cleanTravelerDisplay(stop.destination.description) || null,
    verifiedGoogleMapsUrl: stop.destination.googleMapsUrl ?? null,
  };
  return canPreviewPlace(target) ? target : null;
}

function displaySuggestionDistanceKm(place?: TimelineSuggestion["place"] | null): number | null {
  if (!place || typeof place.distanceKm !== "number") return null;
  const isApproxCentroid =
    place.coordinatesExact === false ||
    (place.coordinatesExact === undefined && Boolean(place.placeId?.startsWith("crawled:")));
  if (isApproxCentroid && place.distanceKm < 0.1) return null;
  return place.distanceKm;
}

function previewTargetForSuggestion(suggestion: TimelineSuggestion): PlacePreviewTarget | null {
  const place = suggestion.place;
  const placeId = place?.placeId;
  if (!placeId) return null;
  const rawName = place?.name || suggestion.title;
  const target: PlacePreviewTarget = {
    kind: "GOOGLE_PLACE",
    name: cleanPlaceDisplayName(rawName) || rawName,
    placeId,
    ...(typeof place.latitude === "number" ? { latitude: place.latitude } : {}),
    ...(typeof place.longitude === "number" ? { longitude: place.longitude } : {}),
    ...(place.address ? { address: place.address } : {}),
    ...(place.googleMapsUrl ? { verifiedGoogleMapsUrl: place.googleMapsUrl } : {}),
    ...(typeof place.coordinatesExact === "boolean" ? { coordinatesExact: place.coordinatesExact } : {}),
  };
  return canPreviewPlace(target) ? target : null;
}

/**
 * Sticky desktop plan panel (>= 1200px), 560px tablet drawer (768–1199px), and mobile sheet (< 768px).
 * Memoized by current proposal so subsequent non-plan chat messages never remount the timeline or map (slim BR-3).
 */
export const TripsagePlanPanel = memo(function TripsagePlanPanel({
  proposal,
  timeline,
  suggestions,
  cost,
  accessLeg,
  travel,
  tripInfo,
  chosenLodgings,
  pinnedItems,
  pins,
  busy = false,
  noticePresent = false,
  isOutdated = false,
  savedTripId = null,
  drawerOpen,
  panelMode = "split",
  onPanelModeChange,
  initialDayKey,
  onCloseDrawer,
  onToggleChosenLodging,
  onSelectTransportOption,
  onRequestMeals,
  onAskAccess,
  onSelectSavingsOption,
  onSaved,
  onSaveStateChange,
}: TripsagePlanPanelProps) {
  const [subTab, setSubTab] = useState<PlanPanelSubTab>("itinerary");
  const [selectedDayKey, setSelectedDayKey] = useState<string>(() => initialDayKey ?? `day-${proposal.days[0]?.day ?? 1}`);
  const [selectedDestinationId, setSelectedDestinationId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ target: PlacePreviewTarget; trigger: HTMLElement | null } | null>(null);
  const [saveView, setSaveView] = useState<ChatSaveView | null>(null);
  // Point 5 / A2: only mount the side-by-side map in `.tripsage-panel-map-col` when panel width >= 760px
  // Ignore widths < 120px (e.g. collapsed 56px strip) so collapsing & reopening never churns the map mount.
  const [isWidePanel, setIsWidePanel] = useState(true);
  const panelRef = useRef<HTMLElement | null>(null);
  const touchStartYRef = useRef<number | null>(null);
  const pushedHistoryRef = useRef(false);
  const savedScrollTopRef = useRef<number | null>(null);

  useEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const syncWidth = () => {
      if (el.clientWidth >= 120) setIsWidePanel(el.clientWidth >= 760);
    };
    syncWidth();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(syncWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (isWidePanel && subTab === "map") {
      setSubTab("itinerary");
    }
  }, [isWidePanel, subTab]);

  // Ticket 11 (design §3.9): Android Back closes the mobile sheet instead of leaving the page,
  // and restores the chat transcript scroll position when closed.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const transcript = document.querySelector<HTMLElement>(".assistant-transcript");
    if (drawerOpen) {
      savedScrollTopRef.current = transcript ? transcript.scrollTop : null;
      if (window.innerWidth < 768 && !pushedHistoryRef.current) {
        try {
          window.history.pushState({ tripsagePlanSheet: true }, "");
          pushedHistoryRef.current = true;
        } catch {
          /* ignore history errors in sandboxed frames */
        }
      }
      const onPopState = () => {
        if (pushedHistoryRef.current) {
          pushedHistoryRef.current = false;
          onCloseDrawer();
        }
      };
      window.addEventListener("popstate", onPopState);
      return () => window.removeEventListener("popstate", onPopState);
    }
    if (pushedHistoryRef.current) {
      pushedHistoryRef.current = false;
      try {
        window.history.back();
      } catch {
        /* ignore */
      }
    }
    if (savedScrollTopRef.current !== null && transcript) {
      transcript.scrollTop = savedScrollTopRef.current;
      savedScrollTopRef.current = null;
    }
  }, [drawerOpen, onCloseDrawer]);

  const firstDate = proposal.days[0]?.date ?? proposal.requirement.startDate ?? "";
  const lastDate = proposal.days.at(-1)?.date ?? firstDate;
  const firstStop = proposal.days.flatMap((d) => d.stops)[0];
  const lastStop = proposal.days.flatMap((d) => d.stops).at(-1);
  const totalStops = proposal.days.reduce((sum, d) => sum + d.stops.length, 0);
  const totalKm = itineraryDistanceKm(proposal);
  const travelers = accessLeg?.travelers ?? tripInfo?.travelers ?? cost?.travelers ?? 2;
  const transportText = proposal.requirement.transport === "MOTORCYCLE" ? "Xe máy" : "Ô tô";
  const wholeDates = useMemo(
    () =>
      resolveWholeTripDates({
        tripInfo,
        sightseeingStartDate: firstDate || null,
        sightseeingEndDate: lastDate || firstDate || null,
        durationDays: proposal.days.length,
        accessLeg,
      }),
    [tripInfo, firstDate, lastDate, proposal.days.length, accessLeg],
  );
  const dateSplitLine = useMemo(() => formatTravelSplitLabel(wholeDates), [wholeDates]);

  const panelTitle = useMemo(
    () =>
      buildDataTripTitle({
        homeCity: accessLeg?.homeCity ?? tripInfo?.homeCity ?? null,
        originLabel: proposal.requirement.journey?.origin?.label ?? null,
        hubName: accessLeg?.hubName ?? null,
        firstArea: firstStop?.destination.area ?? null,
        lastArea: lastStop?.destination.area ?? null,
        startDate: wholeDates.tripStartDate || firstDate || "2026-12-01",
        endDate: wholeDates.tripEndDate || lastDate || firstDate || "2026-12-01",
        durationDays: proposal.days.length,
      }),
    [
      accessLeg?.homeCity,
      accessLeg?.hubName,
      tripInfo?.homeCity,
      proposal.requirement.journey?.origin?.label,
      firstStop?.destination.area,
      lastStop?.destination.area,
      wholeDates.tripStartDate,
      wholeDates.tripEndDate,
      firstDate,
      lastDate,
      proposal.days.length,
    ],
  );

  // ADR-66 §1: Unified Day 1..N tabs — outbound access attaches at top of Day 1, return at bottom of Day N (no outside travel-day tabs).
  const dayTabs: TravelerDayTabItem[] = useMemo(
    () =>
      proposal.days.map((day) => ({
        id: `day-${day.day}`,
        label: `Ngày ${day.day}`,
        count: day.stops.length,
        dayNumber: day.day,
        date: day.date ?? null,
        kind: "trip" as const,
      })),
    [proposal.days],
  );

  const effectiveDayKey = dayTabs.some((tab) => tab.id === selectedDayKey)
    ? selectedDayKey
    : `day-${proposal.days[0]?.day ?? 1}`;
  const activeDayNumber = effectiveDayKey.startsWith("day-")
    ? Number(effectiveDayKey.slice(4))
    : (proposal.days[0]?.day ?? 1);
  const activePlannerDay = proposal.days.find((d) => d.day === activeDayNumber) ?? proposal.days[0];

  const bySlot = useMemo(() => {
    const map = new globalThis.Map<string, TimelineSuggestion[]>();
    for (const item of dedupeTimelineSuggestions(suggestions)) {
      map.set(item.slotId, [...(map.get(item.slotId) ?? []), item]);
    }
    return map;
  }, [suggestions]);

  const activeTimelineDay: DayTimelineDay | null = useMemo(() => {
    if (!activePlannerDay) return null;
    const totalDays = proposal.days.length;
    const overnightSlot = `d${activePlannerDay.day}-overnight`;
    const overnightSuggestions = bySlot.get(overnightSlot) ?? [];
    const eveningPlaces: DayTimelineNearbyItem[] = overnightSuggestions
      .filter((s) => s.kind === "EVENING" && s.place)
      .slice(0, 3)
      .map((s) => ({
        key: s.place!.placeId ?? s.title,
        name: s.title,
        distanceKm: displaySuggestionDistanceKm(s.place),
        previewTarget: previewTargetForSuggestion(s),
      }));
    const lodgingChoices = overnightSuggestions
      .filter((s) => isEligibleLodgingSuggestion(s, activePlannerDay.day))
      .slice(0, 3)
      .map((s) => {
        const placeId = s.place!.placeId!;
        const isChosen = chosenLodgings[activePlannerDay.day]?.placeId === placeId;
        return {
          key: placeId,
          name: s.place?.name || s.title,
          distanceKm: displaySuggestionDistanceKm(s.place),
          chosen: isChosen,
          onChoose: () => onToggleChosenLodging(activePlannerDay.day, placeId),
          previewTarget: previewTargetForSuggestion(s),
        };
      });
    const chosen = chosenLodgings[activePlannerDay.day];
    const lastDayStop = activePlannerDay.stops.at(-1);

    const lunchSlot = `d${activePlannerDay.day}-lunch`;
    const lunchMeals = (bySlot.get(lunchSlot) ?? []).filter((s) => s.kind === "MEAL");
    const activeTimelinePartDay = timeline?.days.find((d) => d.day === activePlannerDay.day) ?? null;
    const resolvedLunch = resolveDayLunchBreak({
      stops: activePlannerDay.stops.map((s) => ({
        destinationId: s.destination.id,
        arrivalMinute: s.arrivalMinute,
        departureMinute: s.departureMinute,
      })),
      timelineDay: activeTimelinePartDay,
      lunchMinutes: dayLunchMinutes(proposal.requirement, activePlannerDay.day - 1),
      journeyPlan: proposal.journeyPlan,
    });

    const stops: DayTimelineStop[] = activePlannerDay.stops.map((stop, idx) => {
      const visitSlot = `d${activePlannerDay.day}-visit-${idx + 1}`;
      const visitSuggestions = bySlot.get(visitSlot) ?? [];
      const nearbyAfter: DayTimelineNearbyItem[] = visitSuggestions
        .filter((s) => s.kind === "ACTIVITY" && s.place)
        .map((s) => ({
          key: s.place!.placeId ?? s.title,
          name: s.title,
          distanceKm: displaySuggestionDistanceKm(s.place),
          previewTarget: previewTargetForSuggestion(s),
        }));
      const preferenceBadges = visitSuggestions
        .filter((s) => s.kind === "TIP" && /săn mây/iu.test(s.title))
        .map((s) => s.title);

      const showLunchAfter = resolvedLunch !== null && idx === resolvedLunch.afterStopIndex;
      const prevStop = idx > 0 ? activePlannerDay.stops[idx - 1] : null;
      const transferLeg =
        idx > 0 || (activePlannerDay.day > 1 && stop.inbound != null)
          ? (proposal.journeyPlan?.legs ?? []).find(
              (leg) =>
                leg.day === activePlannerDay.day &&
                leg.kind === "TRANSFER" &&
                leg.to.kind === "ATTRACTION" &&
                leg.to.destinationId === stop.destination.id &&
                (!prevStop || leg.from.kind !== "ATTRACTION" || leg.from.destinationId === prevStop.destination.id),
            ) ?? null
          : null;
      const legRoute = transferLeg?.route ?? stop.inbound ?? null;
      const lunchBefore = resolvedLunch !== null && idx === resolvedLunch.afterStopIndex + 1 ? resolvedLunch : null;
      const legDepartMinute = lunchBefore
        ? lunchBefore.toMinute
        : prevStop?.departureMinute ?? transferLeg?.startMinute ?? null;
      const gapBreakdown =
        proposal.journeyPlan && legRoute?.status === "VERIFIED"
          ? legDepartMinute !== null && stop.arrivalMinute !== null
            ? resolveLegGapBreakdown({
                transport: proposal.requirement.transport,
                pace: proposal.requirement.pace,
                durationSeconds: legRoute.durationSeconds,
                restMinutes: transferLeg?.restMinutes ?? 0,
                departMinute: legDepartMinute,
                arrivalMinute: stop.arrivalMinute,
              })
            : { photoMinutes: scenicBufferMinutes(legRoute.durationSeconds, proposal.requirement), waitMinutes: 0 }
          : { photoMinutes: 0, waitMinutes: 0 };
      const travelFromPrevious =
        idx > 0 || (activePlannerDay.day > 1 && stop.inbound != null)
          ? buildDayTimelineTravelLeg({
              transport: proposal.requirement.transport,
              route: legRoute,
              restMinutes: transferLeg?.restMinutes ?? 0,
              photoMinutes: gapBreakdown.photoMinutes,
              waitMinutes: gapBreakdown.waitMinutes,
            })
          : null;

      return {
        id: `${proposal.proposalId}-${activePlannerDay.day}-${stop.destination.id}`,
        destinationId: stop.destination.id,
        order: stop.order,
        name: stop.destination.name,
        area: stop.destination.area,
        category: stop.destination.category,
        startMinute: stop.arrivalMinute,
        durationMinutes: stop.visitDurationMinutes,
        scheduleState: stop.scheduleState,
        image: stop.destination.image ? { url: stop.destination.image.url, alt: stop.destination.image.alt } : null,
        external: stop.destination.id.startsWith("ext:"),
        description: cleanTravelerDisplay(stop.destination.description) || null,
        preferenceBadges: preferenceBadges.length > 0 ? preferenceBadges : undefined,
        previewTarget: previewTargetForStop(stop),
        travelFromPrevious,
        nearbyAfter: nearbyAfter.length > 0 ? nearbyAfter : undefined,
        lunchAfter: showLunchAfter && resolvedLunch
          ? {
              fromMinute: resolvedLunch.fromMinute,
              toMinute: resolvedLunch.toMinute,
              durationMinutes: resolvedLunch.durationMinutes,
              ...(resolvedLunch.note ? { note: resolvedLunch.note } : {}),
              suggestions: lunchMeals.map((m, mIdx) => ({
                key: m.place?.placeId ?? `${lunchSlot}-${mIdx}`,
                name: m.title,
                detail: m.detail,
                distanceKm: displaySuggestionDistanceKm(m.place),
                previewTarget: previewTargetForSuggestion(m),
              })),
              onRequestMeals: lunchMeals.length === 0 ? () => onRequestMeals(activePlannerDay.day) : undefined,
            }
          : null,
      };
    });

    const freeNearby = (bySlot.get(`d${activePlannerDay.day}-free`) ?? [])
      .filter((s) => s.kind === "ACTIVITY" && s.place)
      .map((s) => ({
        key: s.place!.placeId ?? s.title,
        name: s.title,
        distanceKm: displaySuggestionDistanceKm(s.place),
        previewTarget: previewTargetForSuggestion(s),
      }));

    const overnightStay = proposal.journeyPlan?.overnightStays?.find(
      (stay) => stay.day === activePlannerDay.day,
    );
    const checkinPresentation =
      activePlannerDay.day < totalDays
        ? resolveOvernightCheckinPresentation({
            overnightStay,
            lastStop: lastDayStop?.destination
              ? {
                  area: lastDayStop.destination.area,
                  name: lastDayStop.destination.name,
                  address: lastDayStop.destination.address,
                  latitude: lastDayStop.destination.latitude,
                  longitude: lastDayStop.destination.longitude,
                }
              : null,
            transport: proposal.requirement.transport,
          })
        : { area: null, estimatedCheckinTravelMinutes: null, checkinRouteSummary: null };
    const outboundLegEarly = proposal.journeyPlan?.legs.find((leg) => leg.kind === "OUTBOUND");
    const dayHasOutboundOnly =
      activePlannerDay.day === 1 &&
      activePlannerDay.stops.length === 0 &&
      Boolean(proposal.journeyPlan?.legs.some((leg) => leg.day === 1 && leg.kind === "OUTBOUND"));
    const outboundAccessSchedule = accessLeg ? buildAccessDirectionSchedule(accessLeg.outbound, "outbound") : null;
    const accessLegEndMinute = (() => {
      const label = outboundAccessSchedule?.endClockLabel;
      if (!label) return null;
      const m = /^(\d{2}):(\d{2})/.exec(label);
      if (!m) return null;
      return Number(m[1]) * 60 + Number(m[2]) + (outboundAccessSchedule?.endsNextDay ? 1440 : 0);
    })();
    const ownOutboundArrival =
      outboundLegEarly?.endMinute
      ?? (
        proposal.requirement.journey?.departureMinute != null
        && outboundLegEarly?.route.status === "VERIFIED"
        && outboundLegEarly.route.durationSeconds != null
          ? proposal.requirement.journey.departureMinute
            + Math.ceil(outboundLegEarly.route.durationSeconds / 60)
            + (outboundLegEarly.restMinutes ?? 0)
          : null
      );
    const day1ArrivalGuard = resolveDay1ArrivalGuard({
      dayIndex: activePlannerDay.day,
      stopsCount: activePlannerDay.stops.length,
      outboundDepartPriorEvening: Boolean(proposal.requirement.journey?.outboundDepartPriorEvening),
      ownVehicleArrivalMinute: ownOutboundArrival,
      accessLegEndsNextDay: Boolean(outboundAccessSchedule?.endsNextDay),
      accessLegEndMinute,
      hasAccessLeg: Boolean(accessLeg),
      firstSightseeingDay: proposal.days.find((d) => d.stops.length > 0)?.day ?? 2,
      hubLabel: "TP Hà Giang",
    });
    const canonicalOvernightArea = day1ArrivalGuard.hideCheckin
      ? null
      : (overnightStay?.area ?? checkinPresentation.area ?? (dayHasOutboundOnly ? "TP Hà Giang" : null));

    const eveningPlan = day1ArrivalGuard.hideCheckin
      ? null
      : buildDayEveningPlan({
          dayIndex: activePlannerDay.day,
          totalDays,
          overnightAreaOverride: canonicalOvernightArea,
          lastStopArea: lastDayStop?.destination.area,
          lastStopName: lastDayStop?.destination.name,
          lastStopAddress: lastDayStop?.destination.address,
          lastStopLatitude: lastDayStop?.destination.latitude,
          lastStopLongitude: lastDayStop?.destination.longitude,
          chosenLodging: chosen
            ? {
                name: chosen.name,
                previewTarget: { kind: "GOOGLE_PLACE", name: chosen.name, placeId: chosen.placeId },
              }
            : null,
          lodgingSuggestions: lodgingChoices,
          eveningPlaces,
          hideDinner: day1ArrivalGuard.hideDinner,
        });
    const estimatedCheckinTravelMinutes = eveningPlan ? checkinPresentation.estimatedCheckinTravelMinutes : null;
    const checkinRouteSummary = eveningPlan ? checkinPresentation.checkinRouteSummary : null;

    const allStopLegsVerified = stops.every(
      (s) => !s.travelFromPrevious || s.travelFromPrevious.verified,
    );
    const dayPlanLegs = (proposal.journeyPlan?.legs ?? []).filter(
      (leg) => leg.day === activePlannerDay.day,
    );
    const allDayPlanLegsVerified = dayPlanLegs.every((leg) => leg.route.status === "VERIFIED");
    const stopNamesById: Record<string, string> = {};
    for (const d of proposal.days) {
      for (const s of d.stops) {
        stopNamesById[s.destination.id] = s.destination.name;
      }
    }
    const previousPlannerDay =
      activePlannerDay.day > 1
        ? proposal.days.find((d) => d.day === activePlannerDay.day - 1)
        : undefined;
    const previousOvernightArea = resolvePreviousOvernightArea({
      dayIndex: activePlannerDay.day,
      overnightStays: proposal.journeyPlan?.overnightStays,
      previousDays: proposal.days.map((d) => ({
        dayIndex: d.day,
        lastStop: d.stops.at(-1)?.destination
          ? {
              area: d.stops.at(-1)!.destination.area,
              name: d.stops.at(-1)!.destination.name,
              address: d.stops.at(-1)!.destination.address,
              latitude: d.stops.at(-1)!.destination.latitude,
              longitude: d.stops.at(-1)!.destination.longitude,
            }
          : null,
      })),
    });
    const hasAccessLeg = Boolean(accessLeg);
    const cleanOriginLabel = formatTravelerOriginLabel(
      proposal.requirement.journey?.origin?.label,
      hasAccessLeg,
    );
    const previousDayOutboundOnly = Boolean(
      previousPlannerDay
      && previousPlannerDay.stops.length === 0
      && (
        proposal.journeyPlan?.legs.some((l) => l.day === previousPlannerDay.day && l.kind === "OUTBOUND")
        || (previousPlannerDay.day === 1 && Boolean(proposal.requirement.journey?.origin))
      ),
    );
    const routeLabel = resolveDayRouteLabel({
      dayIndex: activePlannerDay.day,
      originLabel: cleanOriginLabel || proposal.requirement.journey?.origin?.label,
      previousOvernightArea,
      previousDayOutboundOnly,
      overnightArea: canonicalOvernightArea ?? eveningPlan?.overnightArea ?? null,
      stops,
      previousDayStops: (previousPlannerDay?.stops ?? []).map((s) => ({
        destinationId: s.destination.id,
        name: s.destination.name,
      })),
      legs: proposal.journeyPlan?.legs,
      stopNamesById,
    });
    const outboundLeg = proposal.journeyPlan?.legs.find((l) => l.kind === "OUTBOUND");
    const returnLeg = proposal.journeyPlan?.legs.find((l) => l.kind === "RETURN");
    const originNode = proposal.requirement.journey?.origin;
    const firstStopName = cleanPlaceDisplayName(stops[0]?.name ?? "") || stops[0]?.name || null;
    const lastStopName = cleanPlaceDisplayName(stops.at(-1)?.name ?? "") || stops.at(-1)?.name || previousOvernightArea || null;
    const returnOnlyStart = travelOnlyReturnStartMinute(proposal.journeyPlan?.legs, activePlannerDay.day, totalDays, activePlannerDay.stops.length);
    const day1IsAccessTransitOnly = hasAccessLeg && (proposal.days[0]?.stops.length ?? 0) === 0;
    const firstSightseeingDay = proposal.days.find((d) => d.stops.length > 0)?.day ?? 1;
    const firstSightseeingDepartMinute = (() => {
      const configured = proposal.requirement.journey?.departureMinute ?? null;
      const firstArrival = activePlannerDay.stops[0]?.arrivalMinute ?? null;
      if (firstArrival === null || outboundLeg?.route.status !== "VERIFIED" || outboundLeg.route.durationSeconds == null) {
        return configured;
      }
      const totalOutbound = Math.ceil(outboundLeg.route.durationSeconds / 60) + (outboundLeg.restMinutes ?? 0);
      if (configured !== null && configured + totalOutbound <= firstArrival) return configured;
      return Math.max(300, Math.floor((firstArrival - totalOutbound) / 5) * 5);
    })();
    const departureCard =
      activePlannerDay.day === 1 && originNode && !day1IsAccessTransitOnly ? (
        <ItineraryOriginDepartureCard
          originLabel={cleanOriginLabel || originNode.label}
          destinationLabel={firstStopName}
          startMinute={proposal.requirement.journey?.departureMinute ?? null}
          outboundLeg={outboundLeg ? { route: outboundLeg.route, restMinutes: outboundLeg.restMinutes } : undefined}
          showArrivalPrep={shouldShowHaGiangArrivalPrep({
            originLabel: originNode.label,
            outboundDistanceMeters: outboundLeg?.route.distanceMeters,
            hasAccessLeg,
          })}
          hasAccessLeg={hasAccessLeg}
          departDate={firstDate || activePlannerDay.date || null}
          departPriorEvening={Boolean(proposal.requirement.journey?.outboundDepartPriorEvening)}
          destinationOutsideHaGiangCity={isDestinationOutsideHaGiangCity(activePlannerDay.stops[0]?.destination)}
        />
      ) : day1IsAccessTransitOnly && activePlannerDay.day === firstSightseeingDay && originNode && activePlannerDay.stops.length > 0 ? (
        <ItineraryOriginDepartureCard
          originLabel={cleanOriginLabel || originNode.label}
          destinationLabel={firstStopName}
          startMinute={firstSightseeingDepartMinute}
          outboundLeg={outboundLeg ? { route: outboundLeg.route, restMinutes: outboundLeg.restMinutes } : undefined}
          showArrivalPrep={false}
          hasAccessLeg={hasAccessLeg}
        />
      ) : activePlannerDay.day > 1 && previousOvernightArea && (activePlannerDay.stops.length > 0 || returnOnlyStart !== null) ? (
        <ItineraryDayDepartureCard
          fromLabel={previousOvernightArea}
          destinationLabel={firstStopName}
          startMinute={returnOnlyStart ?? dayDepartureMinute(proposal.journeyPlan?.legs, activePlannerDay.day, activePlannerDay.stops[0]?.destination.id)}
        />
      ) : undefined;
    const returnCard =
      activePlannerDay.day === totalDays && originNode ? (
        <ItineraryOriginReturnCard
          originLabel={cleanOriginLabel || originNode.label}
          fromLabel={lastStopName}
          endMinute={returnLeg?.endMinute ?? null}
          startMinute={returnOnlyStart !== null && previousOvernightArea ? null : returnLeg?.startMinute ?? null}
          travelOnlyDay={returnOnlyStart !== null}
          returnLeg={returnLeg ? { route: returnLeg.route, restMinutes: returnLeg.restMinutes } : undefined}
        />
      ) : undefined;
    const emptyMessage =
      day1ArrivalGuard.emptyMessage
        ? day1ArrivalGuard.emptyMessage
        : activePlannerDay.stops.length === 0 && day1IsAccessTransitOnly && activePlannerDay.day === 1
          ? `Ngày di chuyển tới ${cleanOriginLabel || "TP Hà Giang"} — bắt đầu tham quan từ sáng Ngày ${firstSightseeingDay}.`
          : activePlannerDay.stops.length === 0 && activePlannerDay.day === totalDays && hasAccessLeg
            ? "Ngày di chuyển trở về điểm xuất phát."
            : undefined;

    return {
      dayIndex: activePlannerDay.day,
      localDate: activePlannerDay.date,
      routeLabel,
      transport: proposal.requirement.transport,
      totalDistanceMeters:
        !day1ArrivalGuard.isCrossMidnightTravelOnly && allStopLegsVerified && allDayPlanLegsVerified ? activePlannerDay.distanceMeters : null,
      totalTravelSeconds:
        !day1ArrivalGuard.isCrossMidnightTravelOnly && allStopLegsVerified && allDayPlanLegsVerified ? activePlannerDay.travelSeconds : null,
      departureCard,
      stops,
      returnCard,
      eveningPlan,
      overnightStayArea: canonicalOvernightArea,
      estimatedCheckinTravelMinutes,
      checkinRouteSummary,
      freeTimeSuggestions: freeNearby.length > 0 ? freeNearby : undefined,
      ...(emptyMessage ? { emptyMessage } : {}),
    };
  }, [
    activePlannerDay,
    accessLeg,
    proposal.days,
    proposal.proposalId,
    proposal.journeyPlan,
    proposal.requirement.dayRhythm?.lunchMinutes,
    proposal.requirement.dayRhythm?.days,
    proposal.requirement.journey?.origin,
    proposal.requirement.journey?.departureMinute,
    timeline,
    bySlot,
    chosenLodgings,
    proposal.requirement.transport,
    onToggleChosenLodging,
    onRequestMeals,
  ]);

  const accessKm = accessLegOutboundDistanceKm(accessLeg);
  const kmMeta =
    totalKm !== null && accessKm !== null
      ? `${Math.round(totalKm)} km trong Hà Giang · ~${accessKm} km chặng đi`
      : totalKm !== null
        ? `${Math.round(totalKm)} km`
        : accessKm !== null
          ? `~${accessKm} km chặng đi`
          : null;
  const metaLine = [
    `${travelers} người`,
    transportText,
    `${totalStops} điểm`,
    kmMeta,
  ]
    .filter(Boolean)
    .join(" · ");

  const lastSightseeingEndMinute = proposal.days.at(-1)?.stops.at(-1)?.departureMinute ?? null;
  const returnDepartsSameDay = !wholeDates.hasPostTravelDay;
  const accessLegWarnings = useMemo(
    () => collectAccessLegWarnings(accessLeg, { lastSightseeingEndMinute, returnDepartsSameDay }),
    [accessLeg, lastSightseeingEndMinute, returnDepartsSameDay],
  );
  const passedChecks = proposal.checks.filter((c) => c.status === "PASS").length;
  const planOutdated = isProposalOutdated({ proposal, tripInfo, cost, itineraryStale: isOutdated });
  const outdatedReason = planOutdated ? STALE_ITINERARY_MESSAGE : null;
  const statusNotice = !busy
    ? resolveSaveStatusNotice({
        result: proposal,
        tripInfo,
        outdatedReason,
        noticePresent,
        saveView,
        savedTripId,
      })
    : null;
  const statusNoticeId = `tripsage-panel-status-${proposal.proposalId}`;

  return (
    <>
      {drawerOpen && (
        <div
          className="tripsage-panel-backdrop"
          aria-hidden="true"
          onClick={onCloseDrawer}
        />
      )}
      <aside
        ref={panelRef}
        className={`tripsage-plan-panel${drawerOpen ? " is-open" : ""}${panelMode === "collapsed" ? " is-panel-collapsed" : ""}${panelMode === "expanded" ? " is-panel-expanded" : ""}`}
        data-testid="tripsage-plan-panel"
        data-proposal-id={proposal.proposalId}
        data-panel-mode={panelMode}
        aria-label="Panel lịch trình hiện hành"
      >
        <div className="tripsage-panel-collapsed-strip" data-testid="tripsage-panel-collapsed-strip">
          <button
            type="button"
            className="tripsage-panel-strip-btn"
            data-testid="panel-reopen-btn"
            aria-label="Mở lại panel lịch trình"
            title="Chia đôi (mở panel lịch trình)"
            onClick={() => onPanelModeChange?.("split")}
          >
            <PanelRightOpen size={18} aria-hidden="true" />
          </button>
          <Calendar size={16} className="tripsage-panel-strip-icon" aria-hidden="true" />
          <span className="tripsage-panel-vertical-title">{panelTitle}</span>
        </div>

        <div className="tripsage-panel-inner">
        <div
          className="tripsage-sheet-drag-zone"
          onTouchStart={(event) => {
            touchStartYRef.current = event.touches[0]?.clientY ?? null;
          }}
          onTouchEnd={(event) => {
            const startY = touchStartYRef.current;
            touchStartYRef.current = null;
            const endY = event.changedTouches[0]?.clientY;
            if (startY !== null && typeof endY === "number" && endY - startY > 64) {
              onCloseDrawer();
            }
          }}
        >
          <div className="tripsage-sheet-handle" aria-hidden="true" />
        </div>
        <header className="tripsage-panel-header">
          <div className="tripsage-panel-title-wrap">
            <h2 className="tripsage-panel-title">{panelTitle}</h2>
            <p className="tripsage-panel-meta">{metaLine}</p>
            {dateSplitLine && (
              <p className="tripsage-panel-meta" data-testid="plan-panel-date-split">
                {dateSplitLine}
              </p>
            )}
          </div>
          <div className="tripsage-panel-header-actions">
            <div
              className="tripsage-panel-mode-group"
              role="group"
              aria-label="Chế độ hiển thị panel lịch trình"
            >
              <button
                type="button"
                className={`tripsage-panel-mode-btn${panelMode === "collapsed" ? " is-active" : ""}`}
                data-testid="panel-mode-collapsed"
                aria-label="Thu gọn"
                title="Thu gọn"
                aria-pressed={panelMode === "collapsed"}
                onClick={() => onPanelModeChange?.("collapsed")}
              >
                <PanelRightClose size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                className={`tripsage-panel-mode-btn${panelMode === "split" ? " is-active" : ""}`}
                data-testid="panel-mode-split"
                aria-label="Chia đôi"
                title="Chia đôi"
                aria-pressed={panelMode === "split"}
                onClick={() => onPanelModeChange?.("split")}
              >
                <Columns2 size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                className={`tripsage-panel-mode-btn${panelMode === "expanded" ? " is-active" : ""}`}
                data-testid="panel-mode-expanded"
                aria-label="Mở rộng"
                title="Mở rộng"
                aria-pressed={panelMode === "expanded"}
                onClick={() => onPanelModeChange?.("expanded")}
              >
                <Maximize2 size={15} aria-hidden="true" />
              </button>
            </div>
            <div className="tripsage-panel-save-desktop">
              {!busy && !noticePresent && (
                <TripsageSaveSection
                  result={proposal}
                  tripInfo={tripInfo}
                  chosenLodgings={chosenLodgings}
                  suggestions={suggestions}
                  pinnedItems={pinnedItems}
                  latestCost={cost}
                  accessLeg={accessLeg}
                  primaryLabel="Lưu chuyến"
                  outdatedReason={outdatedReason}
                  savedTripId={savedTripId}
                  hideInlineMessages
                  describedById={statusNotice ? statusNoticeId : undefined}
                  onSaved={onSaved}
                  onStateChange={onSaveStateChange}
                  onViewChange={setSaveView}
                  onRequestFix={onSelectSavingsOption}
                />
              )}
            </div>
            <button
              type="button"
              className={travelerButtonClassName({ variant: "icon", size: "sm", className: "tripsage-panel-close" })}
              aria-label="Đóng panel lịch trình"
              onClick={onCloseDrawer}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </header>

        {statusNotice && (
          <div
            id={statusNoticeId}
            role={statusNotice.tone === "error" ? "alert" : "status"}
            className={`tripsage-panel-status-strip tripsage-panel-status-strip--${statusNotice.tone}`}
            data-testid={planOutdated ? "plan-panel-outdated" : "plan-panel-status-strip"}
          >
            <p className="tripsage-panel-status-text">{statusNotice.text}</p>
            {statusNotice.recovery && statusNotice.recovery.length > 0 && (
              <div className="tripsage-save-recovery">
                {statusNotice.recovery.map((action) => (
                  <button
                    key={action.label}
                    type="button"
                    className={travelerButtonClassName({ variant: "secondary", size: "sm" })}
                    onClick={() => onSelectSavingsOption(action.prompt)}
                  >
                    {action.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <nav className="tripsage-panel-subtabs" role="tablist" aria-label="Chế độ xem bản lịch">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "itinerary"}
            className={`tripsage-panel-subtab${subTab === "itinerary" ? " is-active" : ""}`}
            onClick={() => setSubTab("itinerary")}
          >
            Lịch trình
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "map"}
            className={`tripsage-panel-subtab tripsage-panel-subtab--map${subTab === "map" ? " is-active" : ""}`}
            onClick={() => setSubTab("map")}
          >
            <Map size={13} aria-hidden="true" />
            <span>Bản đồ</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "cost"}
            className={`tripsage-panel-subtab${subTab === "cost" ? " is-active" : ""}`}
            onClick={() => setSubTab("cost")}
          >
            Chi phí
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "checks"}
            className={`tripsage-panel-subtab${subTab === "checks" ? " is-active" : ""}`}
            onClick={() => setSubTab("checks")}
          >
            Kiểm tra {passedChecks}/{proposal.checks.length}
          </button>
        </nav>

        <div className="tripsage-panel-body">
          {subTab === "itinerary" && (
            <>
              <TravelerDayTabs
                tabs={dayTabs}
                activeId={effectiveDayKey}
                onSelect={setSelectedDayKey}
                ariaLabel="Chọn ngày trong panel lịch trình"
              />
              <div className="tripsage-panel-split">
                <div className="tripsage-panel-timeline-col">
                  {activePlannerDay && activePlannerDay.day === 1 && (
                    accessLeg ? (
                      <TripsageAccessLegCard
                        leg={accessLeg}
                        only="outbound"
                        departDate={firstDate || null}
                        returnDate={lastDate || null}
                        day1IsTravelOnly={(proposal.days[0]?.stops.length ?? 0) === 0}
                        lastSightseeingEndMinute={lastSightseeingEndMinute}
                        returnDepartsSameDay={returnDepartsSameDay}
                        onSelectOption={onSelectTransportOption}
                      />
                    ) : travel ? (
                      <div className="dt-travel-day" data-testid="access-leg-outbound-prompt">
                        <h3>Chặng đi · {travel.homeCity} → {travel.hubName}</h3>
                        <p className="assistant-muted">
                          Chưa chọn cách đi giữa {travel.homeCity} và {travel.hubName}.
                        </p>
                        <button
                          type="button"
                          className={travelerButtonClassName({ variant: "secondary", size: "sm" })}
                          onClick={onAskAccess}
                        >
                          So sánh cách đi
                        </button>
                      </div>
                    ) : null
                  )}
                  {activeTimelineDay && (
                    <DayTimeline
                      day={activeTimelineDay}
                      variant="full"
                      selectedDestinationId={selectedDestinationId}
                      onSelectDestination={setSelectedDestinationId}
                      onPreview={(target, trigger) => setPreview({ target, trigger })}
                    />
                  )}
                  {activePlannerDay && activePlannerDay.day === proposal.days.length && (
                    accessLeg ? (
                      <TripsageAccessLegCard
                        leg={accessLeg}
                        only="return"
                        departDate={firstDate || null}
                        returnDate={lastDate || null}
                        lastSightseeingEndMinute={lastSightseeingEndMinute}
                        returnDepartsSameDay={returnDepartsSameDay}
                        onSelectOption={onSelectTransportOption}
                      />
                    ) : travel ? (
                      <div className="dt-travel-day" data-testid="access-leg-return-prompt">
                        <h3>Chặng về · {travel.hubName} → {travel.homeCity}</h3>
                        <p className="assistant-muted">
                          Chưa chọn cách về giữa {travel.hubName} và {travel.homeCity}.
                        </p>
                        <button
                          type="button"
                          className={travelerButtonClassName({ variant: "secondary", size: "sm" })}
                          onClick={onAskAccess}
                        >
                          So sánh cách đi
                        </button>
                      </div>
                    ) : null
                  )}
                </div>
                <div className="tripsage-panel-map-col">
                  {isWidePanel && activePlannerDay && proposal.days.some((d) => d.stops.length > 0) && (
                    <ItineraryMap
                      day={activePlannerDay}
                      days={proposal.days}
                      selectedDestinationId={selectedDestinationId}
                      focusSelection={Boolean(selectedDestinationId)}
                      onSelect={setSelectedDestinationId}
                      journeyPlan={proposal.journeyPlan}
                      origin={proposal.requirement.journey?.origin}
                    />
                  )}
                </div>
              </div>
            </>
          )}

          {subTab === "map" && activePlannerDay && (
            <div className="tripsage-panel-map-tab">
              <TravelerDayTabs
                tabs={dayTabs.filter((t) => t.kind === "trip")}
                activeId={selectedDayKey.startsWith("day-") ? selectedDayKey : `day-${activePlannerDay.day}`}
                onSelect={setSelectedDayKey}
                ariaLabel="Lọc ngày trên bản đồ"
              />
              {proposal.days.some((d) => d.stops.length > 0) ? (
                <ItineraryMap
                  day={activePlannerDay}
                  days={proposal.days}
                  selectedDestinationId={selectedDestinationId}
                  focusSelection={Boolean(selectedDestinationId)}
                  onSelect={setSelectedDestinationId}
                  journeyPlan={proposal.journeyPlan}
                  origin={proposal.requirement.journey?.origin}
                />
              ) : (
                <p className="assistant-muted">Chưa có điểm dừng để hiển thị trên bản đồ.</p>
              )}
            </div>
          )}

          {subTab === "cost" && (
            cost ? (
              <TripsageCostCard
                cost={cost}
                pins={pins}
                accessLeg={accessLeg}
                onSelectSavingsOption={onSelectSavingsOption}
              />
            ) : (
              <p className="assistant-muted">Chưa có bảng chi phí ước tính cho bản lịch này.</p>
            )
          )}

          {subTab === "checks" && (
            <div className="tripsage-panel-checks">
              <ItineraryValidationPanel checks={proposal.checks} />
              {accessLegWarnings.length > 0 && (
                <ul className="tripsage-access-warn-list" data-testid="access-leg-warnings" role="note">
                  {accessLegWarnings.map((warning, i) => (
                    <li key={`panel-access-warn-${i}`} className="tripsage-access-warn">
                      {warning}
                    </li>
                  ))}
                </ul>
              )}
              {proposal.warnings.length > 0 && (
                <ul className="tripsage-panel-warnings">
                  {proposal.warnings.map((w, i) => (
                    <li key={`${w.code}-${i}`}>{w.message}</li>
                  ))}
                </ul>
              )}
              <OptimizationTracePanel proposal={proposal} />
            </div>
          )}
        </div>

        {/* Sticky mobile bottom save bar (design §3.9 & §4.1) */}
        <div className="tripsage-sheet-footer">
          {!busy && !noticePresent && (
            <TripsageSaveSection
              result={proposal}
              tripInfo={tripInfo}
              chosenLodgings={chosenLodgings}
              suggestions={suggestions}
              pinnedItems={pinnedItems}
              latestCost={cost}
              accessLeg={accessLeg}
              primaryLabel="Lưu chuyến"
              buttonSize="lg"
              outdatedReason={outdatedReason}
              savedTripId={savedTripId}
              hideInlineMessages
              describedById={statusNotice ? statusNoticeId : undefined}
              onSaved={onSaved}
              onStateChange={onSaveStateChange}
              onViewChange={setSaveView}
              onRequestFix={onSelectSavingsOption}
            />
          )}
        </div>

        <PlacePreviewModal
          target={preview?.target ?? null}
          returnFocusTo={preview?.trigger ?? null}
          onClose={() => setPreview(null)}
        />
        </div>
      </aside>
    </>
  );
});
