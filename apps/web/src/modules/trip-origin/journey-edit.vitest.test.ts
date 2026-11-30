import { describe, expect, it } from "vitest";
import type { Database } from "@KLTN/db";
import { weekdays } from "../destination/destination-contract";
import { assertJourneyBeforeDeparture } from "./journey-cutoff";
import { syntheticJourneyProposal } from "./journey-planning-fixtures";
import { COMPLETE_JOURNEY_FIXTURE, HA_GIANG_CITY_ORIGIN_FIXTURE, ORIGIN_FIXTURES } from "./trip-origin-fixtures";
import { haGiangCityHubOrigin } from "./trip-origin-contract";
import { journeyEditResponse } from "./journey-edit-http";
import { applyJourneyEdit, previewJourneyEdit, type JourneyEditDependencies } from "./journey-edit-service";

describe("journey cutoff/new edit HTTP", () => {
  const snapshot = { revision: "journey-save-v1", journey: COMPLETE_JOURNEY_FIXTURE, plan: syntheticJourneyProposal().journeyPlan };
  const trip = { startDate: new Date("2027-01-02T00:00:00Z"), manuallyCompletedAt: null, journeySnapshot: snapshot };
  it("allows before exact departure and rejects at/after, retaining Vietnam clock", () => {
    expect(() => assertJourneyBeforeDeparture(trip, new Date("2027-01-01T22:59:59Z"))).not.toThrow();
    for (const time of ["2027-01-01T23:00:00Z", "2027-01-02T00:00:00Z"]) expect(() => assertJourneyBeforeDeparture(trip, new Date(time))).toThrowError(expect.objectContaining({ code: "JOURNEY_CHANGE_CLOSED" }));
  });
  it("uses 00:00 Vietnam for legacy and blocks manual completion even before departure", () => {
    expect(() => assertJourneyBeforeDeparture({ ...trip, journeySnapshot: null }, new Date("2027-01-01T16:59:59Z"))).not.toThrow();
    expect(() => assertJourneyBeforeDeparture({ ...trip, journeySnapshot: null }, new Date("2027-01-01T17:00:00Z"))).toThrow();
    expect(() => assertJourneyBeforeDeparture({ ...trip, manuallyCompletedAt: new Date() }, new Date("2027-01-01T00:00:00Z"))).toThrow();
  });
  it("does not treat malformed persisted origin evidence as legacy", () => {
    expect(() => assertJourneyBeforeDeparture({ ...trip, journeySnapshot: {} }, new Date("2027-01-01"))).toThrowError(expect.objectContaining({ code: "TRIP_JOURNEY_DATA_UNAVAILABLE" }));
  });
  it.each(["PREVIEW", "APPLY"] as const)("authenticates before parsing malformed %s body", async mode => {
    const request = new Request("https://example.test/api/trips/id/journey/preview", { method: "POST", body: "{malformed" });
    const deps = { resolveSession: async () => null } as unknown as JourneyEditDependencies;
    const result = await journeyEditResponse(request, "id", mode, deps);
    expect(result.status).toBe(401); expect(request.bodyUsed).toBe(false); expect(result.headers.get("cache-control")).toBe("private, no-store");
  });
});

describe("JOURNEY-63C system-scheduled previewJourneyEdit & applyJourneyEdit", () => {
  function createInMemoryDeps() {
    const initialUpdatedAt = new Date("2026-11-30T08:00:00.000Z");
    let tripUpdatedAt = initialUpdatedAt;
    let tripJourneySnapshot: unknown = null;
    const visitStartMinutes = new Map<string, number>([["visit-1", 540]]);
    const receipts = new Map<string, { requestHash: string; responseJson: string }>();

    const openingDays = weekdays.map(dayOfWeek => ({
      dayOfWeek,
      status: "OPEN",
      intervals: [{ opensAtMinute: 420, closesAtMinute: 1080 }],
    }));

    const db: Record<string, unknown> = {
      user: {
        findUnique: async ({ where }: { where: { id: string } }) =>
          where.id === "owner-63c" ? { id: "owner-63c", role: "TRAVELER", status: "ACTIVE" } : null,
      },
      trip: {
        findFirst: async ({ where }: { where: { id: string; userId: string } }) =>
          where.id === "trip-63c" && where.userId === "owner-63c"
            ? {
                id: "trip-63c",
                userId: "owner-63c",
                startDate: new Date("2030-11-15T00:00:00.000Z"),
                durationDays: 1,
                transport: "MOTORCYCLE",
                updatedAt: tripUpdatedAt,
                manuallyCompletedAt: null,
                journeySnapshot: tripJourneySnapshot,
                days: [
                  {
                    dayIndex: 1,
                    visits: [
                      {
                        id: "visit-1",
                        destinationId: "dest-hg-1",
                        startMinute: visitStartMinutes.get("visit-1") ?? 540,
                        plannedDurationMinutes: 60,
                        order: 1,
                      },
                    ],
                  },
                ],
              }
            : null,
        updateMany: async ({ where, data }: { where: { updatedAt: Date }; data: { journeySnapshot: unknown; updatedAt: Date } }) => {
          if (where.updatedAt.getTime() !== tripUpdatedAt.getTime()) return { count: 0 };
          tripJourneySnapshot = data.journeySnapshot;
          tripUpdatedAt = data.updatedAt;
          return { count: 1 };
        },
      },
      destination: {
        findMany: async () => [
          {
            id: "dest-hg-1",
            name: "Điểm tham quan TP Hà Giang",
            description: "Mô tả hợp lệ",
            shortDescription: null,
            area: "TP Hà Giang",
            category: "Văn hóa",
            address: null,
            googleMapsUrl: null,
            latitude: 22.8233,
            longitude: 104.9836,
            visibility: "VISIBLE",
            deletedAt: null,
            updatedAt: new Date("2026-11-01T00:00:00.000Z"),
            contentRevision: 1,
            suggestedDurationMinutes: 60,
            minimumDurationMinutes: 30,
            isOutdoor: true,
            ticketPrice: null,
            bestVisitTime: null,
            visitNotes: null,
            media: [],
            openingDays,
          },
        ],
      },
      itineraryVisit: {
        update: async ({ where, data }: { where: { id: string }; data: { startMinute: number } }) => {
          visitStartMinutes.set(where.id, data.startMinute);
          return { id: where.id, startMinute: data.startMinute };
        },
      },
      idempotencyRecord: {
        findUnique: async ({ where }: { where: { scope_key: { scope: string; key: string } } }) =>
          receipts.get(`${where.scope_key.scope}:${where.scope_key.key}`) ?? null,
        create: async ({ data }: { data: { scope: string; key: string; requestHash: string; responseJson: string } }) => {
          receipts.set(`${data.scope}:${data.key}`, { requestHash: data.requestHash, responseJson: data.responseJson });
          return data;
        },
        update: async ({ where, data }: { where: { scope_key: { scope: string; key: string } }; data: { responseJson: string } }) => {
          const cur = receipts.get(`${where.scope_key.scope}:${where.scope_key.key}`)!;
          receipts.set(`${where.scope_key.scope}:${where.scope_key.key}`, { ...cur, responseJson: data.responseJson });
          return cur;
        },
      },
      tripCompanionPublication: { findUnique: async () => null },
      $queryRaw: async () => [],
    };
    db.$transaction = async (fn: (tx: unknown) => Promise<unknown>) => fn(db);

    const deps: JourneyEditDependencies = {
      database: db as unknown as Database,
      resolveSession: async () => ({ user: { id: "owner-63c" } }),
      getRoute: async () => ({ kind: "ok", provider: "STADIA_MAPS", durationSeconds: 1200, distanceMeters: 12_000 }),
      journeyRoutes: {
        route: async pair => ({
          fromDestinationId: pair.from.id,
          toDestinationId: pair.to.id,
          status: "VERIFIED",
          reason: null,
          durationSeconds: 1200,
          distanceMeters: 12_000,
          provider: "STADIA_MAPS",
        }),
        coordinateRoute: async () => ({
          status: "VERIFIED",
          reason: null,
          durationSeconds: 1200,
          distanceMeters: 12_000,
          provider: "STADIA_MAPS",
        }),
      },
      now: () => new Date("2030-11-10T00:00:00.000Z"),
    };

    return {
      deps,
      baseRevision: initialUpdatedAt.toISOString(),
      getSnapshot: () => tripJourneySnapshot,
      getVisitStart: () => visitStartMinutes.get("visit-1"),
    };
  }

  it("recalculates COACH clocks from TP Hà Giang hub without user clock inputs, passes Validator, and commits idempotently", async () => {
    const env = createInMemoryDeps();
    const preview = await previewJourneyEdit(
      new Headers(),
      "trip-63c",
      {
        baseRevision: env.baseRevision,
        journey: {
          origin: ORIGIN_FIXTURES.confirmed,
          wayToHaGiang: "COACH",
          departureMinute: null,
          returnDepartureMinute: null,
        },
      },
      env.deps,
    );

    expect(preview.eligibleForConfirmation).toBe(true);
    expect(preview.candidate?.journey?.wayToHaGiang).toBe("COACH");
    expect(preview.candidate?.journey?.origin?.label).toBe(haGiangCityHubOrigin().label);
    expect(preview.candidate?.journey?.departureMinute).toBe(460);

    const applyReq = {
      baseRevision: env.baseRevision,
      confirmed: true as const,
      candidate: preview.candidate!,
    };
    const applied = await applyJourneyEdit(new Headers(), "trip-63c", applyReq, "key-63c-coach", env.deps);
    expect(applied.status).toBe("SUCCESS");
    if (applied.status === "SUCCESS") expect(applied.replayed).toBe(false);
    expect(env.getVisitStart()).toBe(480);
    expect(env.getSnapshot()).toMatchObject({ journey: { wayToHaGiang: "COACH", departureMinute: 460 } });

    const replay = await applyJourneyEdit(new Headers(), "trip-63c", applyReq, "key-63c-coach", env.deps);
    expect(replay).toMatchObject({ status: "SUCCESS", replayed: true });
  });

  it("recalculates OWN_VEHICLE clocks from nearby confirmed origin without clock inputs and preserves legacy explicit clocks", async () => {
    const env = createInMemoryDeps();
    const ownPreview = await previewJourneyEdit(
      new Headers(),
      "trip-63c",
      {
        baseRevision: env.baseRevision,
        journey: {
          origin: HA_GIANG_CITY_ORIGIN_FIXTURE,
          wayToHaGiang: "OWN_VEHICLE",
          departureMinute: null,
          returnDepartureMinute: null,
        },
      },
      env.deps,
    );

    expect(ownPreview.eligibleForConfirmation).toBe(true);
    expect(ownPreview.candidate?.journey?.wayToHaGiang).toBe("OWN_VEHICLE");
    expect(ownPreview.candidate?.journey?.origin?.label).toBe(HA_GIANG_CITY_ORIGIN_FIXTURE.label);
    expect(ownPreview.candidate?.journey?.departureMinute).toBe(460);

    const legacyPreview = await previewJourneyEdit(
      new Headers(),
      "trip-63c",
      {
        baseRevision: env.baseRevision,
        journey: COMPLETE_JOURNEY_FIXTURE,
      },
      env.deps,
    );
    expect(legacyPreview.eligibleForConfirmation).toBe(true);
    expect(legacyPreview.candidate?.journey?.departureMinute).toBe(COMPLETE_JOURNEY_FIXTURE.departureMinute);
  });

  it("rejects system-scheduled preview when origin is missing or unconfirmed", async () => {
    const env = createInMemoryDeps();
    await expect(
      previewJourneyEdit(
        new Headers(),
        "trip-63c",
        {
          baseRevision: env.baseRevision,
          journey: {
            origin: ORIGIN_FIXTURES.unconfirmed,
            wayToHaGiang: "COACH",
            departureMinute: null,
            returnDepartureMinute: null,
          },
        },
        env.deps,
      ),
    ).rejects.toMatchObject({ code: "TRIP_JOURNEY_REQUIRED" });
  });
});
