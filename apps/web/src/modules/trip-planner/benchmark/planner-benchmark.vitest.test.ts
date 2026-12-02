import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { runBenchmark, runScenario, SCENARIOS } from "./planner-benchmark";

describe("planner benchmark (20 fixed scenarios)", () => {
  it("has 20 distinct scenarios", () => {
    expect(SCENARIOS).toHaveLength(20);
    expect(new Set(SCENARIOS.map(scenario => scenario.id)).size).toBe(20);
  });

  it("gives the same itinerary for the same input", async () => {
    for (const scenario of SCENARIOS.slice(0, 4)) {
      const first = await runScenario(scenario), second = await runScenario(scenario);
      expect(second.signature).toBe(first.signature);
      expect(second.routeCalls).toBe(first.routeCalls);
    }
  }, 120_000);

  it("measures every scenario", async () => {
    const rows = await runBenchmark();
    // PLANNER_BENCH_OUT=<file> writes the table for the before/after report.
    if (process.env.PLANNER_BENCH_OUT) writeFileSync(process.env.PLANNER_BENCH_OUT, JSON.stringify(rows, null, 1));
    console.table(rows.map(({ signature: _signature, ...row }) => row));
    expect(rows).toHaveLength(20);
    expect(rows.every(row => row.stops > 0)).toBe(true);
  }, 300_000);
});
