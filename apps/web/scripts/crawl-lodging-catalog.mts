import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_CRAWLER_USER_AGENT, PoliteFetcher } from "../src/modules/transit-crawler/polite-fetcher";
import { HA_GIANG_CLUSTERS } from "../src/modules/crawler/ha-giang-clusters";
import { runLodgingCrawl } from "../src/modules/crawler/lodging-runner";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_JSON = path.resolve(__dirname, "../src/modules/crawler/crawled-lodging-catalog.generated.json");

async function main() {
  const fetcher = new PoliteFetcher({
    userAgent: DEFAULT_CRAWLER_USER_AGENT,
    minDelayMs: 1200,
    timeoutMs: 15_000,
    maxBytes: 8 * 1024 * 1024,
  });

  console.log("[lodging-crawler] Starting polite parallel-by-domain crawl across 10 Ha Giang clusters...");
  const result = await runLodgingCrawl({
    fetcher,
    onProgress: (done, total, detail) => {
      console.log(`  [${done}/${total}] ${detail}`);
    },
  });

  await writeFile(OUT_JSON, `${JSON.stringify(result.catalog, null, 2)}\n`, "utf8");
  console.log(`\nSaved ${result.itemCount} lodging items to ${OUT_JSON}`);

  console.log("\nCluster coverage:");
  for (const c of HA_GIANG_CLUSTERS) {
    const list = result.catalog.items.filter(i => i.clusterId === c.id);
    const priced = list.filter(i => i.minVndPerNight != null).length;
    const phoned = list.filter(i => i.phone != null).length;
    console.log(`  - ${c.name} (${c.id}): ${list.length} items (${priced} priced, ${phoned} phones)`);
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
