import { Prisma, type Database } from "@KLTN/db";
import { haversine } from "../trip-planner/planner-geography";

export const DEFAULT_SPATIAL_RADIUS_METERS = 25_000;
export const DEFAULT_SPATIAL_LIMIT = 12;

export type SpatialCandidatePoint = {
  id: string;
  latitude: number;
  longitude: number;
};

export type NearbyDestinationHit = {
  id: string;
  distanceMeters: number;
};

export type NearbyDestinationQuery = {
  latitude: number;
  longitude: number;
  /** Corridor radius in meters for PostGIS `ST_DWithin` (default 25 km, ADR-67 Q11). */
  radiusMeters?: number;
  /** Maximum returned candidates (default 12). */
  limit?: number;
  /** Destination IDs excluded from the result (e.g. already scheduled or user-excluded). */
  excludeIds?: readonly string[];
  /** Optional in-memory fallback pool used when no DB connection is supplied (unit tests / offline). */
  fallbackPool?: readonly SpatialCandidatePoint[];
};

export type NearbyDestinationResult = {
  items: NearbyDestinationHit[];
  source: "POSTGIS" | "HAVERSINE_FALLBACK";
  expandedToFullCatalog: boolean;
};

type RawSpatialRow = { id: string; distanceMeters: number | string };

function runHaversineFallback(query: NearbyDestinationQuery): NearbyDestinationResult {
  const radiusMeters = query.radiusMeters ?? DEFAULT_SPATIAL_RADIUS_METERS;
  const limit = Math.max(1, query.limit ?? DEFAULT_SPATIAL_LIMIT);
  const excluded = new Set(query.excludeIds ?? []);
  const pool = (query.fallbackPool ?? []).filter(
    point =>
      !excluded.has(point.id)
      && Number.isFinite(point.latitude)
      && Number.isFinite(point.longitude),
  );
  const scored: NearbyDestinationHit[] = pool
    .map(point => ({
      id: point.id,
      distanceMeters: Math.round(haversine(query, point) * 1000 * 10) / 10,
    }))
    .sort((a, b) => a.distanceMeters - b.distanceMeters || a.id.localeCompare(b.id, "en"));

  const withinRadius = scored.filter(item => item.distanceMeters <= radiusMeters).slice(0, limit);
  if (withinRadius.length > 0) {
    return { items: withinRadius, source: "HAVERSINE_FALLBACK", expandedToFullCatalog: false };
  }
  return {
    items: scored.slice(0, limit),
    source: "HAVERSINE_FALLBACK",
    expandedToFullCatalog: scored.length > 0,
  };
}

/**
 * ADR-67 (Phase 6 / Q5, Q11): Queries nearby visible catalog destinations using PostGIS
 * `ST_DWithin` + GIST KNN operator (`<->`) on `destination.location geography(Point, 4326)`.
 * Expands to full visible catalog when sparse regions yield zero hits within `radiusMeters`,
 * and falls back transparently to Haversine when no database client is supplied.
 */
export async function findNearbyDestinationsPostGIS(
  db: Pick<Database, "$queryRaw"> | null | undefined,
  query: NearbyDestinationQuery,
): Promise<NearbyDestinationResult> {
  if (!Number.isFinite(query.latitude) || !Number.isFinite(query.longitude)) {
    return { items: [], source: db ? "POSTGIS" : "HAVERSINE_FALLBACK", expandedToFullCatalog: false };
  }
  if (!db || typeof db.$queryRaw !== "function") {
    return runHaversineFallback(query);
  }

  const radiusMeters = Math.max(100, query.radiusMeters ?? DEFAULT_SPATIAL_RADIUS_METERS);
  const limit = Math.max(1, Math.min(64, query.limit ?? DEFAULT_SPATIAL_LIMIT));
  const excludeIds = [...new Set((query.excludeIds ?? []).filter(Boolean))];
  const excludeClause = excludeIds.length > 0
    ? Prisma.sql`AND d."id" NOT IN (${Prisma.join(excludeIds)})`
    : Prisma.empty;

  const normalize = (rows: readonly RawSpatialRow[]): NearbyDestinationHit[] =>
    rows
      .map(row => ({ id: row.id, distanceMeters: Number(row.distanceMeters) }))
      .filter(row => Number.isFinite(row.distanceMeters));

  try {
    const withinRows = await db.$queryRaw<RawSpatialRow[]>(Prisma.sql`
      SELECT
        d."id" AS "id",
        ST_Distance(
          d."location",
          ST_SetSRID(ST_MakePoint(${query.longitude}, ${query.latitude}), 4326)::geography
        ) AS "distanceMeters"
      FROM "destination" d
      WHERE d."visibility" = 'VISIBLE'
        AND d."deletedAt" IS NULL
        AND d."location" IS NOT NULL
        ${excludeClause}
        AND ST_DWithin(
          d."location",
          ST_SetSRID(ST_MakePoint(${query.longitude}, ${query.latitude}), 4326)::geography,
          ${radiusMeters}
        )
      ORDER BY d."location" <-> ST_SetSRID(ST_MakePoint(${query.longitude}, ${query.latitude}), 4326)::geography, d."id" ASC
      LIMIT ${limit}
    `);

    const within = normalize(withinRows);
    if (within.length > 0) {
      return { items: within, source: "POSTGIS", expandedToFullCatalog: false };
    }

    // Q11 fallback: sparse region (e.g. Hoàng Su Phì / Bắc Mê) -> expand to nearest across full visible catalog.
    const expandedRows = await db.$queryRaw<RawSpatialRow[]>(Prisma.sql`
      SELECT
        d."id" AS "id",
        ST_Distance(
          d."location",
          ST_SetSRID(ST_MakePoint(${query.longitude}, ${query.latitude}), 4326)::geography
        ) AS "distanceMeters"
      FROM "destination" d
      WHERE d."visibility" = 'VISIBLE'
        AND d."deletedAt" IS NULL
        AND d."location" IS NOT NULL
        ${excludeClause}
      ORDER BY d."location" <-> ST_SetSRID(ST_MakePoint(${query.longitude}, ${query.latitude}), 4326)::geography, d."id" ASC
      LIMIT ${limit}
    `);

    const expanded = normalize(expandedRows);
    return {
      items: expanded,
      source: "POSTGIS",
      expandedToFullCatalog: expanded.length > 0,
    };
  } catch {
    // Graceful fallback if DB is unreachable or migration has not yet been applied in a disposable env.
    return runHaversineFallback(query);
  }
}

/**
 * Convenience helper: creates a spatial substitute lookup bound to a DB client and in-memory pool,
 * usable directly by Stage 2 Local Search (`SubstituteReplace`).
 */
export function createPostGisNearbyLookup(
  db: Pick<Database, "$queryRaw"> | null | undefined,
  pool: readonly SpatialCandidatePoint[],
) {
  return (query: Omit<NearbyDestinationQuery, "fallbackPool">) =>
    findNearbyDestinationsPostGIS(db, { ...query, fallbackPool: pool });
}

