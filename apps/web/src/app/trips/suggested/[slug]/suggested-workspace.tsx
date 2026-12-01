"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowRight,
  Bus,
  CalendarClock,
  Car,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  LoaderCircle,
  MapPin,
  Plane,
  TrainFront,
} from "lucide-react";
import { travelerButtonClassName } from "@/components/traveler-ui/traveler-button";
import OriginLocationPicker from "@/components/trip-origin/origin-location-picker";
import { TRANSPORT_LABEL } from "@/modules/reference-itinerary/reference-itinerary-contract";
import type { ReferencePlanResult, ReferenceSampleTimeline } from "@/modules/reference-itinerary/reference-itinerary-service";
import { newIdempotencyKey, referenceRead, referenceWrite } from "@/lib/reference-itinerary-client";
import {
  isHubTransferWay,
  missingOriginFields,
  WAY_TO_HA_GIANG_LABELS,
  type OriginSelection,
  type WayToHaGiang,
} from "@/modules/trip-origin/trip-origin-contract";
import { findEligibleDepartureAirport, isFarOriginFromHaNoi } from "@/modules/tripsage-chat/vietnam-airports";
import { minuteToHHMM } from "@/modules/trip-origin/system-scheduled-contract";
import {
  SuggestedStopOrder,
  SuggestedTimeline,
  type SuggestedDayInfo,
  type SuggestedStopMeta,
} from "./suggested-timeline";
import { SuggestedCost } from "./suggested-cost";
import { TripWeatherPanel } from "@/modules/trip-weather/trip-weather-panel";
import { todayInVietnam } from "@/modules/trip-weather/sun-times";
import { FORECAST_DAYS } from "@/modules/trip-weather/forecast";
import { DEFAULT_REFERENCE_TRAVELERS, type ReferenceFuelPrice } from "@/modules/reference-itinerary/reference-itinerary-cost";
import type { ReferenceSuggestionItem } from "@/modules/reference-itinerary/reference-itinerary-suggestions";

type Transport = "MOTORCYCLE" | "CAR";
type View = {
  result: ReferencePlanResult;
  dayOffset: number;
  origin: { label: string; departureMinute: number | null } | null;
  caption: string;
};
type StopOrderDay = SuggestedDayInfo & { stops: { destinationId: string; name: string }[] };

const viDate = (iso: string) => iso.split("-").reverse().join("/");
const inDays = (days: number) => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);
const PREVIEW_DELAY_MS = 500;
const addIsoDays = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

function withinForecast(firstDate: string | null | undefined, lastDate: string | null | undefined) {
  if (!firstDate || !lastDate) return false;
  const today = todayInVietnam();
  return firstDate >= today && lastDate <= addIsoDays(today, FORECAST_DAYS - 1);
}

function viewOriginFromPlan(
  result: ReferencePlanResult,
  homeLabelFallback: string | null = null,
): { label: string; departureMinute: number | null } | null {
  const outbound = result.timeline.journeyPlan?.legs.find(leg => leg.kind === "OUTBOUND");
  if (isHubTransferWay(result.wayToHaGiang) && result.coach) {
    return { label: result.coach.hubLabel, departureMinute: outbound?.startMinute ?? null };
  }
  if (outbound && outbound.from.kind === "ORIGIN") {
    return { label: result.ownVehicle?.homeLabel ?? homeLabelFallback ?? "Điểm xuất phát", departureMinute: outbound.startMinute };
  }
  return null;
}

export type LongerSuggestedItem = {
  slug: string;
  title: string;
  durationDays: number;
  stopCount: number;
};

function sampleView(sample: ReferenceSampleTimeline | null): View | null {
  if (!sample) return null;
  return {
    result: sample,
    dayOffset: sample.dayOffset ?? 0,
    origin: viewOriginFromPlan(sample),
    caption: `Giờ minh họa theo ngày mẫu ${viDate(sample.sampleStartDate)}, đi xe khách từ Hà Nội · ${TRANSPORT_LABEL[sample.transport].toLowerCase()}. Chọn ngày đi và nơi xuất phát để tính lại.`,
  };
}

/**
 * Spec R4/R9 + ADR-64: Left column shows the scheduled DayTimeline (with coach/origin access legs);
 * Right column stays clean and compact: Start date, Hà Giang vehicle, Way to Hà Giang (COACH default / OWN_VEHICLE),
 * and collapsible Origin map picker — zero clock inputs and zero manual travel-day checkboxes.
 */
export default function SuggestedWorkspace({
  slug,
  durationDays,
  longerSuggestions = [],
  transports,
  signedIn,
  loginHref,
  sample,
  suggestions,
  fuel,
  dayInfo,
  stopOrder,
  stopMeta,
  side,
}: {
  slug: string;
  durationDays?: number;
  longerSuggestions?: readonly LongerSuggestedItem[];
  transports: Transport[];
  signedIn: boolean;
  loginHref: string;
  sample: ReferenceSampleTimeline | null;
  suggestions: readonly ReferenceSuggestionItem[];
  fuel: ReferenceFuelPrice;
  dayInfo: SuggestedDayInfo[];
  stopOrder: StopOrderDay[];
  stopMeta: Record<string, SuggestedStopMeta>;
  side: ReactNode;
}) {
  const router = useRouter();
  const [view, setView] = useState<View | null>(() => sampleView(sample));
  const initialDate = sample?.sampleStartDate && sample.sampleStartDate >= todayInVietnam()
    ? sample.sampleStartDate
    : inDays(14);
  const [form, setForm] = useState<{
    startDate: string;
    transport: Transport;
    wayToHaGiang: WayToHaGiang;
  }>({
    startDate: initialDate,
    transport: (sample?.transport ?? transports[0] ?? "MOTORCYCLE") as Transport,
    wayToHaGiang: "COACH",
  });
  const [origin, setOrigin] = useState<OriginSelection | null>(null);
  const [originPickerOpen, setOriginPickerOpen] = useState(false);
  const [travelers, setTravelers] = useState(DEFAULT_REFERENCE_TRAVELERS);
  const [touched, setTouched] = useState(false);
  const [calculating, setCalculating] = useState(false);
  const [saving, setSaving] = useState(false);
  const pending = useRef<{ key: string; body: string } | null>(null);
  const request = useRef(0);

  const missingOrigin = missingOriginFields(
    origin ? { origin, departureMinute: null, returnDepartureMinute: null } : null,
  );
  const originReady = origin !== null && origin.confirmed && missingOrigin.length === 0;
  const isFarOrigin = Boolean(originReady && origin && isFarOriginFromHaNoi(origin));
  const geoAirport = originReady && origin ? findEligibleDepartureAirport(origin) : null;
  const effectiveDuration = durationDays ?? dayInfo.length;

  useEffect(() => {
    if (!isFarOrigin && (form.wayToHaGiang === "FLIGHT_COACH" || form.wayToHaGiang === "TRAIN_COACH")) {
      setForm(current => ({ ...current, wayToHaGiang: "COACH" }));
    }
  }, [isFarOrigin, form.wayToHaGiang]);

  const requestBody = () => ({
    startDate: form.startDate,
    transport: form.transport,
    wayToHaGiang: form.wayToHaGiang,
    origin: origin?.confirmed ? origin : null,
    travelers,
  });

  useEffect(() => {
    if (!signedIn || !touched) return;
    const id = ++request.current;
    const timer = setTimeout(async () => {
      setCalculating(true);
      const payload = requestBody();
      const result = await referenceRead<ReferencePlanResult>(
        `/api/reference-itineraries/${encodeURIComponent(slug)}/preview`,
        { method: "POST", body: payload },
      );
      if (id !== request.current) return;
      setCalculating(false);
      if (!result.ok) {
        toast.error(result.error.message, { position: "bottom-right" });
        return;
      }
      const modeText = payload.wayToHaGiang === "FLIGHT_COACH"
        ? `máy bay + xe khách từ ${payload.origin?.label ?? "nơi xuất phát"}`
        : payload.wayToHaGiang === "TRAIN_COACH"
          ? `tàu hỏa + xe khách từ ${payload.origin?.label ?? "nơi xuất phát"}`
          : payload.wayToHaGiang === "COACH"
            ? payload.origin
              ? `xe khách từ ${payload.origin.label}`
              : "tạm tính xe khách từ Hà Nội"
            : payload.origin
              ? `tự đi từ ${payload.origin.label}`
              : "tạm tính tự đi từ Hà Nội";
      setView({
        result: result.data,
        dayOffset: result.data.dayOffset ?? 0,
        origin: viewOriginFromPlan(result.data),
        caption: `Giờ do hệ thống xếp cho ngày ${viDate(form.startDate)} · ${modeText} · ${TRANSPORT_LABEL[form.transport].toLowerCase()}.`,
      });
    }, PREVIEW_DELAY_MS);
    return () => clearTimeout(timer);
    // requestBody reads form, origin, and travelers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form, origin?.confirmed, origin?.label, origin?.latitude, origin?.longitude, signedIn, touched, slug]);

  const changeForm = (patch: Partial<typeof form>) => {
    setForm(current => ({ ...current, ...patch }));
    setTouched(true);
  };

  async function save() {
    if (!originReady || !origin) return;
    const payload = {
      startDate: form.startDate,
      transport: form.transport,
      wayToHaGiang: form.wayToHaGiang,
      origin,
      travelers,
    };
    const serialized = JSON.stringify(payload);
    if (!pending.current || pending.current.body !== serialized) {
      pending.current = { key: newIdempotencyKey(), body: serialized };
    }
    setSaving(true);
    const outcome = await referenceWrite<{ tripId: string }>(
      `/api/reference-itineraries/${encodeURIComponent(slug)}/trips`,
      "POST",
      payload,
      pending.current.key,
    );
    setSaving(false);
    if (outcome.status === "SUCCESS") {
      pending.current = null;
      toast.success("Đã lưu thành chuyến của bạn.", { position: "bottom-right" });
      router.push(`/trips/${outcome.data.tripId}` as Route);
      return;
    }
    if (outcome.status === "UNKNOWN") {
      toast.warning("Chưa rõ đã lưu được chưa. Bấm lưu lại để thử; chuyến sẽ không bị tạo hai lần.", {
        position: "bottom-right",
      });
      return;
    }
    toast.error(outcome.error.message, { position: "bottom-right" });
  }

  const result = view?.result ?? null;
  const activeWay: WayToHaGiang = result?.wayToHaGiang ?? (touched ? form.wayToHaGiang : "COACH");
  const currentIsTravelerPreview = touched && view !== null && view.result !== sample;
  const tripLevelIssues = result?.issues.filter(issue => issue.day === null) ?? [];
  const timelineDays = result?.timeline.days ?? [];
  const showWeather = currentIsTravelerPreview && withinForecast(timelineDays[0]?.date, timelineDays.at(-1)?.date);

  const costCaption = !result
    ? ""
    : activeWay === "FLIGHT_COACH"
      ? `Theo ngày ${viDate(form.startDate)}, gồm chặng máy bay + xe khách từ ${origin?.label ?? "nơi xuất phát"} và xăng chạy trong Hà Giang.`
      : activeWay === "TRAIN_COACH"
        ? `Theo ngày ${viDate(form.startDate)}, gồm chặng tàu hỏa + xe khách từ ${origin?.label ?? "nơi xuất phát"} và xăng chạy trong Hà Giang.`
        : activeWay === "COACH"
          ? originReady
            ? `Theo ngày ${viDate(form.startDate)}, gồm vé xe khách khứ hồi từ ${origin!.label} và xăng chạy trong Hà Giang.`
            : `Theo ngày ${viDate(result.costBasis.tripStartDate ?? form.startDate)}, tạm tính xe khách khứ hồi từ Hà Nội và xăng trong Hà Giang.`
          : originReady
            ? `Theo ngày ${viDate(form.startDate)}, tự đi từ ${origin!.label}, gồm toàn bộ tiền xăng cả hai chiều.`
            : `Theo ngày ${viDate(result.costBasis.tripStartDate ?? form.startDate)}, tạm tính tự đi từ Hà Nội.`;
  const serverFlightCheck = result?.flightAvailability ?? null;
  const flightAllowed = isFarOrigin && (serverFlightCheck ? serverFlightCheck.canFly : Boolean(geoAirport?.eligible));
  const flightSubtext = serverFlightCheck
    ? serverFlightCheck.canFly
      ? `${serverFlightCheck.airport.name} (${serverFlightCheck.airport.code}) → Nội Bài (HAN), nối xe khách lên TP Hà Giang${serverFlightCheck.note ? ` · ${serverFlightCheck.note}` : ""}`
      : serverFlightCheck.note
    : geoAirport?.eligible
      ? `${geoAirport.airport.name} (${geoAirport.airport.code}) → Nội Bài (HAN), nối xe khách lên TP Hà Giang`
      : `Không có sân bay gần trong 120 km (gần nhất: ${geoAirport?.nearestAirport.name ?? "chưa rõ"})`;
  const showLongerTripsBanner = isFarOrigin && effectiveDuration <= 2 && longerSuggestions.length > 0;

  return (
    <div className="sg-layout">
      <section className="sg-main" aria-labelledby="sg-timeline-title">
        <div className="sg-timeline-head">
          <h2 id="sg-timeline-title">Lịch chi tiết</h2>
          <a
            className={`${travelerButtonClassName({ variant: "secondary", size: "md" })} sg-jump`}
            href="#sg-copy-title"
          >
            Dùng làm chuyến của tôi
          </a>
        </div>

        {(view || calculating) && (
          <div className="sg-status-strip">
            {view && (
              <p className="sg-caption">
                <CalendarClock size={15} aria-hidden="true" />
                <span>{view.caption}</span>
              </p>
            )}
            {calculating && (
              <p className="sg-caption sg-caption--busy" role="status">
                <LoaderCircle size={15} className="sg-spin" aria-hidden="true" />
                <span>Đang tính lại giờ…</span>
              </p>
            )}
          </div>
        )}

        {showLongerTripsBanner && (
          <aside className="sg-far-longer-box" data-testid="sg-longer-trips-recommendation" aria-label="Gợi ý lịch dài hơn cho nơi xuất phát xa">
            <p className="sg-far-longer-title">
              Đi từ <strong>{origin?.label}</strong> lên Hà Giang khứ hồi mất khá nhiều thời gian di chuyển — lịch {effectiveDuration} ngày có thể hơi gấp. Bạn có thể tham khảo các lịch dài hơn:
            </p>
            <ul className="sg-far-longer-list">
              {longerSuggestions.map(item => (
                <li key={item.slug}>
                  <Link href={`/trips/suggested/${encodeURIComponent(item.slug)}` as Route} className="sg-far-longer-link">
                    <span>{item.title}</span>
                    <span className="sg-far-longer-meta">
                      {item.durationDays} ngày · {item.stopCount} điểm
                      <ArrowRight size={13} aria-hidden="true" />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </aside>
        )}

        {view ? (
          <SuggestedTimeline
            timeline={view.result.timeline}
            wayToHaGiang={activeWay}
            coach={view.result.coach}
            ownVehicle={view.result.ownVehicle}
            dayInfo={dayInfo}
            dayOffset={view.dayOffset}
            origin={view.origin}
            issues={view.result.issues.map(issue => ({ day: issue.day, message: issue.message }))}
            suggestions={suggestions}
            advisories={view.result.advisories}
            stopMeta={stopMeta}
          />
        ) : (
          <SuggestedStopOrder days={stopOrder} />
        )}

        {showWeather && result && (
          <TripWeatherPanel days={result.timeline.days} journeyPlan={result.timeline.journeyPlan} />
        )}
      </section>

      <aside className="sg-side" aria-labelledby="sg-copy-title">
        <section className="sg-card-panel">
          <div className="sg-card-head">
            <h2 id="sg-copy-title">Dùng làm chuyến của tôi</h2>
            <p>Chỉ cần chọn ngày đi, cách lên Hà Giang và nơi xuất phát. Mọi giờ đi, giờ về do hệ thống tự xếp.</p>
          </div>

          {!signedIn ? (
            <Link
              className={`${travelerButtonClassName({ variant: "primary", size: "lg" })} sg-save`}
              href={loginHref as Route}
            >
              Đăng nhập để dùng lịch này
            </Link>
          ) : (
            <>
              <div className="sg-form-grid">
                <label className="sg-field">
                  <span className="sg-field-label">Ngày bắt đầu ở Hà Giang</span>
                  <input
                    type="date"
                    value={form.startDate}
                    onChange={e => changeForm({ startDate: e.target.value })}
                  />
                </label>

                <label className="sg-field">
                  <span className="sg-field-label">Xe đi trong Hà Giang</span>
                  <select
                    value={form.transport}
                    onChange={e => changeForm({ transport: e.target.value as Transport })}
                  >
                    {transports.map(t => (
                      <option key={t} value={t}>
                        {TRANSPORT_LABEL[t]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <fieldset className="sg-way-fieldset">
                <legend>Cách lên Hà Giang</legend>
                <div className="sg-way-options" role="radiogroup" aria-label="Cách lên Hà Giang">
                  {isFarOrigin && (
                    <>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={form.wayToHaGiang === "FLIGHT_COACH"}
                        disabled={!flightAllowed}
                        className={`sg-way-option${!flightAllowed ? " sg-way-option--disabled" : ""}`}
                        onClick={() => { if (flightAllowed) changeForm({ wayToHaGiang: "FLIGHT_COACH" }); }}
                      >
                        <Plane size={17} className="sg-way-icon" aria-hidden="true" />
                        <span className="sg-way-copy">
                          <strong>{WAY_TO_HA_GIANG_LABELS.FLIGHT_COACH}</strong>
                          <span>{flightSubtext}</span>
                        </span>
                      </button>

                      <button
                        type="button"
                        role="radio"
                        aria-checked={form.wayToHaGiang === "TRAIN_COACH"}
                        className="sg-way-option"
                        onClick={() => changeForm({ wayToHaGiang: "TRAIN_COACH" })}
                      >
                        <TrainFront size={17} className="sg-way-icon" aria-hidden="true" />
                        <span className="sg-way-copy">
                          <strong>{WAY_TO_HA_GIANG_LABELS.TRAIN_COACH}</strong>
                          <span>Đi tàu hỏa tới Ga Hà Nội, nối xe khách lên TP Hà Giang</span>
                        </span>
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    role="radio"
                    aria-checked={form.wayToHaGiang === "COACH"}
                    className="sg-way-option"
                    onClick={() => changeForm({ wayToHaGiang: "COACH" })}
                  >
                    <Bus size={17} className="sg-way-icon" aria-hidden="true" />
                    <span className="sg-way-copy">
                      <strong>{WAY_TO_HA_GIANG_LABELS.COACH}</strong>
                      <span>Xe đêm lên TP Hà Giang, vào lịch ngày 1 từ bến xe</span>
                    </span>
                  </button>

                  <button
                    type="button"
                    role="radio"
                    aria-checked={form.wayToHaGiang === "OWN_VEHICLE"}
                    className="sg-way-option"
                    onClick={() => changeForm({ wayToHaGiang: "OWN_VEHICLE" })}
                  >
                    <Car size={17} className="sg-way-icon" aria-hidden="true" />
                    <span className="sg-way-copy">
                      <strong>{WAY_TO_HA_GIANG_LABELS.OWN_VEHICLE}</strong>
                      <span>Tự xếp ngày di chuyển trong Ngày 1..N nếu đường xa (&gt; 4 giờ)</span>
                    </span>
                  </button>
                </div>
              </fieldset>

              <div className="sg-origin-box">
                <span className="sg-field-label">Nơi xuất phát của bạn</span>
                <div className="sg-origin-summary">
                  <div className="sg-origin-summary-main">
                    <span className="sg-origin-summary-title">
                      {originReady ? (
                        <>
                          <CheckCircle2 size={15} aria-hidden="true" />
                          <span>{origin.label}</span>
                        </>
                      ) : (
                        <>
                          <MapPin size={15} aria-hidden="true" />
                          <span>{origin ? `${origin.label} (chưa xác nhận)` : "Chưa chọn nơi xuất phát"}</span>
                        </>
                      )}
                    </span>
                    <span className="sg-origin-summary-sub">
                      {originReady
                        ? "Đã xác nhận vị trí trên bản đồ."
                        : "Đang minh họa từ Hà Nội. Chọn vị trí thực tế để tính đúng và lưu."}
                    </span>
                  </div>
                  <button
                    type="button"
                    className={travelerButtonClassName({ variant: "secondary", size: "sm" })}
                    aria-expanded={originPickerOpen}
                    onClick={() => setOriginPickerOpen(open => !open)}
                  >
                    {originPickerOpen ? (
                      <>
                        Thu gọn <ChevronUp size={14} aria-hidden="true" />
                      </>
                    ) : originReady ? (
                      <>
                        Đổi điểm <ChevronDown size={14} aria-hidden="true" />
                      </>
                    ) : (
                      <>
                        Chọn điểm <ChevronDown size={14} aria-hidden="true" />
                      </>
                    )}
                  </button>
                </div>

                {(originPickerOpen || (origin !== null && !origin.confirmed)) && (
                  <div className="sg-origin-picker-wrap">
                    <OriginLocationPicker
                      origin={origin}
                      disabled={saving}
                      onChange={next => {
                        setOrigin(next);
                        setTouched(true);
                        if (next?.confirmed) setOriginPickerOpen(false);
                      }}
                    />
                  </div>
                )}
              </div>

              {result?.coach && isHubTransferWay(activeWay) && (
                <div className="sg-schedule-pill">
                  <strong>
                    {activeWay === "FLIGHT_COACH"
                      ? `Bay ${result.coach.multiModal?.airportCode ?? ""} → HAN + xe khách:`
                      : activeWay === "TRAIN_COACH"
                        ? "Tàu hỏa → Hà Nội + xe khách:"
                        : "Xe khách dự kiến:"}
                  </strong>{" "}
                  lên ~{minuteToHHMM(result.coach.outbound.departMinute)} → {minuteToHHMM(result.coach.outbound.arriveMinute)} TP Hà Giang
                  {result.coach.outbound.distanceKm ? ` (~${result.coach.outbound.distanceKm.toLocaleString("vi-VN")} km)` : ""}
                  {" · "}Chuyến về:{" "}
                  <strong>{result.coach.return.label ?? "Chưa đủ dữ liệu tuyến về"}</strong>
                </div>
              )}

              {result?.ownVehicle && activeWay === "OWN_VEHICLE" && (
                <div className="sg-schedule-pill">
                  <strong>Tự lái từ {result.ownVehicle.homeLabel}:</strong>{" "}
                  {result.ownVehicle.outboundTravelDayAdded ? "Thêm 1 ngày đi (06:00) · " : "Đi thẳng ngày 1 · "}
                  {result.ownVehicle.returnTravelDayAdded ? "Thêm 1 ngày về (07:00)" : "Về trong ngày cuối"}
                  {result.timeline.journeyPlan?.legs[0]?.startMinute != null && !result.ownVehicle.outboundTravelDayAdded
                    ? ` (xuất phát ${minuteToHHMM(result.timeline.journeyPlan.legs[0].startMinute)})`
                    : ""}
                </div>
              )}

              {currentIsTravelerPreview && result && (
                <div className={`it-preview it-preview--${result.passes ? "ok" : "bad"}`} role="status">
                  <strong>
                    {result.passes ? (
                      <>
                        <CheckCircle2 size={15} aria-hidden="true" /> Qua kiểm tra với ngày {viDate(form.startDate)}
                      </>
                    ) : (
                      <>
                        <AlertTriangle size={15} aria-hidden="true" /> Chưa qua kiểm tra với ngày {viDate(form.startDate)}
                      </>
                    )}
                  </strong>
                  {result.unavailable.length > 0 && (
                    <p>Điểm không còn công khai: {result.unavailable.map(u => u.name).join(", ")}.</p>
                  )}
                  {tripLevelIssues.length > 0 && (
                    <ul>
                      {tripLevelIssues.map((issue, i) => (
                        <li key={i}>{issue.message}</li>
                      ))}
                    </ul>
                  )}
                  {!result.passes && (
                    <p>Xem lưu ý ở từng ngày bên trái, hoặc đổi ngày đi (chợ phiên chỉ họp sáng Chủ nhật).</p>
                  )}
                </div>
              )}

              <div className="sg-save-block">
                <p className="sg-save-note">
                  Lưu kèm bảng chi phí ước tính cho {travelers} người và các gợi ý ăn uống, điểm ghé lân cận (chưa kiểm tra). Chỗ nghỉ bạn tự chọn sau.
                </p>
                {!originReady && (
                  <p className="it-journey-missing">Cần chọn và xác nhận nơi xuất phát trên bản đồ để lưu.</p>
                )}
                <button
                  type="button"
                  className={`${travelerButtonClassName({ variant: "primary", size: "lg", loading: saving })} sg-save`}
                  disabled={saving || calculating || !originReady || (currentIsTravelerPreview && result !== null && !result.passes)}
                  onClick={save}
                >
                  {saving ? "Đang lưu…" : calculating ? "Đang tính lại giờ…" : "Lưu thành chuyến"}
                </button>
              </div>
            </>
          )}
        </section>

        {result && (
          <SuggestedCost
            basis={result.costBasis}
            fuel={fuel}
            travelers={travelers}
            onTravelersChange={setTravelers}
            caption={costCaption}
          />
        )}
        {side}
      </aside>
    </div>
  );
}
