/**
 * Unified 24-hour clock formatter for minute offsets across the app.
 * Prevents invalid >=24:00 clocks (e.g. `30:04` when a night drive crosses midnight)
 * by wrapping modulo 1440 and optionally appending `(+1 ngày)` / `(+N ngày)`.
 */
export function formatClockMinute(
  minute: number | null | undefined,
  options?: { showDayOffset?: boolean; fallback?: string },
): string {
  const fallback = options?.fallback ?? "Chưa rõ giờ";
  if (minute == null || !Number.isFinite(minute)) return fallback;
  const rounded = Math.round(minute);
  const dayOffset = Math.floor(rounded / 1440);
  const withinDay = ((rounded % 1440) + 1440) % 1440;
  const hh = String(Math.floor(withinDay / 60)).padStart(2, "0");
  const mm = String(withinDay % 60).padStart(2, "0");
  const base = `${hh}:${mm}`;
  if (options?.showDayOffset !== false && dayOffset > 0) {
    return `${base} (+${dayOffset} ngày)`;
  }
  return base;
}

/** Pure modulo-24 `HH:MM` formatter without day-offset suffix (for compact badges or inputs). */
export function formatClockHhMm(minute: number): string {
  return formatClockMinute(minute, { showDayOffset: false, fallback: "00:00" });
}

export const LATE_ARRIVAL_HIDE_DINNER_MINUTE = 21 * 60;

export type Day1ArrivalGuard = {
  /** Day 1 has 0 stops AND outbound travel crosses midnight (not arriving until morning Day 2). */
  isCrossMidnightTravelOnly: boolean;
  /** Day 1 has 0 stops AND outbound travel arrives late evening (>= 21:00 and < 24:00). */
  isLateEveningArrival: boolean;
  hideCheckin: boolean;
  hideDinner: boolean;
  emptyMessage: string | null;
};

/**
 * Unified Day-1 arrival guard across ALL transport modes (motorbike, car, sleeper bus, train, flight):
 * - Cross-midnight travel-only Day 1 (arrival >= 24:00): hides BOTH Night-1 hotel check-in and 19:00 dinner.
 * - Late evening arrival on Day 1 (21:00 <= arrival < 24:00): hides 19:00 dinner while keeping hotel check-in.
 * - Prior-evening departure (`outboundDepartPriorEvening`): arrives morning of Day 1 -> normal sightseeing day.
 */
export function resolveDay1ArrivalGuard(input: {
  dayIndex: number;
  stopsCount: number;
  outboundDepartPriorEvening?: boolean;
  ownVehicleArrivalMinute?: number | null;
  accessLegEndsNextDay?: boolean;
  accessLegEndMinute?: number | null;
  hasAccessLeg?: boolean;
  firstSightseeingDay?: number;
  hubLabel?: string | null;
}): Day1ArrivalGuard {
  const none: Day1ArrivalGuard = {
    isCrossMidnightTravelOnly: false,
    isLateEveningArrival: false,
    hideCheckin: false,
    hideDinner: false,
    emptyMessage: null,
  };
  if (input.dayIndex !== 1 || input.stopsCount > 0 || input.outboundDepartPriorEvening) {
    return none;
  }

  const hub = input.hubLabel?.trim() || "TP Hà Giang";
  const nextDay = input.firstSightseeingDay ?? 2;
  const accessCrossMidnight = Boolean(input.hasAccessLeg && input.accessLegEndsNextDay);
  const ownCrossMidnight = Boolean(
    !input.hasAccessLeg
    && input.ownVehicleArrivalMinute != null
    && input.ownVehicleArrivalMinute >= 1440,
  );

  if (accessCrossMidnight || ownCrossMidnight) {
    return {
      isCrossMidnightTravelOnly: true,
      isLateEveningArrival: false,
      hideCheckin: true,
      hideDinner: true,
      emptyMessage: accessCrossMidnight
        ? `Nghỉ đêm trên xe khách giường nằm — tới ${hub} sáng Ngày ${nextDay} để bắt đầu tham quan.`
        : `Di chuyển xuyên đêm — dự kiến tới ${hub} sáng Ngày ${nextDay} để bắt đầu tham quan.`,
    };
  }

  const effectiveArrival = input.hasAccessLeg
    ? (input.accessLegEndMinute ?? null)
    : (input.ownVehicleArrivalMinute ?? null);
  if (effectiveArrival != null && effectiveArrival >= LATE_ARRIVAL_HIDE_DINNER_MINUTE && effectiveArrival < 1440) {
    return {
      isCrossMidnightTravelOnly: false,
      isLateEveningArrival: true,
      hideCheckin: false,
      hideDinner: true,
      emptyMessage: null,
    };
  }

  return none;
}

