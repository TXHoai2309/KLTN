import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { runDiningCrawl } from "../src/modules/crawler/dining-runner";

const outPath = resolve(process.cwd(), "src/modules/crawler/crawled-dining-catalog.generated.json");

console.log("[crawl-dining] Crawling Hà Giang dining, cafes & night markets...");
const result = await runDiningCrawl({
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
  `[crawl-dining] Done: ${result.sourcesOk}/${result.sourcesTotal} OK, ${result.catalog.items.length} venues saved to ${outPath}`,
);
console.log("[crawl-dining] Cluster distribution:", Object.fromEntries(byCluster.entries()));
