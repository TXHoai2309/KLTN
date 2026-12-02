import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { crawledFlightsCatalogSchema } from "../src/modules/crawler/flights-contract";
import { runFlightsCrawl } from "../src/modules/crawler/flights-runner";

const outPath = resolve(process.cwd(), "src/modules/crawler/crawled-flights-catalog.generated.json");

let previousCatalog = null;
if (existsSync(outPath)) {
  const parsed = crawledFlightsCatalogSchema.safeParse(JSON.parse(readFileSync(outPath, "utf8")));
  if (parsed.success) previousCatalog = parsed.data;
}

console.log("[crawl-flights] Crawling 8 domestic corridors to HAN via BestPrice (60-day pre-crawl)...");
const result = await runFlightsCrawl({
  previousCatalog,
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
  const monthsSummary = (c.monthlyCalendars ?? [])
    .map(m => `${m.yearMonth}(${m.days.length}d)`)
    .join(", ");
  console.log(
    `  ${c.originCode}→HAN (${c.originCity}): ${c.durationText}, airlines=${c.airlineFares.length}, lowest1W=${c.lowestAllInOneWayVnd ?? "—"}, months=[${monthsSummary}]`,
  );
}
