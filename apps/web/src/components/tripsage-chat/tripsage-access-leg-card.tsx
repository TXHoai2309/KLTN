import { Bus, Plane, TrainFront, Van } from "lucide-react";
import type { ReactNode } from "react";

import {
  ACCESS_MODE_LABELS,
  buildAccessDirectionSchedule,
  collectAccessLegWarnings,
  formatDurationVi,
  isSelfPaidSegment,
  type AccessLegPart,
} from "@/modules/tripsage-chat/tripsage-access-leg";
import { formatVnd } from "@/modules/tripsage-chat/tripsage-cost";
import { buildTransitReferenceDisplay } from "@/modules/transit-catalog/transit-catalog-service";
import { CRAWLED_FLIGHTS_CATALOG } from "@/modules/crawler/crawled-flights-catalog.generated";
import { formatVietnamDateDdMmYyyy } from "@/modules/crawler/crawler-contract";
import { buildAccessLegBookingLinks, type ExternalBookingLink } from "./booking-links";
import { PinButton, type PinControl } from "./tripsage-pin-button";
import { ArrivalPrepBlock, BoundaryStop, isHaGiangLabel } from "@/components/trip-planner/planner-presentation";

const ICON: Record<keyof typeof ACCESS_MODE_LABELS, ReactNode> = {
  FLIGHT: <Plane size={14} aria-hidden="true" />, SLEEPER_BUS: <Bus size={14} aria-hidden="true" />, TRAIN: <TrainFront size={14} aria-hidden="true" />, SHUTTLE: <Van size={14} aria-hidden="true" />,
};
const formatDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const shortDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;

function shiftIsoDate(iso: string | null | undefined, deltaDays: number): string | null {
  if (!iso || !ISO_DATE_RE.test(iso)) return null;
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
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
}: {
  homeCity?: string | null;
  segments: readonly AccessLegPart["outbound"][number][];
  direction?: "outbound" | "return";
}) {
  const ref = buildTransitReferenceDisplay({ homeCity, segments, direction });
  const flightCorridor = matchCrawledFlightCorridor(homeCity, segments);
  if ((!ref || (!ref.coachLine && !ref.railLine)) && !flightCorridor) return null;

  return (
    <div className="tripsage-transit-ref" data-testid="transit-catalog-reference">
      {flightCorridor && (
        <p className="tripsage-transit-ref-row">
          <span className="tripsage-transit-ref-k">
            Vé máy bay tham khảo ({flightCorridor.originCode} ⇄ HAN · Bay ~{flightCorridor.durationText}
            {flightCorridor.earliestDepartWindow && flightCorridor.latestDepartWindow
              ? ` · Khung giờ ${flightCorridor.earliestDepartWindow}–${flightCorridor.latestDepartWindow}`
              : flightCorridor.dailyFrequency
                ? ` · ${flightCorridor.dailyFrequency}`
                : ""}
            {" · "}Cập nhật {formatVietnamDateDdMmYyyy(CRAWLED_FLIGHTS_CATALOG.generatedAt)}):
          </span>{" "}
          <span>
            {flightCorridor.airlineFares
              .slice(0, 3)
              .map(f => `${f.airline}${f.oneWayVnd != null ? ` từ ${formatVnd(f.oneWayVnd)}/chiều` : ""}`)
              .join(" · ")}
          </span>
        </p>
      )}
      {ref?.pickupHubLine && (
        <p className="tripsage-transit-ref-row">
          <span className="tripsage-transit-ref-k">Điểm đón gợi ý:</span>{" "}
          <strong>{ref.pickupHubLine}</strong>
          {ref.matchedDistrict ? ` (khu vực ${ref.matchedDistrict}, ${ref.provinceName})` : ""}
        </p>
      )}
      {ref?.railLine && (
        <>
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
                {ref.railLine.trainItems.map(item => (
                  <li key={item.code} className="tripsage-transit-list-item">
                    <strong>{item.code}</strong>
                    <span>
                      {item.departTime}
                      {item.arriveTime ? ` → ${item.arriveTime}` : ""}
                      {item.durationText ? ` (${item.durationText})` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
      {ref?.coachLine && (
        <>
          <p className="tripsage-transit-ref-row">
            <span className="tripsage-transit-ref-k">
              Xe khách ({ref.coachLine.corridorLabel}
              {ref.coachLine.distanceKm ? ` · ~${ref.coachLine.distanceKm.toLocaleString("vi-VN")} km` : ""}
              {ref.coachLine.durationText ? ` · ${ref.coachLine.durationText}` : ""}):
            </span>{" "}
            {ref.coachLine.fareRange && <span>{ref.coachLine.fareRange}</span>}
            {ref.coachLine.clocks && (
              <>
                {ref.coachLine.fareRange ? " · " : ""}
                <span>Khung giờ: {ref.coachLine.clocks}</span>
              </>
            )}
            {ref.coachLine.operators && (
              <>
                {" · "}
                <span>Nhà xe: {ref.coachLine.operators}</span>
              </>
            )}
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
          {ref.coachLine.operatorItems.length > 0 && (
            <details className="tripsage-transit-details">
              <summary className="tripsage-transit-summary">
                Xem nhà xe, SĐT & giờ xuất bến ({ref.coachLine.operatorItems.length} nhà xe)
              </summary>
              <ul className="tripsage-transit-list">
                {ref.coachLine.operatorItems.map(op => (
                  <li key={op.name} className="tripsage-transit-list-item">
                    <strong>{op.name}</strong>
                    {op.hotline && op.telHref && (
                      <a href={op.telHref} className="tripsage-transit-tel">
                        {op.hotline}
                      </a>
                    )}
                    {op.clocks && <span>Giờ chạy: {op.clocks}</span>}
                    {op.fareRange && <span>{op.fareRange}</span>}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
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
  return `~${formatVnd(segment.priceVndPerPerson)}/người (ước tính)`;
}

function Segments({
  title,
  direction,
  segments,
  minutes,
  headingLevel = 5,
  timeline = false,
  departDate = null,
  returnDate = null,
  day1IsTravelOnly = false,
}: {
  title: string;
  direction: "outbound" | "return";
  segments: AccessLegPart["outbound"];
  minutes: number;
  headingLevel?: 3 | 5;
  /** Travel-day tab: frame the segments with departure and arrival markers. */
  timeline?: boolean;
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
  if (direction === "outbound" && departDate && ISO_DATE_RE.test(departDate)) {
    if (isPreDay1Overnight && prevBeforeDay1) {
      dayNote = schedule.startsWithFlight || segments.length > 1
        ? `Di chuyển ngày hôm trước (${shortDate(prevBeforeDay1)}) ra Hà Nội, nối xe đêm → tới TP Hà Giang sáng Ngày 1 (${shortDate(departDate)}) · không thêm ngày vào lịch`
        : `Di chuyển tối hôm trước (${shortDate(prevBeforeDay1)}) → tới TP Hà Giang sáng Ngày 1 (${shortDate(departDate)}) · không thêm ngày vào lịch`;
    } else if (isDay1OvernightToDay2 && nextAfterDay1) {
      dayNote = `Di chuyển trong Ngày 1 (${shortDate(departDate)}) → tới TP Hà Giang sáng Ngày 2 (${shortDate(nextAfterDay1)})`;
    }
  } else if (direction === "return" && returnDate && ISO_DATE_RE.test(returnDate) && schedule.endsNextDay && afterReturn) {
    dayNote = `Khởi hành cuối Ngày cuối (${shortDate(returnDate)}) → dự kiến về tới nơi sáng hôm sau (${shortDate(afterReturn)}) · không thêm ngày vào lịch`;
  }

  let startTimeText = `Xuất phát: ${schedule.startClockLabel ?? "chưa có giờ"}`;
  let endTimeText = `Đến nơi: ${schedule.endClockLabel ?? "chưa có giờ"}`;
  if (schedule.startClockLabel && direction === "outbound" && departDate && ISO_DATE_RE.test(departDate)) {
    if (isPreDay1Overnight && prevBeforeDay1) {
      startTimeText = `Xuất phát: ${schedule.startClockLabel} (hôm trước, ${shortDate(prevBeforeDay1)})`;
    } else {
      startTimeText = `Xuất phát: ${schedule.startClockLabel} (Ngày 1, ${shortDate(departDate)})`;
    }
  } else if (schedule.startClockLabel && direction === "return" && returnDate && ISO_DATE_RE.test(returnDate)) {
    startTimeText = `Xuất phát: ${schedule.startClockLabel} (Ngày cuối, ${shortDate(returnDate)})`;
  }
  if (schedule.endClockLabel && direction === "outbound" && departDate && ISO_DATE_RE.test(departDate)) {
    if (isPreDay1Overnight) {
      endTimeText = `Đến nơi: ${schedule.endClockLabel} · sáng Ngày 1 (${shortDate(departDate)})`;
    } else if (isDay1OvernightToDay2 && nextAfterDay1) {
      endTimeText = `Đến nơi: ${schedule.endClockLabel} · sáng Ngày 2 (${shortDate(nextAfterDay1)})`;
    } else {
      endTimeText = `Đến nơi: ${schedule.endClockLabel} (Ngày 1, ${shortDate(departDate)})`;
    }
  } else if (schedule.endClockLabel && direction === "return" && returnDate && ISO_DATE_RE.test(returnDate)) {
    endTimeText = schedule.endsNextDay && afterReturn
      ? `Đến nơi: ${schedule.endClockLabel} · hôm sau (${shortDate(afterReturn)})`
      : `Đến nơi: ${schedule.endClockLabel} (Ngày cuối, ${shortDate(returnDate)})`;
  }

  return (
    <div className="tripsage-access-direction">
      <Heading className="font-semibold">
        {title}
        {headingMinutes > 0
          ? ` · khoảng ${formatDurationVi(headingMinutes)}${schedule.hasMissingDuration ? " (chưa đủ mọi đoạn)" : ""}`
          : ""}
      </Heading>
      {dayNote && <p className="tripsage-access-day-note">{dayNote}</p>}
      {timeline ? (
        <ol className="planner-timeline tripsage-access-timeline">
          <BoundaryStop
            time={startTimeText}
            title={direction === "outbound" ? "Khởi hành · Nơi xuất phát" : "Khởi hành · Điểm tập kết"}
            originLabel={segments[0]?.from ?? ""}
            leg={null}
          />
          <li className="planner-stop tripsage-access-timeline-legs">
            <div className="planner-stop-node-col">
              <span className="planner-stop-number" aria-hidden="true">{segments[0] ? ICON[segments[0].mode] : null}</span>
              <span className="planner-stop-stem" aria-hidden="true" />
            </div>
            <div className="planner-stop-body"><ScheduleSteps schedule={schedule} /></div>
          </li>
          <BoundaryStop
            time={endTimeText}
            title={direction === "outbound" ? "Tới điểm tập kết" : "Về tới nơi xuất phát"}
            originLabel={segments.at(-1)?.to ?? ""}
            leg={null}
          >
            {direction === "outbound" && isHaGiangLabel(segments.at(-1)?.to) && <ArrivalPrepBlock />}
          </BoundaryStop>
        </ol>
      ) : <ScheduleSteps schedule={schedule} />}
    </div>
  );
}

function ScheduleSteps({ schedule }: { schedule: ReturnType<typeof buildAccessDirectionSchedule> }) {
  return (
    <>
      <ol className="tripsage-access-segments tripsage-access-schedule">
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
          const kmPart = typeof segment.distanceKm === "number" && segment.distanceKm > 0
            ? `~${Math.round(segment.distanceKm).toLocaleString("vi-VN")} km · `
            : "";
          return (
            <li key={`seg-${step.segmentIndex}`} className="tripsage-access-step tripsage-access-step--segment">
              <span className="tripsage-access-icon">{ICON[segment.mode]}</span>
              <div>
                <p>
                  {step.clockLabel ? <strong className="tripsage-access-clock">{step.clockLabel} · </strong> : null}
                  <strong>{ACCESS_MODE_LABELS[segment.mode]}</strong>
                </p>
                <p>{segment.from} → {segment.to}</p>
                <p className="assistant-muted tripsage-access-meta">
                  {kmPart}
                  {segment.durationMinutes > 0 ? `${formatDurationVi(segment.durationMinutes)} · ` : ""}
                  {segmentPriceLabel(segment)}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
      {schedule.totalSpanMinutes !== null && schedule.totalSpanMinutes > 0 && (
        <p className="tripsage-access-total">
          Tổng {formatDurationVi(schedule.totalSpanMinutes)}{" "}
          {schedule.startsWithFlight ? "từ lúc cất cánh" : "từ lúc khởi hành"}
          {schedule.travelMinutes > 0 ? ` (trong đó ${formatDurationVi(schedule.travelMinutes)} di chuyển)` : ""}
        </p>
      )}
    </>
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
          ? <Segments title={`Chặng đi · ${leg.homeCity} → ${leg.hubName}`} direction="outbound" segments={leg.outbound} minutes={leg.outboundMinutes} headingLevel={inlineHeadingLevel} timeline departDate={departDate} returnDate={returnDate} day1IsTravelOnly={day1IsTravelOnly} />
          : <Segments title={`Chặng về · ${leg.hubName} → ${leg.homeCity}`} direction="return" segments={leg.return} minutes={leg.returnMinutes} headingLevel={inlineHeadingLevel} timeline departDate={departDate} returnDate={returnDate} day1IsTravelOnly={day1IsTravelOnly} />}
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
        <TransitCatalogReferenceBlock homeCity={leg.homeCity} segments={dirSegments} direction={only} />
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
      <Segments title="Chiều đi (đầu Ngày 1)" direction="outbound" segments={leg.outbound} minutes={leg.outboundMinutes} departDate={departDate} returnDate={returnDate} day1IsTravelOnly={day1IsTravelOnly} />
      <Segments title="Chiều về (cuối Ngày cuối)" direction="return" segments={leg.return} minutes={leg.returnMinutes} departDate={departDate} returnDate={returnDate} day1IsTravelOnly={day1IsTravelOnly} />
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
      <TransitCatalogReferenceBlock homeCity={leg.homeCity} segments={[...leg.outbound, ...leg.return]} direction="outbound" />
      <AccessBookingLinksRow links={allLinks} />
      {hasGoogleFlights && (
        <p className="assistant-muted text-xs">Giá tham khảo từ Google (qua SerpApi), có thể thay đổi. Ứng dụng không đặt chỗ.</p>
      )}
      <p className="assistant-muted text-xs">Chặng tiếp cận chưa được kiểm tra bằng bộ kiểm tra lịch trình; ứng dụng không đặt vé.</p>
    </section>
  );
}
