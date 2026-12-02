import fixture from "../__fixtures__/benchmark-candidates.json";
import { drivingLimitChecks } from "../../trip-validation/driving-limits";
import type { TripRequirementInputRaw } from "../../trip-requirement/trip-requirement-contract";
import { interestScore, type PlannerCandidate } from "../planner-candidates";
import type { PlannerResult } from "../planner-contract";
import { estimatedRoadKm } from "../planner-geography";
import type { RouteProvider } from "../planner-routes";
import { createPlannerService } from "../planner-service";

/**
 * Fixed planner benchmark (Bước 2). Real public destinations captured from the development catalogue, a deterministic
 * fake router (no network) that counts calls, and 20 fixed requests. Same input → same output, every run.
 */
// The fixture leaves out long descriptions and images; the planner contract only needs them present.
export const BENCHMARK_CANDIDATES = (fixture.candidates as unknown as PlannerCandidate[]).map(candidate => ({ ...candidate, description: "", image: null }));
const NOW = new Date("2030-03-01T00:00:00.000Z");
/** Calibrated to known drives: Hà Nội → TP Hà Giang ≈ 300 km, ≈ 6.5 h by car, ≈ 8 h by motorbike. */
const ROAD_WINDING = 1.5;
const ROAD_KMH = { CAR: 45, MOTORCYCLE: 38 } as const;

const ORIGINS = {
  HA_NOI: { label: "Bến xe Mỹ Đình, Hà Nội", latitude: 21.0285, longitude: 105.7782 },
  HA_GIANG: { label: "TP Hà Giang", latitude: 22.8233, longitude: 104.9836 },
  TUYEN_QUANG: { label: "TP Tuyên Quang", latitude: 21.8236, longitude: 105.2140 },
  LAO_CAI: { label: "TP Lào Cai", latitude: 22.4856, longitude: 103.9707 },
} as const;

type Scenario = { id: string; note: string; request: TripRequirementInputRaw };
const journey = (origin: keyof typeof ORIGINS, departureMinute: number) => ({
  origin: { ...ORIGINS[origin], source: "MANUAL" as const, confirmed: true }, departureMinute, returnDepartureMinute: null,
});
const s = (id: string, note: string, request: Partial<TripRequirementInputRaw> & Pick<TripRequirementInputRaw, "durationDays" | "transport">): Scenario =>
  ({ id, note, request: { startDate: "2030-03-12", interests: [], pace: "MODERATE", ...request } });

export const SCENARIOS: Scenario[] = [
  s("S01", "HN, xe máy, 3 ngày, 06:00", { durationDays: 3, transport: "MOTORCYCLE", journey: journey("HA_NOI", 360) }),
  s("S02", "HN, ô tô, 3 ngày, 06:00", { durationDays: 3, transport: "CAR", journey: journey("HA_NOI", 360) }),
  s("S03", "HN, xe máy, 4 ngày, thiên nhiên", { durationDays: 4, transport: "MOTORCYCLE", interests: ["NATURE"], journey: journey("HA_NOI", 360) }),
  s("S04", "HN, ô tô, 4 ngày, văn hóa", { durationDays: 4, transport: "CAR", interests: ["CULTURE_HISTORY"], journey: journey("HA_NOI", 360) }),
  s("S05", "HN, xe máy, 5 ngày, thư thả", { durationDays: 5, transport: "MOTORCYCLE", pace: "RELAXED", journey: journey("HA_NOI", 360) }),
  s("S06", "HN, ô tô, 2 ngày, dày", { durationDays: 2, transport: "CAR", pace: "PACKED", journey: journey("HA_NOI", 360) }),
  s("S07", "HN, xe máy, 3 ngày, 03:00", { durationDays: 3, transport: "MOTORCYCLE", journey: journey("HA_NOI", 180) }),
  s("S08", "TP HG, xe máy, 3 ngày", { durationDays: 3, transport: "MOTORCYCLE", journey: journey("HA_GIANG", 420) }),
  s("S09", "TP HG, ô tô, 2 ngày, chụp ảnh", { durationDays: 2, transport: "CAR", interests: ["PHOTOGRAPHY"], journey: journey("HA_GIANG", 450) }),
  s("S10", "TP HG, xe máy, 4 ngày, bản làng", { durationDays: 4, transport: "MOTORCYCLE", interests: ["ETHNIC_VILLAGES"], journey: journey("HA_GIANG", 420) }),
  s("S11", "TP HG, xe máy, 1 ngày", { durationDays: 1, transport: "MOTORCYCLE", journey: journey("HA_GIANG", 420) }),
  s("S12", "TP HG, ô tô, 5 ngày, dày", { durationDays: 5, transport: "CAR", pace: "PACKED", journey: journey("HA_GIANG", 420) }),
  s("S13", "Tuyên Quang, xe máy, 3 ngày", { durationDays: 3, transport: "MOTORCYCLE", journey: journey("TUYEN_QUANG", 360) }),
  s("S14", "Tuyên Quang, ô tô, 4 ngày, thiên nhiên + ảnh", { durationDays: 4, transport: "CAR", interests: ["NATURE", "PHOTOGRAPHY"], journey: journey("TUYEN_QUANG", 360) }),
  s("S15", "Lào Cai, ô tô, 3 ngày", { durationDays: 3, transport: "CAR", journey: journey("LAO_CAI", 360) }),
  s("S16", "Lào Cai, xe máy, 4 ngày, khám phá", { durationDays: 4, transport: "MOTORCYCLE", interests: ["ADVENTURE"], journey: journey("LAO_CAI", 360) }),
  s("S17", "HN, ô tô, 3 ngày, gia đình 4 người", { durationDays: 3, transport: "CAR", companions: { type: "FAMILY", groupSize: 4 }, journey: journey("HA_NOI", 360) }),
  s("S18", "HN, xe máy, 3 ngày, 2 sở thích, thư thả", { durationDays: 3, transport: "MOTORCYCLE", pace: "RELAXED", interests: ["NATURE", "CULTURE_HISTORY"], journey: journey("HA_NOI", 360) }),
  s("S19", "Không nơi xuất phát, xe máy, 3 ngày", { durationDays: 3, transport: "MOTORCYCLE" }),
  s("S20", "Không nơi xuất phát, ô tô, 4 ngày, văn hóa", { durationDays: 4, transport: "CAR", interests: ["CULTURE_HISTORY"] }),
];

export type ScenarioMetrics = {
  id: string; totalKm: number | null; drivingHours: number | null; violations: number; stops: number; interestStops: number;
  runtimeMs: number; routeCalls: number; uniqueRoutePairs: number; saveable: boolean; violationCodes: string; signature: string;
};

function countingRouter() {
  let calls = 0;
  const pairs = new Set<string>();
  const leg = (from: { latitude: number; longitude: number }, to: { latitude: number; longitude: number }, transport: "CAR" | "MOTORCYCLE") => {
    pairs.add(`${from.latitude},${from.longitude}>${to.latitude},${to.longitude}:${transport}`);
    const km = estimatedRoadKm(from, to, ROAD_WINDING);
    return { km, seconds: Math.ceil(km / ROAD_KMH[transport] * 3600) };
  };
  const routes: RouteProvider = {
    async route(pair) {
      calls++;
      const { km, seconds } = leg(pair.from, pair.to, pair.transport);
      return { fromDestinationId: pair.from.id, toDestinationId: pair.to.id, status: "VERIFIED", reason: null, durationSeconds: seconds, distanceMeters: Math.round(km * 1000), provider: "GOOGLE_MAPS" };
    },
    async coordinateRoute(pair) {
      calls++;
      const { km, seconds } = leg(pair.from, pair.to, pair.transport);
      return { status: "VERIFIED", reason: null, durationSeconds: seconds, distanceMeters: Math.round(km * 1000), provider: "GOOGLE_MAPS" };
    },
  };
  return { routes, calls: () => calls, uniquePairs: () => pairs.size };
}

/** Same rule before and after: driving limits from the journey legs, plus every other issue of a check in VIOLATION. */
function violationCodes(result: PlannerResult): string[] {
  const driving = result.journeyPlan ? drivingLimitChecks(result.requirement.transport, result.journeyPlan.legs).findings.filter(f => f.status === "VIOLATION").map(f => f.reasonCode) : [];
  const own = new Set(["DAILY_DRIVING_LIMIT", "DRIVING_LEG_TOO_LONG", "NIGHT_DRIVING", "NIGHT_DEPARTURE"]);
  const planner = result.checks.filter(check => check.status === "VIOLATION").flatMap(check => check.issues).map(issue => issue.code)
    .filter(code => !own.has(code) && !/UNKNOWN|MISSING|INSUFFICIENT/.test(code));
  return [...planner, ...driving];
}

export async function runScenario(scenario: Scenario): Promise<ScenarioMetrics> {
  const router = countingRouter();
  const service = createPlannerService({ repository: { candidates: async () => structuredClone(BENCHMARK_CANDIDATES), recheck: async () => true }, routes: router.routes, now: () => NOW, id: () => `bench-${scenario.id}` });
  const started = performance.now();
  const result = await service.propose(`bench-${scenario.id}`, `bench-request-${scenario.id}`, scenario.request);
  const runtimeMs = Math.round(performance.now() - started);
  const stops = result.days.flatMap(day => day.stops);
  const totals = result.journeyPlan?.totals;
  const dayKm = result.days.reduce((sum, day) => sum + (day.distanceMeters ?? 0), 0) / 1000;
  const daySeconds = result.days.reduce((sum, day) => sum + (day.travelSeconds ?? 0), 0);
  return {
    id: scenario.id,
    totalKm: totals?.distanceMeters != null ? Math.round(totals.distanceMeters / 1000) : Math.round(dayKm) || null,
    drivingHours: totals?.drivingSeconds != null ? Math.round(totals.drivingSeconds / 360) / 10 : daySeconds ? Math.round(daySeconds / 360) / 10 : null,
    violations: violationCodes(result).length,
    violationCodes: [...new Set(violationCodes(result))].join(","),
    stops: stops.length,
    interestStops: stops.filter(stop => interestScore(stop.destination as PlannerCandidate, result.requirement.interests) > 0).length,
    runtimeMs,
    routeCalls: router.calls(),
    uniqueRoutePairs: router.uniquePairs(),
    saveable: result.eligibleForFinalConfirmation,
    signature: result.days.map(day => day.stops.map(stop => `${stop.destination.id}@${stop.arrivalMinute}`).join(",")).join("|"),
  };
}

export async function runBenchmark(): Promise<ScenarioMetrics[]> {
  const rows: ScenarioMetrics[] = [];
  for (const scenario of SCENARIOS) rows.push(await runScenario(scenario));
  return rows;
}
