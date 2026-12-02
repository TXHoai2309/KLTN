import { DEFAULT_DESTINATION_AREA } from "../destination/destination-categories";
import type { TripRequirementInput } from "../trip-requirement/trip-requirement-contract";
import { interestScore, isFeaturedDestination, type PlannerCandidate } from "./planner-candidates";
import { haversine } from "./planner-geography";

const EPSILON = 1e-8;

/** When there are more places than slots, prioritize traveler-stated Explore interests first (soft pool), then well-known highlights and nearby supplements. */
export function pickPlannerStops(requirement: TripRequirementInput, candidates: readonly PlannerCandidate[], budget: number): PlannerCandidate[] {
  if (candidates.length <= budget) return [...candidates];
  const score = (candidate: PlannerCandidate) => interestScore(candidate, requirement.interests);
  if (requirement.interests.length > 0) {
    const matched = candidates
      .filter(candidate => score(candidate) > 0)
      .sort((a, b) => score(b) - score(a) || Number(isFeaturedDestination(b)) - Number(isFeaturedDestination(a)) || a.id.localeCompare(b.id));
    if (matched.length >= budget) return matched.slice(0, budget);
    const anchors = matched.length ? matched : candidates.filter(isFeaturedDestination);
    const closest = (candidate: PlannerCandidate) =>
      anchors.length ? Math.min(...anchors.map(item => haversine(item, candidate))) : 0;
    const supplement = candidates
      .filter(candidate => score(candidate) === 0)
      .sort((a, b) => Number(isFeaturedDestination(b)) - Number(isFeaturedDestination(a)) || closest(a) - closest(b) || a.id.localeCompare(b.id));
    return [...matched, ...supplement].slice(0, budget);
  }
  const featured = candidates.filter(isFeaturedDestination);
  if (!featured.length) return [...candidates];
  const closest = (candidate: PlannerCandidate) => Math.min(...featured.map(item => haversine(item, candidate)));
  const others = candidates.filter(candidate => !isFeaturedDestination(candidate)).sort((a, b) => closest(a) - closest(b) || a.id.localeCompare(b.id));
  return [...[...featured].sort((a, b) => a.id.localeCompare(b.id)), ...others].slice(0, budget);
}

/** Nearest-neighbour chains double back. Reversing crossed stretches (2-opt) turns a round trip into a loop; at most 28 stops, no routing calls. */
function untangleRoundTrip(path: readonly PlannerCandidate[], origin: { latitude: number; longitude: number }): PlannerCandidate[] {
  const length = (stops: readonly PlannerCandidate[]) => stops.reduce((sum, stop, index) => sum + haversine(index ? stops[index - 1]! : origin, stop), 0) + (stops.length ? haversine(stops[stops.length - 1]!, origin) : 0);
  let best = [...path], improved = true;
  while (improved) {
    improved = false;
    for (let from = 0; from < best.length - 1; from++) for (let to = from + 1; to < best.length; to++) {
      const next = [...best.slice(0, from), ...best.slice(from, to + 1).reverse(), ...best.slice(to + 1)];
      if (length(next) < length(best) - EPSILON) { best = next; improved = true; }
    }
  }
  return best.length && haversine(origin, best[0]!) > haversine(origin, best[best.length - 1]!) ? best.reverse() : best;
}

/** Bounded geographic heuristic only. These costs never become road metrics or clocks. */
export function orderPlannerCandidates(requirement: TripRequirementInput, candidates: readonly PlannerCandidate[], budget: number): PlannerCandidate[] {
  const interests = new Map(candidates.map(candidate => [candidate.id, interestScore(candidate, requirement.interests)]));
  const compare = (a: PlannerCandidate, b: PlannerCandidate): number =>
    interests.get(b.id)! - interests.get(a.id)! || a.latitude - b.latitude || a.longitude - b.longitude || a.name.localeCompare(b.name, "vi") || a.id.localeCompare(b.id, "en");
  const pool = [...candidates].sort(compare);
  if (budget === 0) return pool;
  const distances = new Map(pool.map(from => [from.id, new Map(pool.map(to => [to.id, haversine(from, to)]))]));
  const edge = (from: PlannerCandidate, to: PlannerCandidate): number => distances.get(from.id)!.get(to.id)! -
    (from.area === to.area && from.area !== DEFAULT_DESTINATION_AREA ? 2 : 0);
  const nearest = (from: PlannerCandidate, available: readonly PlannerCandidate[]): PlannerCandidate => {
    let best = available[0]!;
    for (const next of available.slice(1)) {
      const difference = edge(from, next) - interests.get(next.id)! * 5 - edge(from, best) + interests.get(best.id)! * 5;
      if (difference < -EPSILON || (Math.abs(difference) <= EPSILON && compare(next, best) < 0)) best = next;
    }
    return best;
  };
  let bestPath: PlannerCandidate[] = [], bestCost = Infinity;
  // Try every eligible start, rather than letting a database ID anchor the whole trip.
  // At most 64 starts and 28 visits; no provider calls or exhaustive tour search.
  for (const start of pool) {
    const path = [start], available = pool.filter(candidate => candidate.id !== start.id);
    while (path.length < budget && available.length) {
      const next = nearest(path[path.length - 1]!, available);
      path.push(next);
      available.splice(available.indexOf(next), 1);
    }
    // There is no user origin yet. Choose a stable endpoint using interests and
    // coordinates, without claiming that endpoint is the traveler's actual origin.
    const origin = requirement.journey?.origin?.confirmed ? requirement.journey.origin : null;
    if (origin ? haversine(origin, path[0]!) > haversine(origin, path[path.length - 1]!) : compare(path[0]!, path[path.length - 1]!) > 0) path.reverse();
    const cost = path.reduce((sum, candidate, index) => sum - interests.get(candidate.id)! * 5 + (index ? edge(path[index - 1]!, candidate) : 0), 0)
      + (origin ? haversine(origin, path[0]!) + haversine(path[path.length - 1]!, origin) : 0);
    const different = path.findIndex((candidate, index) => candidate.id !== bestPath[index]?.id);
    if (cost < bestCost - EPSILON || (Math.abs(cost - bestCost) <= EPSILON && different >= 0 && compare(path[different]!, bestPath[different]!) < 0)) {
      bestPath = path;
      bestCost = cost;
    }
  }
  const tripOrigin = requirement.journey?.origin?.confirmed ? requirement.journey.origin : null;
  if (tripOrigin) bestPath = untangleRoundTrip(bestPath, tripOrigin);
  // Retain alternatives for date-specific closures or visit-duration limits.
  const selected = new Set(bestPath.map(candidate => candidate.id));
  const remaining = pool.filter(candidate => !selected.has(candidate.id));
  while (remaining.length) {
    const next = nearest(bestPath[bestPath.length - 1]!, remaining);
    bestPath.push(next);
    remaining.splice(remaining.indexOf(next), 1);
  }
  return bestPath;
}
