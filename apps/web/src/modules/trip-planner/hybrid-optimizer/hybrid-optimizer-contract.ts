import type { PointForecast } from "../../trip-weather/forecast";
import type { TripRequirementInput } from "../../trip-requirement/trip-requirement-contract";
import type { JourneyBalancePreferences } from "../../trip-origin/journey-planner";
import type { PlannerCandidate } from "../planner-candidates";
import type { TravelTimeLookup } from "../destination-travel-cache";
import type { RouteProvider } from "../planner-routes";
import type { NearbyDestinationQuery, NearbyDestinationResult } from "../../destination/destination-spatial";

export type OptimizerMode = "v1" | "v2";

/**
 * ADR-67: Three-tier lexicographic objective weights.
 * - Tier 1 (Hard feasibility, -1,000,000/violation): opening hours, minimum stay, travel/rest reachability, required stops.
 * - Tier 2 (Heavy soft safety/weather/budget, -10,000 to -5,000): mountain passes after sunset, severe outdoor weather, route budget overrun.
 * - Tier 3 (Experience & efficiency, ±10 to ±500): interest fit, LLM seed similarity, peak season, best visit window, travel & balance.
 */
export type HybridOptimizerWeights = {
  // Tier 1
  hardViolationPenalty: number;
  // Tier 2
  mountainPassAfterSunsetPenalty: number;
  severeWeatherOutdoorPenalty: number;
  severeWeatherIndoorPenalty: number;
  outdoorAfterSunsetPenalty: number;
  budgetOverrunMaxPenalty: number;
  // Tier 3
  stopValueWeight: number;
  llmSeedBonus: number;
  bestMonthBonus: number;
  bestVisitWindowBonus: number;
  avoidVisitWindowPenalty: number;
  highlightEventBonus: number;
  sameCategoryNearPenalty: number;
  travelMinutePenalty: number;
  backtrackPenalty: number;
  idleMinuteWeight: number;
  townProximityWeight: number;
};

export const DEFAULT_HYBRID_WEIGHTS: HybridOptimizerWeights = {
  hardViolationPenalty: 1_000_000,
  mountainPassAfterSunsetPenalty: 10_000,
  severeWeatherOutdoorPenalty: 8_000,
  severeWeatherIndoorPenalty: 1_500,
  outdoorAfterSunsetPenalty: 3_000,
  budgetOverrunMaxPenalty: 5_000,
  stopValueWeight: 120,
  llmSeedBonus: 65,
  bestMonthBonus: 45,
  bestVisitWindowBonus: 90,
  avoidVisitWindowPenalty: 140,
  highlightEventBonus: 120,
  sameCategoryNearPenalty: 55,
  travelMinutePenalty: 1.5,
  backtrackPenalty: 220,
  // Scaled for squared idle minutes (e.g. 360^2 * 0.0012 ≈ 155) so idle balance stays strictly inside Tier 3 (≤ 400)
  // and never overrides Tier-2 safety/weather/budget penalties (5,000–10,000) or forces geographic backtracking.
  idleMinuteWeight: 0.0012,
  townProximityWeight: 12,
};

export type SubstitutionReason = "OPENING_HOURS" | "OVERTIME" | "WEATHER" | "BUDGET" | "ROUTE";

export type SubstitutionRecord = {
  day: number;
  removedId: string;
  removedName: string;
  addedId: string;
  addedName: string;
  reason: SubstitutionReason;
};

export type OptimizationTrace = {
  mode: OptimizerMode;
  initialScore: number;
  finalScore: number;
  violationsBefore: number;
  violationsAfter: number;
  dpStatesEvaluated: number;
  dpCacheHits: number;
  movesAccepted: {
    intraDay: number;
    relocate: number;
    swap: number;
    substitute: number;
    fill: number;
    stretch: number;
  };
  substitutions: SubstitutionRecord[];
  spatialSource: "POSTGIS" | "HAVERSINE_FALLBACK" | "CATALOG_ONLY";
  estimatedRouteCostVnd: number | null;
  elapsedMs: number;
};

export type SpatialNearbyLookup = (
  query: Omit<NearbyDestinationQuery, "fallbackPool">,
) => Promise<NearbyDestinationResult>;

export type HybridOptimizerInput = {
  requirement: TripRequirementInput;
  /** Initial seed grouped by day (from LLM semantic seed in Chat or deterministic seed in Form). */
  days: readonly PlannerCandidate[][];
  /** Full eligible visible catalog pool for fill & substitution. */
  pool: readonly PlannerCandidate[];
  /** Optimizer mode switch for regression & Wave-2 ablation study (defaults to "v2"). */
  mode?: OptimizerMode;
  /** IDs chosen in the initial LLM seed (rewarded for similarity per Google Research 2025). */
  llmPreferredIds?: ReadonlySet<string>;
  /** Required stops that may never be dropped or substituted by the optimizer. */
  requiredIds?: ReadonlySet<string>;
  /** Stops explicitly excluded by the traveler. */
  excludedIds?: ReadonlySet<string>;
  /** Stops prioritized when filling free time. */
  prioritizeIds?: ReadonlySet<string>;
  /** 0-based day indices locked by the traveler ("Locked day"): stops & day membership are immutable. */
  lockedDayIndices?: ReadonlySet<number>;
  /** 0-based day indices whose final stop is locked by a traveler-stated overnight constraint. */
  lockedDayEndIndices?: ReadonlySet<number>;
  /** Keep each day's exact stop set unchanged (no cross-day moves/substitutes/fill), while still running Stage 1 Bitmask DP intra-day. */
  preserveDayPartition?: boolean;
  /** Soft preferences (gentle/family, relax-on-add-day, explicit overnight days, forbid empty boundary days). */
  journeyPreferences?: JourneyBalancePreferences;
  /** Whether to fill remaining afternoon slack >= 45 min. */
  fill?: boolean;
  /** Total local computation budget in ms (default 250 ms for Stage 2 Local Search; never calls network APIs). */
  budgetMs?: number;
  /** Precomputed road travel time cache (`destination_travel_time` + live overrides). */
  travelLookup?: TravelTimeLookup;
  /** Calibrated mountain winding factor (default 2.0, clamped [1.5, 3.5]). */
  windingFactor?: number;
  /** Optional real coordinate route provider for boundary/origin legs. */
  coordinateRoute?: RouteProvider["coordinateRoute"];
  /** Optional hourly weather forecasts keyed by destination ID. */
  forecasts?: ReadonlyMap<string, PointForecast>;
  /** Optional traveler budget cap in VND (Tier-2 soft penalty on route-attributable ticket + fuel costs). */
  budgetCapVnd?: number | null;
  /** Base non-route cost already committed (lodging + meals + rental + access leg), in VND. */
  fixedTripCostVnd?: number;
  /** Traveler count (for ticket & vehicle count scaling in route-cost estimation). */
  travelers?: number;
  /** Fuel unit price in VND/liter (defaults to reference fuel price). */
  fuelVndPerLiter?: number;
  /** Optional PostGIS spatial lookup for Substitute Pool (Q5, Q11). */
  nearbyLookup?: SpatialNearbyLookup;
  /** Custom objective weights (optional, defaults to `DEFAULT_HYBRID_WEIGHTS`). */
  weights?: Partial<HybridOptimizerWeights>;
};

export type HybridOptimizerResult = {
  days: PlannerCandidate[][];
  added: PlannerCandidate[];
  substituted: SubstitutionRecord[];
  stretched: Map<string, number>;
  trace: OptimizationTrace;
};

