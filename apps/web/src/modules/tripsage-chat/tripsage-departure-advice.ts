import type { PlannerResult } from "../trip-planner/planner-contract";
import { dateForDay } from "../trip-planner/planner-engine";
import { preSunriseSafetyText } from "../trip-edit/pre-sunrise-text";
import { computeSunTimes, formatMinute } from "../trip-weather/sun-times";

/** Advisory only: these notes never change a Validator check or Save eligibility. */
export const PRE_SUNRISE_WARNING_CODE = "PRE_SUNRISE_DEPARTURE";

/** Facts about the drive home that the assistant may quote when advising on clocks. All clocks are "HH:MM". */
export type ReturnTiming = {
  /** TRAVEL_ONLY_DAY: the traveler picks the start clock. AFTER_LAST_STOP: it follows the last visit. */
  mode: "TRAVEL_ONLY_DAY" | "AFTER_LAST_STOP";
  startsAt: string;
  arrivesAt: string;
  wantedArrival: string | null;
  /** Latest start that still arrives by `wantedArrival`; only for a travel-only day that would arrive late. */
  latestStartForWantedArrival: string | null;
  /** Sunrise where the drive starts, on that date; only for a travel-only day. */
  sunriseAtStart: string | null;
};

type Point = { latitude: number; longitude: number };

function sunriseAt(point: Point | null, date: string | null): number | null {
  return point && date ? computeSunTimes(point.latitude, point.longitude, date).sunriseMinute : null;
}

export function buildDepartureAdvice(result: PlannerResult): { warnings: PlannerResult["warnings"]; returnTiming: ReturnTiming | null } {
  const { requirement, journeyPlan, days } = result;
  const journey = requirement.journey;
  const warnings: PlannerResult["warnings"] = [];
  const addPreSunrise = (day: number, legLabel: string, start: number, sunrise: number | null) => {
    if (sunrise === null || start >= sunrise) return;
    warnings.push({
      code: PRE_SUNRISE_WARNING_CODE,
      day,
      destinationId: null,
      message: preSunriseSafetyText({ legLabel, departureTime: formatMinute(start), sunriseTime: formatMinute(sunrise), transport: requirement.transport }),
    });
  };

  const outbound = journeyPlan?.legs.find(leg => leg.kind === "OUTBOUND");
  if (outbound && outbound.startMinute !== null) {
    addPreSunrise(1, "Ngày 1", outbound.startMinute, sunriseAt(journey?.origin ?? null, dateForDay(requirement.startDate, 0)));
  }

  const returning = journeyPlan?.legs.find(leg => leg.kind === "RETURN");
  if (!returning || returning.startMinute === null || returning.endMinute === null) return { warnings, returnTiming: null };
  const travelOnly = days.length > 1 && days.at(-1)?.stops.length === 0;
  const wanted = journey?.returnDeadlineMinute ?? null;
  let latestStart: number | null = null;
  let sunrise: number | null = null;
  if (travelOnly) {
    // The drive home starts at the previous night's town, or at the last visit when no town anchor exists.
    const night = journeyPlan?.overnightStays?.find(stay => stay.day === days.length - 1);
    const lastStop = days.flatMap(day => day.stops).at(-1)?.destination ?? null;
    sunrise = sunriseAt(night ?? lastStop, dateForDay(requirement.startDate, days.length - 1));
    addPreSunrise(days.length, `chặng về Ngày ${days.length}`, returning.startMinute, sunrise);
    if (wanted !== null && returning.endMinute > wanted) {
      const latest = wanted - (returning.endMinute - returning.startMinute);
      latestStart = latest >= 0 ? latest : null;
    }
  }
  return {
    warnings,
    returnTiming: {
      mode: travelOnly ? "TRAVEL_ONLY_DAY" : "AFTER_LAST_STOP",
      startsAt: formatMinute(returning.startMinute),
      arrivesAt: formatMinute(returning.endMinute),
      wantedArrival: wanted === null ? null : formatMinute(wanted),
      latestStartForWantedArrival: latestStart === null ? null : formatMinute(latestStart),
      sunriseAtStart: sunrise === null ? null : formatMinute(sunrise),
    },
  };
}
