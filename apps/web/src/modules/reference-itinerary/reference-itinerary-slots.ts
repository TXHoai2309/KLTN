import { LUNCH } from "../trip-planner/planner-engine";
import type { PlannerDay } from "../trip-planner/planner-contract";

/** Spec S6: lunch is suggested near the first stop left after 11:15, or near the day's last stop when the day ends earlier. */
export function lunchAnchorIndex(day: Pick<PlannerDay, "stops">): number | null {
  if (day.stops.length === 0) return null;
  const index = day.stops.findIndex(stop => stop.departureMinute !== null && stop.departureMinute >= LUNCH.fromMinute);
  return index >= 0 ? index : day.stops.length - 1;
}
