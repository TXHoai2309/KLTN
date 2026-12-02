"use client";

import { useId, useState } from "react";
import { Clock } from "lucide-react";
import { TimeField } from "@KLTN/ui/components/time-field";
import {
  JOURNEY_MISSING_LABELS,
  WAY_TO_HA_GIANG,
  WAY_TO_HA_GIANG_LABELS,
  missingJourneyFields,
  missingOriginFields,
  resolveWayToHaGiang,
  type TripJourney,
  type OriginSelection,
  type WayToHaGiang,
} from "@/modules/trip-origin/trip-origin-contract";
import { minuteToTimeString, timeStringToMinute } from "@/modules/trip-origin/journey-time-utils";
import { findEligibleDepartureAirport, isFarOriginFromHaNoi } from "@/modules/tripsage-chat/vietnam-airports";
import OriginLocationPicker from "./origin-location-picker";

import "./trip-origin.css";

type Onward = "COACH" | "RENT_CAR" | "RENT_MOTORCYCLE";
const ONWARD_CHOICES: readonly { value: Onward; label: string }[] = [
  { value: "COACH", label: "Xe khách lên TP Hà Giang + thuê xe máy" },
  { value: "RENT_CAR", label: "Thuê ô tô ở Hà Nội, tự lái lên" },
  { value: "RENT_MOTORCYCLE", label: "Thuê xe máy ở Hà Nội, tự lái lên" },
];
const VEHICLE_WAY_LABELS: Record<WayToHaGiang, string> = {
  COACH: "Xe khách tới TP Hà Giang + thuê xe máy",
  OWN_VEHICLE: "Tự đi xe từ nhà",
  FLIGHT_COACH: "Máy bay ra Hà Nội",
  TRAIN_COACH: "Tàu hỏa ra Hà Nội",
};

export type TripJourneyEditorProps = {
  journey: TripJourney | null | undefined;
  onChange: (nextJourney: TripJourney) => void;
  disabled?: boolean;
  returnOnly?: boolean;
  /** ADR-64: show "Cách lên Hà Giang" instead of clock inputs; system computes departure/return times. */
  systemScheduled?: boolean;
  /**
   * `/trips/new` (2026-12-02): the vehicle is chosen with the way. Own vehicle → motorbike or car; coach → a motorbike
   * rented at TP Hà Giang; flight/train to Hà Nội → coach + motorbike, or a car/motorbike rented in Hà Nội (đợt B).
   * Omit to keep the editor as it was.
   */
  transport?: "CAR" | "MOTORCYCLE" | "";
  onTransportChange?: (transport: "CAR" | "MOTORCYCLE") => void;
};

export default function TripJourneyEditor({
  journey,
  onChange,
  disabled = false,
  returnOnly = false,
  systemScheduled = false,
  transport,
  onTransportChange,
}: TripJourneyEditorProps) {
  const choosesVehicle = Boolean(onTransportChange);
  const id = useId();
  const [showReturnStart, setShowReturnStart] = useState(false);

  const currentJourney: TripJourney = journey ?? {
    origin: null,
    departureMinute: null,
    returnDepartureMinute: null,
  };
  const wayToHaGiang = resolveWayToHaGiang(currentJourney, "COACH");
  const isFarOrigin = Boolean(currentJourney.origin?.confirmed && isFarOriginFromHaNoi(currentJourney.origin));
  const eligibleFlight = Boolean(currentJourney.origin?.confirmed && findEligibleDepartureAirport(currentJourney.origin).eligible);
  const visibleWays: readonly WayToHaGiang[] = isFarOrigin
    ? WAY_TO_HA_GIANG.filter(way => way !== "FLIGHT_COACH" || eligibleFlight)
    : (["COACH", "OWN_VEHICLE"] as const);
  const missing = systemScheduled
    ? missingOriginFields(currentJourney)
    : missingJourneyFields(currentJourney, returnOnly);

  const viaHaNoi = wayToHaGiang === "FLIGHT_COACH" || wayToHaGiang === "TRAIN_COACH";
  const onward: Onward = viaHaNoi && currentJourney.rentInHaNoi ? (transport === "CAR" ? "RENT_CAR" : "RENT_MOTORCYCLE") : "COACH";

  function handleOnwardChange(next: Onward) {
    onTransportChange?.(next === "RENT_CAR" ? "CAR" : "MOTORCYCLE");
    const { rentInHaNoi: _previous, ...rest } = currentJourney;
    onChange(next === "COACH" ? rest : { ...rest, rentInHaNoi: true });
  }

  function handleOriginChange(nextOrigin: OriginSelection | null) {
    if (choosesVehicle && wayToHaGiang !== "OWN_VEHICLE" && onward === "COACH") onTransportChange?.("MOTORCYCLE");
    onChange({
      ...currentJourney,
      origin: nextOrigin,
      ...(systemScheduled ? { wayToHaGiang } : {}),
    });
  }

  function handleWayChange(nextWay: WayToHaGiang) {
    if (choosesVehicle && nextWay !== "OWN_VEHICLE") onTransportChange?.("MOTORCYCLE");
    // A departure clock the traveler chose on the form stays; system clocks are recomputed for the new way.
    const keepsClock = currentJourney.travelerClocks?.includes("DEPARTURE") ?? false;
    const { rentInHaNoi: _rental, ...withoutRental } = currentJourney;
    onChange({
      ...withoutRental,
      wayToHaGiang: nextWay,
      departureMinute: keepsClock ? currentJourney.departureMinute : null,
      returnDepartureMinute: null,
    });
  }

  function handleDepartureTimeChange(timeString: string) {
    const minute = timeStringToMinute(timeString);
    onChange({
      ...currentJourney,
      departureMinute: minute,
    });
  }

  return (
    <div
      className="trip-journey-editor"
      aria-label={systemScheduled ? "Nơi xuất phát và cách lên Hà Giang" : "Nơi xuất phát và giờ đi/về"}
    >
      {/* Origin first: which ways are offered depends on how far the confirmed origin is. */}
      <OriginLocationPicker
        origin={currentJourney.origin}
        onChange={handleOriginChange}
        disabled={disabled}
      />

      {systemScheduled && (
        <div className="trip-journey-way-section">
          <fieldset className="trip-journey-way-group">
            <legend>Cách lên Hà Giang</legend>
            <div className="trip-journey-choices">
              {visibleWays.map(way => (
                <label key={way} className="trip-journey-choice">
                  <input
                    type="radio"
                    name={`${id}-way`}
                    value={way}
                    checked={wayToHaGiang === way}
                    disabled={disabled}
                    onChange={() => handleWayChange(way)}
                  />
                  <span>{choosesVehicle ? VEHICLE_WAY_LABELS[way] : WAY_TO_HA_GIANG_LABELS[way]}</span>
                </label>
              ))}
            </div>
            {choosesVehicle && wayToHaGiang === "OWN_VEHICLE" && (
              <div className="trip-journey-subgroup">
                <span id={`${id}-vehicle-label`} className="trip-journey-subgroup-label">Xe bạn đi</span>
                <div className="trip-journey-vehicle trip-journey-choices" role="radiogroup" aria-labelledby={`${id}-vehicle-label`}>
                  {(["MOTORCYCLE", "CAR"] as const).map(vehicle => (
                    <label key={vehicle} className="trip-journey-choice">
                      <input type="radio" name={`${id}-vehicle`} value={vehicle} checked={transport === vehicle} disabled={disabled} onChange={() => onTransportChange?.(vehicle)} />
                      <span>{vehicle === "MOTORCYCLE" ? "Xe máy" : "Ô tô"}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
            {choosesVehicle && viaHaNoi && (
              <div className="trip-journey-subgroup">
                <span id={`${id}-onward-label`} className="trip-journey-subgroup-label">Từ Hà Nội lên Hà Giang</span>
                <div className="trip-journey-vehicle trip-journey-choices" role="radiogroup" aria-labelledby={`${id}-onward-label`}>
                  {ONWARD_CHOICES.map(choice => (
                    <label key={choice.value} className="trip-journey-choice">
                      <input type="radio" name={`${id}-onward`} value={choice.value} checked={onward === choice.value} disabled={disabled} onChange={() => handleOnwardChange(choice.value)} />
                      <span>{choice.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
            <p className="trip-time-hint">
              {choosesVehicle && wayToHaGiang === "COACH" && "Thuê xe máy tại TP Hà Giang, giờ xe khách là ước tính. "}
              {choosesVehicle && viaHaNoi && `Giờ ${wayToHaGiang === "FLIGHT_COACH" ? "bay" : "tàu"}${onward === "COACH" ? " và xe khách" : ""} là ước tính.${onward === "COACH" ? "" : " Nên tới Hà Nội từ tối hôm trước để sáng ngày đầu lái lên."} `}
              Hệ thống tự xếp giờ đi, giờ về và ngày di chuyển theo nơi xuất phát.
            </p>
          </fieldset>
        </div>
      )}

      {!systemScheduled && (
        <>
          <div className="trip-journey-times-grid">
            <div className="trip-journey-time-card">
              <label htmlFor={`${id}-departure-time`}>Giờ khởi hành ngày đầu</label>
              <TimeField
                id={`${id}-departure-time`}
                aria-label="Giờ khởi hành ngày đầu"
                value={minuteToTimeString(currentJourney.departureMinute)}
                disabled={disabled}
                onValueChange={handleDepartureTimeChange}
              />
              <span className="trip-time-hint">Giờ Việt Nam (24 giờ)</span>
            </div>
            {(returnOnly || showReturnStart || currentJourney.returnDepartureMinute != null) && (
              <div className="trip-journey-time-card">
                <label htmlFor={`${id}-return-start`}>Giờ bắt đầu về</label>
                <TimeField
                  id={`${id}-return-start`}
                  aria-label="Giờ bắt đầu về"
                  disabled={disabled}
                  value={minuteToTimeString(currentJourney.returnDepartureMinute)}
                  onValueChange={value => onChange({ ...currentJourney, returnDepartureMinute: timeStringToMinute(value) })}
                />
                <span className="trip-time-hint">Dùng khi ngày cuối chỉ di chuyển về</span>
              </div>
            )}
          </div>

          {!returnOnly && <label className="trip-journey-return-toggle"><input type="checkbox" checked={showReturnStart || currentJourney.returnDepartureMinute != null} disabled={disabled} onChange={event => { setShowReturnStart(event.target.checked); if (!event.target.checked) onChange({ ...currentJourney, returnDepartureMinute: null }); }} /> Ngày cuối chỉ di chuyển về (chọn giờ bắt đầu về)</label>}
        </>
      )}
      {missing.length > 0 && (
        <div className="trip-journey-missing-list" role="status" aria-live="polite">
          <div className="flex items-center gap-1.5 font-medium text-amber-800 text-xs uppercase tracking-wide">
            <Clock className="h-3.5 w-3.5" /> Thông tin chặng đi/về cần hoàn thiện:
          </div>
          {missing.map((field) => (
            <div key={field} className="trip-journey-missing-item flex items-center gap-1">
              <span>•</span>
              <span>{JOURNEY_MISSING_LABELS[field]}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

