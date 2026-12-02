import type { Database, Prisma } from "@KLTN/db";
import { requireTraveler } from "@/server/auth/require-traveler";
import { AppError } from "@/server/http/app-error";
import type { AuthorizationDependencies } from "@/server/authorization/guard";
import { vietnamDateOf } from "../trip-requirement/trip-requirement-readiness";
import { getForecasts, type ForecastOptions, type Point, type PointForecast } from "../trip-weather/forecast";
import {
  NOTIFICATION_RETENTION_DAYS,
  notificationIdSchema,
  notificationListQuerySchema,
  notificationListResponseSchema,
  notificationMarkAllReadResponseSchema,
  notificationMarkReadResponseSchema,
  type UserNotificationTypeValue,
} from "./notification-contract";

export interface NotificationDependencies {
  database: Database;
  resolveSession: AuthorizationDependencies["resolveSession"];
  now?: () => Date;
  getForecasts?: (points: Point[], options?: ForecastOptions) => Promise<PointForecast[]>;
}

export interface EmitNotificationInput {
  userId: string;
  type: UserNotificationTypeValue;
  priority?: "NORMAL" | "HIGH";
  title: string;
  body: string;
  href: string;
  dedupeKey?: string | null;
  metadata?: Prisma.InputJsonValue;
}

type NotificationWriter = Pick<Prisma.TransactionClient, "userNotification">;

function clampText(text: string, max: number) {
  const cleaned = text.replace(/\s+/gu, " ").trim();
  return cleaned.length > max ? `${cleaned.slice(0, max - 1)}…` : cleaned;
}

/**
 * Emits one or more in-app notifications. Uses `skipDuplicates` on `(userId, dedupeKey)`
 * so duplicate events never abort a business transaction.
 */
export async function emitUserNotifications(
  writer: Partial<NotificationWriter>,
  inputs: readonly EmitNotificationInput[],
): Promise<void> {
  if (!inputs.length || !writer.userNotification?.createMany) return;
  const rows = inputs.map((item) => ({
    userId: item.userId,
    type: item.type,
    priority: item.priority ?? "NORMAL",
    title: clampText(item.title, 200),
    body: clampText(item.body, 500),
    href: item.href.startsWith("/") ? item.href.slice(0, 500) : "/",
    dedupeKey: item.dedupeKey ? item.dedupeKey.slice(0, 200) : null,
    metadata: item.metadata,
  }));
  await writer.userNotification.createMany({
    data: rows,
    skipDuplicates: true,
  });
}

function addDaysToIsoDate(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function summarizeDayWeather(forecast: PointForecast | undefined, targetDate: string, placeName: string): string {
  if (!forecast || forecast.status !== "AVAILABLE") {
    return "Kiểm tra lại lịch trình, giấy tờ và thời tiết trước giờ xuất phát.";
  }
  const dayHours = forecast.hours.filter((h) => h.time.startsWith(`${targetDate}T`));
  if (!dayHours.length) {
    return "Kiểm tra lại lịch trình, giấy tờ và thời tiết trước giờ xuất phát.";
  }
  const temps = dayHours.map((h) => h.temperatureC).filter((v): v is number => typeof v === "number");
  const rainProbs = dayHours.map((h) => h.precipitationProbability).filter((v): v is number => typeof v === "number");
  const minT = temps.length ? Math.round(Math.min(...temps)) : null;
  const maxT = temps.length ? Math.round(Math.max(...temps)) : null;
  const maxRain = rainProbs.length ? Math.round(Math.max(...rainProbs)) : null;
  const parts: string[] = [];
  if (minT !== null && maxT !== null) parts.push(`${minT}–${maxT}°C`);
  if (maxRain !== null) parts.push(maxRain >= 50 ? `khả năng mưa ${maxRain}%` : "ít mưa");
  if (!parts.length) return "Kiểm tra lại lịch trình và chuẩn bị đồ trước giờ xuất phát.";
  return `Dự báo tại ${placeName}: ${parts.join(", ")}.`;
}

/**
 * Lazily creates one deduplicated upcoming-departure reminder per trip starting tomorrow
 * (Asia/Ho_Chi_Minh calendar date + 1 day) for trips owned by or joined by `userId`.
 */
export async function ensureUpcomingTripReminders(
  userId: string,
  deps: NotificationDependencies,
): Promise<void> {
  const now = (deps.now ?? (() => new Date()))();
  const todayVn = vietnamDateOf(now);
  const tomorrowVn = addDaysToIsoDate(todayVn, 1);
  const tomorrowDate = new Date(`${tomorrowVn}T00:00:00.000Z`);

  const trips = await deps.database.trip.findMany({
    where: {
      startDate: tomorrowDate,
      manuallyCompletedAt: null,
      OR: [
        { userId },
        {
          companionPublication: {
            canceledAt: null,
            memberships: { some: { userId, state: "ACTIVE" } },
          },
        },
      ],
    },
    select: {
      id: true,
      userId: true,
      durationDays: true,
      companionPublication: { select: { id: true, title: true } },
      days: {
        where: { dayIndex: 1 },
        take: 1,
        select: {
          visits: {
            orderBy: { order: "asc" },
            take: 1,
            select: {
              destination: { select: { name: true, latitude: true, longitude: true } },
              externalPlace: { select: { name: true, latitude: true, longitude: true } },
            },
          },
        },
      },
    },
    take: 5,
  });

  if (!trips.length) return;

  const dedupeKeys = trips.map((t) => `trip-reminder:${t.id}:${tomorrowVn}`);
  const existing = await deps.database.userNotification.findMany({
    where: { userId, dedupeKey: { in: dedupeKeys } },
    select: { dedupeKey: true },
  });
  const existingSet = new Set(existing.map((e) => e.dedupeKey));
  const pending = trips.filter((t) => !existingSet.has(`trip-reminder:${t.id}:${tomorrowVn}`));
  if (!pending.length) return;

  const points: Array<{ tripId: string; name: string; point: Point }> = [];
  for (const trip of pending) {
    const firstVisit = trip.days[0]?.visits[0];
    const dest = firstVisit?.destination;
    const ext = firstVisit?.externalPlace;
    if (dest) {
      points.push({ tripId: trip.id, name: dest.name, point: { latitude: dest.latitude, longitude: dest.longitude } });
    } else if (ext && typeof ext.latitude === "number" && typeof ext.longitude === "number") {
      points.push({ tripId: trip.id, name: ext.name ?? "Hà Giang", point: { latitude: ext.latitude, longitude: ext.longitude } });
    }
  }

  let forecastByTrip = new Map<string, { forecast: PointForecast; name: string }>();
  if (points.length) {
    try {
      const fetchForecasts = deps.getForecasts ?? getForecasts;
      const results = await fetchForecasts(
        points.map((p) => p.point),
        { timeoutMs: 3000, now: deps.now },
      );
      forecastByTrip = new Map(
        points.map((p, idx) => [p.tripId, { forecast: results[idx]!, name: p.name }]),
      );
    } catch {
      // Weather is informational; reminder still succeeds without forecast.
    }
  }

  const notifications: EmitNotificationInput[] = pending.map((trip) => {
    const weather = forecastByTrip.get(trip.id);
    const label = trip.companionPublication?.title
      ?? (weather ? `Chuyến đi ${weather.name}` : `Chuyến đi Hà Giang ${trip.durationDays} ngày`);
    const isOwner = trip.userId === userId;
    const href = isOwner
      ? `/trips/${trip.id}`
      : trip.companionPublication
        ? `/trip-companions/${trip.companionPublication.id}/group`
        : `/trips`;
    return {
      userId,
      type: "TRIP_UPCOMING_REMINDER",
      priority: "NORMAL",
      title: `${label} khởi hành ngày mai`,
      body: summarizeDayWeather(weather?.forecast, tomorrowVn, weather?.name ?? "Hà Giang"),
      href,
      dedupeKey: `trip-reminder:${trip.id}:${tomorrowVn}`,
      metadata: { tripId: trip.id, startDate: tomorrowVn },
    };
  });

  await emitUserNotifications(deps.database, notifications);
}

function encodeCursor(createdAt: Date, id: string): string {
  return `${createdAt.toISOString()}__${id}`;
}

function decodeCursor(raw: string): { createdAt: Date; id: string } {
  const idx = raw.lastIndexOf("__");
  if (idx <= 0) throw new AppError("INVALID_NOTIFICATION_CURSOR", "Mốc phân trang thông báo không hợp lệ.", 400);
  const iso = raw.slice(0, idx);
  const id = raw.slice(idx + 2);
  const parsed = new Date(iso);
  if (!id || Number.isNaN(parsed.getTime())) {
    throw new AppError("INVALID_NOTIFICATION_CURSOR", "Mốc phân trang thông báo không hợp lệ.", 400);
  }
  return { createdAt: parsed, id };
}

export async function listUserNotifications(
  headers: Headers,
  rawQuery: unknown,
  deps: NotificationDependencies,
) {
  const actor = await requireTraveler(headers, deps);
  const parsed = notificationListQuerySchema.safeParse(rawQuery);
  if (!parsed.success) {
    throw new AppError("INVALID_NOTIFICATION_QUERY", "Tham số truy vấn thông báo không hợp lệ.", 400);
  }
  const { cursor, limit } = parsed.data;
  const now = (deps.now ?? (() => new Date()))();

  if (!cursor) {
    try {
      await ensureUpcomingTripReminders(actor.userId, deps);
    } catch {
      // Never block reading existing notifications if reminder scan fails.
    }
  }

  const cutoff = new Date(now.getTime() - NOTIFICATION_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const cursorFilter = cursor ? decodeCursor(cursor) : null;

  const baseWhere: Prisma.UserNotificationWhereInput = {
    userId: actor.userId,
    createdAt: { gte: cutoff },
  };

  const pageWhere: Prisma.UserNotificationWhereInput = cursorFilter
    ? {
        AND: [
          baseWhere,
          {
            OR: [
              { createdAt: { lt: cursorFilter.createdAt } },
              { createdAt: cursorFilter.createdAt, id: { lt: cursorFilter.id } },
            ],
          },
        ],
      }
    : baseWhere;

  const [rows, unreadCount] = await Promise.all([
    deps.database.userNotification.findMany({
      where: pageWhere,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      select: {
        id: true,
        type: true,
        priority: true,
        title: true,
        body: true,
        href: true,
        readAt: true,
        createdAt: true,
      },
    }),
    deps.database.userNotification.count({
      where: { ...baseWhere, readAt: null },
    }),
  ]);

  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  const last = page.at(-1);

  return notificationListResponseSchema.parse({
    items: page.map((row) => ({
      id: row.id,
      type: row.type,
      priority: row.priority,
      title: row.title,
      body: row.body,
      href: row.href,
      readAt: row.readAt ? row.readAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    })),
    unreadCount,
    nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
  });
}

export async function markNotificationRead(
  headers: Headers,
  rawId: string,
  deps: NotificationDependencies,
) {
  const actor = await requireTraveler(headers, deps);
  const idParsed = notificationIdSchema.safeParse(rawId);
  if (!idParsed.success) {
    throw new AppError("INVALID_NOTIFICATION_ID", "Mã thông báo không hợp lệ.", 400);
  }
  const id = idParsed.data;
  const now = (deps.now ?? (() => new Date()))();

  const existing = await deps.database.userNotification.findFirst({
    where: { id, userId: actor.userId },
    select: { id: true, readAt: true },
  });
  if (!existing) {
    throw new AppError("NOTIFICATION_NOT_FOUND", "Không tìm thấy thông báo.", 404);
  }
  const readAt = existing.readAt ?? now;
  if (!existing.readAt) {
    await deps.database.userNotification.updateMany({
      where: { id, userId: actor.userId, readAt: null },
      data: { readAt },
    });
  }
  return notificationMarkReadResponseSchema.parse({ id, readAt: readAt.toISOString() });
}

export async function markAllNotificationsRead(
  headers: Headers,
  deps: NotificationDependencies,
) {
  const actor = await requireTraveler(headers, deps);
  const now = (deps.now ?? (() => new Date()))();
  const cutoff = new Date(now.getTime() - NOTIFICATION_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const result = await deps.database.userNotification.updateMany({
    where: { userId: actor.userId, readAt: null, createdAt: { gte: cutoff } },
    data: { readAt: now },
  });
  return notificationMarkAllReadResponseSchema.parse({ updatedCount: result.count });
}
