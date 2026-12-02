import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { runFlightsCrawl } from "../src/modules/crawler/flights-runner";

const outPath = resolve(process.cwd(), "src/modules/crawler/crawled-flights-catalog.generated.json");

console.log("[crawl-flights] Crawling 8 domestic corridors to HAN via BestPrice...");
const result = await runFlightsCrawl({
  onEvent: ev => {
    if (ev.phase === "fetch_done") {
      console.log(`  [${ev.status ?? "DONE"}] ${ev.url} ${ev.httpStatus ?? ""} ${ev.detail ?? ""}`);
    }
  },
});

writeFileSync(outPath, `${JSON.stringify(result.catalog, null, 2)}\n`, "utf8");
console.log(
  `[crawl-flights] Done: ${result.sourcesOk}/${result.sourcesTotal} OK, ${result.catalog.corridors.length} corridors saved to ${outPath}`,
);
for (const c of result.catalog.corridors) {
  console.log(
    `  ${c.originCode}→HAN (${c.originCity}): ${c.durationText}, freq=${c.dailyFrequency ?? "—"}, airlines=${c.airlineFares.length}, lowest1W=${c.lowestAllInOneWayVnd ?? "—"}, lowestRT=${c.lowestAllInRoundTripVnd ?? "—"}, calDays=${c.calendarDailyFloors.length}`,
  );
}
