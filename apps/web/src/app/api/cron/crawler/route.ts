import { createCrawlerCronHandler } from "@/modules/crawler/crawler-cron";
import {
  getLiveExploreDestinationNames,
  getServerCrawlerStore,
} from "@/modules/crawler/crawler-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const handler = createCrawlerCronHandler({
  secret: () => process.env.CRON_SECRET,
  store: () => getServerCrawlerStore(),
  exploreDestinationNames: getLiveExploreDestinationNames,
});

export async function GET(request: Request) {
  return handler(request);
}
