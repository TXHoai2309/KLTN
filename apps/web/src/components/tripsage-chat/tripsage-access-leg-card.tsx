import { Bus, Check, Phone, Plane, TrainFront, Van } from "lucide-react";
import type { ReactNode } from "react";

import {
  ACCESS_MODE_LABELS,
  buildAccessDirectionSchedule,
  collectAccessLegWarnings,
  formatDurationVi,
  isSelfPaidSegment,
  type AccessLegPart,
  type TransportOptionSelection,
} from "@/modules/tripsage-chat/tripsage-access-leg";
import { formatVnd } from "@/modules/tripsage-chat/tripsage-cost";
import { buildTransitReferenceDisplay } from "@/modules/transit-catalog/transit-catalog-service";
import { CRAWLED_FLIGHTS_CATALOG } from "@/modules/crawler/crawled-flights-catalog.generated";
import { formatVietnamDateDdMmYyyy } from "@/modules/crawler/crawler-contract";
import { buildAccessLegBookingLinks, type ExternalBookingLink } from "./booking-links";
import { PinButton, type PinControl } from "./tripsage-pin-button";
import { isHaGiangLabel } from "@/components/trip-planner/planner-presentation";

const ICON: Record<keyof typeof ACCESS_MODE_LABELS, ReactNode> = {
  FLIGHT: <Plane size={14} aria-hidden="true" />,
  SLEEPER_BUS: <Bus size={14} aria-hidden="true" />,
  TRAIN: <TrainFront size={14} aria-hidden="true" />,
  SHUTTLE: <Van size={14} aria-hidden="true" />,
};
const formatDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const shortDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;

function shiftIsoDate(iso: string | null | undefined, deltaDays: number): string | null {
  if (!iso || !ISO_DATE_RE.test(iso)) return null;
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
}

function foldCompare(value: string | null | undefined): string {
  if (!value) return "";
  return value
    .normalize("NFKD")
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .replace(/đ/gu, "d")
    .replace(/Đ/gu, "D")
    .toLowerCase()
    .replace(/^(?:nha xe|xe khach)\s+/u, "")
    .replace(/[^a-z0-9]+/gu, " ")
    .trim();
}

function telHrefOf(hotline: string | null | undefined): string | null {
  if (!hotline) return null;
  const digits = hotline.replace(/\D/gu, "");
  return digits.length >= 8 ? `tel:${digits}` : null;
}

function matchCrawledFlightCorridor(
  homeCity: string | null | undefined,
  segments: readonly AccessLegPart["outbound"][number][],
) {
  const flightSeg = segments.find(s => s.mode === "FLIGHT");
  if (!flightSeg) return null;
  const hay = `${flightSeg.from} ${flightSeg.to} ${homeCity ?? ""}`.toUpperCase();
  const byCode = CRAWLED_FLIGHTS_CATALOG.corridors.find(c => hay.includes(c.originCode));
  if (byCode) return byCode;
  const lower = hay.toLowerCase();
  return CRAWLED_FLIGHTS_CATALOG.corridors.find(c => lower.includes(c.originCity.toLowerCase())) ?? null;
}

export function TransitCatalogReferenceBlock({
  homeCity,
  segments,
  direction,
  onSelectOption,
}: {
  homeCity?: string | null;
  segments: readonly AccessLegPart["outbound"][number][];
  direction?: "outbound" | "return";
  onSelectOption?: (selection: TransportOptionSelection) => void;
}) {
  const ref = buildTransitReferenceDisplay({ homeCity, segments, direction });
  const flightCorridor = matchCrawledFlightCorridor(homeCity, segments);
  if ((!ref || (!ref.coachLine && !ref.railLine)) && !flightCorridor) return null;

  const selectedBus = segments.find(s => s.mode === "SLEEPER_BUS");
  const selectedTrain = segments.find(s => s.mode === "TRAIN");
  const selectedFlight = segments.find(s => s.mode === "FLIGHT");
  const selectedCoachKey = foldCompare(selectedBus?.operatorName);
  const selectedTrainCode = selectedTrain?.trainCode?.toUpperCase() ?? "";
  const selectedAirlineKey = foldCompare(selectedFlight?.operatorName);
  const targetDir: "outbound" | "return" | "both" = direction ?? "both";
  const showPickupHint = Boolean(ref?.pickupHubLine && !selectedBus?.pickupSummary);

  return (
    <div className="tripsage-transit-ref" data-testid="transit-catalog-reference">
      {showPickupHint && (
        <p className="tripsage-transit-ref-row">
          <span className="tripsage-transit-ref-k">Điểm đón gợi ý:</span>{" "}
          <strong>{ref!.pickupHubLine}</strong>
          {ref!.matchedDistrict ? ` (khu vực ${ref!.matchedDistrict}, ${ref!.provinceName})` : ""}
        </p>
      )}

      {flightCorridor && (
        <div className="tripsage-transit-group">
          <p className="tripsage-transit-ref-row">
            <span className="tripsage-transit-ref-k">
              Chặng bay {flightCorridor.originCode} ⇄ HAN (Bay ~{flightCorridor.durationText}
              {flightCorridor.earliestDepartWindow && flightCorridor.latestDepartWindow
                ? ` · ${flightCorridor.earliestDepartWindow}–${flightCorridor.latestDepartWindow}`
                : ""}
              {" · "}cập nhật {formatVietnamDateDdMmYyyy(CRAWLED_FLIGHTS_CATALOG.generatedAt)}):
            </span>
          </p>
          {flightCorridor.airlineFares.length > 0 && (
            <details className="tripsage-transit-details">
              <summary className="tripsage-transit-summary">
                Xem hãng bay &amp; giá tham khảo ({flightCorridor.airlineFares.length} hãng)
              </summary>
              <ul className="tripsage-transit-list">
                {flightCorridor.airlineFares.map(fare => {
                  const isChosen = selectedAirlineKey.length > 0 && foldCompare(fare.airline) === selectedAirlineKey;
                  return (
                    <li
                      key={fare.airline}
                      className={`tripsage-transit-list-item${isChosen ? " is-selected" : ""}`}
                    >
                      <div className="tripsage-transit-item-main">
                        <strong>{fare.airline}</strong>
                        <span className="tripsage-transit-item-meta">
                          {fare.oneWayVnd != null ? `1 chiều từ ${formatVnd(fare.oneWayVnd)}` : ""}
                          {fare.roundTripVnd != null ? `${fare.oneWayVnd != null ? " · " : ""}Khứ hồi từ ${formatVnd(fare.roundTripVnd)}` : ""}
                        </span>
                      </div>
                      {onSelectOption && (
                        <button
                          type="button"
                          className={`tripsage-transit-pick-btn${isChosen ? " is-chosen" : ""}`}
                          aria-pressed={isChosen}
                          onClick={() =>
                            onSelectOption({
                              kind: "FLIGHT",
                              direction: "both",
                              airline: fare.airline,
                              oneWayVnd: fare.oneWayVnd,
                              roundTripVnd: fare.roundTripVnd,
                            })
                          }
                        >
                          {isChosen ? <><Check size={12} aria-hidden="true" /> Đang chọn</> : "Chọn"}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </details>
          )}
        </div>
      )}

      {ref?.railLine && (
        <div className="tripsage-transit-group">
          <p className="tripsage-transit-ref-row">
            <span className="tripsage-transit-ref-k">
              Tàu hỏa ({ref.railLine.corridorLabel} · ~{ref.railLine.railDistanceKm.toLocaleString("vi-VN")} km · {ref.railLine.durationText}):
            </span>{" "}
            <span>{ref.railLine.fareRange}</span>
            {" · "}
            <span>Mác tàu: {ref.railLine.trains}</span>
            {" · "}
            <a
              href={ref.railLine.sourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="tripsage-transit-ref-src"
            >
              {ref.railLine.sourceLabel} ({ref.railLine.crawledDate}) ↗
            </a>
          </p>
          {ref.railLine.trainItems.length > 0 && (
            <details className="tripsage-transit-details">
              <summary className="tripsage-transit-summary">
                Xem giờ chạy từng chuyến tàu ({ref.railLine.trainItems.length} chuyến)
              </summary>
              <ul className="tripsage-transit-list">
                {ref.railLine.trainItems.map(item => {
                  const isChosen = selectedTrainCode.length > 0 && item.code.toUpperCase() === selectedTrainCode;
                  return (
                    <li
                      key={item.code}
                      className={`tripsage-transit-list-item${isChosen ? " is-selected" : ""}`}
                    >
                      <div className="tripsage-transit-item-main">
                        <strong>Tàu {item.code}</strong>
                        <span className="tripsage-transit-item-meta">
                          {item.departTime}
                          {item.arriveTime ? ` → ${item.arriveTime}` : ""}
                          {item.durationText ? ` (${item.durationText})` : ""}
                        </span>
                      </div>
                      {onSelectOption && (
                        <button
                          type="button"
                          className={`tripsage-transit-pick-btn${isChosen ? " is-chosen" : ""}`}
                          aria-pressed={isChosen}
                          onClick={() =>
                            onSelectOption({
                              kind: "TRAIN",
                              direction: targetDir,
                              trainCode: item.code,
                              departTime: item.departTime,
                              durationMinutes: item.durationMinutes,
                              fareMinVnd: ref.railLine!.minVnd,
                              fareMaxVnd: ref.railLine!.maxVnd,
                            })
                          }
                        >
                          {isChosen ? <><Check size={12} aria-hidden="true" /> Đang chọn</> : "Chọn"}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </details>
          )}
        </div>
      )}

      {ref?.coachLine && (
        <div className="tripsage-transit-group">
          {!selectedBus?.operatorName && (
            <p className="tripsage-transit-ref-row">
              <span className="tripsage-transit-ref-k">
                Xe khách ({ref.coachLine.corridorLabel}):
              </span>{" "}
              {ref.coachLine.fareRange && <span>{ref.coachLine.fareRange}</span>}
              {" · "}
              <a
                href={ref.coachLine.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="tripsage-transit-ref-src"
              >
                {ref.coachLine.sourceLabel} ({ref.coachLine.crawledDate}) ↗
              </a>
            </p>
          )}
          {ref.coachLine.operatorItems.length > 0 && (
            <details className="tripsage-transit-details">
              <summary className="tripsage-transit-summary">
                Xem nhà xe, SĐT &amp; giờ xuất bến ({ref.coachLine.operatorItems.length} nhà xe)
                {selectedBus?.operatorName && (
                  <span className="tripsage-transit-summary-src"> · cập nhật {ref.coachLine.crawledDate}</span>
                )}
              </summary>
              <ul className="tripsage-transit-list">
                {ref.coachLine.operatorItems.map(op => {
                  const isChosen = selectedCoachKey.length > 0 && foldCompare(op.name) === selectedCoachKey;
                  return (
                    <li
                      key={op.name}
                      className={`tripsage-transit-list-item${isChosen ? " is-selected" : ""}`}
                    >
                      <div className="tripsage-transit-item-main">
                        <div className="tripsage-transit-item-title">
                          <strong>{op.name}</strong>
                          {op.vehicleType && <span className="tripsage-transit-badge">{op.vehicleType}</span>}
                          {op.hotline && op.telHref && (
                            <a href={op.telHref} className="tripsage-transit-tel">
                              {op.hotline}
                            </a>
                          )}
                        </div>
                        <div className="tripsage-transit-item-meta">
                          {op.fareRange && <span>{op.fareRange}</span>}
                          {op.clocks && <span>{op.fareRange ? " · " : ""}Giờ chạy: {op.clocks}</span>}
                        </div>
                      </div>
                      {onSelectOption && (
                        <button
                          type="button"
                          className={`tripsage-transit-pick-btn${isChosen ? " is-chosen" : ""}`}
                          aria-pressed={isChosen}
                          onClick={() =>
                            onSelectOption({
                              kind: "COACH",
                              direction: "both",
                              operatorName: op.name,
                              hotline: op.hotline,
                              vehicleType: op.vehicleType,
                              pickupSummary: op.pickupSummary,
                              departTime: op.preferredClock,
                              fareMinVnd: op.minVnd,
                              fareMaxVnd: op.maxVnd,
                            })
                          }
                        >
                          {isChosen ? <><Check size={12} aria-hidden="true" /> Đang chọn</> : "Chọn"}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}

function AccessBookingLinksRow({ links }: { links: readonly ExternalBookingLink[] }) {
  if (links.length === 0) return null;
  return (
    <div className="tripsage-access-links" data-testid="access-leg-booking-links">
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

function segmentPriceLabel(segment: AccessLegPart["outbound"][number]): string {
  if (isSelfPaidSegment(segment)) return "tự túc, không tính vào chi phí";
  if (segment.priceVndPerPerson === 0 || segment.priceSource === "MISSING") return "chưa có giá tham khảo";
  if (segment.priceSource === "GOOGLE_FLIGHTS") {
    const dateSuffix = segment.priceLookupDate ? ` ngày ${formatDate(segment.priceLookupDate)}` : "";
    return `${formatVnd(segment.priceVndPerPerson)}/người (giá tham khảo từ Google Flights${dateSuffix})`;
  }
  if (segment.fareMinVnd && segment.fareMaxVnd && segment.fareMaxVnd !== segment.fareMinVnd) {
    return `${formatVnd(segment.fareMinVnd)}–${formatVnd(segment.fareMaxVnd)}/người`;
  }
  return `~${formatVnd(segment.priceVndPerPerson)}/người (ước tính)`;
}

function Segments({
  title,
  direction,
  segments,
  minutes,
  headingLevel = 5,
  departDate = null,
  returnDate = null,
  day1IsTravelOnly = false,
}: {
  title: string;
  direction: "outbound" | "return";
  segments: AccessLegPart["outbound"];
  minutes: number;
  headingLevel?: 3 | 5;
  departDate?: string | null;
  returnDate?: string | null;
  day1IsTravelOnly?: boolean;
}) {
  const schedule = buildAccessDirectionSchedule(segments, direction);
  const Heading = headingLevel === 3 ? "h3" : "h5";
  const headingMinutes = schedule.totalSpanMinutes ?? minutes;

  const prevBeforeDay1 = shiftIsoDate(departDate, -1);
  const nextAfterDay1 = shiftIsoDate(departDate, 1);
  const afterReturn = shiftIsoDate(returnDate, 1);
  const isPreDay1Overnight = direction === "outbound" && schedule.endsNextDay && !day1IsTravelOnly;
  const isDay1OvernightToDay2 = direction === "outbound" && schedule.endsNextDay && day1IsTravelOnly;

  let dayNote: string | null = null;
  let timingBadge: string | null = null;
  if (direction === "outbound" && departDate && ISO_DATE_RE.test(departDate)) {
    if (isPreDay1Overnight && prevBeforeDay1) {
      timingBadge = `Tối hôm trước · ${shortDate(prevBeforeDay1)}`;
      dayNote = schedule.startsWithFlight || segments.length > 1
        ? `Di chuyển ngày hôm trước (${shortDate(prevBeforeDay1)}) ra Hà Nội, nối xe đêm → tới TP Hà Giang sáng Ngày 1 (${shortDate(departDate)}) · không thêm ngày vào lịch`
        : `Di chuyển tối hôm trước (${shortDate(prevBeforeDay1)}) → tới TP Hà Giang sáng Ngày 1 (${shortDate(departDate)}) · không thêm ngày vào lịch`;
    } else if (isDay1OvernightToDay2 && nextAfterDay1) {
      timingBadge = `Đêm Ngày 1 · ${shortDate(departDate)}`;
      dayNote = `Di chuyển trong Ngày 1 (${shortDate(departDate)}) → tới TP Hà Giang sáng Ngày 2 (${shortDate(nextAfterDay1)})`;
    } else {
      timingBadge = `Ngày 1 · ${shortDate(departDate)}`;
    }
  } else if (direction === "return" && returnDate && ISO_DATE_RE.test(returnDate)) {
    timingBadge = `Ngày cuối · ${shortDate(returnDate)}`;
    if (schedule.endsNextDay && afterReturn) {
      dayNote = `Khởi hành cuối Ngày cuối (${shortDate(returnDate)}) → dự kiến về tới nơi sáng hôm sau (${shortDate(afterReturn)}) · không thêm ngày vào lịch`;
    }
  }

  const showTotalWithLayover =
    schedule.totalSpanMinutes !== null
    && schedule.totalSpanMinutes > 0
    && schedule.totalSpanMinutes !== schedule.travelMinutes;

  const arrivesAtHaGiang = direction === "outbound" && isHaGiangLabel(segments.at(-1)?.to);

  return (
    <div className="tripsage-access-direction">
      <div className="tripsage-access-dir-head">
        <Heading className="tripsage-access-dir-title">
          {title}
          {headingMinutes > 0
            ? ` · ~${formatDurationVi(headingMinutes)}${schedule.hasMissingDuration ? " (chưa đủ mọi đoạn)" : ""}`
            : ""}
        </Heading>
        {timingBadge && <span className="tripsage-access-timing-pill">{timingBadge}</span>}
      </div>
      {dayNote && <p className="tripsage-access-day-note">{dayNote}</p>}

      <ol className="tripsage-access-segments tripsage-access-cards">
        {schedule.steps.map((step, index) => {
          if (step.kind === "CHECKIN") {
            return (
              <li key={`checkin-${index}`} className="tripsage-access-step tripsage-access-step--meta">
                {step.clockLabel ? <strong>{step.clockLabel}</strong> : null}
                <span>{step.clockLabel ? ` · ${step.text}` : step.text}</span>
              </li>
            );
          }
          if (step.kind === "LAYOVER") {
            return (
              <li key={`layover-${index}`} className="tripsage-access-step tripsage-access-step--meta">
                {step.clockLabel ? <strong>{step.clockLabel}</strong> : null}
                {step.transferLabel ? (
                  <span>{step.clockLabel ? ` · ${step.transferLabel}` : step.transferLabel}</span>
                ) : null}
                {step.tightWarning && (
                  <p className="tripsage-access-warn" role="note">{step.tightWarning}</p>
                )}
              </li>
            );
          }
          const segment = step.segment;
          const hotlineHref = telHrefOf(segment.operatorHotline);
          const kmPart = typeof segment.distanceKm === "number" && segment.distanceKm > 0
            ? `~${Math.round(segment.distanceKm).toLocaleString("vi-VN")} km`
            : null;
          const durPart = segment.durationMinutes > 0 ? formatDurationVi(segment.durationMinutes) : null;
          const carrierHeading = segment.operatorName ?? ACCESS_MODE_LABELS[segment.mode];

          return (
            <li key={`seg-${step.segmentIndex}`} className="tripsage-access-seg-card">
              <div className="tripsage-access-seg-top">
                <div className="tripsage-access-seg-carrier">
                  <span className="tripsage-access-seg-icon">{ICON[segment.mode]}</span>
                  <strong className="tripsage-access-seg-name">{carrierHeading}</strong>
                  {segment.vehicleType && (
                    <span className="tripsage-access-seg-badge">{segment.vehicleType}</span>
                  )}
                  {segment.operatorHotline && hotlineHref && (
                    <a href={hotlineHref} className="tripsage-access-seg-tel">
                      <Phone size={11} aria-hidden="true" />
                      {segment.operatorHotline}
                    </a>
                  )}
                </div>
                <span className="tripsage-access-seg-price">{segmentPriceLabel(segment)}</span>
              </div>

              <div className="tripsage-access-seg-body">
                {step.clockLabel && (
                  <span className="tripsage-access-clock-pill">{step.clockLabel}</span>
                )}
                <span className="tripsage-access-seg-route">
                  {segment.from} → {segment.to}
                </span>
                {(kmPart || durPart) && (
                  <span className="tripsage-access-seg-metrics">
                    {[kmPart, durPart].filter(Boolean).join(" · ")}
                  </span>
                )}
              </div>

              {segment.pickupSummary && (
                <p className="tripsage-access-seg-pickup">
                  Điểm đón/trả: {segment.pickupSummary}
                </p>
              )}
            </li>
          );
        })}
      </ol>

      {showTotalWithLayover && (
        <p className="tripsage-access-total">
          Tổng {formatDurationVi(schedule.totalSpanMinutes!)}{" "}
          {schedule.startsWithFlight ? "từ lúc cất cánh" : "từ lúc khởi hành"}
          {schedule.travelMinutes > 0 ? ` (trong đó ${formatDurationVi(schedule.travelMinutes)} di chuyển)` : ""}
        </p>
      )}

      {arrivesAtHaGiang && (
        <p className="tripsage-access-prep-inline">
          Tới TP Hà Giang: gửi đồ/nhận xe máy, nghỉ nhẹ ăn sáng trước khi xuất phát (khung giờ linh động).
        </p>
      )}
    </div>
  );
}

/** Estimated access leg to a trip hub (ADR-42 §4 / ADR-66 §1 & §6). Embedded inside Day 1 / Day N; never booked or validated. */
export function TripsageAccessLegCard({
  leg,
  only,
  isStale = false,
  pins,
  inlineHeadingLevel = 5,
  lastSightseeingEndMinute = null,
  returnDepartsSameDay,
  departDate = null,
  returnDate = null,
  day1IsTravelOnly = false,
  onSelectOption,
}: {
  leg: AccessLegPart;
  only?: "outbound" | "return";
  isStale?: boolean;
  pins?: PinControl;
  inlineHeadingLevel?: 3 | 5;
  lastSightseeingEndMinute?: number | null;
  returnDepartsSameDay?: boolean;
  departDate?: string | null;
  returnDate?: string | null;
  day1IsTravelOnly?: boolean;
  onSelectOption?: (selection: TransportOptionSelection) => void;
}) {
  const connectionWarnings = collectAccessLegWarnings(leg, { lastSightseeingEndMinute, returnDepartsSameDay });
  const outboundSchedule = buildAccessDirectionSchedule(leg.outbound, "outbound");
  const effectiveOutboundDate =
    outboundSchedule.endsNextDay && !day1IsTravelOnly
      ? (shiftIsoDate(departDate, -1) ?? departDate)
      : departDate;

  if (only) {
    const dirSegments = only === "outbound" ? leg.outbound : leg.return;
    const dirWarnings = connectionWarnings.filter(w =>
      only === "outbound" ? w.startsWith("Chặng đi") : !w.startsWith("Chặng đi"),
    );
    const links = buildAccessLegBookingLinks({
      segments: dirSegments,
      homeCity: leg.homeCity,
      departDate: effectiveOutboundDate,
      returnDate,
      busDate: only === "outbound" ? effectiveOutboundDate : returnDate,
      direction: only,
      travelers: leg.travelers,
    });
    return (
      <section
        className="tripsage-access tripsage-access-inline"
        data-testid={only === "outbound" ? "access-leg-outbound" : "access-leg-return"}
        aria-label={only === "outbound" ? "Chặng đi tới điểm tập kết" : "Chặng về nhà"}
      >
        {only === "outbound"
          ? (
            <Segments
              title={`Chặng đi · ${leg.homeCity} → ${leg.hubName}`}
              direction="outbound"
              segments={leg.outbound}
              minutes={leg.outboundMinutes}
              headingLevel={inlineHeadingLevel}
              departDate={departDate}
              returnDate={returnDate}
              day1IsTravelOnly={day1IsTravelOnly}
            />
          ) : (
            <Segments
              title={`Chặng về · ${leg.hubName} → ${leg.homeCity}`}
              direction="return"
              segments={leg.return}
              minutes={leg.returnMinutes}
              headingLevel={inlineHeadingLevel}
              departDate={departDate}
              returnDate={returnDate}
              day1IsTravelOnly={day1IsTravelOnly}
            />
          )}
        {only === "return" && leg.lateReturnAdvisory && (
          <p className="tripsage-access-advisory" data-testid="late-return-advisory" role="note">
            {leg.lateReturnAdvisory}
          </p>
        )}
        {dirWarnings.length > 0 && (
          <ul className="tripsage-access-warn-list" data-testid="access-leg-warnings" role="note">
            {dirWarnings.map((warning, i) => (
              <li key={`dir-warn-${i}`} className="tripsage-access-warn">{warning}</li>
            ))}
          </ul>
        )}
        <TransitCatalogReferenceBlock
          homeCity={leg.homeCity}
          segments={dirSegments}
          direction={only}
          onSelectOption={onSelectOption}
        />
        <AccessBookingLinksRow links={links} />
      </section>
    );
  }

  const hasGoogleFlights = [...leg.outbound, ...leg.return].some(segment => segment.priceSource === "GOOGLE_FLIGHTS");
  const allLinks = buildAccessLegBookingLinks({
    segments: [...leg.outbound, ...leg.return],
    homeCity: leg.homeCity,
    departDate: effectiveOutboundDate,
    returnDate,
    busDate: effectiveOutboundDate,
    direction: "outbound",
    travelers: leg.travelers,
  });
  return (
    <section
      className={`tripsage-access${isStale ? " tripsage-access--stale" : ""}`}
      data-stale={isStale ? "true" : undefined}
      aria-label="Chặng tiếp cận"
    >
      <div className="tripsage-access-header">
        <h4>Từ {leg.homeCity} tới {leg.hubName}</h4>
        {isStale ? (
          <span className="tripsage-access-stale-badge">Đã có bản mới</span>
        ) : (
          pins && <PinButton item={{ kind: "ACCESS", leg }} control={pins} label="chặng tiếp cận" />
        )}
      </div>
      <Segments
        title="Chiều đi (đầu Ngày 1)"
        direction="outbound"
        segments={leg.outbound}
        minutes={leg.outboundMinutes}
        departDate={departDate}
        returnDate={returnDate}
        day1IsTravelOnly={day1IsTravelOnly}
      />
      <Segments
        title="Chiều về (cuối Ngày cuối)"
        direction="return"
        segments={leg.return}
        minutes={leg.returnMinutes}
        departDate={departDate}
        returnDate={returnDate}
        day1IsTravelOnly={day1IsTravelOnly}
      />
      {leg.lateReturnAdvisory && (
        <p className="tripsage-access-advisory" data-testid="late-return-advisory" role="note">
          {leg.lateReturnAdvisory}
        </p>
      )}
      {connectionWarnings.length > 0 && (
        <ul className="tripsage-access-warn-list" data-testid="access-leg-warnings" role="note">
          {connectionWarnings.map((warning, i) => (
            <li key={`conn-warn-${i}`} className="tripsage-access-warn">{warning}</li>
          ))}
        </ul>
      )}
      <p className="tripsage-access-sum tripsage-access-meta">
        <span>Tổng tham khảo cả nhóm {leg.travelers} người:</span>{" "}
        <strong>
          {leg.totalVnd > 0 ? formatVnd(leg.totalVnd) : "chưa có giá"}
        </strong>
      </p>
      {leg.missingPriceSegments && leg.missingPriceSegments.length > 0 && (
        <details className="tripsage-access-missing">
          <summary>Tổng chưa đầy đủ · thiếu giá {leg.missingPriceSegments.length} chặng</summary>
          <ul>{leg.missingPriceSegments.map(segment => <li key={segment}>{segment}</li>)}</ul>
        </details>
      )}
      <TransitCatalogReferenceBlock
        homeCity={leg.homeCity}
        segments={[...leg.outbound, ...leg.return]}
        direction="outbound"
        onSelectOption={onSelectOption}
      />
      <AccessBookingLinksRow links={allLinks} />
      {hasGoogleFlights && (
        <p className="assistant-muted text-xs">Giá tham khảo từ Google (qua SerpApi), có thể thay đổi. Ứng dụng không đặt chỗ.</p>
      )}
      <p className="assistant-muted text-xs">Chặng tiếp cận chưa được kiểm tra bằng bộ kiểm tra lịch trình; ứng dụng không đặt vé.</p>
    </section>
  );
}
