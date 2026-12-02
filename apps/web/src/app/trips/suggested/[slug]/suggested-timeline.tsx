"use client";

import { useState, type ReactNode } from "react";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  BedDouble,
  Bus,
  CalendarClock,
  MoonStar,
  Plane,
  StickyNote,
  Sunrise,
  TrainFront,
} from "lucide-react";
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
import { PlacePreviewModal } from "@/components/place-preview/place-preview-modal";
import { buildAccessLegBookingLinks } from "@/components/tripsage-chat/booking-links";
import { TransitCatalogReferenceBlock } from "@/components/tripsage-chat/tripsage-access-leg-card";
import {
  ItineraryOriginDepartureCard,
  ItineraryOriginReturnCard,
  ItineraryTravelOnlyDayCard,
  lunchBreakAfter,
} from "@/components/trip-planner/planner-presentation";
import { BREAKFAST_MINUTES, MORNING_DEPARTURE_MINUTE } from "@/modules/trip-planner/planner-engine";
import type { PlannerDay } from "@/modules/trip-planner/planner-contract";
import type { JourneyPlan } from "@/modules/trip-origin/journey-route-contract";
import type { CoachLegSummary, OwnVehicleLegSummary } from "@/modules/trip-origin/system-scheduled-contract";
import { isHubTransferWay, type WayToHaGiang } from "@/modules/trip-origin/trip-origin-contract";
import { formatDurationVi } from "@/modules/tripsage-chat/tripsage-access-leg";
import { planningAdvisoryText } from "@/modules/trip-weather/trip-weather-panel";
import { formatMinute } from "@/modules/trip-weather/sun-times";
import { lunchAnchorIndex } from "@/modules/reference-itinerary/reference-itinerary-slots";
import type { ReferenceAdvisories } from "@/modules/reference-itinerary/reference-itinerary-extras";
import type { ReferenceSuggestionItem } from "@/modules/reference-itinerary/reference-itinerary-suggestions";
import type { PlacePreviewTarget } from "@/lib/place-preview-url";
import { cleanPlaceDisplayName } from "@/lib/traveler-display-clean";

export type SuggestedStopMeta = {
  image: { url: string; alt: string } | null;
  area: string | null;
  latitude: number;
  longitude: number;
  name: string;
};

export type SuggestedTimelineData = {
  startDate: string | null;
  transport: "MOTORCYCLE" | "CAR";
  days: PlannerDay[];
  journeyPlan: JourneyPlan | null;
};

export type SuggestedDayInfo = { dayIndex: number; note: string | null; overnightTown: string | null };
export type SuggestedIssue = { day: number | null; message: string };

const clock = (minute: number | null) =>
  minute == null
    ? "--:--"
    : `${String(Math.floor(minute / 60) % 24).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

const viShortDate = (iso: string | null | undefined) => {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "";
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
};

function sunNoteText(item: ReferenceAdvisories["sun"][number], name: string) {
  return item.kind === "BEFORE_SUNRISE"
    ? `${name}: tới lúc ${formatMinute(item.atMinute)}, trước bình minh ${formatMinute(item.sunMinute)}. Trời còn tối, đi chậm và mang đèn.`
    : `${name}: rời lúc ${formatMinute(item.atMinute)}, sau hoàng hôn ${formatMinute(item.sunMinute)}. Trời tối, đi chậm.`;
}

function DayAdvisoriesBlock({
  day,
  advisories,
  names,
}: {
  day: number;
  advisories: ReferenceAdvisories | undefined;
  names: ReadonlyMap<string, string>;
}) {
  if (!advisories) return null;
  const planning = advisories.planning.filter(item => item.day === day);
  const sun = advisories.sun.filter(item => item.day === day);
  const preSunrise = (advisories.preSunriseDepartures ?? []).filter(item => item.dayIndex === day);
  if (planning.length === 0 && sun.length === 0 && preSunrise.length === 0) return null;
  return (
    <ul className="sg-day-notes" aria-label={`Lưu ý điều kiện ngày ${day}`}>
      {preSunrise.map((item, idx) => (
        <li key={`pre-sunrise-${item.kind}-${idx}`}>
          <Sunrise size={14} aria-hidden="true" />
          <span>{item.message}</span>
        </li>
      ))}
      {planning.map(item => (
        <li key={`${item.kind}-${item.destinationId}`}>
          {item.kind === "OUT_OF_SEASON" ? (
            <CalendarClock size={14} aria-hidden="true" />
          ) : (
            <AlertTriangle size={14} aria-hidden="true" />
          )}
          <span>{planningAdvisoryText(item, names)}</span>
        </li>
      ))}
      {sun.map(item => (
        <li key={`${item.kind}-${item.destinationId}`}>
          <MoonStar size={14} aria-hidden="true" />
          <span>{sunNoteText(item, names.get(item.destinationId) ?? "Điểm đến")}</span>
        </li>
      ))}
    </ul>
  );
}

function SuggestedAccessLinksRow({
  coach,
  direction,
  departDate,
  returnDate,
}: {
  coach: CoachLegSummary;
  direction: "outbound" | "return";
  departDate?: string | null;
  returnDate?: string | null;
}) {
  const segments = direction === "outbound" ? coach.accessLeg.outbound : coach.accessLeg.return;
  const busDate = direction === "outbound" ? coach.outbound.departDate : coach.return.departDate;
  const links = buildAccessLegBookingLinks({
    segments,
    homeCity: coach.homeLabel,
    departDate: coach.outbound.departDate ?? departDate,
    returnDate: returnDate ?? coach.return.departDate,
    busDate,
    direction,
    travelers: coach.accessLeg.travelers,
  });
  if (links.length === 0) return null;
  return (
    <div className="tripsage-access-links" data-testid={`sg-${direction}-booking-links`}>
      <span className="tripsage-access-links-label">Tra vé:</span>
      <span className="tripsage-access-links-items">
        {links.map((link, index) => (
          <span key={link.label} className="tripsage-access-links-item">
            {index > 0 && <span className="tripsage-access-links-sep" aria-hidden="true">·</span>}
            <a
              href={link.href}
              target="_blank"
              rel="noopener noreferrer"
              className={link.primary ? "tripsage-access-link is-primary" : "tripsage-access-link"}
            >
              {link.label} ↗
            </a>
          </span>
        ))}
      </span>
      <span className="tripsage-access-links-disclaimer">Liên kết tham khảo ngoài · không bán vé</span>
    </div>
  );
}

function CoachOutboundCard({
  coach,
  departDate,
  returnDate,
}: {
  coach: CoachLegSummary;
  departDate?: string | null;
  returnDate?: string | null;
}) {
  const isFlight = coach.multiModal?.kind === "FLIGHT_COACH";
  const isTrain = coach.multiModal?.kind === "TRAIN_COACH";
  const kmText = coach.outbound.distanceKm ? ` · ~${coach.outbound.distanceKm.toLocaleString("vi-VN")} km` : "";
  const durText = coach.outbound.durationMinutes > 0 ? ` (~${formatDurationVi(coach.outbound.durationMinutes)})` : "";
  const titleText = isFlight
    ? `Máy bay (${coach.multiModal?.airportCode ?? "—"} → HAN) + Xe khách lên TP Hà Giang`
    : isTrain
      ? `Tàu hỏa (${coach.homeLabel} → Hà Nội) + Xe khách lên TP Hà Giang`
      : `Xe khách lên TP Hà Giang · ${coach.homeLabel} → ${coach.hubLabel}`;
  const isOvernight = coach.outbound.departDate < coach.outbound.arriveDate;

  return (
    <section id="sg-outbound-coach" className="sg-access-card" aria-labelledby="sg-outbound-coach-title">
      <div className="sg-access-head">
        <span id="sg-outbound-coach-title" className="sg-access-title">
          {isFlight ? <Plane size={16} aria-hidden="true" /> : isTrain ? <TrainFront size={16} aria-hidden="true" /> : <Bus size={16} aria-hidden="true" />}
          {titleText}
        </span>
        <span className="sg-access-badge">
          {isFlight || isTrain ? "Giờ dự kiến, kiểm tra khi đặt vé" : "Giờ xe dự kiến, kiểm tra với nhà xe"}
        </span>
      </div>
      <p className="sg-access-schedule">
        {isFlight || isTrain ? (
          <>
            Chặng 1 ({coach.homeLabel} → Hà Nội) nối xe đêm Hà Nội → TP Hà Giang ({viShortDate(coach.outbound.departDate)} ~{clock(coach.outbound.departMinute)}{kmText}{durText}) → tới TP Hà Giang sáng Ngày 1 ({viShortDate(coach.outbound.arriveDate)}): ~{clock(coach.outbound.arriveMinute)}
          </>
        ) : (
          <>
            {isOvernight ? `Tối hôm trước (${viShortDate(coach.outbound.departDate)})` : `Sáng Ngày 1 (${viShortDate(coach.outbound.departDate)})`}: khởi hành ~{clock(coach.outbound.departMinute)}{kmText}{durText} · Tới TP Hà Giang ({viShortDate(coach.outbound.arriveDate)}): ~{clock(coach.outbound.arriveMinute)}
          </>
        )}
      </p>
      {coach.multiModal?.flightNote && (
        <p className="sg-access-note">{coach.multiModal.flightNote}</p>
      )}
      <p className="sg-access-note">
        Chặng đi gắn ở đầu Ngày 1 để ước tính lộ trình và chi phí, không tính vào thời gian tự lái trong Hà Giang. Đêm ngủ trên xe không tính là đêm lưu trú.
      </p>
      <TransitCatalogReferenceBlock homeCity={coach.homeLabel} segments={coach.accessLeg.outbound} direction="outbound" />
      <SuggestedAccessLinksRow coach={coach} direction="outbound" departDate={departDate} returnDate={returnDate} />
    </section>
  );
}

function CoachReturnCard({
  coach,
  departDate,
  returnDate,
}: {
  coach: CoachLegSummary;
  departDate?: string | null;
  returnDate?: string | null;
}) {
  const { arrivalAtHubMinute, departDate: retDepDate, departMinute, arriveMinute, arriveDate, nextMorning, lateReturnAdvisory, distanceKm } = coach.return;
  const isFlight = coach.multiModal?.kind === "FLIGHT_COACH";
  const isTrain = coach.multiModal?.kind === "TRAIN_COACH";
  const kmText = distanceKm ? ` · ~${distanceKm.toLocaleString("vi-VN")} km` : "";
  const titleText = nextMorning
    ? "Nghỉ đêm tại TP Hà Giang · Xe khách về sáng hôm sau"
    : isFlight
      ? `Xe khách về Hà Nội + Máy bay về ${coach.homeLabel}`
      : isTrain
        ? `Xe khách về Hà Nội + Tàu hỏa về ${coach.homeLabel}`
        : `Xe khách về ${coach.homeLabel}`;

  return (
    <section
      id="sg-return-coach"
      className={`sg-access-card${nextMorning || lateReturnAdvisory ? " sg-access-card--overnight" : ""}`}
      aria-labelledby="sg-return-coach-title"
    >
      <div className="sg-access-head">
        <span id="sg-return-coach-title" className="sg-access-title">
          {isFlight ? <Plane size={16} aria-hidden="true" /> : isTrain ? <TrainFront size={16} aria-hidden="true" /> : <Bus size={16} aria-hidden="true" />}
          {titleText}
        </span>
        <span className="sg-access-badge">
          {isFlight || isTrain ? "Giờ dự kiến, kiểm tra khi đặt vé" : "Giờ xe dự kiến, kiểm tra với nhà xe"}
        </span>
      </div>

      {arrivalAtHubMinute != null && (
        <p className="sg-access-schedule">
          Về tới điểm tập kết {coach.hubLabel} khoảng ~{clock(arrivalAtHubMinute)}
          {departMinute != null && retDepDate && (
            <>
              {" · "}Lên xe lúc ~{clock(departMinute)} ngày {viShortDate(retDepDate)}{kmText}
              {arriveMinute != null && arriveDate ? ` (dự kiến tới ${isFlight || isTrain ? "Hà Nội" : coach.homeLabel} ~${clock(arriveMinute)} ngày ${viShortDate(arriveDate)})` : ""}
            </>
          )}
        </p>
      )}

      {lateReturnAdvisory ? (
        <div className="tripsage-access-advisory" data-testid="sg-late-return-advisory" role="note">
          {lateReturnAdvisory}
        </div>
      ) : nextMorning ? (
        <div className="sg-access-banner" role="note">
          Chuyến về xếp sáng hôm sau (~07:00) theo yêu cầu; bảng chi phí đã cộng thêm 1 đêm nghỉ tại TP Hà Giang.
        </div>
      ) : (
        <p className="sg-access-note">
          Đã chừa 60 phút đệm sau khi về bến TP Hà Giang để trả xe và chuẩn bị lên xe khách buổi tối (19:00–22:00).
        </p>
      )}
      <TransitCatalogReferenceBlock homeCity={coach.homeLabel} segments={coach.accessLeg.return} direction="return" />
      <SuggestedAccessLinksRow coach={coach} direction="return" departDate={departDate} returnDate={returnDate} />
    </section>
  );
}

function toNearbyItem(item: ReferenceSuggestionItem, labelPrefix?: string): DayTimelineNearbyItem {
  return {
    key: `${item.slot}-${item.placeId}`,
    name: labelPrefix ? `${labelPrefix} ${item.name}` : item.name,
    distanceKm: item.distanceKm,
    previewTarget: { kind: "GOOGLE_PLACE", name: item.name, placeId: item.placeId },
  };
}

/**
 * Spec R8/R9 + ADR-64: renders the itinerary using the unified traveler `DayTimeline` component
 * alongside coach access cards (T2/T7), own-vehicle travel-only cards (T3), and advisories (S7).
 */
export function SuggestedTimeline({
  timeline,
  wayToHaGiang,
  coach,
  dayInfo,
  dayOffset,
  origin,
  issues,
  suggestions = [],
  advisories,
  stopMeta,
}: {
  timeline: SuggestedTimelineData;
  wayToHaGiang: WayToHaGiang;
  coach?: CoachLegSummary | null;
  ownVehicle?: OwnVehicleLegSummary | null;
  dayInfo: SuggestedDayInfo[];
  dayOffset: number;
  origin: { label: string; departureMinute: number | null } | null;
  issues: SuggestedIssue[];
  suggestions?: readonly ReferenceSuggestionItem[];
  advisories?: ReferenceAdvisories;
  stopMeta?: Record<string, SuggestedStopMeta>;
}) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState("all");
  const [previewTarget, setPreviewTarget] = useState<PlacePreviewTarget | null>(null);
  const [previewTrigger, setPreviewTrigger] = useState<HTMLElement | null>(null);

  const lastDay = timeline.days.length;
  const firstTripDate = timeline.days[0]?.date ?? timeline.startDate ?? null;
  const lastTripDate = timeline.days.at(-1)?.date ?? firstTripDate;
  const hubTransfer = isHubTransferWay(wayToHaGiang);
  const outbound = timeline.journeyPlan?.legs.find(leg => leg.kind === "OUTBOUND");
  const returning = timeline.journeyPlan?.legs.find(leg => leg.kind === "RETURN");
  const names = new Map(timeline.days.flatMap(day => day.stops.map(stop => [stop.destination.id, stop.destination.name] as const)));

  // ADR-66 §1: Unified Day 1..N tabs only — outbound & return transit attach inside Day 1 / Day N.
  const dayTabs: TravelerDayTabItem[] = [
    { id: "all", label: "Tất cả", kind: "all" },
    ...timeline.days.map(day => ({
      id: `sg-day-${day.day}`,
      label: day.journeyDayKind === "OUTBOUND_ONLY"
        ? `Ngày ${day.day} (Di chuyển)`
        : day.journeyDayKind === "RETURN_ONLY"
          ? `Ngày ${day.day} (Về)`
          : `Ngày ${day.day}`,
      dayNumber: day.day,
      date: day.date,
      count: day.stops.length > 0 ? day.stops.length : undefined,
      kind: "trip" as const,
    })),
  ];

  function handleSelectTab(id: string) {
    setActiveTab(id);
    if (id === "all") return;
    const el = document.getElementById(id);
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function handlePreview(target: PlacePreviewTarget, trigger: HTMLElement) {
    setPreviewTarget(target);
    setPreviewTrigger(trigger);
  }

  return (
    <div className="sg-timeline">
      {timeline.days.length > 1 && (
        <div className="sg-tabs-bar">
          <TravelerDayTabs
            tabs={dayTabs}
            activeId={activeTab}
            onSelect={handleSelectTab}
            useTabRole={false}
            ariaLabel="Chuyển nhanh theo ngày"
          />
        </div>
      )}

      {timeline.days.map((day, index) => {
        const info = dayInfo.find(item => item.dayIndex === day.day - dayOffset) ?? null;
        const prevInfo = index > 0 ? dayInfo.find(item => item.dayIndex === timeline.days[index - 1]!.day - dayOffset) ?? null : null;
        const dayIssues = issues.filter(issue => issue.day === day.day);
        const travelOnly = day.journeyDayKind === "OUTBOUND_ONLY" || day.journeyDayKind === "RETURN_ONLY";
        const daySuggestions = travelOnly ? [] : suggestions.filter(item => item.day === day.day - dayOffset);
        const lunchAt = lunchAnchorIndex(day);
        const sunTimes = advisories?.sunTimes.find(item => item.day === day.day);

        let departureCard: ReactNode = null;
        let returnCard: ReactNode = null;

        const firstStopName =
          cleanPlaceDisplayName(day.stops[0]?.destination.name ?? "") || day.stops[0]?.destination.name || null;
        const lastStopName =
          cleanPlaceDisplayName(day.stops.at(-1)?.destination.name ?? "") || day.stops.at(-1)?.destination.name || null;

        if (travelOnly) {
          departureCard = (
            <ItineraryTravelOnlyDayCard
              kind={day.journeyDayKind as "OUTBOUND_ONLY" | "RETURN_ONLY"}
              originLabel={origin?.label ?? "Nơi xuất phát"}
              leg={timeline.journeyPlan?.legs.find(leg => leg.day === day.day && leg.kind === (day.journeyDayKind === "OUTBOUND_ONLY" ? "OUTBOUND" : "RETURN"))}
            />
          );
        } else {
          if (day.day === 1) {
            if (hubTransfer && coach) {
              const hubLabel = coach.hubLabel;
              const startFromHub = outbound?.startMinute ?? origin?.departureMinute ?? null;
              departureCard = (
                <>
                  <li className="sg-prep-card">
                    <span className="sg-prep-dot" aria-hidden="true" />
                    <div className="sg-prep-body">
                      <strong>{clock(coach.outbound.arriveMinute)}{startFromHub ? `–${clock(startFromHub)}` : ""}</strong> · Tới {hubLabel}, chuẩn bị và ăn sáng trước khi xuất phát vào lịch ngày 1.
                    </div>
                  </li>
                  {origin && (
                    <ItineraryOriginDepartureCard
                      originLabel={hubLabel}
                      destinationLabel={firstStopName}
                      startMinute={startFromHub}
                      outboundLeg={outbound}
                    />
                  )}
                </>
              );
            } else if (origin) {
              departureCard = (
                <ItineraryOriginDepartureCard
                  originLabel={origin.label}
                  destinationLabel={firstStopName}
                  startMinute={origin.departureMinute}
                  outboundLeg={outbound}
                />
              );
            }
          }
          if (day.day === lastDay) {
            if (hubTransfer && coach) {
              returnCard = (
                <ItineraryOriginReturnCard
                  originLabel={coach.hubLabel}
                  fromLabel={lastStopName}
                  endMinute={returning?.endMinute ?? null}
                  returnLeg={returning}
                />
              );
            } else if (origin) {
              returnCard = (
                <ItineraryOriginReturnCard
                  originLabel={origin.label}
                  fromLabel={lastStopName}
                  endMinute={returning?.endMinute ?? null}
                  returnLeg={returning}
                />
              );
            }
          }
        }

        const dtStops: DayTimelineStop[] = day.stops.map((stop, stopIndex) => {
          const prevStop = stopIndex > 0 ? day.stops[stopIndex - 1]! : null;
          const next = day.stops[stopIndex + 1];
          const meta = stopMeta?.[stop.destination.id];
          const transferLeg = timeline.journeyPlan?.legs.find(
            leg => leg.kind === "TRANSFER" && leg.day === day.day && leg.to.kind === "ATTRACTION" && leg.to.destinationId === stop.destination.id,
          );
          const legRoute = transferLeg?.route ?? stop.inbound ?? null;
          const breakdown = prevStop
            ? resolveLegGapBreakdown({
                transport: timeline.transport,
                durationSeconds: legRoute?.durationSeconds ?? null,
                restMinutes: transferLeg?.restMinutes ?? 0,
                departMinute: prevStop.departureMinute,
                arrivalMinute: stop.arrivalMinute,
              })
            : { photoMinutes: 0, waitMinutes: 0 };

          const travelFromPrevious = stopIndex > 0
            ? buildDayTimelineTravelLeg({
                transport: timeline.transport,
                route: legRoute,
                restMinutes: transferLeg?.restMinutes ?? 0,
                photoMinutes: breakdown.photoMinutes,
                waitMinutes: breakdown.waitMinutes,
              })
            : null;

          const lunchWindow = next
            ? lunchBreakAfter(timeline.journeyPlan, next.destination.id, stop.departureMinute, next.arrivalMinute)
            : null;
          const lunchItems = stopIndex === lunchAt
            ? daySuggestions.filter(item => item.slot === "lunch").map(item => toNearbyItem(item))
            : [];

          const nearbyAfter = daySuggestions
            .filter(item => item.slot === `visit-${stopIndex + 1}`)
            .map(item => toNearbyItem(item));

          const destPreview: PlacePreviewTarget | null = meta
            ? {
                kind: "CATALOG",
                name: stop.destination.name,
                latitude: meta.latitude,
                longitude: meta.longitude,
              }
            : null;

          return {
            id: stop.destination.id,
            destinationId: stop.destination.id,
            order: stop.order,
            name: stop.destination.name,
            area: stop.destination.area || meta?.area || null,
            category: stop.destination.category || null,
            startMinute: stop.arrivalMinute,
            durationMinutes: stop.visitDurationMinutes,
            image: stop.destination.image ?? meta?.image ?? null,
            href: `/destinations/${encodeURIComponent(stop.destination.id)}`,
            previewTarget: destPreview,
            travelFromPrevious,
            nearbyAfter,
            lunchAfter: lunchWindow
              ? { fromMinute: lunchWindow.from, toMinute: lunchWindow.to, durationMinutes: lunchWindow.to - lunchWindow.from, suggestions: lunchItems }
              : lunchItems.length > 0
                ? { fromMinute: (stop.departureMinute ?? 720), toMinute: (stop.departureMinute ?? 720) + 60, durationMinutes: 60, suggestions: lunchItems }
                : null,
          };
        });

        const totalDist = day.distanceMeters ?? timeline.journeyPlan?.legs.filter(l => l.day === day.day).reduce((s, l) => s + (l.route.distanceMeters ?? 0), 0) ?? null;
        const totalSec = day.travelSeconds ?? timeline.journeyPlan?.legs.filter(l => l.day === day.day).reduce((s, l) => s + (l.route.durationSeconds ?? 0), 0) ?? null;

        const dtDay: DayTimelineDay = {
          dayIndex: day.day,
          localDate: day.date,
          routeLabel: resolveDayRouteLabel({
            dayIndex: day.day,
            originLabel: hubTransfer ? "TP Hà Giang" : origin?.label,
            previousOvernightArea: prevInfo?.overnightTown ?? null,
            previousDayOutboundOnly: index > 0 && timeline.days[index - 1]!.journeyDayKind === "OUTBOUND_ONLY",
            overnightArea: info?.overnightTown ?? null,
            stops: dtStops.map(s => ({ destinationId: s.destinationId, name: s.name })),
            previousDayStops: index > 0 ? timeline.days[index - 1]!.stops.map(s => ({ destinationId: s.destination.id, name: s.destination.name })) : undefined,
            legs: timeline.journeyPlan?.legs,
          }),
          totalDistanceMeters: totalDist,
          totalTravelSeconds: totalSec,
          sunSlot: sunTimes ? (
            <p className="sg-day-sun">
              <Sunrise size={13} aria-hidden="true" />
              Bình minh {formatMinute(sunTimes.sunriseMinute)} · Hoàng hôn {formatMinute(sunTimes.sunsetMinute)}
            </p>
          ) : null,
          departureCard,
          breakfast: !travelOnly && timeline.journeyPlan && day.day > 1 && (day.stops[0]?.arrivalMinute == null || day.stops[0]!.arrivalMinute! >= 420)
            ? { minute: MORNING_DEPARTURE_MINUTE - BREAKFAST_MINUTES, durationMinutes: BREAKFAST_MINUTES, text: `Khởi hành ${clock(MORNING_DEPARTURE_MINUTE)}` }
            : null,
          stops: dtStops,
          returnCard,
          overnightStayArea: info?.overnightTown ?? null,
          freeTimeSuggestions: daySuggestions.filter(item => item.slot === "free").map(item => toNearbyItem(item)),
          eveningPlan: day.day < lastDay && info?.overnightTown
            ? {
                nightIndex: day.day,
                overnightArea: cleanPlaceDisplayName(info.overnightTown) || info.overnightTown,
                eveningPlaces: daySuggestions.filter(item => item.slot === "overnight").map(item => toNearbyItem(item)),
              }
            : null,
        };

        return (
          <div key={day.day} id={`sg-day-${day.day}`} className="sg-day-block">
            {day.day === 1 && hubTransfer && coach && (
              <CoachOutboundCard coach={coach} departDate={firstTripDate} returnDate={lastTripDate} />
            )}
            <DayTimeline
              day={dtDay}
              variant="full"
              onSelectDestination={destId => router.push(`/destinations/${encodeURIComponent(destId)}` as Route)}
              onPreview={handlePreview}
            />
            {(info?.note || info?.overnightTown || dayIssues.length > 0 || (advisories && advisories.planning.some(p => p.day === day.day)) || (advisories && advisories.sun.some(s => s.day === day.day)) || (advisories?.preSunriseDepartures ?? []).some(p => p.dayIndex === day.day)) && (
              <div className="sg-day-foot">
                <DayAdvisoriesBlock day={day.day} advisories={advisories} names={names} />
                {info?.note && (
                  <p className="sg-day-note">
                    <StickyNote size={14} aria-hidden="true" />
                    <span>{info.note}</span>
                  </p>
                )}
                {info?.overnightTown && !dtDay.eveningPlan && (
                  <p className="sg-day-note">
                    <BedDouble size={14} aria-hidden="true" />
                    <span>Nghỉ đêm dự kiến: {info.overnightTown}</span>
                  </p>
                )}
                {dayIssues.length > 0 && (
                  <ul className="sg-day-issues" aria-label={`Lưu ý kiểm tra ngày ${day.day}`}>
                    {dayIssues.map((issue, i) => (
                      <li key={i}>
                        <AlertTriangle size={14} aria-hidden="true" />
                        <span>{issue.message}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {day.day === lastDay && hubTransfer && coach && (
              <CoachReturnCard coach={coach} departDate={firstTripDate} returnDate={lastTripDate} />
            )}
          </div>
        );
      })}

      <PlacePreviewModal
        target={previewTarget}
        onClose={() => setPreviewTarget(null)}
        returnFocusTo={previewTrigger}
      />
    </div>
  );
}

/** Spec acceptance: without a schedule, still show the written stop order and say why there are no clocks. */
export function SuggestedStopOrder({
  days,
}: {
  days: { dayIndex: number; note: string | null; overnightTown: string | null; stops: { destinationId: string; name: string }[] }[];
}) {
  return (
    <div className="sg-timeline">
      <p className="sg-route-missing" role="status">
        Chưa có dữ liệu tuyến để tính giờ. Dưới đây là thứ tự điểm ghé của lịch.
      </p>
      {days.map(day => (
        <section key={day.dayIndex} id={`sg-ref-day-${day.dayIndex}`} className="sg-plain-card" aria-label={`Ngày ${day.dayIndex}`}>
          <h3>Ngày {day.dayIndex}</h3>
          <ol className="sg-plain-stops">
            {day.stops.map(stop => (
              <li key={stop.destinationId}>
                <a href={`/destinations/${encodeURIComponent(stop.destinationId)}`}>{stop.name}</a>
              </li>
            ))}
          </ol>
          {day.note && (
            <p className="sg-day-note">
              <StickyNote size={14} aria-hidden="true" />
              <span>{day.note}</span>
            </p>
          )}
          {day.overnightTown && (
            <p className="sg-day-note">
              <BedDouble size={14} aria-hidden="true" />
              <span>Nghỉ đêm: {day.overnightTown}</span>
            </p>
          )}
        </section>
      ))}
    </div>
  );
}
