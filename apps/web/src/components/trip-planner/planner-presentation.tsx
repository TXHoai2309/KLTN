"use client";

import type { KeyboardEvent, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatClockHhMm, formatClockMinute } from "@/lib/clock-format";
import { OptimizationTracePanel } from "./optimization-trace-panel";
import { HA_GIANG_CITY_CENTER } from "@/lib/overnight-anchor";
import { haversine } from "@/modules/trip-planner/planner-geography";
import { formatVietnameseDate } from "@/lib/date-only";
import { BREAKFAST_MINUTES, LUNCH, MORNING_DEPARTURE_MINUTE, takesLunchAfter } from "@/modules/trip-planner/planner-engine";
import { buildPlacePreviewExternalUrl } from "@/lib/place-preview-url";
import type { JourneyPlan } from "@/modules/trip-origin/journey-route-contract";
import { JOURNEY_MISSING_LABELS, missingJourneyFields, type TripJourney } from "@/modules/trip-origin/trip-origin-contract";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  CheckCircle2,
  Coffee,
  ChevronRight,
  Clock,
  Compass,
  Gauge,
  House,
  Moon,
  UtensilsCrossed,
  MapPin,
  Route,
  ShieldCheck,
  Sparkles,
  Users,
  X,
  XCircle,
  RotateCcw,
} from "lucide-react";
import {
  COMPANION_OPTIONS,
  INTEREST_OPTIONS,
  PACE_OPTIONS,
  type TripRequirementInput,
} from "@/modules/trip-requirement/trip-requirement-contract";
import { EXTERNAL_PLACE_LABEL, EXTERNAL_PLACE_SOURCE_LABEL, EXTERNAL_STAY_ESTIMATE_LABEL } from "@/modules/trip-planner/planner-contract";
import type {
  CheckStatus,
  PlannerDay,
  PlannerResult,
  PlannerStop,
} from "@/modules/trip-planner/planner-contract";

/** The lunch slot sits between a visit and its transfer, so it is the time the route evidence cannot explain. */
export function lunchBreakAfter(plan: JourneyPlan | null | undefined, nextDestinationId: string, departureMinute: number | null, nextArrivalMinute: number | null): { from: number; to: number } | null {
  const leg = plan?.legs.find(item => item.kind === "TRANSFER" && item.to.kind === "ATTRACTION" && item.to.destinationId === nextDestinationId);
  if (!leg || leg.endMinute == null || departureMinute === null || nextArrivalMinute === null) return null;
  const drive = leg.route.durationSeconds == null ? null : Math.ceil(leg.route.durationSeconds / 60);
  const gapAfterDrive = nextArrivalMinute - leg.endMinute;
  const triggered =
    takesLunchAfter(departureMinute, drive, { allowLateExtended: true })
    || (departureMinute >= LUNCH.earlyFromMinute && gapAfterDrive >= LUNCH.minutes);
  if (!triggered || gapAfterDrive < LUNCH.minutes) return null;
  return { from: departureMinute, to: departureMinute + LUNCH.minutes };
}

/** Lodging is not chosen or routed, so this names the time only, never a place to stay. */
export const nightRestText = (fromMinute: number) => `Từ ${clockText(fromMinute)} đến sáng hôm sau`;
export const breakfastText = () => `${clockText(MORNING_DEPARTURE_MINUTE - BREAKFAST_MINUTES)} – ${clockText(MORNING_DEPARTURE_MINUTE)}, khởi hành ${clockText(MORNING_DEPARTURE_MINUTE)}`;

export function ItineraryBreakfast() {
  return <li className="planner-stop planner-stop-pause">
    <div className="planner-stop-node-col">
      <span className="planner-stop-number" aria-hidden="true"><Coffee size={13} /></span>
      <span className="planner-stop-stem" aria-hidden="true" />
    </div>
    <div className="planner-stop-body">
      <p className="planner-break"><strong>Ăn sáng</strong> {breakfastText()}</p>
    </div>
  </li>;
}

export type PlannerChosenLodging = { placeId: string; name: string };
type NearbyHomestay = { placeId: string; name: string; roadKm: number | null; driveMinutes: number | null; distanceKm: number; precise: boolean; areaName: string; minVndPerNight: number | null; maxVndPerNight: number | null; roomSummary: string | null };
const stayKmText = (km: number) => km < 1 ? "dưới 1 km" : kmText(km * 1000);
/** Road distance when routed; an area-only stay is never shown as "0 km". */
const distanceText = (item: NearbyHomestay) => !item.precise
  ? "chưa rõ vị trí chính xác"
  : item.roadKm != null && item.driveMinutes != null
    ? `${stayKmText(item.roadKm)} đường đi · khoảng ${item.driveMinutes} phút`
    : `khoảng ${stayKmText(item.distanceKm)} đường chim bay`;
const mapsUrl = (item: NearbyHomestay) => buildPlacePreviewExternalUrl({ kind: "GOOGLE_PLACE", name: item.name, placeId: item.placeId });
const vndShort = (vnd: number) => `${Math.round(vnd / 1000).toLocaleString("vi-VN")}k`;
const priceText = (item: NearbyHomestay) => item.minVndPerNight == null
  ? "chưa có giá"
  : item.maxVndPerNight != null && item.maxVndPerNight !== item.minVndPerNight
    ? `${vndShort(item.minVndPerNight)}–${vndShort(item.maxVndPerNight)}/đêm`
    : `${vndShort(item.minVndPerNight)}/đêm`;

/**
 * Night pause with up to three crawled homestays near the day's last stop. Choosing one is a note for the saved trip,
 * never a booking and never a Validator input; choosing it again clears it.
 */
export function ItineraryNightRest({ fromMinute, near, transport, chosen, onChoose }: {
  fromMinute: number;
  near?: { latitude: number; longitude: number } | null;
  /** The trip's vehicle: drive times to each homestay depend on it. */
  transport?: "MOTORCYCLE" | "CAR";
  chosen?: PlannerChosenLodging | null;
  onChoose?: (lodging: PlannerChosenLodging | null) => void;
}) {
  const [state, setState] = useState<{ status: "idle" | "loading" | "ready" | "error"; items: NearbyHomestay[] }>({ status: "idle", items: [] });
  const latitude = near?.latitude, longitude = near?.longitude;
  useEffect(() => {
    if (!onChoose || latitude == null || longitude == null) return;
    const controller = new AbortController();
    setState({ status: "loading", items: [] });
    fetch(`/api/trips/nearby-homestays?lat=${latitude}&lng=${longitude}&transport=${transport ?? "MOTORCYCLE"}`, { signal: controller.signal })
      .then(response => response.json())
      .then((body: { success?: boolean; data?: { items?: NearbyHomestay[] } }) => setState(body.success && body.data?.items ? { status: "ready", items: body.data.items } : { status: "error", items: [] }))
      .catch(() => { if (!controller.signal.aborted) setState({ status: "error", items: [] }); });
    return () => controller.abort();
  }, [latitude, longitude, transport, onChoose]);

  return <li className="planner-stop planner-stop-pause">
    <div className="planner-stop-node-col">
      <span className="planner-stop-number" aria-hidden="true"><Moon size={13} /></span>
      <span className="planner-stop-stem" aria-hidden="true" />
    </div>
    <div className="planner-stop-body">
      <p className="planner-break"><strong>Nghỉ tối</strong> {nightRestText(fromMinute)} · {chosen ? <>nghỉ tại <strong>{chosen.name}</strong></> : "chưa chọn nơi nghỉ"}</p>
      {onChoose && state.status === "loading" && <p className="planner-lodging-note" role="status">Đang tìm homestay gần đây…</p>}
      {onChoose && state.status === "error" && <p className="planner-lodging-note" role="status">Chưa tải được gợi ý homestay. Bạn vẫn có thể lưu và chọn chỗ nghỉ sau.</p>}
      {onChoose && state.status === "ready" && (state.items.length
        ? <div className="planner-lodging" role="group" aria-label="Gợi ý homestay cho đêm này">
            <div className="planner-lodging-head">
              <span className="planner-lodging-title">Chọn chỗ nghỉ đêm nay</span>
              {/* One area for every card: say it once here instead of three times. */}
              {new Set(state.items.map(item => item.areaName)).size === 1 && <span className="planner-lodging-area">Khu {state.items[0]!.areaName}</span>}
            </div>
            <ul className="planner-lodging-list">
              {state.items.map(item => {
                const selected = chosen?.placeId === item.placeId;
                const url = mapsUrl(item);
                return <li key={item.placeId} className="planner-lodging-row">
                  <button type="button" className="planner-lodging-option" aria-pressed={selected}
                    onClick={() => onChoose(selected ? null : { placeId: item.placeId, name: item.name })}>
                    <span className="planner-lodging-check" aria-hidden="true">{selected && <Check size={14} strokeWidth={3} />}</span>
                    <span className="planner-lodging-name">{item.name}</span>
                    <span className="planner-lodging-price">{priceText(item)}</span>
                    <span className="planner-lodging-meta">
                      {new Set(state.items.map(other => other.areaName)).size > 1 && `Khu ${item.areaName} · `}{distanceText(item)}
                    </span>
                  </button>
                  {url && <a className="planner-lodging-map" href={url} target="_blank" rel="noopener noreferrer" aria-label={`Xem ${item.name} trên Google Maps (mở tab mới)`}>
                    <MapPin size={16} aria-hidden="true" /><span className="planner-lodging-map-text">Bản đồ</span>
                  </a>}
                </li>;
              })}
            </ul>
            <span className="planner-lodging-note">Giá tham khảo, chưa đặt phòng. Quãng đường tính từ điểm cuối ngày, xem “Bản đồ” để biết đường đi.</span>
          </div>
        : <p className="planner-lodging-note">Chưa có homestay trong dữ liệu gần điểm này.</p>)}
    </div>
  </li>;
}

const visitTimeText = (stop: PlannerStop) =>
  stop.arrivalMinute === null && stop.departureMinute === null ? "Chưa xác định giờ" : `${clockText(stop.arrivalMinute)} – ${clockText(stop.departureMinute)}`;

export const clockText = (minute: number | null) =>
  formatClockMinute(minute, { fallback: "Chưa xác định" });

export const durationText = (minutes: number) =>
  `${Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)} giờ ` : ""}${minutes % 60 ? `${minutes % 60} phút` : ""}`.trim();

const statuses: Record<CheckStatus, { label: string; Icon: typeof CheckCircle2 }> = {
  PASS: { label: "Đáp ứng", Icon: CheckCircle2 },
  VIOLATION: { label: "Vi phạm", Icon: XCircle },
  INSUFFICIENT_DATA: { label: "Chưa đủ dữ liệu", Icon: AlertTriangle },
};

export function ValidationBadge({ status }: { status: CheckStatus }) {
  const { label, Icon } = statuses[status];
  return (
    <span className={`planner-badge planner-badge-${status.toLowerCase()}`}>
      <Icon size={12} aria-hidden="true" />
      {label}
    </span>
  );
}

/**
 * Thumbnail rendering:
 * ONLY renders when there is a real image URL.
 * NEVER renders a placeholder box if the image is missing, preserving full width for text.
 */
export function DestinationImage({ stop, large = false }: { stop: PlannerStop; large?: boolean }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (!stop.destination.image?.url || stop.destination.image.url === failedUrl) {
    return (
      <div
        className={large ? "planner-photo planner-photo-large planner-photo-empty" : "planner-photo planner-photo-empty"}
        aria-hidden="true"
      >
        <MapPin size={large ? 20 : 16} className="planner-photo-icon" />
      </div>
    );
  }
  return (
    <img
      className={large ? "planner-photo planner-photo-large" : "planner-photo"}
      src={stop.destination.image.url}
      alt={stop.destination.image.alt || stop.destination.name}
      loading="lazy"
      onError={() => setFailedUrl(stop.destination.image!.url)}
      // Server-rendered images can fail before hydration, when onError is not yet attached.
      ref={(image) => { if (image?.complete && !image.naturalWidth) setFailedUrl(image.getAttribute("src")); }}
    />
  );
}

/**
 * Compact Header:
 * Clean metadata chips + accessible paragraph for screen readers.
 * Preserves .planner-summary selector for integration tests.
 */
export function TripSummaryBar({
  requirement,
  days,
  embedded = false,
  onBack,
  disabled = false,
}: {
  requirement: TripRequirementInput;
  days?: PlannerDay[];
  embedded?: boolean;
  onBack?: () => void;
  disabled?: boolean;
}) {
  const { durationDays, transport, pace, companions, interests, startDate } = requirement;
  const endDate = days?.at(-1)?.date;
  const Heading = embedded ? "h2" : "h1";

  const transportLabel = transport === "CAR" ? "Ô tô" : "Xe máy";
  const paceLabel = pace
    ? PACE_OPTIONS.find((option) => option.value === pace)?.label ?? "Nhịp độ vừa phải"
    : "Nhịp độ vừa phải";
  const companionLabel = companions
    ? `${companions.groupSize} người (${COMPANION_OPTIONS.find((option) => option.value === companions.type)?.label ?? "Nhóm"})`
    : null;
  const interestsList = interests.length
    ? interests
        .map((interest) => INTEREST_OPTIONS.find((option) => option.value === interest)?.label)
        .filter(Boolean)
    : [];

  const totalStops = days?.reduce((sum, d) => sum + d.stops.length, 0);

  const dateRangeText = startDate
    ? `${formatVietnameseDate(startDate)} – ${endDate ? formatVietnameseDate(endDate) : "theo ngày bắt đầu"}`
    : `Ngày 1 – Ngày ${durationDays}`;

  return (
    <header className="planner-summary" aria-label="Tóm tắt chuyến đi">
      {onBack && (
        <button
          type="button"
          className="planner-back-btn"
          onClick={onBack}
          disabled={disabled}
          aria-label="Quay lại chỉnh nhu cầu"
        >
          <ArrowLeft size={15} aria-hidden="true" />
          <span>Chỉnh nhu cầu</span>
        </button>
      )}

      <div className="planner-summary-main">
        <Heading className="planner-title">Hành trình Hà Giang · {durationDays} ngày</Heading>
        <div className="planner-metadata" aria-label="Thông số chuyến đi">
          <span>{transportLabel}</span>
          <span className="planner-meta-sep" aria-hidden="true">·</span>
          <span>{paceLabel}</span>
          {totalStops !== undefined && totalStops > 0 && (
            <>
              <span className="planner-meta-sep" aria-hidden="true">·</span>
              <span>{totalStops} điểm đến</span>
            </>
          )}
          {companionLabel && (
            <>
              <span className="planner-meta-sep" aria-hidden="true">·</span>
              <span>{companionLabel}</span>
            </>
          )}
          {startDate && (
            <>
              <span className="planner-meta-sep" aria-hidden="true">·</span>
              <span>{dateRangeText}</span>
            </>
          )}
          {interestsList.length > 0 && (
            <>
              <span className="planner-meta-sep" aria-hidden="true">·</span>
              <span>{interestsList.join(", ")}</span>
            </>
          )}
        </div>
      </div>
    </header>
  );
}

/**
 * Compact Warning Notice:
 * 1-line banner across the page with a clean status and "Xem chi tiết" action.
 */
export function WarningNoticeRow({
  proposal,
}: {
  proposal: PlannerResult;
  onOpenValidationSheet?: () => void;
}) {
  let message = "";
  if (proposal.status === "PROPOSAL_READY") {
    message = "Đề xuất đáp ứng các kiểm tra hiện tại; chưa được lưu chính thức.";
  } else if (proposal.status === "NO_FEASIBLE_ITINERARY") {
    message = "Chưa thể bố trí một lịch trình đáp ứng tất cả ràng buộc. Hãy xem các mục cần điều chỉnh.";
  } else {
    message = "Đề xuất còn dữ liệu chưa được xác minh. Hãy xem các cảnh báo trước khi sử dụng.";
  }

  return (
    <div
      className="sr-only"
      role="status"
      aria-live="polite"
    >
      <span>{message}</span>
    </div>
  );
}

/**
 * Refined Day Tabs:
 * Editorial journey tabs with day label, stop count, and accessible keyboard navigation.
 */
export function ItineraryDayTabs({
  days,
  selectedDay,
  onChange,
}: {
  days: PlannerDay[];
  selectedDay: number;
  onChange: (day: number) => void;
}) {
  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next = index;
    if (event.key === "ArrowRight") next = (index + 1) % days.length;
    else if (event.key === "ArrowLeft") next = (index + days.length - 1) % days.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = days.length - 1;
    else return;
    event.preventDefault();
    onChange(days[next]!.day);
    (event.currentTarget.parentElement?.children[next] as HTMLButtonElement | undefined)?.focus();
  }

  return (
    <div className="planner-day-tabs" role="tablist" aria-label="Chọn ngày trong lịch trình">
      {days.map((day, index) => (
        <button
          id={`planner-tab-${day.day}`}
          key={day.day}
          role="tab"
          aria-selected={selectedDay === day.day}
          aria-controls="planner-day-panel"
          tabIndex={selectedDay === day.day ? 0 : -1}
          onClick={() => onChange(day.day)}
          onKeyDown={(event) => navigate(event, index)}
          className={`planner-day-tab ${selectedDay === day.day ? "is-active" : ""}`}
        >
          <span className="planner-day-tab-title">NGÀY {day.day}</span>
          <span className="planner-day-tab-count">{day.stops.length} điểm</span>
          <small className="planner-day-tab-date">
            {day.date ? formatVietnameseDate(day.date) : "Ngày tương đối"}
          </small>
        </button>
      ))}
    </div>
  );
}

const kmText = (meters: number) => `${(meters / 1000).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} km`;

/**
 * Compact Route Summary:
 * Editorial header & metadata strip under day tabs:
 * "Ngày 1 · 3 điểm · 175,7 km · khoảng 2 giờ di chuyển"
 */
export function TripOverviewCard({ day, journeyPlan }: { day: PlannerDay; journeyPlan?: import("@/modules/trip-origin/journey-route-contract").JourneyPlan | null }) {
  const distanceStr =
    day.distanceMeters === null
      ? "Chưa đủ dữ liệu"
      : `${(day.distanceMeters / 1000).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} km`;
  const travelStr =
    day.travelSeconds === null
      ? "Chưa đủ dữ liệu"
      : day.travelSeconds
        ? durationText(Math.ceil(day.travelSeconds / 60))
        : "Không có chặng nối";

  return (
    <div className="planner-overview" aria-label="Tổng quan hành trình ngày">
      {journeyPlan && <div className="planner-journey-totals" aria-label="Tổng toàn hành trình">
        <p><span>Chạy xe:</span> <strong>{journeyPlan.totals.drivingSeconds == null ? "Chưa đủ dữ liệu" : durationText(Math.ceil(journeyPlan.totals.drivingSeconds / 60))}</strong></p>
        <p><span>Nghỉ ven đường:</span> <strong>{journeyPlan.totals.restMinutes == null ? "Chưa đủ dữ liệu" : `${journeyPlan.totals.restMinutes} phút`}</strong></p>
        <p><span>Tổng chặng:</span> <strong>{journeyPlan.totals.distanceMeters == null ? "Chưa đủ dữ liệu" : kmText(journeyPlan.totals.distanceMeters)}</strong></p>
        <small>Chưa tính đường ra/vào nơi nghỉ; chưa bao gồm thời gian nhận/trả phòng lưu trú.</small>
      </div>}
      <div className="planner-overview-day-heading">
        <h3 className="planner-day-title">Ngày {day.day}</h3>
        <span className="planner-day-subdate">
          {day.date ? formatVietnameseDate(day.date) : "Ngày tương đối"}
        </span>
      </div>
      <p className="planner-overview-meta-line">
        <span>{day.stops.length} điểm dừng</span>
        <span className="planner-meta-sep" aria-hidden="true">·</span>
        <span>{distanceStr}</span>
        <span className="planner-meta-sep" aria-hidden="true">·</span>
        <span>{travelStr.includes("Chưa") ? travelStr : `khoảng ${travelStr} di chuyển`}</span>
      </p>
    </div>
  );
}

/**
 * Itinerary Visit Item:
 * Modern Travel & Editorial timeline item:
 * Clean thumbnail, editorial typography, quiet metadata, and connected route connector.
 */
export function ItineraryStopCard({
  stop,
  selected,
  onSelect,
  nextStop,
  lunch,
}: {
  stop: PlannerStop;
  selected: boolean;
  onSelect: (id: string) => void;
  nextStop?: PlannerStop;
  lunch?: { from: number; to: number } | null;
}) {
  return (
    <li className={`planner-stop ${selected ? "is-selected" : ""}`}>
      {/* Vertical timeline node & connecting stem */}
      <div className="planner-stop-node-col">
        <span className="planner-stop-number" aria-hidden="true">
          {stop.order}
        </span>
        <span className="planner-stop-stem" aria-hidden="true" />
      </div>

      <div className="planner-stop-body">
        {/* Time row above stop name */}
        <div className="planner-stop-time-row">
          <span className="planner-stop-time">
            <Clock size={12} aria-hidden="true" />
            <span>{visitTimeText(stop)}</span>
          </span>
          {stop.validationStatus !== "PASS" && (
            <span
              className="planner-stop-warn-hint"
              title={statuses[stop.validationStatus].label}
              aria-label={statuses[stop.validationStatus].label}
            >
              <AlertTriangle size={12} aria-hidden="true" />
              <span className="sr-only">{statuses[stop.validationStatus].label}</span>
            </span>
          )}
          {stop.validationStatus === "PASS" && (
            <span className="sr-only">Đáp ứng</span>
          )}
        </div>

        {/* Destination Card item */}
        <button
          type="button"
          className="planner-stop-select"
          aria-pressed={selected}
          onClick={() => onSelect(stop.destination.id)}
        >
          <DestinationImage stop={stop} large />

          <div className="planner-stop-content">
            <div className="planner-stop-heading">
              <h4 className="planner-stop-name">{stop.destination.name}</h4>
              {stop.destination.external && <span className="planner-stop-external">{EXTERNAL_PLACE_LABEL}</span>}
            </div>

            <div className="planner-stop-meta">
              {stop.destination.area || stop.destination.address ? (
                <span className="planner-stop-area">
                  <MapPin size={12} aria-hidden="true" />
                  <span>{stop.destination.area || stop.destination.address}</span>
                </span>
              ) : null}
              <span className="planner-meta-sep" aria-hidden="true">·</span>
              <span className="planner-stop-duration">{durationText(stop.visitDurationMinutes)} dừng chân{stop.destination.external ? ` (${EXTERNAL_STAY_ESTIMATE_LABEL})` : ""}</span>
              {stop.destination.external && <span className="planner-stop-source">{EXTERNAL_PLACE_SOURCE_LABEL}</span>}
            </div>
          </div>
        </button>

        {lunch && (
          <p className="planner-break">
            <UtensilsCrossed size={13} aria-hidden="true" />
            <strong>Nghỉ trưa</strong> {clockText(lunch.from)} – {clockText(lunch.to)}
          </p>
        )}

        {/* Route Segment connector between stops */}
        {nextStop?.inbound && (
          <div className="planner-route-segment" aria-label="Đoạn đường di chuyển">
            <div className="planner-route-pill">
              <span className="planner-route-arrow" aria-hidden="true">↓</span>
              <span className="planner-route-text">
                {nextStop.inbound.status === "VERIFIED"
                  ? `${durationText(Math.ceil(nextStop.inbound.durationSeconds! / 60))} · ${(nextStop.inbound.distanceMeters! / 1000).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} km`
                  : "Chưa có thời gian di chuyển đã xác minh"}
              </span>
            </div>
          </div>
        )}
      </div>
    </li>
  );
}

/**
 * Ultra-compact Floating Destination Card on Map:
 * Sits in bottom corner, small footprint, no image duplication, doesn't hide map route.
 */
export function DestinationPreviewCard({
  stop,
  onClose,
}: {
  stop: PlannerStop | undefined;
  onClose?: () => void;
}) {
  if (!stop) return null;

  return (
    <aside className="planner-preview planner-floating-card" aria-label={`Chi tiết ${stop.destination.name}`}>
      <div className="planner-floating-header">
        <div className="planner-floating-title-row">
          <span className="planner-floating-num" aria-hidden="true">{stop.order}</span>
          <div className="planner-floating-titles">
            <h4 className="planner-floating-name">{stop.destination.name}</h4>
            <p className="planner-floating-sub">
              {visitTimeText(stop)}
              {stop.destination.area ? ` · ${stop.destination.area}` : ""}
              {stop.destination.external ? ` · ${EXTERNAL_PLACE_LABEL} · ${durationText(stop.visitDurationMinutes)} ${EXTERNAL_STAY_ESTIMATE_LABEL} · ${EXTERNAL_PLACE_SOURCE_LABEL}` : ""}
            </p>
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            className="planner-floating-close"
            onClick={onClose}
            aria-label="Đóng thông tin điểm đến"
          >
            <X size={15} aria-hidden="true" />
          </button>
        )}
      </div>

      {!stop.destination.external && <div className="planner-floating-footer">
        <a
          className="planner-detail-link"
          href={`/destinations/${encodeURIComponent(stop.destination.id)}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          <span>Xem chi tiết</span>
          <ArrowRight size={13} aria-hidden="true" />
        </a>
      </div>}
    </aside>
  );
}

export const HA_GIANG_VALIDATION_SCOPE_TEXT =
  "Đã kiểm tra phần tham quan ở Hà Giang (giờ mở cửa, thời lượng, thời gian chạy xe, chồng lấn). Chặng máy bay và xe khách chưa được kiểm tra.";

/**
 * Compact Validator Summary Row:
 * 1 single row trigger below the timeline.
 */
export function ItineraryValidationPanel({
  checks,
  onOpenSheet,
}: {
  checks: PlannerResult["checks"];
  onOpenSheet?: () => void;
}) {
  const passCount = checks.filter((c) => c.status === "PASS").length;
  const violationCount = checks.filter((c) => c.status === "VIOLATION").length;
  const insufficientCount = checks.filter((c) => c.status === "INSUFFICIENT_DATA").length;
  const needReview = violationCount + insufficientCount;

  const summary = (
    <div className="planner-val-left">
      <ShieldCheck size={16} className="planner-val-icon" aria-hidden="true" />
      <strong className="planner-val-title">Kiểm tra lịch trình</strong>{" "}
      <span className="planner-val-pill">
        {passCount} đạt{needReview > 0 ? ` · ${needReview} cần xem lại` : ""}
      </span>
    </div>
  );

  return (
    <section className="planner-validation" aria-label="Kiểm tra lịch trình">
      {/* "Xem chi tiết" only where a details sheet exists; the assistant's Kiểm tra tab already lists the details. */}
      {onOpenSheet ? (
        <button type="button" className="planner-validation-summary-row" onClick={onOpenSheet} aria-haspopup="dialog">
          {summary}
          <div className="planner-val-right">
            <span>Xem chi tiết</span>
            <ChevronRight size={15} aria-hidden="true" />
          </div>
        </button>
      ) : (
        <div className="planner-validation-summary-row">{summary}</div>
      )}
      <p className="planner-sheet-subtitle" data-testid="validation-scope-note">
        {HA_GIANG_VALIDATION_SCOPE_TEXT}
      </p>
    </section>
  );
}

/**
 * Slide-over Side Sheet: Full details of the 5 validation checks and any warnings.
 */
export function ValidationSheet({
  isOpen,
  onClose,
  checks,
  warnings,
  proposal,
}: {
  isOpen: boolean;
  onClose: () => void;
  checks: PlannerResult["checks"];
  warnings: PlannerResult["warnings"];
  proposal?: PlannerResult;
}) {
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    const orig = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeBtnRef.current?.focus();
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = orig;
    };
  }, [isOpen, onClose]);

  const labels: Record<string, string> = {
    OPENING_HOURS: "Giờ mở cửa",
    MINIMUM_DURATION: "Thời lượng tối thiểu",
    TRAVEL_TIME: "Thời gian di chuyển",
    SCHEDULE_CONFLICTS: "Xung đột lịch trình",
    MOBILITY: "Khả năng tiếp cận",
  };

  // Portaled to <body>: inside the chat, an ancestor stacking context let the site header paint over the panel.
  const sheet = (
    <div className="planner-page planner-sheet-portal"><div
      className={`planner-sheet-backdrop ${isOpen ? "is-open" : ""}`}
      onClick={onClose}
      role="presentation"
      aria-hidden={!isOpen}
    >
      <div
        className="planner-sheet-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="planner-val-sheet-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="planner-sheet-header">
          <div>
            <h2 id="planner-val-sheet-title" className="planner-sheet-title">
              Kiểm tra lịch trình
            </h2>
            <p className="planner-sheet-subtitle">
              {HA_GIANG_VALIDATION_SCOPE_TEXT}
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="planner-sheet-close-btn"
            onClick={onClose}
            aria-label="Đóng bảng kiểm tra"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="planner-sheet-body">
          <ul className="planner-sheet-check-list">
            {checks.map((check) => {
              const statusInfo = statuses[check.status];
              const StatusIcon = statusInfo.Icon;
              return (
                <li key={check.key} className={`planner-sheet-check planner-check-${check.status.toLowerCase()}`}>
                  <div className="planner-sheet-check-head">
                    <StatusIcon size={16} className="planner-sheet-status-icon" aria-hidden="true" />
                    <strong>{labels[check.key] ?? check.key}</strong>
                    <ValidationBadge status={check.status} />
                  </div>

                  {check.issues.length > 0 ? (
                    <ul className="planner-sheet-issues">
                      {check.issues.map((issue, idx) => (
                        <li key={idx}>
                          {issue.day ? `Ngày ${issue.day}: ` : ""}
                          {issue.message}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="planner-sheet-check-ok">Không phát hiện vi phạm.</p>
                  )}
                </li>
              );
            })}
          </ul>

          {warnings.length > 0 && (
            <div className="planner-sheet-warnings">
              <h3>Lưu ý cho đề xuất này ({warnings.length})</h3>
              <ul>
                {warnings.map((w, idx) => (
                  <li key={idx}>{w.message}</li>
                ))}
              </ul>
            </div>
          )}

          {proposal && <OptimizationTracePanel proposal={proposal} />}
        </div>

        <div className="planner-sheet-footer">
          <button type="button" className="planner-sheet-confirm-btn" onClick={onClose}>
            Đã hiểu
          </button>
        </div>
      </div>
    </div></div>
  );
  return mounted ? createPortal(sheet, document.body) : sheet;
}

/**
 * Standard PlannerActions: Kept for backwards compatibility with tests.
 */
export function PlannerActions({
  busy,
  disabled = false,
  onBack,
  onRegenerate,
}: {
  busy: boolean;
  disabled?: boolean;
  onBack: () => void;
  onRegenerate: () => void;
}) {
  return (
    <div className="planner-actions">
      <button type="button" onClick={onBack} disabled={busy || disabled}>
        <ArrowLeft size={15} aria-hidden="true" />
        Chỉnh sửa nhu cầu
      </button>
      <button type="button" onClick={onRegenerate} disabled={busy || disabled}>
        <RotateCcw size={15} aria-hidden="true" />
        {busy ? "Đang tạo đề xuất…" : "Tạo lại lịch trình"}
      </button>
    </div>
  );
}


/** Explains why clocks are unknown and Save is blocked, and how to fix it. Unknown is never defaulted. */
export function JourneyMissingNotice({ journey, returnOnly, onBack }: { journey: TripJourney | null | undefined; returnOnly: boolean; onBack: () => void }) {
  const missing = missingJourneyFields(journey, returnOnly);
  if (!missing.length) return null;
  return <div className="planner-journey-missing" role="status">
    <div>
      <strong>Chưa thể tính đủ giờ và lưu chuyến đi</strong>
      <ul>{missing.map(field => <li key={field}>{JOURNEY_MISSING_LABELS[field]}</li>)}</ul>
    </div>
    <button type="button" onClick={onBack}>Bổ sung thông tin</button>
  </div>;
}

type BoundaryLeg = { route: import("@/modules/trip-origin/journey-route-contract").JourneyRoute; restMinutes: number | null };
const journeyClock = (minute: number | null) => formatClockMinute(minute, { fallback: "Chưa đủ dữ liệu" });
function BoundaryMetrics({ leg }: { leg?: BoundaryLeg }) {
  return <p className="planner-boundary-metrics">{leg?.route.status === "VERIFIED" ? `${durationText(Math.ceil(leg.route.durationSeconds! / 60))} · ${kmText(leg.route.distanceMeters!)}` : "Chưa đủ dữ liệu đường đi"} · nghỉ ven đường: {leg?.restMinutes == null ? "Chưa đủ dữ liệu" : `+${leg.restMinutes} phút`}</p>;
}
export function shouldShowHaGiangArrivalPrep(input: {
  originLabel?: string | null;
  outboundDistanceMeters?: number | null;
  hasAccessLeg?: boolean;
}): boolean {
  // A hub already in Hà Giang is reached on the travel day, so preparation belongs there, not on Day 1.
  if (input.hasAccessLeg) return !isHaGiangLabel(input.originLabel);
  if (input.outboundDistanceMeters != null && input.outboundDistanceMeters >= 50_000) return true;
  if (!input.originLabel?.trim()) return false;
  return !isHaGiangLabel(input.originLabel);
}
export function isHaGiangLabel(label: string | null | undefined): boolean {
  const lower = label?.trim().toLowerCase() ?? "";
  return lower.includes("hà giang") || lower.includes("ha giang");
}
/** `leg: null` hides the route metrics line (a marker with no routed leg of its own). */
export function BoundaryStop({ time, title, originLabel, leg, children }: { time: string; title: string; originLabel: string; leg?: BoundaryLeg | null; children?: import("react").ReactNode }) {
  return <li className="planner-stop planner-stop-boundary">
    <div className="planner-stop-node-col">
      <span className="planner-stop-number" aria-hidden="true"><House size={13} /></span>
      <span className="planner-stop-stem" aria-hidden="true" />
    </div>
    <div className="planner-stop-body">
      <div className="planner-stop-time-row"><span className="planner-stop-time"><Clock size={12} aria-hidden="true" /><span>{time}</span></span></div>
      <div className="planner-boundary-card"><strong>{title}</strong><p>{originLabel}</p>{leg !== null && <BoundaryMetrics leg={leg} />}{children}</div>
    </div>
  </li>;
}
function shiftIsoDateShort(iso: string | null | undefined, deltaDays: number): string | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + deltaDays);
  const next = date.toISOString().slice(0, 10);
  return `${next.slice(8, 10)}/${next.slice(5, 7)}`;
}

export function isDestinationOutsideHaGiangCity(input: {
  latitude?: number | null;
  longitude?: number | null;
  area?: string | null;
} | null | undefined): boolean {
  if (!input) return false;
  if (
    typeof input.latitude === "number"
    && typeof input.longitude === "number"
    && Number.isFinite(input.latitude)
    && Number.isFinite(input.longitude)
  ) {
    return haversine({ latitude: input.latitude, longitude: input.longitude }, HA_GIANG_CITY_CENTER) > 15;
  }
  const area = input.area?.trim().toLowerCase() ?? "";
  if (!area || area === "khu vực hà giang" || area === "tp hà giang" || area === "hà giang") return false;
  return true;
}

export function ItineraryOriginDepartureCard({
  originLabel,
  destinationLabel,
  startMinute,
  outboundLeg,
  showArrivalPrep = false,
  hasAccessLeg = false,
  departDate = null,
  departPriorEvening = false,
  destinationOutsideHaGiangCity = false,
}: {
  originLabel: string;
  destinationLabel?: string | null;
  startMinute: number | null;
  outboundLeg?: BoundaryLeg;
  showArrivalPrep?: boolean;
  hasAccessLeg?: boolean;
  departDate?: string | null;
  departPriorEvening?: boolean;
  /** True when direct self-drive outbound leg goes straight to an attraction > 15 km beyond TP Hà Giang (e.g. Du Già, Bắc Mê). */
  destinationOutsideHaGiangCity?: boolean;
}) {
  const arrivalMinute =
    startMinute != null && outboundLeg?.route.status === "VERIFIED" && outboundLeg.route.durationSeconds != null
      ? startMinute + Math.ceil(outboundLeg.route.durationSeconds / 60) + (outboundLeg.restMinutes ?? 0)
      : null;
  const routeText = destinationLabel?.trim()
    ? `${originLabel} → ${destinationLabel.trim()}`
    : originLabel;
  const isOvernightSelfDrive = Boolean(!hasAccessLeg && arrivalMinute != null && arrivalMinute >= 1440);
  const directFarSelfDrive = Boolean(!hasAccessLeg && destinationOutsideHaGiangCity && destinationLabel?.trim());
  const renderHaGiangPrep = showArrivalPrep && !directFarSelfDrive;
  const priorShort = departPriorEvening ? shiftIsoDateShort(departDate, -1) : null;
  const day1Short = departPriorEvening ? shiftIsoDateShort(departDate, 0) : null;
  const departureTimeLabel = departPriorEvening && startMinute != null
    ? `Xuất phát: ${formatClockHhMm(startMinute)} (tối hôm trước${priorShort ? `, ${priorShort}` : ""})`
    : `Xuất phát: ${journeyClock(startMinute)}`;
  const arrivalClockText = arrivalMinute == null
    ? null
    : departPriorEvening && arrivalMinute >= 1440
      ? `~${formatClockHhMm(arrivalMinute)} (sáng Ngày 1${day1Short ? `, ${day1Short}` : ""})`
      : `~${journeyClock(arrivalMinute)}`;

  return (
    <BoundaryStop
      time={departureTimeLabel}
      title={showArrivalPrep ? "Chặng lên Hà Giang · Nơi xuất phát hành trình" : hasAccessLeg ? "Khởi hành · Điểm tập kết" : "Khởi hành · Nơi xuất phát hành trình"}
      originLabel={routeText}
      leg={outboundLeg}
    >
      {isOvernightSelfDrive && (
        <div className="planner-overnight-safety-alert" data-testid="overnight-self-drive-warning" role="alert">
          <AlertTriangle size={14} aria-hidden="true" />
          <span>
            <strong>Cảnh báo an toàn lái xe xuyên đêm:</strong> tự lái xe qua nửa đêm có nguy cơ mệt mỏi, hạn chế tầm nhìn và sương mù đường đèo. Bạn nên cân nhắc đổi sang xe khách đêm hoặc khởi hành sáng sớm.
          </span>
        </div>
      )}
      {directFarSelfDrive && arrivalClockText != null && (
        <p className="planner-boundary-metrics" data-testid="direct-outbound-arrival">
          Dự kiến tới {destinationLabel!.trim()}: {arrivalClockText}
        </p>
      )}
      {renderHaGiangPrep && (
        <ArrivalPrepBlock selfDrive={!hasAccessLeg}>
          {arrivalClockText != null && (
            <p className="planner-boundary-metrics">
              Dự kiến tới khu vực cửa ngõ Hà Giang: {arrivalClockText}
            </p>
          )}
        </ArrivalPrepBlock>
      )}
      {renderHaGiangPrep && hasAccessLeg && (
        <p className="planner-boundary-note">
          Lưu ý: xe khách/tàu/máy bay đưa tới Hà Nội hoặc trung tâm TP Hà Giang, sau đó mới chuyển sang xe di chuyển các điểm đồi núi.
        </p>
      )}
    </BoundaryStop>
  );
}
/** Glossary: Arrival preparation step — flexible, never a locked time block. */
export function ArrivalPrepBlock({ children, selfDrive = false }: { children?: ReactNode; selfDrive?: boolean }) {
  return (
    <div className="planner-boundary-prep" data-testid="arrival-prep-ha-giang">
      {children}
      <div className="planner-boundary-prep-head">
        <strong>Chuẩn bị tại TP Hà Giang</strong>
        <span className="planner-flex-badge">linh động</span>
      </div>
      <p className="planner-boundary-note">
        {selfDrive
          ? "Nghỉ nhẹ, ăn uống, đổ xăng hoặc ghé gửi đồ tại trung tâm TP Hà Giang trước khi vào điểm tham quan đầu tiên (khung giờ linh động, không khóa cứng)."
          : "Về khách sạn nhận phòng hoặc gửi đồ, nhận và kiểm tra xe tại trung tâm TP Hà Giang, nghỉ nhẹ ăn uống trước khi vào điểm tham quan đầu tiên (khung giờ linh động, không khóa cứng)."}
      </p>
    </div>
  );
}
/** Glossary: Day departure marker for Day 2+. The time is the planned first drive's start, an estimate rather than a locked slot. */
export function ItineraryDayDepartureCard({ fromLabel, destinationLabel, startMinute }: { fromLabel: string; destinationLabel?: string | null; startMinute: number | null }) {
  const routeText = destinationLabel?.trim() ? `${fromLabel} → ${destinationLabel.trim()}` : fromLabel;
  return (
    <BoundaryStop
      time={startMinute == null ? "Xuất phát" : `Xuất phát: ~${journeyClock(startMinute)}`}
      title="Khởi hành · Nơi nghỉ đêm"
      originLabel={routeText}
      leg={null}
    />
  );
}
/** Start of a final day that is only the drive home; null for any other day. */
export function travelOnlyReturnStartMinute(legs: JourneyPlan["legs"] | null | undefined, day: number, dayCount: number, stopCount: number): number | null {
  if (day !== dayCount || dayCount < 2 || stopCount > 0) return null;
  return legs?.find(l => l.day === day && l.kind === "RETURN")?.startMinute ?? null;
}
/** Start minute of the day's first drive: the TRANSFER leg that reaches the day's first stop. */
export function dayDepartureMinute(legs: JourneyPlan["legs"] | null | undefined, day: number, firstStopId: string | null | undefined): number | null {
  if (!firstStopId) return null;
  const leg = legs?.find(l => l.day === day && l.kind === "TRANSFER" && l.to.kind === "ATTRACTION" && l.to.destinationId === firstStopId);
  return leg?.startMinute ?? null;
}
/**
 * ADR-63: no desired return clock to compare against (no "về muộn" note). ADR-61: `startMinute` shows when the drive
 * home starts; it is omitted when the day's departure marker already shows it.
 */
export function ItineraryOriginReturnCard({ originLabel, fromLabel, endMinute, returnLeg, startMinute, travelOnlyDay = false }: { originLabel: string; fromLabel?: string | null; endMinute: number | null; returnLeg?: BoundaryLeg; startMinute?: number | null; travelOnlyDay?: boolean }) {
  const routeText = fromLabel?.trim() ? `${fromLabel.trim()} → ${originLabel}` : originLabel;
  return (
    <BoundaryStop
      time={`${startMinute == null ? "" : `${travelOnlyDay ? "Xuất phát về" : "Rời điểm cuối"}: ${journeyClock(startMinute)} · `}Về đến nơi: ${journeyClock(endMinute)}`}
      title="Hoàn thành · Điểm kết thúc hành trình"
      originLabel={routeText}
      leg={returnLeg}
    />
  );
}
export function ItineraryTravelOnlyDayCard({ kind, originLabel, leg }: { kind: "OUTBOUND_ONLY" | "RETURN_ONLY"; originLabel: string; leg?: import("@/modules/trip-origin/journey-route-contract").JourneyPlan["legs"][number] }) {
  return <div className="planner-boundary-card planner-boundary-card-day"><strong>Chặng di chuyển {kind === "OUTBOUND_ONLY" ? "đi" : "về"}</strong><p>{kind === "OUTBOUND_ONLY" ? `${originLabel} → Hà Giang` : `Hà Giang → ${originLabel}`}</p><p>Khởi hành: {journeyClock(leg?.startMinute ?? null)} · Dự kiến đến: {journeyClock(leg?.endMinute ?? null)}</p><p>Nghỉ ven đường tự động: {leg?.restMinutes == null ? "Chưa đủ dữ liệu" : `+${leg.restMinutes} phút`}</p><p>Toàn bộ ngày dành cho hành trình đường dài. Mốc định tuyến là điểm tham quan, chưa tính đường ra/vào nơi nghỉ.</p></div>;
}
