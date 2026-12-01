import "varlock/auto-load";
import { Pool } from "pg";
import { routingRegistry } from "../src/modules/destination/destination-routing-registry";
import { cappedDurationSeconds } from "../src/modules/trip-planner/planner-geography";
import type { TripTransport } from "../src/modules/trip-requirement/trip-requirement-contract";

const CONCURRENCY = 3;
const TRANSPORTS: readonly TripTransport[] = ["MOTORCYCLE", "CAR"];
const dryRun = process.argv.includes("--dry-run");
/** `--provider=google` stores Google Routes results (GOOGLE_MAPS); default Stadia (STADIA_MAPS). */
const PROVIDER = process.argv.includes("--provider=google") ? "GOOGLE_MAPS" : "STADIA_MAPS";

type DestRow = {
  id: string;
  name: string;
  area: string;
  category: string;
  latitude: number;
  longitude: number;
  contentRevision: number;
  updatedAt: Date;
};

type CachedKeyRow = {
  fromDestinationId: string;
  toDestinationId: string;
  transport: TripTransport;
  fromRevision: number;
  toRevision: number;
};

async function fetchStadiaRoute(args: {
  from: DestRow;
  to: DestRow;
  transport: TripTransport;
  apiKey: string;
}): Promise<{ status: "VERIFIED"; durationSeconds: number; distanceMeters: number } | { status: "ERROR" }> {
  const costing = args.transport === "CAR" ? "auto" : "motorcycle";
  const response = await fetch("https://api.stadiamaps.com/route/v1", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Stadia-Auth ${args.apiKey}`,
    },
    body: JSON.stringify({
      locations: [
        { lat: args.from.latitude, lon: args.from.longitude, type: "break" },
        { lat: args.to.latitude, lon: args.to.longitude, type: "break" },
      ],
      costing,
      units: "kilometers",
    }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) return { status: "ERROR" };
  const payload = (await response.json()) as {
    trip?: { summary?: { time?: unknown; length?: unknown } };
  } | null;
  const time = payload?.trip?.summary?.time;
  const length = payload?.trip?.summary?.length;
  if (typeof time !== "number" || !Number.isFinite(time) || time < 0) return { status: "ERROR" };
  if (typeof length !== "number" || !Number.isFinite(length) || length < 0) return { status: "ERROR" };
  const distanceMeters = Math.round(length * 1000);
  const durationSeconds = cappedDurationSeconds(time, distanceMeters, args.transport);
  return { status: "VERIFIED", durationSeconds, distanceMeters };
}

/** Google Routes computeRoutes; the key stays in the request header and is never printed. */
async function fetchGoogleRoute(args: {
  from: DestRow;
  to: DestRow;
  transport: TripTransport;
  apiKey: string;
}): Promise<{ status: "VERIFIED"; durationSeconds: number; distanceMeters: number } | { status: "ERROR"; httpStatus?: number }> {
  const response = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": args.apiKey, "x-goog-fieldmask": "routes.duration,routes.distanceMeters" },
    body: JSON.stringify({
      origin: { location: { latLng: { latitude: args.from.latitude, longitude: args.from.longitude } } },
      destination: { location: { latLng: { latitude: args.to.latitude, longitude: args.to.longitude } } },
      travelMode: args.transport === "CAR" ? "DRIVE" : "TWO_WHEELER",
    }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) return { status: "ERROR", httpStatus: response.status };
  const payload = (await response.json()) as { routes?: { duration?: unknown; distanceMeters?: unknown }[] } | null;
  const route = payload?.routes?.[0];
  const seconds = typeof route?.duration === "string" ? Number(route.duration.replace(/s$/, "")) : NaN;
  const distanceMeters = typeof route?.distanceMeters === "number" ? route.distanceMeters : NaN;
  if (!Number.isFinite(seconds) || seconds < 0 || !Number.isFinite(distanceMeters) || distanceMeters < 0) return { status: "ERROR" };
  return { status: "VERIFIED", durationSeconds: cappedDurationSeconds(seconds, distanceMeters, args.transport), distanceMeters };
}

async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let cursor = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      await worker(items[index]!);
    }
  });
  await Promise.all(lanes);
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("Missing DATABASE_URL (run via npx varlock run -- ...).");
  }
  const pool = new Pool({ connectionString: databaseUrl });
  const registry = routingRegistry(databaseUrl);
  const excluded = new Set(registry.verified ? registry.excludedIds : []);

  try {
    const destResult = await pool.query<DestRow>(`
      SELECT id, name, area, category, latitude, longitude, "contentRevision", "updatedAt"
      FROM destination
      WHERE visibility = 'VISIBLE' AND "deletedAt" IS NULL
      ORDER BY id ASC
    `);
    const valid = destResult.rows.filter(
      row =>
        !excluded.has(row.id) &&
        Number.isFinite(row.latitude) &&
        Math.abs(row.latitude) <= 90 &&
        Number.isFinite(row.longitude) &&
        Math.abs(row.longitude) <= 180,
    );

    const existingResult = await pool.query<CachedKeyRow>(`
      SELECT "fromDestinationId", "toDestinationId", transport, "fromRevision", "toRevision"
      FROM destination_travel_time
      WHERE provider = $1
    `, [PROVIDER]);
    const existing = new Map<string, CachedKeyRow>();
    for (const row of existingResult.rows) {
      existing.set(`${row.fromDestinationId}:${row.toDestinationId}:${row.transport}`, row);
    }

    const todo: { from: DestRow; to: DestRow; transport: TripTransport }[] = [];
    let skipped = 0;

    for (const from of valid) {
      for (const to of valid) {
        if (from.id === to.id) continue;
        for (const transport of TRANSPORTS) {
          const hit = existing.get(`${from.id}:${to.id}:${transport}`);
          if (
            hit &&
            hit.fromRevision === from.contentRevision &&
            hit.toRevision === to.contentRevision
          ) {
            skipped += 1;
            continue;
          }
          todo.push({ from, to, transport });
        }
      }
    }

    const totalPairs = valid.length * Math.max(0, valid.length - 1) * TRANSPORTS.length;
    if (dryRun) {
      console.log(
        JSON.stringify({
          dryRun: true,
          provider: PROVIDER,
          host: new URL(databaseUrl).hostname,
          destinations: valid.length,
          totalPairs,
          toFetch: todo.length,
          skipped,
          loaded: 0,
          errors: 0,
        }),
      );
      return;
    }

    const apiKey = PROVIDER === "GOOGLE_MAPS" ? process.env.GOOGLE_MAPS_API_KEY : process.env.STADIA_MAPS_API_KEY;
    if (!apiKey) {
      throw new Error(PROVIDER === "GOOGLE_MAPS" ? "Missing GOOGLE_MAPS_API_KEY." : "Missing STADIA_MAPS_API_KEY.");
    }
    const httpErrors = new Map<number, number>();

    let loaded = 0;
    let errors = 0;

    await runWithConcurrency(todo, CONCURRENCY, async item => {
      try {
        const leg = await (PROVIDER === "GOOGLE_MAPS" ? fetchGoogleRoute : fetchStadiaRoute)({
          from: item.from,
          to: item.to,
          transport: item.transport,
          apiKey,
        });
        if (leg.status !== "VERIFIED") {
          errors += 1;
          const code = "httpStatus" in leg ? leg.httpStatus : undefined;
          if (code) httpErrors.set(code, (httpErrors.get(code) ?? 0) + 1);
          return;
        }
        await pool.query(
          `
          INSERT INTO destination_travel_time (
            "fromDestinationId",
            "toDestinationId",
            transport,
            "durationSeconds",
            "distanceMeters",
            provider,
            "fromRevision",
            "toRevision",
            "computedAt"
          )
          VALUES ($1, $2, $3::"TripTransport", $4, $5, $6, $7, $8, NOW())
          ON CONFLICT ("fromDestinationId", "toDestinationId", transport)
          DO UPDATE SET
            "durationSeconds" = EXCLUDED."durationSeconds",
            "distanceMeters" = EXCLUDED."distanceMeters",
            provider = EXCLUDED.provider,
            "fromRevision" = EXCLUDED."fromRevision",
            "toRevision" = EXCLUDED."toRevision",
            "computedAt" = NOW()
          `,
          [
            item.from.id,
            item.to.id,
            item.transport,
            leg.durationSeconds,
            leg.distanceMeters,
            PROVIDER,
            item.from.contentRevision,
            item.to.contentRevision,
          ],
        );
        loaded += 1;
      } catch {
        errors += 1;
      }
    });

    console.log(
      JSON.stringify({
        dryRun: false,
        provider: PROVIDER,
        host: new URL(databaseUrl).hostname,
        destinations: valid.length,
        totalPairs,
        skipped,
        loaded,
        errors,
        httpErrors: Object.fromEntries(httpErrors),
      }),
    );
  } finally {
    await pool.end();
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
