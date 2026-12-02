import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { runActivitiesCrawl } from "../src/modules/crawler/activities-runner";

const outPath = resolve(process.cwd(), "src/modules/crawler/crawled-activities-catalog.generated.json");

console.log("[crawl-activities] Crawling Hà Giang nearby sightseeing, markets & check-in spots...");
const result = await runActivitiesCrawl({
  onEvent: ev => {
    if (ev.phase === "fetch_done") {
      console.log(`  [${ev.status ?? "DONE"}] ${ev.url} ${ev.httpStatus ?? ""} ${ev.detail ?? ""}`);
    }
  },
});

writeFileSync(outPath, `${JSON.stringify(result.catalog, null, 2)}\n`, "utf8");
const byCluster = new Map<string, number>();
for (const item of result.catalog.items) {
  byCluster.set(item.clusterId, (byCluster.get(item.clusterId) ?? 0) + 1);
}
console.log(
  `[crawl-activities] Done: ${result.sourcesOk}/${result.sourcesTotal} OK, ${result.catalog.items.length} spots saved to ${outPath}`,
);
console.log("[crawl-activities] Cluster distribution:", Object.fromEntries(byCluster.entries()));
for (const item of result.catalog.items.slice(0, 25)) {
  console.log(`  [${item.clusterId}][${item.kind}] ${item.name}`);
}
