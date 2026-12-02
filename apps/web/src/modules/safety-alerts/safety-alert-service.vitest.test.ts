import { describe, expect, it, vi } from "vitest";
import type { Database } from "@KLTN/db";
import {
  createSafetyAlert,
  findNearbyRescueServices,
  hideSafetyAlertByAdmin,
  listSafetyAlerts,
  listSafetyAlertsForTrip,
  voteSafetyAlert,
  type SafetyAlertDependencies,
} from "./safety-alert-service";

type StoredAlert = {
  id: string;
  authorId: string;
  category: string;
  customTitle: string | null;
  severity: "ADVISORY" | "HIGH";
  status: "ACTIVE" | "RESOLVED" | "HIDDEN_BY_ADMIN";
  description: string;
  latitude: number;
  longitude: number;
  destinationId: string | null;
  radiusKm: number;
  imageUrl: string | null;
  confirmCount: number;
  resolveVoteCount: number;
  lastConfirmedAt: Date;
  resolvedAt: Date | null;
  resolvedByUserId: string | null;
  hiddenReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  author: { id: string; name: string };
  destination: { id: string; name: string; area: string } | null;
};

function createFakeSafetyEnv(actorId = "user_a", actorRole: "TRAVELER" | "ADMIN" = "TRAVELER") {
  let currentActor = { id: actorId, role: actorRole };
  const now = new Date("2026-12-10T03:00:00.000Z");
  const alerts: StoredAlert[] = [];
  const votes: Array<{ alertId: string; userId: string; kind: "STILL_ACTIVE" | "RESOLVED" }> = [];
  const notifications: Array<{ userId: string; type: string; title: string; body: string }> = [];
  const idem = new Map<string, { requestHash: string; response: unknown }>();
  let seq = 0;

  const trips = [
    {
      id: "trip_1",
      userId: "user_b",
      startDate: new Date("2026-12-12T00:00:00.000Z"),
      durationDays: 3,
      manuallyCompletedAt: null,
      companionPublication: null,
      days: [
        {
          visits: [
            {
              destinationId: "dest_mpl",
              destination: { name: "Đèo Mã Pì Lèng", latitude: 23.2414, longitude: 105.405 },
              externalPlace: null,
            },
          ],
        },
      ],
    },
  ];

  const tx = {
    $queryRaw: vi.fn(async () => []),
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => ({
        id: where.id,
        role: where.id === "admin_1" ? "ADMIN" : currentActor.id === where.id ? currentActor.role : "TRAVELER",
        status: "ACTIVE",
        name: where.id === "user_a" ? "Trần Minh" : where.id === "user_b" ? "Nguyễn An" : "Lê Lan",
      })),
    },
    idempotencyRecord: {
      findUnique: vi.fn(async ({ where }: { where: { scope_key: { scope: string; key: string } } }) => {
        const hit = idem.get(`${where.scope_key.scope}:${where.scope_key.key}`);
        return hit ? { requestHash: hit.requestHash, responseJson: hit.response } : null;
      }),
      create: vi.fn(async ({ data }: { data: { scope: string; key: string; requestHash: string; responseJson: string } }) => {
        idem.set(`${data.scope}:${data.key}`, { requestHash: data.requestHash, response: data.responseJson });
        return data;
      }),
      update: vi.fn(async ({ where, data }: { where: { scope_key: { scope: string; key: string } }; data: { responseJson: string } }) => {
        const k = `${where.scope_key.scope}:${where.scope_key.key}`;
        const prev = idem.get(k)!;
        idem.set(k, { requestHash: prev.requestHash, response: data.responseJson });
        return prev;
      }),
    },
    destination: {
      findFirst: vi.fn(async ({ where }: { where: { id: string } }) =>
        where.id === "dest_mpl" ? { id: "dest_mpl", name: "Đèo Mã Pì Lèng", area: "Mèo Vạc" } : null,
      ),
    },
    trip: {
      findMany: vi.fn(async () => trips),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => trips.find((t) => t.id === where.id) ?? null),
    },
    userNotification: {
      createMany: vi.fn(async ({ data }: { data: Array<{ userId: string; type: string; title: string; body: string }> }) => {
        notifications.push(...data);
        return { count: data.length };
      }),
    },
    roadSafetyAlert: {
      count: vi.fn(async ({ where }: { where: { authorId: string; createdAt?: { gte: Date } } }) =>
        alerts.filter((a) => a.authorId === where.authorId && (!where.createdAt?.gte || a.createdAt >= where.createdAt.gte)).length,
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row: StoredAlert = {
          id: `alert_${++seq}`,
          authorId: data.authorId as string,
          category: data.category as string,
          customTitle: (data.customTitle as string | null) ?? null,
          severity: (data.severity as "ADVISORY" | "HIGH") ?? "ADVISORY",
          status: "ACTIVE",
          description: data.description as string,
          latitude: data.latitude as number,
          longitude: data.longitude as number,
          destinationId: (data.destinationId as string | null) ?? null,
          radiusKm: (data.radiusKm as number) ?? 5,
          imageUrl: (data.imageUrl as string | null) ?? null,
          confirmCount: 1,
          resolveVoteCount: 0,
          lastConfirmedAt: (data.lastConfirmedAt as Date) ?? now,
          resolvedAt: null,
          resolvedByUserId: null,
          hiddenReason: null,
          createdAt: now,
          updatedAt: now,
          author: { id: data.authorId as string, name: data.authorId === "user_a" ? "Trần Minh" : "Nguyễn An" },
          destination: data.destinationId === "dest_mpl" ? { id: "dest_mpl", name: "Đèo Mã Pì Lèng", area: "Mèo Vạc" } : null,
        };
        alerts.push(row);
        return row;
      }),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => alerts.find((a) => a.id === where.id) ?? null),
      findMany: vi.fn(async ({ where }: { where?: { status?: string; category?: string } }) =>
        alerts.filter((a) => (!where?.status || a.status === where.status) && (!where?.category || a.category === where.category)),
      ),
      groupBy: vi.fn(async ({ where }: { where?: { status?: string } }) => {
        const map = new Map<string, number>();
        for (const a of alerts) {
          if (where?.status && a.status !== where.status) continue;
          map.set(a.category, (map.get(a.category) ?? 0) + 1);
        }
        return [...map.entries()].map(([category, count]) => ({ category, _count: { _all: count } }));
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = alerts.find((a) => a.id === where.id)!;
        if (typeof data.confirmCount === "object" && data.confirmCount && "increment" in data.confirmCount) {
          row.confirmCount += (data.confirmCount as { increment: number }).increment;
        }
        if (typeof data.resolveVoteCount === "number") row.resolveVoteCount = data.resolveVoteCount;
        if (data.lastConfirmedAt instanceof Date) row.lastConfirmedAt = data.lastConfirmedAt;
        if (typeof data.status === "string") row.status = data.status as StoredAlert["status"];
        if (data.resolvedAt instanceof Date) row.resolvedAt = data.resolvedAt;
        if (typeof data.resolvedByUserId === "string") row.resolvedByUserId = data.resolvedByUserId;
        if (typeof data.hiddenReason === "string") row.hiddenReason = data.hiddenReason;
        return row;
      }),
    },
    roadSafetyAlertVote: {
      findUnique: vi.fn(async ({ where }: { where: { alertId_userId_kind: { alertId: string; userId: string; kind: string } } }) =>
        votes.find((v) => v.alertId === where.alertId_userId_kind.alertId && v.userId === where.alertId_userId_kind.userId && v.kind === where.alertId_userId_kind.kind) ?? null,
      ),
      create: vi.fn(async ({ data }: { data: { alertId: string; userId: string; kind: "STILL_ACTIVE" | "RESOLVED" } }) => {
        votes.push(data);
        return data;
      }),
      findMany: vi.fn(async ({ where }: { where: { userId: string; alertId?: string | { in: string[] } } }) =>
        votes.filter((v) => {
          if (v.userId !== where.userId) return false;
          if (!where.alertId) return true;
          if (typeof where.alertId === "string") return v.alertId === where.alertId;
          return where.alertId.in.includes(v.alertId);
        }),
      ),
    },
  };

  const database = {
    ...tx,
    $transaction: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => {
      const idemSnapshot = new Map(idem);
      try {
        return await fn(tx);
      } catch (error) {
        idem.clear();
        for (const [k, v] of idemSnapshot) idem.set(k, v);
        throw error;
      }
    }),
  } as unknown as Database;

  const deps: SafetyAlertDependencies = {
    database,
    resolveSession: vi.fn(async () => ({ user: { id: currentActor.id, role: currentActor.role } })),
    now: () => now,
  };

  return {
    alerts,
    notifications,
    deps,
    switchActor(id: string, role: "TRAVELER" | "ADMIN" = "TRAVELER") {
      currentActor = { id, role };
    },
  };
}

describe("Road safety alerts service (ADR-67)", () => {
  it("preserves exact GPS per alert without merging, enforces OTHER customTitle & 3/hour rate-limit, and notifies matched trips", async () => {
    const env = createFakeSafetyEnv("user_a", "TRAVELER");

    // OTHER without customTitle rejected
    await expect(
      createSafetyAlert(
        new Headers(),
        { category: "OTHER", severity: "ADVISORY", description: "Có đàn bò chắn đường", latitude: 23.241, longitude: 105.405 },
        "k_bad",
        env.deps,
      ),
    ).rejects.toMatchObject({ status: 400 });

    // Two nearby landslide reports stay two distinct GPS records (never merged!)
    const first = await createSafetyAlert(
      new Headers(),
      { category: "LANDSLIDE", severity: "HIGH", description: "Sạt lở điểm 1 trên đèo Mã Pì Lèng", latitude: 23.2414, longitude: 105.405 },
      "k_1",
      env.deps,
    );
    const second = await createSafetyAlert(
      new Headers(),
      { category: "LANDSLIDE", severity: "HIGH", description: "Sạt lở điểm 2 cách đó 300m", latitude: 23.2435, longitude: 105.406 },
      "k_2",
      env.deps,
    );
    expect(first.status).toBe("SUCCESS");
    expect(second.status).toBe("SUCCESS");
    if (first.status !== "SUCCESS" || second.status !== "SUCCESS") throw new Error("expected success");
    expect(first.data.id).not.toBe(second.data.id);
    expect(env.alerts).toHaveLength(2);
    expect(env.notifications.some((n) => n.userId === "user_b" && n.type === "SAFETY_ALERT_MATCHED")).toBe(true);

    // 3rd alert succeeds, 4th within 1h triggers rate-limit 429
    const third = await createSafetyAlert(
      new Headers(),
      { category: "ACCIDENT", severity: "HIGH", description: "Xe tải gặp sự cố gần khúc cua", latitude: 23.1681, longitude: 105.2496 },
      "k_3",
      env.deps,
    );
    expect(third.status).toBe("SUCCESS");
    const fourth = await createSafetyAlert(
      new Headers(),
      { category: "FOG", severity: "ADVISORY", description: "Sương mù dày đặc tầm nhìn thấp", latitude: 23.0467, longitude: 104.9912 },
      "k_4",
      env.deps,
    );
    expect(fourth.status).toBe("FAILED");
    if (fourth.status === "FAILED") expect(fourth.httpStatus).toBe(429);

    // Public list groups counts by category while keeping all individual GPS pins
    const listed = await listSafetyAlerts(new Headers(), {}, env.deps);
    expect(listed.items).toHaveLength(3);
    expect(listed.categoryCounts.LANDSLIDE).toBe(2);
    expect(listed.categoryCounts.ACCIDENT).toBe(1);
    expect(listed.totalActive).toBe(3);

    // Trip owner sees matched alerts within 5 km
    env.switchActor("user_b", "TRAVELER");
    const tripAlerts = await listSafetyAlertsForTrip(new Headers(), "trip_1", env.deps);
    expect(tripAlerts.matches).toHaveLength(2);
  });

  it("supports community STILL_ACTIVE, 2-user consensus RESOLVED, instant author RESOLVED, and Admin post-moderation hide", async () => {
    const env = createFakeSafetyEnv("user_a", "TRAVELER");
    const a1 = await createSafetyAlert(
      new Headers(),
      { category: "FOG", severity: "ADVISORY", description: "Sương mù dày Cổng trời Quản Bạ", latitude: 23.0467, longitude: 104.9912 },
      "k_a1",
      env.deps,
    );
    const a2 = await createSafetyAlert(
      new Headers(),
      { category: "ROADWORK", severity: "ADVISORY", description: "Đang trải nhựa đoạn qua Yên Minh", latitude: 23.11, longitude: 105.14 },
      "k_a2",
      env.deps,
    );

    if (a1.status !== "SUCCESS" || a2.status !== "SUCCESS") throw new Error("expected success");

    // Author resolves a2 immediately
    const authorRes = await voteSafetyAlert(new Headers(), a2.data.id, { kind: "RESOLVED" }, "v_auth", env.deps);
    expect(authorRes.status).toBe("SUCCESS");
    if (authorRes.status === "SUCCESS") expect(authorRes.data.status).toBe("RESOLVED");

    // Non-author #1 votes STILL_ACTIVE then RESOLVED (1/2 -> still ACTIVE)
    env.switchActor("user_b", "TRAVELER");
    const confirmed = await voteSafetyAlert(new Headers(), a1.data.id, { kind: "STILL_ACTIVE" }, "v_still", env.deps);
    if (confirmed.status !== "SUCCESS") throw new Error("expected success");
    expect(confirmed.data.confirmCount).toBe(2);
    const res1 = await voteSafetyAlert(new Headers(), a1.data.id, { kind: "RESOLVED" }, "v_res1", env.deps);
    if (res1.status !== "SUCCESS") throw new Error("expected success");
    expect(res1.data.status).toBe("ACTIVE");
    expect(res1.data.resolveVoteCount).toBe(1);

    // Non-author #2 votes RESOLVED (2/2 -> transitions to RESOLVED)
    env.switchActor("user_c", "TRAVELER");
    const res2 = await voteSafetyAlert(new Headers(), a1.data.id, { kind: "RESOLVED" }, "v_res2", env.deps);
    if (res2.status !== "SUCCESS") throw new Error("expected success");
    expect(res2.data.status).toBe("RESOLVED");

    // Non-admin cannot hide; Admin can hide violation
    const a3 = await createSafetyAlert(
      new Headers(),
      { category: "OTHER", customTitle: "Tin rác", severity: "ADVISORY", description: "Nội dung thử nghiệm spam", latitude: 23.0, longitude: 105.0 },
      "k_a3",
      env.deps,
    );
    if (a3.status !== "SUCCESS") throw new Error("expected success");
    await expect(hideSafetyAlertByAdmin(new Headers(), a3.data.id, { reason: "Spam" }, "h_1", env.deps)).rejects.toMatchObject({ status: 403 });

    env.switchActor("admin_1", "ADMIN");
    const hidden = await hideSafetyAlertByAdmin(new Headers(), a3.data.id, { reason: "Nội dung không đúng thực tế" }, "h_2", env.deps);
    expect(hidden.status).toBe("SUCCESS");
    if (hidden.status === "SUCCESS") expect(hidden.data.status).toBe("HIDDEN_BY_ADMIN");
  });

  it("finds nearby rescue/repair/fuel services via injected Places seam", async () => {
    const rescue = await findNearbyRescueServices(23.2414, 105.405, {
      placesSearch: vi.fn(async (query) => {
        if (query.includes("sửa xe")) {
          return { status: "RESULTS" as const, places: [{ placeId: "p1", name: "Tiệm sửa xe Đồng Văn", latitude: 23.276, longitude: 105.362 }] };
        }
        return { status: "NO_RESULTS" as const };
      }),
    });
    expect(rescue.status).toBe("RESULTS");
    expect(rescue.items[0]!.name).toBe("Tiệm sửa xe Đồng Văn");
    expect(rescue.items[0]!.kind).toBe("REPAIR");
    expect(rescue.items[0]!.googleMapsUrl).toContain("google.com/maps/dir");
  });
});
