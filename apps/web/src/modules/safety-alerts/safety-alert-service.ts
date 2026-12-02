import type { Database, Prisma } from "@KLTN/db";
import { requireActor, type AuthorizationDependencies } from "@/server/authorization/guard";
import { requireTraveler } from "@/server/auth/require-traveler";
import { AppError } from "@/server/http/app-error";
import { executeIdempotentWrite } from "@/server/http/idempotency";
import { isScopedCloudinaryUrl } from "../media/cloudinary-media";
import { emitUserNotifications, type EmitNotificationInput } from "../notifications/notification-service";
import { vietnamDateOf } from "../trip-requirement/trip-requirement-readiness";
import { effectiveTripStatus } from "../trip-read/trip-status";
import { createGooglePlacesSearch, type PlacesSearch } from "../tripsage-chat/tripsage-places";
import { buildGoogleMapsDirectionsUrl, haversineKm, roundDistanceKm } from "./safety-alert-geo";
import {
  nearbyRescueResponseSchema,
  ROAD_SAFETY_ALERT_CATEGORIES,
  ROAD_SAFETY_CATEGORY_LABELS,
  SAFETY_ALERT_COMMUNITY_RESOLVE_THRESHOLD,
  SAFETY_ALERT_DEFAULT_RADIUS_KM,
  SAFETY_ALERT_HOURLY_RATE_LIMIT,
  SAFETY_ALERT_MATCH_UPCOMING_DAYS,
  SAFETY_ALERT_STALE_HOURS,
  safetyAlertCreateSchema,
  safetyAlertHideSchema,
  safetyAlertIdSchema,
  safetyAlertItemSchema,
  safetyAlertListQuerySchema,
  safetyAlertListResponseSchema,
  safetyAlertRescueStatusSchema,
  safetyAlertVoteSchema,
  tripMatchedSafetyAlertsResponseSchema,
  type RoadSafetyAlertCategoryValue,
  type TripSafetyAlertCardSummary,
} from "./safety-alert-contract";

export interface SafetyAlertDependencies {
  database: Database;
  resolveSession: AuthorizationDependencies["resolveSession"];
  now?: () => Date;
  placesSearch?: PlacesSearch;
  hourlyRateLimit?: number;
}

const alertSelect = {
  id: true,
  authorId: true,
  category: true,
  customTitle: true,
  severity: true,
  status: true,
  description: true,
  latitude: true,
  longitude: true,
  destinationId: true,
  radiusKm: true,
  imageUrl: true,
  confirmCount: true,
  resolveVoteCount: true,
  lastConfirmedAt: true,
  resolvedAt: true,
  resolvedBy: { select: { id: true, name: true } },
  resolvedImageUrl: true,
  rescueContactedAt: true,
  rescueContactedByUserId: true,
  rescueContactedBy: { select: { id: true, name: true } },
  rescueNote: true,
  createdAt: true,
  author: { select: { id: true, name: true } },
  destination: { select: { id: true, name: true, area: true } },
} satisfies Prisma.RoadSafetyAlertSelect;

type AlertRow = Prisma.RoadSafetyAlertGetPayload<{ select: typeof alertSelect }>;

async function resolveOptionalViewer(headers: Headers, deps: SafetyAlertDependencies): Promise<{ id: string; role: "TRAVELER" | "ADMIN" } | null> {
  try {
    const actor = await requireActor(headers, deps, "account:self");
    return { id: actor.id, role: actor.role };
  } catch {
    return null;
  }
}

function projectAlert(
  row: AlertRow,
  viewer: { id: string; role: "TRAVELER" | "ADMIN" } | null,
  viewerVotes: Set<string>,
  now: Date,
) {
  const isStale =
    row.status === "ACTIVE" &&
    now.getTime() - row.lastConfirmedAt.getTime() >= SAFETY_ALERT_STALE_HOURS * 3_600_000;
  return safetyAlertItemSchema.parse({
    id: row.id,
    category: row.category,
    categoryLabel: ROAD_SAFETY_CATEGORY_LABELS[row.category],
    customTitle: row.customTitle ?? null,
    severity: row.severity,
    status: row.status,
    description: row.description,
    latitude: row.latitude,
    longitude: row.longitude,
    radiusKm: row.radiusKm,
    destination: row.destination
      ? { id: row.destination.id, name: row.destination.name, area: row.destination.area }
      : null,
    imageUrl: row.imageUrl ?? null,
    reporterLabel: row.author?.name?.trim() || "Cộng đồng",
    confirmCount: row.confirmCount,
    resolveVoteCount: row.resolveVoteCount,
    resolveThreshold: SAFETY_ALERT_COMMUNITY_RESOLVE_THRESHOLD,
    lastConfirmedAt: row.lastConfirmedAt.toISOString(),
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    resolvedByLabel: row.resolvedAt ? (row.resolvedBy?.name?.trim() || "Cộng đồng") : null,
    resolvedImageUrl: row.resolvedImageUrl ?? null,
    rescueContactedAt: row.rescueContactedAt ? row.rescueContactedAt.toISOString() : null,
    rescueContactedByLabel: row.rescueContactedAt ? (row.rescueContactedBy?.name?.trim() || "Cộng đồng") : null,
    rescueNote: row.rescueNote ?? null,
    createdAt: row.createdAt.toISOString(),
    viewerVotedStillActive: viewerVotes.has(`${row.id}:STILL_ACTIVE`),
    viewerVotedResolved: viewerVotes.has(`${row.id}:RESOLVED`),
    isAuthor: viewer ? viewer.id === row.authorId : false,
    isStale,
    canInstantResolve: Boolean(viewer && (viewer.id === row.authorId || viewer.role === "ADMIN")),
    canToggleRescueContacted: Boolean(
      viewer &&
      row.status === "ACTIVE" &&
      (
        (!row.rescueContactedAt && !viewerVotes.has(`${row.id}:RESOLVED`)) ||
        row.rescueContactedByUserId === viewer.id ||
        row.authorId === viewer.id ||
        viewer.role === "ADMIN"
      ),
    ),
    canAdminHide: viewer?.role === "ADMIN",
  });
}

function emptyCategoryCounts(): Record<RoadSafetyAlertCategoryValue, number> {
  return Object.fromEntries(ROAD_SAFETY_ALERT_CATEGORIES.map((c) => [c, 0])) as Record<RoadSafetyAlertCategoryValue, number>;
}

export async function listSafetyAlerts(
  headers: Headers,
  rawQuery: unknown,
  deps: SafetyAlertDependencies,
) {
  const parsed = safetyAlertListQuerySchema.safeParse(rawQuery);
  if (!parsed.success) {
    throw new AppError("INVALID_SAFETY_ALERT_QUERY", "Tham số lọc cảnh báo không hợp lệ.", 400);
  }
  const { category, status, limit } = parsed.data;
  const viewer = await resolveOptionalViewer(headers, deps);

  const [rows, groupedActive, totalResolved] = await Promise.all([
    deps.database.roadSafetyAlert.findMany({
      where: { status, ...(category ? { category } : {}) },
      orderBy: [{ severity: "desc" }, { lastConfirmedAt: "desc" }, { createdAt: "desc" }],
      take: limit,
      select: alertSelect,
    }),
    deps.database.roadSafetyAlert.groupBy({
      by: ["category"],
      where: { status: "ACTIVE" },
      _count: { _all: true },
    }),
    deps.database.roadSafetyAlert.count({
      where: { status: "RESOLVED" },
    }),
  ]);

  const categoryCounts = emptyCategoryCounts();
  let totalActive = 0;
  for (const entry of groupedActive) {
    categoryCounts[entry.category] = entry._count._all;
    totalActive += entry._count._all;
  }

  const viewerVotes = new Set<string>();
  if (viewer && rows.length > 0) {
    const votes = await deps.database.roadSafetyAlertVote.findMany({
      where: { userId: viewer.id, alertId: { in: rows.map((r) => r.id) } },
      select: { alertId: true, kind: true },
    });
    for (const v of votes) viewerVotes.add(`${v.alertId}:${v.kind}`);
  }

  const now = (deps.now ?? (() => new Date()))();
  const projected = rows.map((row) => projectAlert(row, viewer, viewerVotes, now));
  if (status === "ACTIVE") {
    // Keep fresh alerts ahead of stale (> 24h unconfirmed) alerts while preserving severity/recency order.
    projected.sort((a, b) => Number(a.isStale) - Number(b.isStale));
  }

  return safetyAlertListResponseSchema.parse({
    items: projected,
    categoryCounts,
    totalActive,
    totalResolved,
  });
}

function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Matches an active road alert against upcoming (<= 7 days) and ongoing trips,
 * returning deduplicated notification payloads for trip owners and active companion members.
 */
async function matchAndNotifyAffectedTrips(
  tx: Prisma.TransactionClient,
  alert: AlertRow,
  now: Date,
): Promise<void> {
  const todayVn = vietnamDateOf(now);
  const maxStartIso = addDaysIso(todayVn, SAFETY_ALERT_MATCH_UPCOMING_DAYS);
  const minStartIso = addDaysIso(todayVn, -21);

  const trips = await tx.trip.findMany({
    where: {
      manuallyCompletedAt: null,
      startDate: {
        gte: new Date(`${minStartIso}T00:00:00.000Z`),
        lte: new Date(`${maxStartIso}T00:00:00.000Z`),
      },
    },
    select: {
      id: true,
      userId: true,
      startDate: true,
      durationDays: true,
      manuallyCompletedAt: true,
      companionPublication: {
        select: {
          id: true,
          canceledAt: true,
          memberships: { where: { state: "ACTIVE" }, select: { userId: true } },
        },
      },
      days: {
        select: {
          visits: {
            select: {
              destinationId: true,
              destination: { select: { name: true, latitude: true, longitude: true } },
              externalPlace: { select: { name: true, latitude: true, longitude: true } },
            },
          },
        },
      },
    },
    take: 250,
  });

  const notifications: EmitNotificationInput[] = [];
  const notifiedUserIds = new Set<string>([alert.authorId]);
  const alertTitle = alert.customTitle?.trim() || ROAD_SAFETY_CATEGORY_LABELS[alert.category];

  for (const trip of trips) {
    const startIso = trip.startDate.toISOString().slice(0, 10);
    const { status } = effectiveTripStatus(startIso, trip.durationDays, todayVn, trip.manuallyCompletedAt);
    if (status === "COMPLETED") continue;

    let nearestKm: number | null = null;
    let matchedName: string | null = null;

    for (const day of trip.days) {
      for (const visit of day.visits) {
        if (alert.destinationId && visit.destinationId === alert.destinationId) {
          nearestKm = 0;
          matchedName = visit.destination?.name ?? alert.destination?.name ?? "điểm dừng trong lịch";
          break;
        }
        const point = visit.destination
          ? { name: visit.destination.name, latitude: visit.destination.latitude, longitude: visit.destination.longitude }
          : visit.externalPlace && typeof visit.externalPlace.latitude === "number" && typeof visit.externalPlace.longitude === "number"
            ? { name: visit.externalPlace.name ?? "điểm dừng", latitude: visit.externalPlace.latitude, longitude: visit.externalPlace.longitude }
            : null;
        if (!point) continue;
        const km = haversineKm({ latitude: alert.latitude, longitude: alert.longitude }, point);
        if (km <= alert.radiusKm && (nearestKm === null || km < nearestKm)) {
          nearestKm = km;
          matchedName = point.name;
        }
      }
      if (nearestKm === 0) break;
    }

    if (matchedName === null) continue;

    const distanceText = nearestKm === 0 || nearestKm === null
      ? `ngay tại ${matchedName}`
      : `cách ${matchedName} ${roundDistanceKm(nearestKm).toLocaleString("vi-VN")} km`;
    const body = alert.description.trim()
      ? `${alertTitle} ${distanceText}. ${alert.description.trim()}`
      : `${alertTitle} ${distanceText}.`;

    if (!notifiedUserIds.has(trip.userId)) {
      notifiedUserIds.add(trip.userId);
      notifications.push({
        userId: trip.userId,
        type: "SAFETY_ALERT_MATCHED",
        priority: alert.severity === "HIGH" ? "HIGH" : "NORMAL",
        title: "Cảnh báo đường đèo gần chuyến đi của bạn",
        body,
        href: `/trips/${trip.id}`,
        dedupeKey: `safety-match:${alert.id}:${trip.id}:${trip.userId}`,
        metadata: { alertId: alert.id, tripId: trip.id },
      });
    }

    if (trip.companionPublication && !trip.companionPublication.canceledAt) {
      const pubId = trip.companionPublication.id;
      for (const member of trip.companionPublication.memberships) {
        if (notifiedUserIds.has(member.userId)) continue;
        notifiedUserIds.add(member.userId);
        notifications.push({
          userId: member.userId,
          type: "SAFETY_ALERT_MATCHED",
          priority: alert.severity === "HIGH" ? "HIGH" : "NORMAL",
          title: "Cảnh báo đường đèo gần chuyến đồng hành",
          body,
          href: `/trip-companions/${pubId}/group`,
          dedupeKey: `safety-match:${alert.id}:${trip.id}:${member.userId}`,
          metadata: { alertId: alert.id, tripId: trip.id, publicationId: pubId },
        });
      }
    }
  }

  // Also notify active opt-in group live-location sharers physically within radiusKm (fresh <= 30 min).
  const freshCutoff = new Date(now.getTime() - 30 * 60_000);
  const liveLocations = await tx.tripCompanionMemberLocation?.findMany?.({
    where: {
      expiresAt: { gt: now },
      updatedAt: { gte: freshCutoff },
      publication: { canceledAt: null },
    },
    select: {
      userId: true,
      publicationId: true,
      latitude: true,
      longitude: true,
    },
    take: 250,
  });

  if (liveLocations && liveLocations.length > 0) {
    for (const loc of liveLocations) {
      if (notifiedUserIds.has(loc.userId)) continue;
      const km = haversineKm(
        { latitude: alert.latitude, longitude: alert.longitude },
        { latitude: loc.latitude, longitude: loc.longitude },
      );
      if (km > alert.radiusKm) continue;
      notifiedUserIds.add(loc.userId);
      const distLabel = roundDistanceKm(km).toLocaleString("vi-VN");
      const liveBody = alert.description.trim()
        ? `${alertTitle} cách vị trí hiện tại của bạn ${distLabel} km. ${alert.description.trim()}`
        : `${alertTitle} cách vị trí hiện tại của bạn ${distLabel} km.`;
      notifications.push({
        userId: loc.userId,
        type: "SAFETY_ALERT_MATCHED",
        priority: alert.severity === "HIGH" ? "HIGH" : "NORMAL",
        title: "Cảnh báo đường đèo gần vị trí hiện tại của bạn",
        body: liveBody,
        href: "/safety-alerts",
        dedupeKey: `safety-match-live:${alert.id}:${loc.userId}`,
        metadata: { alertId: alert.id, publicationId: loc.publicationId, distanceKm: roundDistanceKm(km) },
      });
    }
  }

  await emitUserNotifications(tx, notifications);
}

export async function createSafetyAlert(
  headers: Headers,
  rawInput: unknown,
  idempotencyKey: string,
  deps: SafetyAlertDependencies,
) {
  const actor = await requireTraveler(headers, deps);
  const parsed = safetyAlertCreateSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError(
      "INVALID_SAFETY_ALERT_INPUT",
      parsed.error.issues[0]?.message ?? "Dữ liệu cảnh báo không hợp lệ.",
      400,
    );
  }
  const input = parsed.data;
  if (!isScopedCloudinaryUrl(input.imageUrl, "KLTN/safety-alerts")) {
    throw new AppError("INVALID_SAFETY_ALERT_IMAGE", "Ảnh hiện trường phải được tải qua hệ thống.", 400);
  }

  const now = (deps.now ?? (() => new Date()))();

  return executeIdempotentWrite({
    database: deps.database,
    actorId: actor.userId,
    operation: "safety-alerts:create",
    key: idempotencyKey,
    input,
    execute: async (tx) => {
      const hourlyLimit = deps.hourlyRateLimit ?? SAFETY_ALERT_HOURLY_RATE_LIMIT;
      if (hourlyLimit > 0 && (actor.role ?? "TRAVELER") !== "ADMIN") {
        const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
        const recentCount = await tx.roadSafetyAlert.count({
          where: { authorId: actor.userId, createdAt: { gte: oneHourAgo } },
        });
        if (recentCount >= hourlyLimit) {
          throw new AppError(
            "SAFETY_ALERT_RATE_LIMITED",
            `Bạn đã gửi tối đa ${hourlyLimit} cảnh báo trong 1 giờ qua. Vui lòng thử lại sau.`,
            429,
          );
        }
      }

      let validDestinationId: string | null = null;
      if (input.destinationId) {
        const dest = await tx.destination.findFirst({
          where: { id: input.destinationId, visibility: "VISIBLE", deletedAt: null },
          select: { id: true },
        });
        if (!dest) throw new AppError("DESTINATION_NOT_FOUND", "Điểm đến liên kết không tồn tại.", 404);
        validDestinationId = dest.id;
      }

      // ADR-67: Never merge GPS coordinates; every report stays an independent pin with its exact coordinates.
      const created = await tx.roadSafetyAlert.create({
        data: {
          authorId: actor.userId,
          category: input.category,
          customTitle: input.category === "OTHER" ? input.customTitle!.trim() : null,
          severity: input.severity,
          description: input.description,
          latitude: input.latitude,
          longitude: input.longitude,
          destinationId: validDestinationId,
          radiusKm: input.radiusKm ?? SAFETY_ALERT_DEFAULT_RADIUS_KM,
          imageUrl: input.imageUrl ?? null,
          lastConfirmedAt: now,
        },
        select: alertSelect,
      });

      // If reported from inside an active companion group, also post an immediate SYSTEM notice to group chat.
      if (input.publicationId) {
        const pub = await tx.tripCompanionPublication.findUnique({
          where: { id: input.publicationId },
          select: {
            id: true,
            canceledAt: true,
            trip: { select: { userId: true } },
            memberships: { where: { userId: actor.userId, state: "ACTIVE" }, select: { userId: true } },
          },
        });
        const isGroupParticipant = pub && !pub.canceledAt && (pub.trip.userId === actor.userId || pub.memberships.length > 0);
        if (isGroupParticipant) {
          await tx.$queryRaw`SELECT "id" FROM "trip_companion_publication" WHERE "id" = ${pub.id} FOR UPDATE`;
          const seqUpdated = await tx.tripCompanionPublication.update({
            where: { id: pub.id },
            data: { messageSequence: { increment: 1 } },
            select: { messageSequence: true },
          });
          const label = created.customTitle || ROAD_SAFETY_CATEGORY_LABELS[created.category];
          await tx.tripCompanionMessage.create({
            data: {
              publicationId: pub.id,
              sequence: seqUpdated.messageSequence,
              kind: "SYSTEM",
              authorId: null,
              text: created.description.trim()
                ? `${created.author.name} vừa báo tình trạng đường (${label}): ${created.description.trim()}`
                : `${created.author.name} vừa báo tình trạng đường (${label}) tại tọa độ ${created.latitude.toFixed(4)}, ${created.longitude.toFixed(4)}.`,
              notice: {
                type: "ROAD_ALERT_REPORTED",
                alertId: created.id,
                category: created.category,
                severity: created.severity,
                latitude: created.latitude,
                longitude: created.longitude,
              },
            },
          });
        }
      }

      await matchAndNotifyAffectedTrips(tx, created, now);

      const viewerRole = actor.role ?? "TRAVELER";
      return projectAlert(created, { id: actor.userId, role: viewerRole }, new Set(), now);
    },
  });
}

export async function voteSafetyAlert(
  headers: Headers,
  rawAlertId: string,
  rawInput: unknown,
  idempotencyKey: string,
  deps: SafetyAlertDependencies,
) {
  const actor = await requireTraveler(headers, deps);
  const idParsed = safetyAlertIdSchema.safeParse(rawAlertId);
  if (!idParsed.success) throw new AppError("INVALID_SAFETY_ALERT_ID", "Mã cảnh báo không hợp lệ.", 400);
  const alertId = idParsed.data;

  const parsed = safetyAlertVoteSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError(
      "INVALID_SAFETY_ALERT_VOTE",
      parsed.error.issues[0]?.message ?? "Loại xác nhận không hợp lệ.",
      400,
    );
  }
  const { kind, resolvedImageUrl } = parsed.data;
  if (kind === "RESOLVED" && (!resolvedImageUrl || !isScopedCloudinaryUrl(resolvedImageUrl, "KLTN/safety-alerts"))) {
    throw new AppError("INVALID_SAFETY_ALERT_IMAGE", "Ảnh xác nhận đường đã thông phải được tải qua hệ thống.", 400);
  }
  const now = (deps.now ?? (() => new Date()))();

  return executeIdempotentWrite({
    database: deps.database,
    actorId: actor.userId,
    operation: "safety-alerts:vote",
    key: idempotencyKey,
    input: { alertId, kind, resolvedImageUrl: resolvedImageUrl ?? null },
    execute: async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "road_safety_alert" WHERE "id" = ${alertId} FOR UPDATE`;
      const existing = await tx.roadSafetyAlert.findUnique({ where: { id: alertId }, select: alertSelect });
      if (!existing || existing.status === "HIDDEN_BY_ADMIN") {
        throw new AppError("SAFETY_ALERT_NOT_FOUND", "Không tìm thấy cảnh báo.", 404);
      }

      if (kind === "REOPEN") {
        if (existing.status !== "RESOLVED") {
          throw new AppError("SAFETY_ALERT_NOT_RESOLVED", "Cảnh báo này đang ở trạng thái Đang cảnh báo.", 409);
        }
        await tx.roadSafetyAlertVote.deleteMany({ where: { alertId, kind: "RESOLVED" } });
        const reopened = await tx.roadSafetyAlert.update({
          where: { id: alertId },
          data: {
            status: "ACTIVE",
            resolvedAt: null,
            resolvedByUserId: null,
            resolvedImageUrl: null,
            resolveVoteCount: 0,
            lastConfirmedAt: now,
          },
          select: alertSelect,
        });
        const viewerVotesList = await tx.roadSafetyAlertVote.findMany({
          where: { alertId, userId: actor.userId },
          select: { alertId: true, kind: true },
        });
        const viewerVotes = new Set(viewerVotesList.map((v) => `${v.alertId}:${v.kind}`));
        return projectAlert(reopened, { id: actor.userId, role: actor.role ?? "TRAVELER" }, viewerVotes, now);
      }

      if (existing.status === "RESOLVED") {
        throw new AppError("SAFETY_ALERT_ALREADY_RESOLVED", "Cảnh báo này đã được đánh dấu giải quyết.", 409);
      }

      const existingVote = await tx.roadSafetyAlertVote.findUnique({
        where: { alertId_userId_kind: { alertId, userId: actor.userId, kind } },
      });

      let updated = existing;
      if (!existingVote) {
        if (kind === "STILL_ACTIVE") {
          const alreadyResolvedByUser = await tx.roadSafetyAlertVote.findUnique({
            where: { alertId_userId_kind: { alertId, userId: actor.userId, kind: "RESOLVED" } },
          });
          if (alreadyResolvedByUser) {
            throw new AppError(
              "ALREADY_VOTED_RESOLVED",
              "Bạn đã báo đường thông cho cảnh báo này nên không thể xác nhận vẫn còn sự cố.",
              409,
            );
          }
          await tx.roadSafetyAlertVote.create({ data: { alertId, userId: actor.userId, kind } });
          updated = await tx.roadSafetyAlert.update({
            where: { id: alertId },
            data: { confirmCount: { increment: 1 }, lastConfirmedAt: now },
            select: alertSelect,
          });
        } else {
          await tx.roadSafetyAlertVote.create({ data: { alertId, userId: actor.userId, kind } });
          // Owner decision: any signed-in traveler passing by can mark road cleared immediately (with accountability & reopen support).
          const nextResolveCount = existing.resolveVoteCount + 1;
          const shouldResolve = nextResolveCount >= SAFETY_ALERT_COMMUNITY_RESOLVE_THRESHOLD;
          updated = await tx.roadSafetyAlert.update({
            where: { id: alertId },
            data: {
              resolveVoteCount: nextResolveCount,
              ...(shouldResolve
                ? { status: "RESOLVED", resolvedAt: now, resolvedByUserId: actor.userId, resolvedImageUrl: resolvedImageUrl ?? null }
                : {}),
            },
            select: alertSelect,
          });
        }
      }

      const viewerVotesList = await tx.roadSafetyAlertVote.findMany({
        where: { alertId, userId: actor.userId },
        select: { alertId: true, kind: true },
      });
      const viewerVotes = new Set(viewerVotesList.map((v) => `${v.alertId}:${v.kind}`));
      return projectAlert(updated, { id: actor.userId, role: actor.role ?? "TRAVELER" }, viewerVotes, now);
    },
  });
}

export async function hideSafetyAlertByAdmin(
  headers: Headers,
  rawAlertId: string,
  rawInput: unknown,
  idempotencyKey: string,
  deps: SafetyAlertDependencies,
) {
  const admin = await requireActor(headers, deps, "admin");
  const idParsed = safetyAlertIdSchema.safeParse(rawAlertId);
  if (!idParsed.success) throw new AppError("INVALID_SAFETY_ALERT_ID", "Mã cảnh báo không hợp lệ.", 400);
  const alertId = idParsed.data;

  const parsed = safetyAlertHideSchema.safeParse(rawInput);
  if (!parsed.success) throw new AppError("INVALID_HIDE_REASON", "Cần nhập lý do ẩn cảnh báo (3–300 ký tự).", 400);
  const { reason } = parsed.data;

  return executeIdempotentWrite({
    database: deps.database,
    actorId: admin.id,
    operation: "safety-alerts:admin-hide",
    key: idempotencyKey,
    input: { alertId, reason },
    execute: async (tx) => {
      const existing = await tx.roadSafetyAlert.findUnique({ where: { id: alertId }, select: { id: true } });
      if (!existing) throw new AppError("SAFETY_ALERT_NOT_FOUND", "Không tìm thấy cảnh báo.", 404);
      const updated = await tx.roadSafetyAlert.update({
        where: { id: alertId },
        data: { status: "HIDDEN_BY_ADMIN", hiddenReason: reason },
        select: alertSelect,
      });
      return projectAlert(updated, { id: admin.id, role: "ADMIN" }, new Set(), (deps.now ?? (() => new Date()))());
    },
  });
}

export async function updateSafetyAlertRescueStatus(
  headers: Headers,
  rawId: string,
  rawInput: unknown,
  idempotencyKey: string,
  deps: SafetyAlertDependencies,
) {
  const actor = await requireTraveler(headers, deps);
  const id = safetyAlertIdSchema.parse(rawId);
  const parsed = safetyAlertRescueStatusSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError("INVALID_RESCUE_STATUS_INPUT", "Thông tin trạng thái cứu hộ không hợp lệ.", 400);
  }
  const now = (deps.now ?? (() => new Date()))();
  const note = parsed.data.note?.trim() || null;

  return executeIdempotentWrite({
    database: deps.database,
    actorId: actor.userId,
    operation: "safety-alerts:rescue-status",
    key: idempotencyKey,
    input: { id, contacted: parsed.data.contacted, note },
    execute: async (tx) => {
      const existing = await tx.roadSafetyAlert.findUnique({
        where: { id },
        select: {
          id: true,
          authorId: true,
          status: true,
          rescueContactedAt: true,
          rescueContactedByUserId: true,
        },
      });
      if (!existing || existing.status === "HIDDEN_BY_ADMIN") {
        throw new AppError("SAFETY_ALERT_NOT_FOUND", "Không tìm thấy cảnh báo.", 404);
      }
      if (existing.status !== "ACTIVE") {
        throw new AppError("SAFETY_ALERT_ALREADY_RESOLVED", "Cảnh báo này đã được giải quyết.", 409);
      }

      const role = actor.role ?? "TRAVELER";
      const isPrivileged = existing.authorId === actor.userId || role === "ADMIN";

      if (parsed.data.contacted) {
        const alreadyResolvedByUser = await tx.roadSafetyAlertVote.findUnique({
          where: { alertId_userId_kind: { alertId: id, userId: actor.userId, kind: "RESOLVED" } },
        });
        if (alreadyResolvedByUser) {
          throw new AppError(
            "ALREADY_VOTED_RESOLVED",
            "Bạn đã báo đường thông cho cảnh báo này nên không thể đánh dấu gọi cứu hộ.",
            409,
          );
        }
        if (existing.rescueContactedAt && existing.rescueContactedByUserId !== actor.userId && !isPrivileged) {
          throw new AppError("RESCUE_ALREADY_CONTACTED", "Cảnh báo này đã có người đánh dấu đã gọi cứu hộ rồi.", 409);
        }
        const updated = await tx.roadSafetyAlert.update({
          where: { id },
          data: {
            rescueContactedAt: now,
            rescueContactedByUserId: actor.userId,
            rescueNote: note,
          },
          select: alertSelect,
        });
        const myVotes = await tx.roadSafetyAlertVote.findMany({
          where: { alertId: id, userId: actor.userId },
          select: { alertId: true, kind: true },
        });
        return projectAlert(
          updated,
          { id: actor.userId, role },
          new Set(myVotes.map((v) => `${v.alertId}:${v.kind}`)),
          now,
        );
      }

      if (existing.rescueContactedAt && existing.rescueContactedByUserId !== actor.userId && !isPrivileged) {
        throw new AppError("FORBIDDEN", "Chỉ người đánh dấu, người đăng cảnh báo hoặc Quản trị viên mới gỡ được trạng thái này.", 403);
      }
      const updated = await tx.roadSafetyAlert.update({
        where: { id },
        data: {
          rescueContactedAt: null,
          rescueContactedByUserId: null,
          rescueNote: null,
        },
        select: alertSelect,
      });
      const myVotes = await tx.roadSafetyAlertVote.findMany({
        where: { alertId: id, userId: actor.userId },
        select: { alertId: true, kind: true },
      });
      return projectAlert(
        updated,
        { id: actor.userId, role },
        new Set(myVotes.map((v) => `${v.alertId}:${v.kind}`)),
        now,
      );
    },
  });
}

export async function listSafetyAlertsForTrip(
  headers: Headers,
  rawTripId: string,
  deps: SafetyAlertDependencies,
) {
  const actor = await requireTraveler(headers, deps);
  const tripId = safetyAlertIdSchema.parse(rawTripId);
  const now = (deps.now ?? (() => new Date()))();
  const todayVn = vietnamDateOf(now);

  const trip = await deps.database.trip.findUnique({
    where: { id: tripId },
    select: {
      id: true,
      userId: true,
      startDate: true,
      durationDays: true,
      manuallyCompletedAt: true,
      companionPublication: {
        select: {
          memberships: { where: { userId: actor.userId, state: "ACTIVE" }, select: { userId: true } },
        },
      },
      days: {
        select: {
          visits: {
            select: {
              destinationId: true,
              destination: { select: { name: true, latitude: true, longitude: true } },
              externalPlace: { select: { name: true, latitude: true, longitude: true } },
            },
          },
        },
      },
    },
  });

  const canAccess = trip && (trip.userId === actor.userId || (trip.companionPublication?.memberships.length ?? 0) > 0);
  if (!canAccess) {
    throw new AppError("TRIP_NOT_FOUND", "Không tìm thấy chuyến đi.", 404);
  }

  const startIso = trip.startDate.toISOString().slice(0, 10);
  const { status } = effectiveTripStatus(startIso, trip.durationDays, todayVn, trip.manuallyCompletedAt);
  const maxStartIso = addDaysIso(todayVn, SAFETY_ALERT_MATCH_UPCOMING_DAYS);

  if (status === "COMPLETED" || startIso > maxStartIso) {
    return tripMatchedSafetyAlertsResponseSchema.parse({ tripId, matches: [] });
  }

  const activeAlerts = await deps.database.roadSafetyAlert.findMany({
    where: { status: "ACTIVE" },
    orderBy: [{ severity: "desc" }, { lastConfirmedAt: "desc" }],
    take: 100,
    select: alertSelect,
  });

  if (!activeAlerts.length) {
    return tripMatchedSafetyAlertsResponseSchema.parse({ tripId, matches: [] });
  }

  const votes = await deps.database.roadSafetyAlertVote.findMany({
    where: { userId: actor.userId, alertId: { in: activeAlerts.map((a) => a.id) } },
    select: { alertId: true, kind: true },
  });
  const viewerVotes = new Set(votes.map((v) => `${v.alertId}:${v.kind}`));

  const stops = trip.days.flatMap((d) =>
    d.visits.map((v) => ({
      destinationId: v.destinationId,
      name: v.destination?.name ?? v.externalPlace?.name ?? "Điểm dừng",
      latitude: v.destination?.latitude ?? v.externalPlace?.latitude ?? null,
      longitude: v.destination?.longitude ?? v.externalPlace?.longitude ?? null,
    })),
  );

  const matches = [];
  for (const alert of activeAlerts) {
    const matchedStopNames: string[] = [];
    let nearestDistanceKm: number | null = null;

    for (const stop of stops) {
      if (alert.destinationId && stop.destinationId === alert.destinationId) {
        if (!matchedStopNames.includes(stop.name)) matchedStopNames.push(stop.name);
        nearestDistanceKm = 0;
        continue;
      }
      if (typeof stop.latitude === "number" && typeof stop.longitude === "number") {
        const km = haversineKm({ latitude: alert.latitude, longitude: alert.longitude }, { latitude: stop.latitude, longitude: stop.longitude });
        if (km <= alert.radiusKm) {
          if (!matchedStopNames.includes(stop.name)) matchedStopNames.push(stop.name);
          if (nearestDistanceKm === null || km < nearestDistanceKm) {
            nearestDistanceKm = roundDistanceKm(km);
          }
        }
      }
    }

    if (matchedStopNames.length > 0) {
      matches.push({
        alert: projectAlert(alert, { id: actor.userId, role: actor.role ?? "TRAVELER" }, viewerVotes, now),
        matchedStopNames,
        nearestDistanceKm,
      });
    }
  }

  return tripMatchedSafetyAlertsResponseSchema.parse({ tripId, matches });
}

/**
 * Lightweight batch summary of active road safety alerts near each upcoming/ongoing trip
 * for overview cards on `/trips` (zero N+1 queries).
 */
export async function summarizeSafetyAlertsForTrips(
  tripIds: readonly string[],
  database: Database,
  now: Date = new Date(),
): Promise<Record<string, TripSafetyAlertCardSummary>> {
  const uniqueIds = [...new Set(tripIds.filter(Boolean))];
  if (uniqueIds.length === 0) return {};

  const activeAlerts = await database.roadSafetyAlert.findMany({
    where: { status: "ACTIVE" },
    orderBy: [{ severity: "desc" }, { lastConfirmedAt: "desc" }],
    take: 100,
    select: {
      id: true,
      category: true,
      customTitle: true,
      severity: true,
      latitude: true,
      longitude: true,
      radiusKm: true,
      destinationId: true,
    },
  });
  if (activeAlerts.length === 0) return {};

  const todayVn = vietnamDateOf(now);
  const maxStartIso = addDaysIso(todayVn, SAFETY_ALERT_MATCH_UPCOMING_DAYS);

  const trips = await database.trip.findMany({
    where: { id: { in: uniqueIds } },
    select: {
      id: true,
      startDate: true,
      durationDays: true,
      manuallyCompletedAt: true,
      days: {
        select: {
          visits: {
            select: {
              destinationId: true,
              destination: { select: { name: true, latitude: true, longitude: true } },
              externalPlace: { select: { name: true, latitude: true, longitude: true } },
            },
          },
        },
      },
    },
  });

  const result: Record<string, TripSafetyAlertCardSummary> = {};

  for (const trip of trips) {
    const startIso = trip.startDate.toISOString().slice(0, 10);
    const { status } = effectiveTripStatus(startIso, trip.durationDays, todayVn, trip.manuallyCompletedAt);
    if (status === "COMPLETED" || startIso > maxStartIso) continue;

    const stops = trip.days.flatMap((d) =>
      d.visits.map((v) => ({
        destinationId: v.destinationId,
        name: v.destination?.name ?? v.externalPlace?.name ?? "Điểm dừng",
        latitude: v.destination?.latitude ?? v.externalPlace?.latitude ?? null,
        longitude: v.destination?.longitude ?? v.externalPlace?.longitude ?? null,
      })),
    );
    if (stops.length === 0) continue;

    let count = 0;
    let hasHigh = false;
    let topTitle: string | null = null;
    let nearestStopName: string | null = null;
    let nearestDistanceKm: number | null = null;

    for (const alert of activeAlerts) {
      let alertNearestKm: number | null = null;
      let alertStopName: string | null = null;

      for (const stop of stops) {
        if (alert.destinationId && stop.destinationId === alert.destinationId) {
          alertNearestKm = 0;
          alertStopName = stop.name;
          break;
        }
        if (typeof stop.latitude === "number" && typeof stop.longitude === "number") {
          const km = haversineKm(
            { latitude: alert.latitude, longitude: alert.longitude },
            { latitude: stop.latitude, longitude: stop.longitude },
          );
          if (km <= alert.radiusKm && (alertNearestKm === null || km < alertNearestKm)) {
            alertNearestKm = roundDistanceKm(km);
            alertStopName = stop.name;
          }
        }
      }

      if (alertStopName !== null) {
        count += 1;
        if (alert.severity === "HIGH") hasHigh = true;
        if (topTitle === null) {
          topTitle = alert.customTitle?.trim() || ROAD_SAFETY_CATEGORY_LABELS[alert.category];
          nearestStopName = alertStopName;
          nearestDistanceKm = alertNearestKm;
        }
      }
    }

    if (count > 0 && topTitle) {
      result[trip.id] = { count, hasHigh, topTitle, nearestStopName, nearestDistanceKm };
    }
  }

  return result;
}

const RESCUE_QUERIES: ReadonlyArray<{ kind: "REPAIR" | "MEDICAL" | "FUEL"; kindLabel: string; query: string }> = [
  { kind: "REPAIR", kindLabel: "Sửa xe / cứu hộ", query: "sửa xe máy ô tô" },
  { kind: "MEDICAL", kindLabel: "Trạm y tế / bệnh viện", query: "trạm y tế bệnh viện" },
  { kind: "FUEL", kindLabel: "Cây xăng", query: "cây xăng" },
];

export async function findNearbyRescueServices(
  latitude: number,
  longitude: number,
  deps: Pick<SafetyAlertDependencies, "placesSearch">,
) {
  const search = deps.placesSearch
    ?? createGooglePlacesSearch({ apiKey: () => process.env.GOOGLE_MAPS_API_KEY });

  const results = await Promise.all(
    RESCUE_QUERIES.map(async (q) => {
      const outcome = await search(q.query, undefined, { latitude, longitude, radiusKm: 12 });
      return { q, outcome };
    }),
  );

  const anyAvailable = results.some((r) => r.outcome.status !== "UNAVAILABLE");
  if (!anyAvailable) {
    return nearbyRescueResponseSchema.parse({ latitude, longitude, status: "UNAVAILABLE", items: [] });
  }

  const seen = new Set<string>();
  const items = [];
  for (const { q, outcome } of results) {
    if (outcome.status !== "RESULTS") continue;
    for (const place of outcome.places.slice(0, 2)) {
      if (seen.has(place.placeId)) continue;
      seen.add(place.placeId);
      items.push({
        placeId: place.placeId,
        name: place.name,
        kind: q.kind,
        kindLabel: q.kindLabel,
        latitude: place.latitude,
        longitude: place.longitude,
        distanceKm: roundDistanceKm(haversineKm({ latitude, longitude }, { latitude: place.latitude, longitude: place.longitude })),
        googleMapsUrl: buildGoogleMapsDirectionsUrl(place.latitude, place.longitude),
      });
    }
  }

  items.sort((a, b) => a.distanceKm - b.distanceKm);
  return nearbyRescueResponseSchema.parse({
    latitude,
    longitude,
    status: items.length > 0 ? "RESULTS" : "NO_RESULTS",
    items: items.slice(0, 6),
  });
}

export async function findNearbyRescueForAlert(
  headers: Headers,
  rawAlertId: string,
  deps: SafetyAlertDependencies,
) {
  await requireTraveler(headers, deps);
  const alertId = safetyAlertIdSchema.parse(rawAlertId);
  const alert = await deps.database.roadSafetyAlert.findUnique({
    where: { id: alertId },
    select: { id: true, status: true, latitude: true, longitude: true },
  });
  if (!alert || alert.status === "HIDDEN_BY_ADMIN") {
    throw new AppError("SAFETY_ALERT_NOT_FOUND", "Không tìm thấy cảnh báo.", 404);
  }
  return findNearbyRescueServices(alert.latitude, alert.longitude, deps);
}
