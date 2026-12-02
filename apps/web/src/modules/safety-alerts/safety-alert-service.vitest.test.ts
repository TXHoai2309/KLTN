import { describe, expect, it, vi } from "vitest";
import type { Database } from "@KLTN/db";
import {
  createSafetyAlert,
  findNearbyRescueServices,
  hideSafetyAlertByAdmin,
  listSafetyAlerts,
  listSafetyAlertsForTrip,
  updateSafetyAlertRescueStatus,
  voteSafetyAlert,
  type SafetyAlertDependencies,
} from "./safety-alert-service";

const SAMPLE_SCENE_IMAGE = "https://res.cloudinary.com/demo/image/upload/v1/KLTN/safety-alerts/scene-1.jpg";
const SAMPLE_RESOLVED_IMAGE = "https://res.cloudinary.com/demo/image/upload/v1/KLTN/safety-alerts/cleared-1.jpg";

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
  resolvedBy: { id: string; name: string } | null;
  resolvedImageUrl: string | null;
  rescueContactedAt: Date | null;
  rescueContactedByUserId: string | null;
  rescueContactedBy: { id: string; name: string } | null;
  rescueNote: string | null;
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
  const liveLocations: Array<{
    userId: string;
    publicationId: string;
    latitude: number;
    longitude: number;
    expiresAt: Date;
    updatedAt: Date;
  }> = [];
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
    tripCompanionMemberLocation: {
      findMany: vi.fn(async () => liveLocations),
    },
    userNotification: {
      createMany: vi.fn(async ({ data }: { data: Array<{ userId: string; type: string; title: string; body: string }> }) => {
        notifications.push(...data);
        return { count: data.length };
      }),
    },
    roadSafetyAlert: {
      count: vi.fn(async ({ where }: { where?: { authorId?: string; status?: string; createdAt?: { gte: Date } } }) =>
        alerts.filter(
          (a) =>
            (!where?.authorId || a.authorId === where.authorId) &&
            (!where?.status || a.status === where.status) &&
            (!where?.createdAt?.gte || a.createdAt >= where.createdAt.gte),
        ).length,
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
          resolvedBy: null,
          resolvedImageUrl: null,
          rescueContactedAt: null,
          rescueContactedByUserId: null,
          rescueContactedBy: null,
          rescueNote: null,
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
        if ("resolvedAt" in data) row.resolvedAt = (data.resolvedAt as Date | null) ?? null;
        if ("resolvedByUserId" in data) {
          const uid = (data.resolvedByUserId as string | null) ?? null;
          row.resolvedByUserId = uid;
          row.resolvedBy = uid
            ? { id: uid, name: uid === "user_a" ? "Trần Minh" : uid === "user_b" ? "Nguyễn An" : "Lê Lan" }
            : null;
        }
        if ("resolvedImageUrl" in data) row.resolvedImageUrl = (data.resolvedImageUrl as string | null) ?? null;
        if ("rescueContactedAt" in data) row.rescueContactedAt = (data.rescueContactedAt as Date | null) ?? null;
        if ("rescueContactedByUserId" in data) {
          const uid = (data.rescueContactedByUserId as string | null) ?? null;
          row.rescueContactedByUserId = uid;
          row.rescueContactedBy = uid
            ? { id: uid, name: uid === "user_a" ? "Trần Minh" : uid === "user_b" ? "Nguyễn An" : "Lê Lan" }
            : null;
        }
        if ("rescueNote" in data) row.rescueNote = (data.rescueNote as string | null) ?? null;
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
      deleteMany: vi.fn(async ({ where }: { where: { alertId?: string; kind?: string } }) => {
        let count = 0;
        for (let i = votes.length - 1; i >= 0; i--) {
          const v = votes[i]!;
          if ((!where.alertId || v.alertId === where.alertId) && (!where.kind || v.kind === where.kind)) {
            votes.splice(i, 1);
            count++;
          }
        }
        return { count };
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
    liveLocations,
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
        { category: "OTHER", severity: "ADVISORY", description: "Có đàn bò chắn đường", latitude: 23.241, longitude: 105.405, imageUrl: SAMPLE_SCENE_IMAGE },
        "k_bad",
        env.deps,
      ),
    ).rejects.toMatchObject({ status: 400 });

    // Missing mandatory scene photo rejected
    await expect(
      createSafetyAlert(
        new Headers(),
        { category: "LANDSLIDE", severity: "HIGH", description: "Không có ảnh", latitude: 23.2414, longitude: 105.405 },
        "k_no_photo",
        env.deps,
      ),
    ).rejects.toMatchObject({ status: 400 });

    // Non-scoped external image URL rejected
    await expect(
      createSafetyAlert(
        new Headers(),
        { category: "LANDSLIDE", severity: "HIGH", description: "Ảnh ngoài hệ thống", latitude: 23.2414, longitude: 105.405, imageUrl: "https://example.com/fake.jpg" },
        "k_bad_photo",
        env.deps,
      ),
    ).rejects.toMatchObject({ status: 400, code: "INVALID_SAFETY_ALERT_IMAGE" });

    // Two nearby landslide reports stay two distinct GPS records (never merged!)
    const first = await createSafetyAlert(
      new Headers(),
      { category: "LANDSLIDE", severity: "HIGH", description: "Sạt lở điểm 1 trên đèo Mã Pì Lèng", latitude: 23.2414, longitude: 105.405, imageUrl: SAMPLE_SCENE_IMAGE },
      "k_1",
      env.deps,
    );
    const second = await createSafetyAlert(
      new Headers(),
      { category: "LANDSLIDE", severity: "HIGH", description: "Sạt lở điểm 2 cách đó 300m", latitude: 23.2435, longitude: 105.406, imageUrl: SAMPLE_SCENE_IMAGE },
      "k_2",
      env.deps,
    );
    expect(first.status).toBe("SUCCESS");
    expect(second.status).toBe("SUCCESS");
    if (first.status !== "SUCCESS" || second.status !== "SUCCESS") throw new Error("expected success");
    expect(first.data.id).not.toBe(second.data.id);
    expect(env.alerts).toHaveLength(2);
    expect(env.notifications.some((n) => n.userId === "user_b" && n.type === "SAFETY_ALERT_MATCHED")).toBe(true);

    // 3rd alert succeeds, 4th within 1h triggers rate-limit 429 for TRAVELER (injectable threshold = 3)
    const rateLimitedDeps: SafetyAlertDependencies = { ...env.deps, hourlyRateLimit: 3 };
    const third = await createSafetyAlert(
      new Headers(),
      { category: "ACCIDENT", severity: "HIGH", description: "Xe tải gặp sự cố gần khúc cua", latitude: 23.1681, longitude: 105.2496, imageUrl: SAMPLE_SCENE_IMAGE },
      "k_3",
      rateLimitedDeps,
    );
    expect(third.status).toBe("SUCCESS");
    const fourth = await createSafetyAlert(
      new Headers(),
      { category: "FOG", severity: "ADVISORY", description: "Sương mù dày đặc tầm nhìn thấp", latitude: 23.0467, longitude: 104.9912, imageUrl: SAMPLE_SCENE_IMAGE },
      "k_4",
      rateLimitedDeps,
    );
    expect(fourth.status).toBe("FAILED");
    if (fourth.status === "FAILED") expect(fourth.httpStatus).toBe(429);

    // ADMIN is exempt from hourly rate-limit (useful for live demos/testing)
    env.switchActor("user_a", "ADMIN");
    const adminAlert = await createSafetyAlert(
      new Headers(),
      { category: "FOG", severity: "ADVISORY", description: "Admin bổ sung cảnh báo sương mù", latitude: 23.0467, longitude: 104.9912, imageUrl: SAMPLE_SCENE_IMAGE },
      "k_admin",
      rateLimitedDeps,
    );
    expect(adminAlert.status).toBe("SUCCESS");
    env.switchActor("user_a", "TRAVELER");

    // Public list groups counts by category while keeping all individual GPS pins
    const listed = await listSafetyAlerts(new Headers(), {}, env.deps);
    expect(listed.items).toHaveLength(4);
    expect(listed.categoryCounts.LANDSLIDE).toBe(2);
    expect(listed.categoryCounts.ACCIDENT).toBe(1);
    expect(listed.categoryCounts.FOG).toBe(1);
    expect(listed.totalActive).toBe(4);

    // Trip owner sees matched alerts within 5 km
    env.switchActor("user_b", "TRAVELER");
    const tripAlerts = await listSafetyAlertsForTrip(new Headers(), "trip_1", env.deps);
    expect(tripAlerts.matches).toHaveLength(2);
  });

  it("supports community STILL_ACTIVE, 1-user RESOLVED with accountability, REOPEN, and Admin post-moderation hide", async () => {
    const env = createFakeSafetyEnv("user_a", "TRAVELER");
    const a1 = await createSafetyAlert(
      new Headers(),
      { category: "FOG", severity: "ADVISORY", description: "Sương mù dày Cổng trời Quản Bạ", latitude: 23.0467, longitude: 104.9912, imageUrl: SAMPLE_SCENE_IMAGE },
      "k_a1",
      env.deps,
    );
    const a2 = await createSafetyAlert(
      new Headers(),
      { category: "ROADWORK", severity: "ADVISORY", description: "Đang trải nhựa đoạn qua Yên Minh", latitude: 23.11, longitude: 105.14, imageUrl: SAMPLE_SCENE_IMAGE },
      "k_a2",
      env.deps,
    );

    if (a1.status !== "SUCCESS" || a2.status !== "SUCCESS") throw new Error("expected success");

    // Resolving without mandatory proof photo is rejected
    await expect(
      voteSafetyAlert(new Headers(), a2.data.id, { kind: "RESOLVED" }, "v_no_img", env.deps),
    ).rejects.toMatchObject({ status: 400 });

    // Author resolves a2 immediately with proof photo
    const authorRes = await voteSafetyAlert(
      new Headers(),
      a2.data.id,
      { kind: "RESOLVED", resolvedImageUrl: SAMPLE_RESOLVED_IMAGE },
      "v_auth",
      env.deps,
    );
    expect(authorRes.status).toBe("SUCCESS");
    if (authorRes.status === "SUCCESS") {
      expect(authorRes.data.status).toBe("RESOLVED");
      expect(authorRes.data.resolvedByLabel).toBe("Trần Minh");
      expect(authorRes.data.resolvedImageUrl).toBe(SAMPLE_RESOLVED_IMAGE);
    }

    // Non-author #1 votes STILL_ACTIVE then RESOLVED with proof photo -> immediately resolves with accountability label
    env.switchActor("user_b", "TRAVELER");
    const confirmed = await voteSafetyAlert(new Headers(), a1.data.id, { kind: "STILL_ACTIVE" }, "v_still", env.deps);
    if (confirmed.status !== "SUCCESS") throw new Error("expected success");
    expect(confirmed.data.confirmCount).toBe(2);
    const res1 = await voteSafetyAlert(
      new Headers(),
      a1.data.id,
      { kind: "RESOLVED", resolvedImageUrl: SAMPLE_RESOLVED_IMAGE },
      "v_res1",
      env.deps,
    );
    if (res1.status !== "SUCCESS") throw new Error("expected success");
    expect(res1.data.status).toBe("RESOLVED");
    expect(res1.data.resolvedByLabel).toBe("Nguyễn An");
    expect(res1.data.resolvedImageUrl).toBe(SAMPLE_RESOLVED_IMAGE);

    // Another traveler can REOPEN if road is still blocked / misclicked (also clears stale resolvedImageUrl)
    env.switchActor("user_c", "TRAVELER");
    const reopened = await voteSafetyAlert(new Headers(), a1.data.id, { kind: "REOPEN" }, "v_reopen", env.deps);
    if (reopened.status !== "SUCCESS") throw new Error("expected success");
    expect(reopened.data.status).toBe("ACTIVE");
    expect(reopened.data.resolvedAt).toBeNull();
    expect(reopened.data.resolvedByLabel).toBeNull();
    expect(reopened.data.resolvedImageUrl).toBeNull();

    // Non-admin cannot hide; Admin can hide violation
    const a3 = await createSafetyAlert(
      new Headers(),
      { category: "OTHER", customTitle: "Tin rác", severity: "ADVISORY", description: "Nội dung thử nghiệm spam", latitude: 23.0, longitude: 105.0, imageUrl: SAMPLE_SCENE_IMAGE },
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

  it("allows marking and unsetting rescue-contacted status with proper permissions", async () => {
    const env = createFakeSafetyEnv("user_a", "TRAVELER");
    const created = await createSafetyAlert(
      new Headers(),
      { category: "ACCIDENT", severity: "HIGH", description: "", latitude: 23.2455, longitude: 105.411, imageUrl: SAMPLE_SCENE_IMAGE },
      "k_rescue_1",
      env.deps,
    );
    expect(created.status).toBe("SUCCESS");
    if (created.status !== "SUCCESS") throw new Error("expected success");

    // Another traveler marks rescue contacted with optional note
    env.switchActor("user_b", "TRAVELER");
    const marked = await updateSafetyAlertRescueStatus(
      new Headers(),
      created.data.id,
      { contacted: true, note: "Đã gọi Cứu hộ A Toàn, 15p nữa tới" },
      "r_mark_1",
      env.deps,
    );
    expect(marked.status).toBe("SUCCESS");
    if (marked.status !== "SUCCESS") throw new Error("expected success");
    expect(marked.data.rescueContactedAt).toBeTruthy();
    expect(marked.data.rescueContactedByLabel).toBe("Nguyễn An");
    expect(marked.data.rescueNote).toBe("Đã gọi Cứu hộ A Toàn, 15p nữa tới");

    // Unrelated user_c cannot unset user_b's rescue mark
    env.switchActor("user_c", "TRAVELER");
    const denied = await updateSafetyAlertRescueStatus(
      new Headers(),
      created.data.id,
      { contacted: false },
      "r_deny_1",
      env.deps,
    );
    expect(denied.status).toBe("FAILED");
    if (denied.status === "FAILED") expect(denied.httpStatus).toBe(403);

    // Author user_a can unset rescue mark
    env.switchActor("user_a", "TRAVELER");
    const unset = await updateSafetyAlertRescueStatus(
      new Headers(),
      created.data.id,
      { contacted: false },
      "r_unset_1",
      env.deps,
    );
    expect(unset.status).toBe("SUCCESS");
    if (unset.status === "SUCCESS") {
      expect(unset.data.rescueContactedAt).toBeNull();
      expect(unset.data.rescueNote).toBeNull();
    }
  });

  it("notifies nearby live-location sharers, marks >24h alerts stale (sorted last), and lets Admin cleanly resolve", async () => {
    const env = createFakeSafetyEnv("user_a", "TRAVELER");
    env.liveLocations.push({
      userId: "user_live_near",
      publicationId: "pub_1",
      latitude: 23.245,
      longitude: 105.41,
      expiresAt: new Date("2026-12-10T12:00:00.000Z"),
      updatedAt: new Date("2026-12-10T02:55:00.000Z"),
    });

    const created = await createSafetyAlert(
      new Headers(),
      { category: "LANDSLIDE", severity: "HIGH", description: "Sạt lở gần khúc cua", latitude: 23.2455, longitude: 105.411, imageUrl: SAMPLE_SCENE_IMAGE },
      "k_live_1",
      env.deps,
    );
    expect(created.status).toBe("SUCCESS");
    expect(env.notifications.some((n) => n.userId === "user_live_near" && n.type === "SAFETY_ALERT_MATCHED")).toBe(true);

    // Simulate an older alert (> 24h since lastConfirmedAt) + a fresh alert
    env.alerts[0]!.lastConfirmedAt = new Date("2026-12-08T00:00:00.000Z");
    const fresh = await createSafetyAlert(
      new Headers(),
      { category: "FOG", severity: "ADVISORY", description: "Sương mù mới", latitude: 23.27, longitude: 105.36, imageUrl: SAMPLE_SCENE_IMAGE },
      "k_live_2",
      env.deps,
    );
    expect(fresh.status).toBe("SUCCESS");

    const listed = await listSafetyAlerts(new Headers(), {}, env.deps);
    expect(listed.items).toHaveLength(2);
    expect(listed.items[0]!.isStale).toBe(false);
    expect(listed.items[1]!.isStale).toBe(true);

    // Admin resolves stale alert cleanly to RESOLVED (not HIDDEN_BY_ADMIN)
    env.switchActor("admin_1", "ADMIN");
    const adminResolved = await voteSafetyAlert(
      new Headers(),
      env.alerts[0]!.id,
      { kind: "RESOLVED", resolvedImageUrl: SAMPLE_RESOLVED_IMAGE },
      "v_admin_res",
      env.deps,
    );
    expect(adminResolved.status).toBe("SUCCESS");
    if (adminResolved.status === "SUCCESS") {
      expect(adminResolved.data.status).toBe("RESOLVED");
    }
  });
});
