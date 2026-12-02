"use client";

import { useEffect, useState } from "react";
import {
  ArrowRight,
  Check,
  ChevronRight,
  LoaderCircle,
  Minus,
  Plus,
  X,
} from "lucide-react";
import {
  INTEREST_OPTIONS,
  type CompanionType,
  type TripInterest,
  type TripPace,
  type TripTransport,
} from "@/modules/trip-requirement/trip-requirement-contract";
import { formatVietnameseDate } from "@/lib/date-only";
import { missingJourneyFields, resolveWayToHaGiang, WAY_TO_HA_GIANG_LABELS, type TripJourney } from "@/modules/trip-origin/trip-origin-contract";
import { minuteToTimeString, timeStringToMinute } from "@/modules/trip-origin/journey-time-utils";
import { TimeField } from "@KLTN/ui/components/time-field";
import TripJourneyEditor from "@/components/trip-origin/trip-journey-editor";
import TripPersonalizationSheet from "./trip-personalization-sheet";
import TripCalendarPicker from "./trip-calendar-picker";

export type TripSentenceBuilderProps = {
  durationDays: string;
  onDurationChange: (duration: string) => void;
  transport: TripTransport | "";
  onTransportChange: (transport: TripTransport | "") => void;
  startDate: string;
  onStartDateChange: (date: string) => void;

  companionType: CompanionType | "";
  companionGroupSize: string;
  onCompanionChange?: (type: CompanionType | "", groupSize: string) => void;
  onCompanionTypeChange?: (type: CompanionType | "") => void;
  onCompanionGroupSizeChange?: (size: string) => void;
  interests: TripInterest[];
  onInterestsChange?: (interests: TripInterest[]) => void;
  pace: TripPace | "";
  onPaceChange?: (pace: TripPace | "") => void;

  journey?: TripJourney | null;
  onJourneyChange?: (journey: TripJourney) => void;

  /** 2026-12-02: optional budget for the whole group, as typed; checked on submit and compared with the planner cost. */
  budget?: string;
  onBudgetChange?: (budget: string) => void;

  onOpenPersonalization?: () => void;
  onOpenAIModal?: () => void;
  onSubmit: () => void;

  pending: boolean;
  errors?: Record<string, string>;
  feedback?: string | null;
};

const DURATION_PRESETS = [
  { value: "2", label: "2 ngày" },
  { value: "3", label: "3 ngày" },
  { value: "4", label: "4 ngày" },
  { value: "5", label: "5 ngày" },
];

export default function TripSentenceBuilder({
  durationDays,
  onDurationChange,
  transport,
  onTransportChange,
  startDate,
  onStartDateChange,
  companionType,
  companionGroupSize,
  onCompanionChange,
  onCompanionTypeChange,
  onCompanionGroupSizeChange,
  interests,
  onInterestsChange,
  pace,
  onPaceChange,
  journey,
  onJourneyChange,
  budget = "",
  onBudgetChange,
  onSubmit,
  pending,
  errors = {},
  feedback,
}: TripSentenceBuilderProps) {
  const [activePicker, setActivePicker] = useState<"duration" | "departure" | "startDate" | "origin" | null>(null);
  const [isPersonalizationOpen, setIsPersonalizationOpen] = useState(false);

  const [isCustomDuration, setIsCustomDuration] = useState(() => {
    return durationDays !== "" && !DURATION_PRESETS.some((p) => p.value === durationDays);
  });

  // Lock body scroll and listen for Escape key when activePicker is open
  useEffect(() => {
    if (!activePicker) return;

    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setActivePicker(null);
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = originalOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [activePicker]);

  const isFormValid = durationDays.trim() !== "" && transport !== "";
  // 2026-12-02: the departure clock is asked on the form (system-scheduled by default); the way and vehicle live with the origin.
  const chosenDeparture = journey?.travelerClocks?.includes("DEPARTURE") && journey.departureMinute != null ? journey.departureMinute : null;
  const baseJourney: TripJourney = journey ?? { origin: null, departureMinute: null, returnDepartureMinute: null };
  function setDeparture(minute: number | null) {
    const { travelerClocks, ...rest } = baseJourney;
    const others = (travelerClocks ?? []).filter(kind => kind !== "DEPARTURE");
    onJourneyChange?.(minute === null
      ? { ...rest, departureMinute: null, ...(others.length ? { travelerClocks: others } : {}) }
      : { ...rest, departureMinute: minute, travelerClocks: [...others, "DEPARTURE"] });
  }
  const way = journey?.wayToHaGiang ? resolveWayToHaGiang(journey) : null;
  const waySummary = way === null ? null : way === "OWN_VEHICLE"
    ? `Tự đi ${transport === "CAR" ? "ô tô" : transport === "MOTORCYCLE" ? "xe máy" : "xe"} từ nhà`
    : journey?.rentInHaNoi && (way === "FLIGHT_COACH" || way === "TRAIN_COACH")
      ? `${way === "FLIGHT_COACH" ? "Máy bay" : "Tàu hỏa"} ra Hà Nội + thuê ${transport === "CAR" ? "ô tô" : "xe máy"} tự lái lên`
      : `${WAY_TO_HA_GIANG_LABELS[way]} + thuê xe máy`;

  // Compute personalization summary label and count
  const summaryTags: string[] = [];
  if (companionType === "SOLO") summaryTags.push("Một mình");
  else if (companionType === "COUPLE") summaryTags.push("Cặp đôi");
  else if (companionType === "FAMILY") summaryTags.push(`Gia đình (${companionGroupSize || "2"} người)`);
  else if (companionType === "FRIENDS") summaryTags.push(`Bạn bè (${companionGroupSize || "2"} người)`);
  else if (companionType === "OTHER") summaryTags.push(`Khác (${companionGroupSize || "2"} người)`);

  for (const interest of interests) {
    const opt = INTEREST_OPTIONS.find((o) => o.value === interest);
    if (opt) summaryTags.push(opt.label);
  }

  if (pace === "RELAXED") summaryTags.push("Thư thả");
  else if (pace === "MODERATE") summaryTags.push("Vừa phải");
  else if (pace === "PACKED") summaryTags.push("Nhiều trải nghiệm");

  const totalConfigured =
    (companionType ? 1 : 0) +
    (interests.length > 0 ? 1 : 0) +
    (pace ? 1 : 0);

  const hasPersonalization = totalConfigured > 0;
  const personalizationSummaryText =
    summaryTags.slice(0, 4).join(" · ") + (summaryTags.length > 4 ? ` +${summaryTags.length - 4}` : "");
  const personalizationCountText = `${totalConfigured} mục đã thiết lập`;

  return (
    <div className="trip-sentence-container">
      {/* Editorial Page Header */}
      <header className="trip-config-header">
        <div className="trip-config-eyebrow">
          <span className="trip-eyebrow-sparkle" aria-hidden="true">✦</span>
          <span>LẬP HÀNH TRÌNH</span>
        </div>
        <h1 className="trip-config-title">
          Một chuyến Hà Giang<br className="trip-title-break" /> theo cách của bạn.
        </h1>
        <p className="trip-config-lead">Chỉ cần vài lựa chọn để bắt đầu.</p>
      </header>

      {/* Main Compact Configurator Card */}
      <div className="trip-config-card">
        {/* ── 1. Thời lượng chuyến đi ── */}
        <div className="trip-config-item">
          <button
            type="button"
            className="trip-config-row"
            onClick={() => setActivePicker(activePicker === "duration" ? null : "duration")}
            aria-expanded={activePicker === "duration"}
            aria-haspopup="dialog"
            data-error={Boolean(errors.durationDays)}
          >
            <div className="trip-config-row-text">
              <span className="trip-config-row-label">THỜI LƯỢNG</span>
              <span className="trip-config-row-value">
                {durationDays ? `${durationDays} ngày` : "Chưa chọn"}
              </span>
            </div>
            <ChevronRight
              size={18}
              className="trip-config-chevron"
              aria-hidden="true"
            />
          </button>

          <input
            id="trip-duration"
            type="hidden"
            name="trip-duration"
            value={durationDays}
          />
        </div>

        <div className="trip-config-divider" />

        {/* ── 2. Giờ khởi hành (mặc định hệ thống tự xếp) ── */}
        <div className="trip-config-item">
          <button
            type="button"
            className="trip-config-row"
            onClick={() => setActivePicker(activePicker === "departure" ? null : "departure")}
            aria-expanded={activePicker === "departure"}
            aria-haspopup="dialog"
          >
            <div className="trip-config-row-text">
              <span className="trip-config-row-label">GIỜ KHỞI HÀNH</span>
              <span className="trip-config-row-value">
                {chosenDeparture === null ? "Để hệ thống tự xếp" : minuteToTimeString(chosenDeparture)}
              </span>
            </div>
            <ChevronRight
              size={18}
              className="trip-config-chevron"
              aria-hidden="true"
            />
          </button>

          <input
            id="trip-transport"
            type="hidden"
            name="trip-transport"
            value={transport}
          />
        </div>

        <div className="trip-config-divider" />

        {/* ── 3. Ngày khởi hành ── */}
        <div className="trip-config-item">
          <button
            type="button"
            className="trip-config-row"
            onClick={() => setActivePicker(activePicker === "startDate" ? null : "startDate")}
            aria-expanded={activePicker === "startDate"}
            aria-haspopup="dialog"
            data-error={Boolean(errors.startDate)}
          >
            <div className="trip-config-row-text">
              <span className="trip-config-row-label">NGÀY KHỞI HÀNH</span>
              <span className="trip-config-row-value">
                {startDate ? formatVietnameseDate(startDate) : "Chưa chốt ngày"}
              </span>
            </div>
            <ChevronRight
              size={18}
              className="trip-config-chevron"
              aria-hidden="true"
            />
          </button>

          <input
            id="trip-start-date"
            type="hidden"
            name="trip-start-date"
            value={startDate}
          />
        </div>

        <div className="trip-config-divider" />

        {/* ── 4. Cá nhân hóa chuyến đi ── */}
        <div className="trip-config-item">
          <button
            type="button"
            className="trip-config-row trip-config-row-personalization"
            onClick={() => setIsPersonalizationOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={isPersonalizationOpen}
          >
            <div className="trip-config-row-text">
              <span className="trip-config-row-label">CÁ NHÂN HÓA CHUYẾN ĐI</span>
              <span className="trip-config-row-subtitle">
                Sở thích, người đồng hành và nhịp độ
              </span>
              {hasPersonalization ? (
                <div className="trip-config-personalization-meta">
                  <span className="trip-config-personalization-tags">{personalizationSummaryText}</span>
                  <span className="trip-config-personalization-count">{personalizationCountText}</span>
                </div>
              ) : (
                <span className="trip-config-row-value trip-config-muted">Chưa thiết lập</span>
              )}
            </div>
            <ChevronRight size={18} className="trip-config-chevron" aria-hidden="true" />
          </button>
        </div>

        <div className="trip-config-divider" />

        {/* ── 5. Nơi xuất phát & Giờ đi/về ── */}
        <div className="trip-config-item">
          <button
            type="button"
            className="trip-config-row"
            onClick={() => setActivePicker(activePicker === "origin" ? null : "origin")}
            aria-expanded={activePicker === "origin"}
            aria-haspopup="dialog"
            data-error={Boolean(errors.transport)}
          >
            <div className="trip-config-row-text">
              <span className="trip-config-row-label">NƠI XUẤT PHÁT & CÁCH ĐI</span>
              <span className="trip-config-row-value">
                {journey?.origin
                  ? `${journey.origin.label} ${journey.origin.confirmed ? "✓" : "(Chưa xác nhận)"}${waySummary ? ` · ${waySummary}` : " · Chưa chọn cách đi"}`
                  : "Chưa chọn nơi xuất phát"}
              </span>
            </div>
            <ChevronRight size={18} className="trip-config-chevron" aria-hidden="true" />
          </button>
        </div>

        <div className="trip-config-divider" />

        {/* ── 6. Ngân sách dự kiến (không bắt buộc) ── */}
        <div className="trip-config-item">
          <div className="trip-config-row trip-config-budget" data-error={Boolean(errors.budget)}>
            <div className="trip-config-row-text">
              <label htmlFor="trip-budget-input" className="trip-config-row-label">NGÂN SÁCH DỰ KIẾN (CẢ NHÓM)</label>
              <input
                id="trip-budget-input"
                className="trip-config-budget-input"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                maxLength={40}
                placeholder="Nhập số tiền"
                value={budget}
                aria-invalid={Boolean(errors.budget)}
                aria-describedby={errors.budget ? "trip-budget-hint trip-budget-error" : "trip-budget-hint"}
                onChange={(event) => onBudgetChange?.(event.target.value)}
              />
              <span id="trip-budget-hint" className="trip-config-budget-hint">Không bắt buộc. Ví dụ: 5.000.000 hoặc 5tr</span>
            </div>
          </div>
        </div>

        <div className="trip-config-divider" />

        {/* Validation Errors */}
        {(errors.durationDays || errors.transport || errors.startDate || errors.budget || feedback) && (
          <div className="trip-sentence-errors" role="alert">
            {errors.durationDays && <p className="trip-error-item">{errors.durationDays}</p>}
            {errors.transport && <p className="trip-error-item">{errors.transport}</p>}
            {errors.startDate && <p className="trip-error-item">{errors.startDate}</p>}
            {errors.budget && <p id="trip-budget-error" className="trip-error-item">{errors.budget}</p>}
            {feedback && <p className="trip-error-item">{feedback}</p>}
          </div>
        )}

        {/* Primary CTA */}
        <div className="trip-config-cta-wrap">
          <button
            type="button"
            className="trip-sentence-primary-btn"
            disabled={!isFormValid || pending}
            onClick={onSubmit}
          >
            {pending ? (
              <>
                <LoaderCircle size={16} className="trip-spinner" aria-hidden="true" />
                <span>Đang xử lý…</span>
              </>
            ) : (
              <>
                <span>Tạo lịch trình</span>
                <ArrowRight size={16} aria-hidden="true" />
              </>
            )}
          </button>

          {!isFormValid && (
            <p className="trip-sentence-cta-hint">
              Chọn thời lượng và phương tiện để tiếp tục.
            </p>
          )}
        </div>
      </div>

      {/* Centered Modal Dialog for Duration, Transport, and Start Date */}
      {activePicker && (
        <div
          className="trip-picker-backdrop"
          onClick={() => setActivePicker(null)}
          role="presentation"
        >
          <div
            className={`trip-picker-modal${activePicker === "origin" ? " trip-picker-modal-origin" : ""}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="trip-picker-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="trip-picker-modal-header">
              <h3 id="trip-picker-modal-title" className="trip-picker-modal-title">
                {activePicker === "duration" && "Thời lượng chuyến đi"}
                {activePicker === "departure" && "Giờ khởi hành"}
                {activePicker === "startDate" && "Ngày khởi hành"}
                {activePicker === "origin" && "Nơi xuất phát và cách đi"}
              </h3>
              <button
                type="button"
                className="trip-picker-modal-close"
                onClick={() => setActivePicker(null)}
                aria-label="Đóng"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <div className="trip-picker-modal-body">
              {activePicker === "duration" && (
                <div id="duration-picker-panel" className="trip-picker-modal-content">
                  <div className="trip-picker-options">
                    {DURATION_PRESETS.map((preset) => {
                      const isSelected = durationDays === preset.value && !isCustomDuration;
                      return (
                        <button
                          key={preset.value}
                          type="button"
                          className="trip-picker-option-row"
                          data-selected={isSelected}
                          onClick={() => {
                            onDurationChange(preset.value);
                            setIsCustomDuration(false);
                            setActivePicker(null);
                          }}
                        >
                          <span className="trip-picker-option-label">{preset.label}</span>
                          {isSelected && <Check size={16} className="trip-picker-check" aria-hidden="true" />}
                        </button>
                      );
                    })}

                    <button
                      type="button"
                      className="trip-picker-option-row"
                      data-selected={isCustomDuration}
                      onClick={() => {
                        setIsCustomDuration(true);
                        if (!durationDays || DURATION_PRESETS.some((p) => p.value === durationDays)) {
                          onDurationChange("6");
                        }
                      }}
                    >
                      <span className="trip-picker-option-label">Khác…</span>
                      {isCustomDuration && <Check size={16} className="trip-picker-check" aria-hidden="true" />}
                    </button>
                  </div>

                  {isCustomDuration && (
                    <div className="trip-picker-custom-row">
                      <span className="trip-picker-custom-label">Số ngày đi:</span>
                      <div className="trip-stepper-control">
                        <button
                          type="button"
                          className="trip-stepper-btn"
                          disabled={(Number(durationDays) || 3) <= 1}
                          onClick={() => {
                            const current = Math.max(1, (Number(durationDays) || 3) - 1);
                            onDurationChange(String(current));
                          }}
                          aria-label="Giảm số ngày"
                        >
                          <Minus size={13} aria-hidden="true" />
                        </button>
                        <span className="trip-stepper-value">{durationDays || "3"} ngày</span>
                        <button
                          type="button"
                          className="trip-stepper-btn"
                          disabled={(Number(durationDays) || 3) >= 14}
                          onClick={() => {
                            const current = Math.min(14, (Number(durationDays) || 3) + 1);
                            onDurationChange(String(current));
                          }}
                          aria-label="Tăng số ngày"
                        >
                          <Plus size={13} aria-hidden="true" />
                        </button>
                      </div>
                      <button
                        type="button"
                        className="trip-picker-done-btn"
                        onClick={() => setActivePicker(null)}
                      >
                        Xong
                      </button>
                    </div>
                  )}
                </div>
              )}

              {activePicker === "departure" && (
                <div id="departure-picker-panel" className="trip-picker-modal-content">
                  <div className="trip-picker-options">
                    <button
                      type="button"
                      className="trip-picker-card-option"
                      data-selected={chosenDeparture === null}
                      onClick={() => { setDeparture(null); setActivePicker(null); }}
                    >
                      <div className="trip-picker-card-info">
                        <span className="trip-picker-card-title">Để hệ thống tự xếp</span>
                        <span className="trip-picker-card-desc">Tự chọn giờ đi, chuyến xe khách và giờ về theo cách đi của bạn</span>
                      </div>
                      {chosenDeparture === null && <Check size={16} className="trip-picker-check" aria-hidden="true" />}
                    </button>
                    <div className="trip-picker-card-option" data-selected={chosenDeparture !== null}>
                      <div className="trip-picker-card-info">
                        <label htmlFor="trip-departure-clock" className="trip-picker-card-title">Tôi chọn giờ đi</label>
                        <span className="trip-picker-card-desc">Giờ rời nơi xuất phát khi tự đi xe (giờ Việt Nam, 24 giờ)</span>
                        <TimeField
                          id="trip-departure-clock"
                          aria-label="Giờ khởi hành ngày đầu"
                          value={minuteToTimeString(chosenDeparture)}
                          onValueChange={(value) => setDeparture(timeStringToMinute(value))}
                        />
                      </div>
                    </div>
                  </div>
                  <div className="flex justify-end pt-3">
                    <button type="button" className="trip-picker-done-btn" onClick={() => setActivePicker(null)}>Xong</button>
                  </div>
                </div>
              )}

              {activePicker === "startDate" && (
                <div id="start-date-picker-panel" className="trip-picker-modal-content">
                  <TripCalendarPicker
                    selectedDate={startDate}
                    onSelectDate={(iso) => {
                      onStartDateChange(iso);
                    }}
                    onClearDate={() => {
                      onStartDateChange("");
                    }}
                    onClose={() => setActivePicker(null)}
                  />
                </div>
              )}

              {activePicker === "origin" && (
                <div id="origin-picker-panel" className="trip-picker-modal-content">
                  <TripJourneyEditor
                    journey={journey}
                    onChange={(next) => onJourneyChange?.(next)}
                    systemScheduled
                    transport={transport}
                    onTransportChange={(next) => onTransportChange(next)}
                  />
                  <div className="flex justify-end pt-3 mt-3 border-t">
                    <button
                      type="button"
                      className="px-4 py-2 text-sm font-medium rounded-md bg-emerald-700 text-white hover:bg-emerald-800"
                      onClick={(event) => {
                        // Times sit below the map; point at what is missing rather than closing past it.
                        if ((journey && missingJourneyFields(journey).length) || transport === "") {
                          event.currentTarget.closest("#origin-picker-panel")?.querySelector(".trip-journey-missing-list")?.scrollIntoView({ block: "center" });
                          return;
                        }
                        setActivePicker(null);
                      }}
                    >
                      Xong
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Accessible Personalization Sheet */}
      <TripPersonalizationSheet
        isOpen={isPersonalizationOpen}
        onClose={() => setIsPersonalizationOpen(false)}
        companionType={companionType}
        companionGroupSize={companionGroupSize}
        onCompanionChange={onCompanionChange}
        onCompanionTypeChange={onCompanionTypeChange}
        onCompanionGroupSizeChange={onCompanionGroupSizeChange}
        interests={interests}
        onInterestsChange={onInterestsChange ?? (() => {})}
        pace={pace}
        onPaceChange={onPaceChange ?? (() => {})}
      />
    </div>
  );
}
