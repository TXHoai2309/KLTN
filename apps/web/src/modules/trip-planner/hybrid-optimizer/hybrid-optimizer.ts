import { performance } from "node:perf_hooks";
import { calibrateWindingFactor, DEFAULT_WINDING_FACTOR } from "../planner-geography";
import type { PlannerCandidate } from "../planner-candidates";
import type { TravelTimeLookup } from "../destination-travel-cache";
import type { TripRequirementInput } from "../../trip-requirement/trip-requirement-contract";
import {
  type HybridOptimizerInput,
  type HybridOptimizerResult,
  type OptimizationTrace,
} from "./hybrid-optimizer-contract";
import { runMultiDayLocalSearch } from "./multi-day-local-search";

function calibrateFromLookup(
  candidates: readonly PlannerCandidate[],
  transport: TripRequirementInput["transport"],
  travelLookup?: TravelTimeLookup,
  explicitFactor?: number,
): number {
  if (explicitFactor !== undefined) return explicitFactor;
  if (!travelLookup || candidates.length < 2) return DEFAULT_WINDING_FACTOR;
  const samples: { from: { latitude: number; longitude: number }; to: { latitude: number; longitude: number }; distanceMeters: number }[] = [];
  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      const a = candidates[i]!, b = candidates[j]!;
      const hit = travelLookup(a.id, b.id, transport) ?? travelLookup(b.id, a.id, transport);
      if (hit) samples.push({ from: a, to: b, distanceMeters: hit.distanceMeters });
    }
  }
  return calibrateWindingFactor(samples, DEFAULT_WINDING_FACTOR);
}

/**
 * ADR-67: Unified Two-Stage Hybrid Itinerary Optimizer (`HaGiang-HybridOpt`).
 * Receives an `Initial seed` (from LLM semantic seed in Chat or deterministic seed in Form),
 * runs Stage 1 (Exact Single-Day Time-Windowed Bitmask DP) + Stage 2 (Multi-Day Weighted Set Packing
 * Local Search with Substitute Pool, Mountain-Pass Safety, Weather, Seasonality & Budget),
 * and returns the optimized days alongside a structured `OptimizationTrace` for Admin AI Tool Trace.
 */
export function logOptimizationTrace(surface: "chat" | "form", trace: OptimizationTrace | undefined): void {
  if (!trace || process.env.NODE_ENV === "test") return;
  console.info("[hybrid-optimizer]", JSON.stringify({ surface, ...trace }));
}

export async function runHybridOptimizer(input: HybridOptimizerInput): Promise<HybridOptimizerResult> {
  const started = performance.now();
  const mode = input.mode ?? "v2";
  const allCandidates = [...input.days.flat(), ...input.pool];
  const windingFactor = calibrateFromLookup(allCandidates, input.requirement.transport, input.travelLookup, input.windingFactor);

  if (input.days.flat().length === 0) {
    const emptyTrace: OptimizationTrace = {
      mode,
      initialScore: 0,
      finalScore: 0,
      violationsBefore: 0,
      violationsAfter: 0,
      dpStatesEvaluated: 0,
      dpCacheHits: 0,
      movesAccepted: { intraDay: 0, relocate: 0, swap: 0, substitute: 0, fill: 0, stretch: 0 },
      substitutions: [],
      spatialSource: "CATALOG_ONLY",
      estimatedRouteCostVnd: null,
      elapsedMs: Math.round((performance.now() - started) * 10) / 10,
    };
    return { days: input.days.map(d => [...d]), added: [], substituted: [], stretched: new Map(), trace: emptyTrace };
  }

  const outcome = await runMultiDayLocalSearch(input.days, input, windingFactor);
  const elapsedMs = Math.round((performance.now() - started) * 10) / 10;

  const trace: OptimizationTrace = {
    mode,
    initialScore: Math.round(outcome.initialEval.totalScore * 10) / 10,
    finalScore: Math.round(outcome.finalEval.totalScore * 10) / 10,
    violationsBefore: outcome.initialEval.violations,
    violationsAfter: outcome.finalEval.violations,
    dpStatesEvaluated: outcome.dpStatesEvaluated,
    dpCacheHits: outcome.dpCacheHits,
    movesAccepted: outcome.movesAccepted,
    substitutions: outcome.substituted,
    spatialSource: outcome.spatialSource,
    estimatedRouteCostVnd: outcome.finalEval.estimatedTotalCostVnd,
    elapsedMs,
  };

  return {
    days: outcome.days,
    added: outcome.added,
    substituted: outcome.substituted,
    stretched: outcome.stretched,
    trace,
  };
}

