import { describe, expect, it, vi } from "vitest";
import type { Database } from "@KLTN/db";
import {
  emitUserNotifications,
  listUserNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type NotificationDependencies,
} from "./notification-service";

type StoredNotif = {
  id: string;
  userId: string;
  type: string;
  priority: "NORMAL" | "HIGH";
  title: string;
  body: string;
  href: string;
  dedupeKey: string | null;
  metadata?: unknown;
  readAt: Date | null;
  createdAt: Date;
};

function createFakeNotificationEnv(now = new Date("2026-12-10T03:00:00.000Z")) {
  const rows: StoredNotif[] = [];
  let seq = 0;

  const trips: Array<{
    id: string;
    userId: string;
    startDate: Date;
    durationDays: number;
    manuallyCompletedAt: Date | null;
    companionPublication: { id: string; title: string } | null;
    days: Array<{ visits: Array<{ destination: { name: string; latitude: number; longitude: number } | null; externalPlace: null }> }>;
  }> = [];

  const database = {
    user: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => ({
        id: where.id,
        role: "TRAVELER",
        status: "ACTIVE",
      })),
    },
    trip: {
      findMany: vi.fn(async () => trips),
    },
    userNotification: {
      createMany: vi.fn(async ({ data, skipDuplicates }: { data: Array<Omit<StoredNotif, "id" | "readAt" | "createdAt">>; skipDuplicates?: boolean }) => {
        let count = 0;
        for (const item of data) {
          if (skipDuplicates && item.dedupeKey && rows.some((r) => r.userId === item.userId && r.dedupeKey === item.dedupeKey)) {
            continue;
          }
          rows.push({
            ...item,
            id: `notif_${++seq}`,
            readAt: null,
            createdAt: new Date(now.getTime() + seq * 1000),
          });
          count += 1;
        }
        return { count };
      }),
      findMany: vi.fn(async ({ where, take }: { where?: Record<string, unknown>; take?: number }) => {
        // Dedup lookup in ensureUpcomingTripReminders
        if (where && "dedupeKey" in where) {
          const keys = (where.dedupeKey as { in: string[] }).in;
          return rows
            .filter((r) => r.userId === where.userId && r.dedupeKey && keys.includes(r.dedupeKey))
            .map((r) => ({ dedupeKey: r.dedupeKey }));
        }
        const userId = (where?.userId as string) ?? ((where?.AND as Array<{ userId?: string }> | undefined)?.[0]?.userId);
        const cutoff = ((where?.createdAt as { gte?: Date } | undefined)?.gte)
          ?? ((where?.AND as Array<{ createdAt?: { gte?: Date } }> | undefined)?.[0]?.createdAt?.gte);
        let filtered = rows.filter((r) => r.userId === userId && (!cutoff || r.createdAt >= cutoff));
        filtered = [...filtered].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
        return typeof take === "number" ? filtered.slice(0, take) : filtered;
      }),
      count: vi.fn(async ({ where }: { where: { userId: string; readAt: null; createdAt?: { gte?: Date } } }) => {
        return rows.filter(
          (r) => r.userId === where.userId && r.readAt === null && (!where.createdAt?.gte || r.createdAt >= where.createdAt.gte),
        ).length;
      }),
      findFirst: vi.fn(async ({ where }: { where: { id: string; userId: string } }) => {
        return rows.find((r) => r.id === where.id && r.userId === where.userId) ?? null;
      }),
      updateMany: vi.fn(async ({ where, data }: { where: { id?: string; userId: string; readAt?: null; createdAt?: { gte?: Date } }; data: { readAt: Date } }) => {
        let count = 0;
        for (const r of rows) {
          if (r.userId !== where.userId) continue;
          if (where.id && r.id !== where.id) continue;
          if (where.readAt === null && r.readAt !== null) continue;
          if (where.createdAt?.gte && r.createdAt < where.createdAt.gte) continue;
          r.readAt = data.readAt;
          count += 1;
        }
        return { count };
      }),
    },
  } as unknown as Database;

  const deps: NotificationDependencies = {
    database,
    resolveSession: vi.fn(async () => ({ user: { id: "user_1", role: "TRAVELER" } })),
    now: () => now,
    getForecasts: vi.fn(async () => [
      {
        status: "AVAILABLE" as const,
        provider: "OPEN_METEO" as const,
        fetchedAt: now.toISOString(),
        hours: [
          { time: "2026-12-11T08:00", temperatureC: 16, precipitationProbability: 20, precipitationMm: 0, visibilityM: 10000, windGustKmh: 10, weatherCode: 2 },
          { time: "2026-12-11T14:00", temperatureC: 22, precipitationProbability: 15, precipitationMm: 0, visibilityM: 10000, windGustKmh: 12, weatherCode: 1 },
        ],
      },
    ]),
  };

  return { rows, trips, deps };
}

describe("Notification Center service (ADR-67)", () => {
  it("deduplicates by (userId, dedupeKey), lists within 30 days, and enforces owner isolation", async () => {
    const { rows, deps } = createFakeNotificationEnv();
    await emitUserNotifications(deps.database, [
      { userId: "user_1", type: "COMPANION_SOS", priority: "HIGH", title: "SOS Minh", body: "Thủng lốp", href: "/trip-companions/pub1/group?tab=live", dedupeKey: "sos:1" },
      { userId: "user_1", type: "COMPANION_SOS", priority: "HIGH", title: "SOS Minh duplicate", body: "Thủng lốp", href: "/trip-companions/pub1/group?tab=live", dedupeKey: "sos:1" },
      { userId: "user_2", type: "COMPANION_SOS", priority: "HIGH", title: "Other user", body: "Private", href: "/trips", dedupeKey: "sos:1" },
    ]);

    expect(rows).toHaveLength(2);

    const listed = await listUserNotifications(new Headers(), {}, deps);
    expect(listed.items).toHaveLength(1);
    expect(listed.unreadCount).toBe(1);
    expect(listed.items[0]!.priority).toBe("HIGH");

    // Cannot mark another user's notification read
    const otherNotif = rows.find((r) => r.userId === "user_2")!;
    await expect(markNotificationRead(new Headers(), otherNotif.id, deps)).rejects.toMatchObject({ status: 404 });

    // Owner marks own notification read
    const ownNotif = listed.items[0]!;
    const marked = await markNotificationRead(new Headers(), ownNotif.id, deps);
    expect(marked.id).toBe(ownNotif.id);
    expect(marked.readAt).toBeTruthy();

    const afterRead = await listUserNotifications(new Headers(), {}, deps);
    expect(afterRead.unreadCount).toBe(0);
  });

  it("lazily creates one 24h upcoming trip reminder with weather summary and supports mark-all-read", async () => {
    const { trips, deps } = createFakeNotificationEnv();
    trips.push({
      id: "trip_tomorrow",
      userId: "user_1",
      startDate: new Date("2026-12-11T00:00:00.000Z"),
      durationDays: 3,
      manuallyCompletedAt: null,
      companionPublication: null,
      days: [{ visits: [{ destination: { name: "Cổng trời Quản Bạ", latitude: 23.0467, longitude: 104.9912 }, externalPlace: null }] }],
    });

    const first = await listUserNotifications(new Headers(), {}, deps);
    expect(first.items).toHaveLength(1);
    expect(first.items[0]!.type).toBe("TRIP_UPCOMING_REMINDER");
    expect(first.items[0]!.body).toContain("16–22°C");
    expect(first.items[0]!.href).toBe("/trips/trip_tomorrow");

    // Second call must not duplicate the reminder
    const second = await listUserNotifications(new Headers(), {}, deps);
    expect(second.items).toHaveLength(1);

    const readAll = await markAllNotificationsRead(new Headers(), deps);
    expect(readAll.updatedCount).toBe(1);
    const afterAll = await listUserNotifications(new Headers(), {}, deps);
    expect(afterAll.unreadCount).toBe(0);
  });
});
