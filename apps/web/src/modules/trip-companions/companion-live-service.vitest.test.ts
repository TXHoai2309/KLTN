import { describe, expect, it, vi } from "vitest";
import type { Database } from "@KLTN/db";
import {
  classifyFreshness,
  computeLocationExpiresAt,
  createCompanionBeacon,
  getCompanionLiveState,
  resolveCompanionBeacon,
  stopCompanionLocation,
  upsertCompanionLocation,
} from "./companion-live-service";
import type { CompanionDependencies } from "./companion-service";

function createFakeLiveGroupEnv(opts?: { manuallyCompletedAt?: Date | null; canceledAt?: Date | null }) {
  let actorId = "host_1";
  let now = new Date("2026-12-12T03:00:00.000Z"); // 10:00 VN
  const trip = {
    id: "trip_1",
    userId: "host_1",
    startDate: new Date("2026-12-12T00:00:00.000Z"),
    durationDays: 3,
    manuallyCompletedAt: opts?.manuallyCompletedAt ?? null,
  };
  const pub = {
    id: "pub_1",
    tripId: "trip_1",
    title: "Cung Đồng Văn 3N2Đ",
    canceledAt: opts?.canceledAt ?? null,
    visibility: "WITHDRAWN" as const,
    recruitmentOpen: false,
    messageSequence: BigInt(0),
    trip: { userId: trip.userId, startDate: trip.startDate, manuallyCompletedAt: trip.manuallyCompletedAt },
  };
  const users: Record<string, { id: string; name: string; image: string | null; role: "TRAVELER" | "ADMIN"; status: "ACTIVE" }> = {
    host_1: { id: "host_1", name: "Nguyễn An", image: null, role: "TRAVELER", status: "ACTIVE" },
    mem_1: { id: "mem_1", name: "Trần Minh", image: null, role: "TRAVELER", status: "ACTIVE" },
    outsider_1: { id: "outsider_1", name: "Người Ngoài", image: null, role: "TRAVELER", status: "ACTIVE" },
  };
  const memberships = new Map<string, "ACTIVE" | "LEFT" | "BANNED">([["mem_1", "ACTIVE"]]);
  const locations = new Map<string, {
    publicationId: string;
    userId: string;
    latitude: number;
    longitude: number;
    accuracyMeters: number | null;
    source: "GPS" | "MANUAL";
    shareMode: "ONE_HOUR" | "END_OF_DAY" | "TRIP_END";
    expiresAt: Date;
    updatedAt: Date;
  }>();
  const beacons: Array<{
    id: string;
    publicationId: string;
    createdByUserId: string;
    kind: "RALLY_POINT" | "SOS";
    status: "ACTIVE" | "RESOLVED";
    sosCategory: "FLAT_TIRE" | "OUT_OF_FUEL" | "LOST" | "WEATHER" | "MEDICAL" | "OTHER" | null;
    title: string;
    note: string | null;
    latitude: number;
    longitude: number;
    meetAt: Date | null;
    imageUrl: string | null;
    resolvedAt: Date | null;
    resolvedByUserId: string | null;
    createdAt: Date;
  }> = [];
  const messages: Array<{ text: string; notice: unknown }> = [];
  const notifications: Array<{ userId: string; type: string; priority: string; dedupeKey: string | null }> = [];
  const idem = new Map<string, { requestHash: string; responseJson: string }>();
  let seq = 0;

  const tx = {
    $queryRaw: vi.fn(async () => []),
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => users[where.id] ?? null),
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => users[where.id]!),
    },
    idempotencyRecord: {
      findUnique: vi.fn(async ({ where }: { where: { scope_key: { scope: string; key: string } } }) => idem.get(`${where.scope_key.scope}:${where.scope_key.key}`) ?? null),
      create: vi.fn(async ({ data }: { data: { scope: string; key: string; requestHash: string; responseJson: string } }) => {
        idem.set(`${data.scope}:${data.key}`, { requestHash: data.requestHash, responseJson: data.responseJson });
        return data;
      }),
      update: vi.fn(async ({ where, data }: { where: { scope_key: { scope: string; key: string } }; data: { responseJson: string } }) => {
        const k = `${where.scope_key.scope}:${where.scope_key.key}`;
        const prev = idem.get(k)!;
        idem.set(k, { requestHash: prev.requestHash, responseJson: data.responseJson });
        return prev;
      }),
    },
    trip: {
      findUniqueOrThrow: vi.fn(async () => trip),
    },
    tripCompanionPublication: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => (where.id === pub.id ? pub : null)),
      update: vi.fn(async () => {
        pub.messageSequence += BigInt(1);
        return { messageSequence: pub.messageSequence };
      }),
    },
    tripCompanionMembership: {
      findUnique: vi.fn(async ({ where }: { where: { publicationId_userId: { publicationId: string; userId: string } } }) => {
        const state = memberships.get(where.publicationId_userId.userId);
        return state ? { state } : null;
      }),
      count: vi.fn(async () => [...memberships.values()].filter((s) => s === "ACTIVE").length),
      findMany: vi.fn(async () => [...memberships.entries()].filter(([, s]) => s === "ACTIVE").map(([userId]) => ({ userId }))),
    },
    tripCompanionMemberLocation: {
      upsert: vi.fn(async ({ where, create, update }: { where: { publicationId_userId: { publicationId: string; userId: string } }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
        const key = `${where.publicationId_userId.publicationId}:${where.publicationId_userId.userId}`;
        const row = locations.has(key)
          ? { ...locations.get(key)!, ...update }
          : (create as unknown as ReturnType<typeof locations.get> & object);
        locations.set(key, row);
        return row;
      }),
      deleteMany: vi.fn(async ({ where }: { where: { publicationId: string; userId?: string; expiresAt?: { lte: Date } } }) => {
        let count = 0;
        for (const [k, row] of locations) {
          if (row.publicationId !== where.publicationId) continue;
          if (where.userId && row.userId !== where.userId) continue;
          if (where.expiresAt?.lte && row.expiresAt > where.expiresAt.lte) continue;
          locations.delete(k);
          count += 1;
        }
        return { count };
      }),
      findMany: vi.fn(async ({ where }: { where: { publicationId: string; expiresAt?: { gt: Date } } }) =>
        [...locations.values()]
          .filter((r) => r.publicationId === where.publicationId && (!where.expiresAt?.gt || r.expiresAt > where.expiresAt.gt))
          .map((r) => ({ ...r, user: users[r.userId]! })),
      ),
    },
    tripCompanionBeacon: {
      findMany: vi.fn(async ({ where }: { where: { publicationId: string; status?: string } }) =>
        beacons
          .filter((b) => b.publicationId === where.publicationId && (!where.status || b.status === where.status))
          .map((b) => ({ ...b, createdBy: users[b.createdByUserId]! })),
      ),
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        const hit = beacons.find((b) =>
          (!where.id || b.id === where.id) &&
          (!where.publicationId || b.publicationId === where.publicationId) &&
          (!where.createdByUserId || b.createdByUserId === where.createdByUserId) &&
          (!where.kind || b.kind === where.kind) &&
          (!where.status || b.status === where.status),
        );
        return hit ? { ...hit, createdBy: users[hit.createdByUserId]! } : null;
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = {
          id: `beacon_${++seq}`,
          publicationId: data.publicationId as string,
          createdByUserId: data.createdByUserId as string,
          kind: data.kind as "RALLY_POINT" | "SOS",
          status: "ACTIVE" as const,
          sosCategory: (data.sosCategory as typeof beacons[number]["sosCategory"]) ?? null,
          title: data.title as string,
          note: (data.note as string | null) ?? null,
          latitude: data.latitude as number,
          longitude: data.longitude as number,
          meetAt: (data.meetAt as Date | null) ?? null,
          imageUrl: (data.imageUrl as string | null) ?? null,
          resolvedAt: null,
          resolvedByUserId: null,
          createdAt: now,
        };
        beacons.push(row);
        return row;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = beacons.find((b) => b.id === where.id)!;
        Object.assign(row, data);
        return { ...row, createdBy: users[row.createdByUserId]! };
      }),
      updateMany: vi.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        let count = 0;
        for (const b of beacons) {
          if (where.publicationId && b.publicationId !== where.publicationId) continue;
          if (where.kind && b.kind !== where.kind) continue;
          if (where.status && b.status !== where.status) continue;
          Object.assign(b, data);
          count += 1;
        }
        return { count };
      }),
    },
    tripCompanionMessage: {
      create: vi.fn(async ({ data }: { data: { text: string; notice: unknown } }) => {
        messages.push(data);
        return { id: `msg_${messages.length}` };
      }),
    },
    userNotification: {
      createMany: vi.fn(async ({ data, skipDuplicates }: { data: Array<{ userId: string; type: string; priority: string; dedupeKey: string | null }>; skipDuplicates?: boolean }) => {
        for (const item of data) {
          if (skipDuplicates && item.dedupeKey && notifications.some((n) => n.userId === item.userId && n.dedupeKey === item.dedupeKey)) continue;
          notifications.push(item);
        }
        return { count: data.length };
      }),
    },
  };

  const database = {
    ...tx,
    $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => {
      const snap = new Map(idem);
      try {
        return await fn(tx);
      } catch (err) {
        idem.clear();
        for (const [k, v] of snap) idem.set(k, v);
        throw err;
      }
    }),
  } as unknown as Database;

  const deps: CompanionDependencies = {
    database,
    resolveSession: vi.fn(async () => ({ user: { id: actorId, role: "TRAVELER" } })),
    now: () => now,
  };

  return {
    locations,
    beacons,
    messages,
    notifications,
    deps,
    setActor(id: string) { actorId = id; },
    setNow(d: Date) { now = d; },
    markCompleted() {
      trip.manuallyCompletedAt = now;
      pub.trip.manuallyCompletedAt = now;
    },
  };
}

describe("Companion Live Location, Straggler, Rally Point & SOS (ADR-67)", () => {
  it("computes 3 duration presets in Asia/Ho_Chi_Minh and classifies freshness tiers accurately", () => {
    const now = new Date("2026-12-12T03:00:00.000Z"); // 10:00 VN
    expect(computeLocationExpiresAt("ONE_HOUR", "2026-12-14", now).toISOString()).toBe("2026-12-12T04:00:00.000Z");
    expect(computeLocationExpiresAt("END_OF_DAY", "2026-12-14", now).toISOString()).toBe("2026-12-12T16:59:59.000Z");
    expect(computeLocationExpiresAt("TRIP_END", "2026-12-14", now).toISOString()).toBe("2026-12-14T16:59:59.000Z");

    expect(classifyFreshness(new Date(now.getTime() - 2 * 60_000), now).freshness).toBe("ACTIVE");
    expect(classifyFreshness(new Date(now.getTime() - 12 * 60_000), now).freshness).toBe("AGING");
    expect(classifyFreshness(new Date(now.getTime() - 45 * 60_000), now).freshness).toBe("STALE");
  });

  it("stores single latest coordinate per member (zero history), detects >5 km straggler with 15-min cooldown, and blocks outsiders", async () => {
    const env = createFakeLiveGroupEnv();

    // Outsider blocked
    env.setActor("outsider_1");
    await expect(getCompanionLiveState(new Headers(), "pub_1", env.deps)).rejects.toMatchObject({ status: 403 });

    // Host shares at Dong Van (overwrites single row on second update -> zero history)
    env.setActor("host_1");
    await upsertCompanionLocation(new Headers(), "pub_1", { latitude: 23.27, longitude: 105.36, source: "GPS", shareMode: "END_OF_DAY" }, env.deps);
    await upsertCompanionLocation(new Headers(), "pub_1", { latitude: 23.2768, longitude: 105.3627, source: "GPS", shareMode: "END_OF_DAY" }, env.deps);
    expect(env.locations.size).toBe(1);

    // Member shares at Doc Tham Ma (~16 km away) -> triggers straggler alert + deduplicated notifications
    env.setActor("mem_1");
    const state = await upsertCompanionLocation(new Headers(), "pub_1", { latitude: 23.1681, longitude: 105.2496, source: "MANUAL", shareMode: "TRIP_END" }, env.deps);
    expect(state.memberLocations).toHaveLength(2);
    expect(state.straggler).not.toBeNull();
    expect(state.straggler!.distanceKm).toBeGreaterThan(5);
    expect(env.notifications.filter((n) => n.type === "COMPANION_STRAGGLER")).toHaveLength(2);

    // Updating again within the same 15-min bucket must NOT duplicate straggler notifications
    await upsertCompanionLocation(new Headers(), "pub_1", { latitude: 23.169, longitude: 105.25, source: "MANUAL", shareMode: "TRIP_END" }, env.deps);
    expect(env.notifications.filter((n) => n.type === "COMPANION_STRAGGLER")).toHaveLength(2);

    // Stop sharing deletes immediately
    await stopCompanionLocation(new Headers(), "pub_1", env.deps);
    expect(env.locations.size).toBe(1);
  });

  it("replaces active Rally Point atomically, enforces single active SOS per member with HIGH notifications, and cleans up on COMPLETED", async () => {
    const env = createFakeLiveGroupEnv();

    // Member creates rally point #1; Host creates rally point #2 -> #1 auto-closes
    env.setActor("mem_1");
    const r1 = await createCompanionBeacon(new Headers(), "pub_1", { kind: "RALLY_POINT", title: "Trạm nghỉ Quản Bạ", latitude: 23.0467, longitude: 104.9912 }, "r_1", env.deps);
    expect(r1.status).toBe("SUCCESS");

    env.setActor("host_1");
    const r2 = await createCompanionBeacon(new Headers(), "pub_1", { kind: "RALLY_POINT", title: "Quán cà phê Đèo", latitude: 23.2414, longitude: 105.405 }, "r_2", env.deps);
    expect(r2.status).toBe("SUCCESS");
    expect(env.beacons.filter((b) => b.kind === "RALLY_POINT" && b.status === "ACTIVE")).toHaveLength(1);

    // Member raises SOS -> HIGH notification to host + SYSTEM chat card; second SOS by same member rejected 409
    env.setActor("mem_1");
    const sos1 = await createCompanionBeacon(new Headers(), "pub_1", { kind: "SOS", sosCategory: "FLAT_TIRE", note: "Thủng lốp sau", latitude: 23.1681, longitude: 105.2496 }, "sos_1", env.deps);
    expect(sos1.status).toBe("SUCCESS");
    expect(env.notifications.some((n) => n.userId === "host_1" && n.type === "COMPANION_SOS" && n.priority === "HIGH")).toBe(true);

    const sosDup = await createCompanionBeacon(new Headers(), "pub_1", { kind: "SOS", sosCategory: "LOST", latitude: 23.1681, longitude: 105.2496 }, "sos_2", env.deps);
    expect(sosDup.status).toBe("FAILED");
    if (sosDup.status === "FAILED") expect(sosDup.httpStatus).toBe(409);

    // Host can resolve member's SOS -> writes SOS_RESOLVED system chat message
    env.setActor("host_1");
    if (sos1.status !== "SUCCESS") throw new Error("expected success");
    const resolved = await resolveCompanionBeacon(new Headers(), "pub_1", sos1.data.id, "sos_res", env.deps);
    expect(resolved.status).toBe("SUCCESS");
    expect(env.messages.some((m) => (m.notice as { type?: string })?.type === "SOS_RESOLVED")).toBe(true);

    // When trip becomes COMPLETED, live features lock & clear remaining beacons/locations
    await upsertCompanionLocation(new Headers(), "pub_1", { latitude: 23.2768, longitude: 105.3627, source: "GPS", shareMode: "END_OF_DAY" }, env.deps);
    env.markCompleted();
    const afterComplete = await getCompanionLiveState(new Headers(), "pub_1", env.deps);
    expect(afterComplete.canShareLive).toBe(false);
    expect(afterComplete.lockReason).toBe("COMPLETED");
    expect(afterComplete.memberLocations).toHaveLength(0);
    expect(afterComplete.activeRallyPoint).toBeNull();
  });
});
