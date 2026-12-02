import type { Database, Prisma } from "@KLTN/db";
import { AppError } from "@/server/http/app-error";
import { executeIdempotentWrite } from "@/server/http/idempotency";
import { publicHttpsUrl } from "../content-profile/content-profile-contract";
import { isScopedCloudinaryUrl } from "../media/cloudinary-media";
import { emitUserNotifications } from "../notifications/notification-service";
import { buildGoogleMapsDirectionsUrl, haversineKm, roundDistanceKm } from "../safety-alerts/safety-alert-geo";
import { findNearbyRescueServices, type SafetyAlertDependencies } from "../safety-alerts/safety-alert-service";
import { vietnamDateOf } from "../trip-requirement/trip-requirement-readiness";
import { effectiveTripStatus } from "../trip-read/trip-status";
import {
  companionBeaconCreateSchema,
  companionBeaconDtoSchema,
  companionLiveStateSchema,
  companionLocationUpsertSchema,
  COMPANION_SOS_CATEGORY_LABELS,
  STRAGGLER_DISTANCE_THRESHOLD_KM,
  STRAGGLER_FRESHNESS_MAX_MINUTES,
  STRAGGLER_NOTIFY_COOLDOWN_MINUTES,
  type CompanionMemberLocationDto,
  type CompanionShareModeValue,
} from "./companion-live-contract";
import { companionId, groupRelationship, lockCompanion, requireGroup } from "./companion-group-service";
import type { CompanionDependencies } from "./companion-service";

const liveTripSelect = {
  userId: true,
  startDate: true,
  durationDays: true,
  manuallyCompletedAt: true,
} satisfies Prisma.TripSelect;

export function computeLocationExpiresAt(
  shareMode: CompanionShareModeValue,
  tripEndDateIso: string,
  now: Date,
): Date {
  if (shareMode === "ONE_HOUR") {
    return new Date(now.getTime() + 60 * 60 * 1000);
  }
  const targetDate = shareMode === "END_OF_DAY" ? vietnamDateOf(now) : tripEndDateIso;
  // 23:59:59 Asia/Ho_Chi_Minh (+07:00)
  const endOfTarget = new Date(`${targetDate}T23:59:59+07:00`);
  // If user opted in late near midnight, keep at least 15 minutes so it does not expire immediately.
  if (endOfTarget.getTime() <= now.getTime()) {
    return new Date(now.getTime() + 15 * 60 * 1000);
  }
  return endOfTarget;
}

export function classifyFreshness(updatedAt: Date, now: Date): { freshness: "ACTIVE" | "AGING" | "STALE"; ageMinutes: number } {
  const diffMs = Math.max(0, now.getTime() - updatedAt.getTime());
  const ageMinutes = Math.floor(diffMs / 60_000);
  if (ageMinutes < 5) return { freshness: "ACTIVE", ageMinutes };
  if (ageMinutes <= 30) return { freshness: "AGING", ageMinutes };
  return { freshness: "STALE", ageMinutes };
}

export function detectStraggler(locations: readonly CompanionMemberLocationDto[]) {
  const fresh = locations.filter((loc) => loc.ageMinutes < STRAGGLER_FRESHNESS_MAX_MINUTES);
  if (fresh.length < 2) return null;

  let maxKm = 0;
  let pair: [CompanionMemberLocationDto, CompanionMemberLocationDto] | null = null;

  for (let i = 0; i < fresh.length; i += 1) {
    for (let j = i + 1; j < fresh.length; j += 1) {
      const a = fresh[i]!;
      const b = fresh[j]!;
      const km = haversineKm({ latitude: a.latitude, longitude: a.longitude }, { latitude: b.latitude, longitude: b.longitude });
      if (km > maxKm) {
        maxKm = km;
        pair = [a, b];
      }
    }
  }

  if (!pair || maxKm <= STRAGGLER_DISTANCE_THRESHOLD_KM) return null;
  return {
    distanceKm: roundDistanceKm(maxKm),
    thresholdKm: STRAGGLER_DISTANCE_THRESHOLD_KM,
    memberA: { userId: pair[0].userId, displayName: pair[0].displayName },
    memberB: { userId: pair[1].userId, displayName: pair[1].displayName },
  };
}

function projectAvatar(image: string | null | undefined): string | null {
  return image && publicHttpsUrl.safeParse(image).success ? image : null;
}

async function resolveTripLiveEligibility(
  db: Pick<Prisma.TransactionClient, "trip" | "tripCompanionMemberLocation" | "tripCompanionBeacon">,
  publicationId: string,
  tripId: string,
  canceledAt: Date | null,
  now: Date,
) {
  const trip = await db.trip.findUniqueOrThrow({ where: { id: tripId }, select: liveTripSelect });
  const startIso = trip.startDate.toISOString().slice(0, 10);
  const { status: tripStatus, endDate } = effectiveTripStatus(startIso, trip.durationDays, vietnamDateOf(now), trip.manuallyCompletedAt);

  const lockReason: "COMPLETED" | "CANCELED" | null = canceledAt
    ? "CANCELED"
    : tripStatus === "COMPLETED"
      ? "COMPLETED"
      : null;

  // Lazy cleanup whenever a trip has elapsed to COMPLETED or is canceled.
  if (lockReason) {
    if (db.tripCompanionMemberLocation?.deleteMany) {
      await db.tripCompanionMemberLocation.deleteMany({ where: { publicationId } });
    }
    if (db.tripCompanionBeacon?.updateMany) {
      await db.tripCompanionBeacon.updateMany({
        where: { publicationId, status: "ACTIVE" },
        data: { status: "RESOLVED", resolvedAt: now },
      });
    }
  }

  return { trip, tripStatus, endDate, lockReason, canShareLive: lockReason === null };
}

export async function getCompanionLiveState(
  headers: Headers,
  rawId: string,
  deps: CompanionDependencies,
) {
  const id = companionId(rawId);
  const now = (deps.now ?? (() => new Date()))();
  const { actor, row } = await requireGroup(headers, id, deps);

  const eligibility = await resolveTripLiveEligibility(deps.database, id, row.tripId, row.canceledAt, now);

  // Purge expired location rows lazily
  if (eligibility.canShareLive && deps.database.tripCompanionMemberLocation?.deleteMany) {
    await deps.database.tripCompanionMemberLocation.deleteMany({
      where: { publicationId: id, expiresAt: { lte: now } },
    });
  }

  const [activeMemberCount, locRows, beaconRows] = await Promise.all([
    deps.database.tripCompanionMembership.count({ where: { publicationId: id, state: "ACTIVE" } }),
    eligibility.canShareLive
      ? deps.database.tripCompanionMemberLocation.findMany({
          where: { publicationId: id, expiresAt: { gt: now } },
          include: { user: { select: { id: true, name: true, image: true } } },
          orderBy: { updatedAt: "desc" },
        })
      : Promise.resolve([]),
    eligibility.canShareLive
      ? deps.database.tripCompanionBeacon.findMany({
          where: { publicationId: id, status: "ACTIVE" },
          include: { createdBy: { select: { id: true, name: true, image: true } } },
          orderBy: { createdAt: "desc" },
        })
      : Promise.resolve([]),
  ]);

  const memberLocations: CompanionMemberLocationDto[] = locRows.map((loc) => {
    const { freshness, ageMinutes } = classifyFreshness(loc.updatedAt, now);
    return {
      userId: loc.userId,
      displayName: loc.user.name,
      avatarUrl: projectAvatar(loc.user.image),
      relationship: loc.userId === row.trip.userId ? "HOST" : "MEMBER",
      latitude: loc.latitude,
      longitude: loc.longitude,
      accuracyMeters: loc.accuracyMeters ?? null,
      source: loc.source,
      shareMode: loc.shareMode,
      freshness,
      ageMinutes,
      expiresAt: loc.expiresAt.toISOString(),
      updatedAt: loc.updatedAt.toISOString(),
    };
  });

  const straggler = detectStraggler(memberLocations);
  const myLocation = memberLocations.find((m) => m.userId === actor.userId) ?? null;

  const projectBeacon = (b: (typeof beaconRows)[number]) =>
    companionBeaconDtoSchema.parse({
      id: b.id,
      kind: b.kind,
      status: b.status,
      sosCategory: b.sosCategory ?? null,
      sosCategoryLabel: b.sosCategory ? COMPANION_SOS_CATEGORY_LABELS[b.sosCategory] : null,
      title: b.title,
      note: b.note ?? null,
      latitude: b.latitude,
      longitude: b.longitude,
      meetAt: b.meetAt ? b.meetAt.toISOString() : null,
      imageUrl: b.imageUrl ?? null,
      createdBy: {
        userId: b.createdBy.id,
        displayName: b.createdBy.name,
        avatarUrl: projectAvatar(b.createdBy.image),
      },
      canResolve: b.createdByUserId === actor.userId || row.trip.userId === actor.userId,
      googleMapsUrl: buildGoogleMapsDirectionsUrl(b.latitude, b.longitude),
      createdAt: b.createdAt.toISOString(),
      resolvedAt: b.resolvedAt ? b.resolvedAt.toISOString() : null,
    });

  const rallyRow = beaconRows.find((b) => b.kind === "RALLY_POINT") ?? null;
  const sosRows = beaconRows.filter((b) => b.kind === "SOS");

  return companionLiveStateSchema.parse({
    publicationId: id,
    tripStatus: eligibility.tripStatus,
    canShareLive: eligibility.canShareLive,
    lockReason: eligibility.lockReason,
    totalActiveParticipants: activeMemberCount + 1,
    myLocation,
    memberLocations,
    straggler,
    activeRallyPoint: rallyRow ? projectBeacon(rallyRow) : null,
    activeSos: sosRows.map(projectBeacon),
  });
}

export async function upsertCompanionLocation(
  headers: Headers,
  rawId: string,
  rawInput: unknown,
  deps: CompanionDependencies,
) {
  const id = companionId(rawId);
  const parsed = companionLocationUpsertSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError("INVALID_LOCATION_INPUT", "Tọa độ hoặc thời hạn chia sẻ vị trí không hợp lệ.", 400);
  }
  const input = parsed.data;
  const now = (deps.now ?? (() => new Date()))();
  const { actor, row } = await requireGroup(headers, id, deps);

  const eligibility = await resolveTripLiveEligibility(deps.database, id, row.tripId, row.canceledAt, now);
  if (!eligibility.canShareLive) {
    throw new AppError(
      "COMPANION_LIVE_LOCKED",
      eligibility.lockReason === "COMPLETED"
        ? "Chuyến đi đã hoàn thành nên chia sẻ vị trí đã đóng. Bạn vẫn có thể trò chuyện với nhóm."
        : "Chuyến đồng hành đã hủy nên không thể chia sẻ vị trí.",
      409,
    );
  }

  const expiresAt = computeLocationExpiresAt(input.shareMode, eligibility.endDate, now);

  // ADR-67: Single-row upsert on (publicationId, userId) overwrites prior coordinate; zero GPS history.
  await deps.database.tripCompanionMemberLocation.upsert({
    where: { publicationId_userId: { publicationId: id, userId: actor.userId } },
    create: {
      publicationId: id,
      userId: actor.userId,
      latitude: input.latitude,
      longitude: input.longitude,
      accuracyMeters: input.accuracyMeters ?? null,
      source: input.source,
      shareMode: input.shareMode,
      expiresAt,
      updatedAt: now,
    },
    update: {
      latitude: input.latitude,
      longitude: input.longitude,
      accuracyMeters: input.accuracyMeters ?? null,
      source: input.source,
      shareMode: input.shareMode,
      expiresAt,
      updatedAt: now,
    },
  });

  const liveState = await getCompanionLiveState(headers, id, deps);

  // Emit deduplicated Straggler alert notification (15-minute cooldown bucket) when > 5 km apart.
  if (liveState.straggler) {
    const bucket = Math.floor(now.getTime() / (STRAGGLER_NOTIFY_COOLDOWN_MINUTES * 60 * 1000));
    const activeMembers = await deps.database.tripCompanionMembership.findMany({
      where: { publicationId: id, state: "ACTIVE" },
      select: { userId: true },
    });
    const recipientIds = new Set<string>([row.trip.userId, ...activeMembers.map((m) => m.userId)]);
    await emitUserNotifications(
      deps.database,
      [...recipientIds].map((userId) => ({
        userId,
        type: "COMPANION_STRAGGLER" as const,
        priority: "NORMAL" as const,
        title: `Cảnh báo tụt đoàn (${liveState.straggler!.distanceKm.toLocaleString("vi-VN")} km)`,
        body: `${liveState.straggler!.memberA.displayName} và ${liveState.straggler!.memberB.displayName} đang cách nhau hơn ${STRAGGLER_DISTANCE_THRESHOLD_KM} km trong nhóm "${row.title}".`,
        href: `/trip-companions/${id}/group?tab=live`,
        dedupeKey: `straggler:${id}:${bucket}`,
      })),
    );
  }

  return liveState;
}

export async function stopCompanionLocation(
  headers: Headers,
  rawId: string,
  deps: CompanionDependencies,
) {
  const id = companionId(rawId);
  const { actor } = await requireGroup(headers, id, deps);
  await deps.database.tripCompanionMemberLocation.deleteMany({
    where: { publicationId: id, userId: actor.userId },
  });
  return { publicationId: id, stopped: true as const };
}

export async function createCompanionBeacon(
  headers: Headers,
  rawId: string,
  rawInput: unknown,
  idempotencyKey: string,
  deps: CompanionDependencies,
) {
  const id = companionId(rawId);
  const parsed = companionBeaconCreateSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AppError("INVALID_BEACON_INPUT", parsed.error.issues[0]?.message ?? "Dữ liệu điểm hẹn hoặc SOS không hợp lệ.", 400);
  }
  const input = parsed.data;
  if (input.kind === "SOS" && input.imageUrl && !isScopedCloudinaryUrl(input.imageUrl, "KLTN/companion-sos", id)) {
    throw new AppError("INVALID_SOS_IMAGE", "Ảnh đính kèm SOS phải được tải qua hệ thống của nhóm.", 400);
  }

  const now = (deps.now ?? (() => new Date()))();
  const { actor } = await requireGroup(headers, id, deps);

  return executeIdempotentWrite({
    database: deps.database,
    actorId: actor.userId,
    operation: input.kind === "SOS" ? "trip-companions:sos-create" : "trip-companions:rally-create",
    key: idempotencyKey,
    input: { publicationId: id, ...input },
    execute: async (tx) => {
      const row = await lockCompanion(tx, id, actor.userId, headers, deps);
      await groupRelationship(tx, row, actor.userId);
      const eligibility = await resolveTripLiveEligibility(tx, id, row.tripId, row.canceledAt, now);
      if (!eligibility.canShareLive) {
        throw new AppError(
          "COMPANION_LIVE_LOCKED",
          eligibility.lockReason === "COMPLETED"
            ? "Chuyến đi đã hoàn thành nên không thể tạo điểm hẹn hoặc SOS mới."
            : "Chuyến đồng hành đã hủy.",
          409,
        );
      }

      const creator = await tx.user.findUniqueOrThrow({ where: { id: actor.userId }, select: { id: true, name: true, image: true } });
      const activeMembers = await tx.tripCompanionMembership.findMany({
        where: { publicationId: id, state: "ACTIVE" },
        select: { userId: true },
      });
      const otherRecipients = [...new Set([row.trip.userId, ...activeMembers.map((m) => m.userId)])].filter((uid) => uid !== actor.userId);

      if (input.kind === "RALLY_POINT") {
        // Enforce at most 1 ACTIVE rally point per group by closing prior active rally points atomically.
        await tx.tripCompanionBeacon.updateMany({
          where: { publicationId: id, kind: "RALLY_POINT", status: "ACTIVE" },
          data: { status: "RESOLVED", resolvedAt: now, resolvedByUserId: actor.userId },
        });
        const meetAtDate = input.meetAt ? new Date(input.meetAt) : null;
        const created = await tx.tripCompanionBeacon.create({
          data: {
            publicationId: id,
            createdByUserId: actor.userId,
            kind: "RALLY_POINT",
            title: input.title,
            note: input.note ?? null,
            latitude: input.latitude,
            longitude: input.longitude,
            meetAt: meetAtDate,
          },
        });

        const seqUpdated = await tx.tripCompanionPublication.update({
          where: { id },
          data: { messageSequence: { increment: 1 } },
          select: { messageSequence: true },
        });
        const timeSuffix = meetAtDate
          ? ` lúc ${new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Ho_Chi_Minh" }).format(meetAtDate)}`
          : "";
        await tx.tripCompanionMessage.create({
          data: {
            publicationId: id,
            sequence: seqUpdated.messageSequence,
            kind: "SYSTEM",
            authorId: null,
            text: `${creator.name} đã ghim điểm hẹn tập kết: ${created.title}${timeSuffix}.`,
            notice: {
              type: "RALLY_POINT_CREATED",
              beaconId: created.id,
              title: created.title,
              latitude: created.latitude,
              longitude: created.longitude,
              meetAt: created.meetAt ? created.meetAt.toISOString() : null,
            },
          },
        });

        await emitUserNotifications(
          tx,
          otherRecipients.map((userId) => ({
            userId,
            type: "COMPANION_RALLY_POINT" as const,
            priority: "NORMAL" as const,
            title: `Điểm hẹn mới: ${created.title}${timeSuffix}`,
            body: `${creator.name} vừa ghim điểm tập kết cho nhóm "${row.title}".`,
            href: `/trip-companions/${id}/group?tab=live`,
            dedupeKey: `rally:${created.id}:${userId}`,
          })),
        );

        return companionBeaconDtoSchema.parse({
          id: created.id,
          kind: "RALLY_POINT",
          status: created.status,
          sosCategory: null,
          sosCategoryLabel: null,
          title: created.title,
          note: created.note ?? null,
          latitude: created.latitude,
          longitude: created.longitude,
          meetAt: created.meetAt ? created.meetAt.toISOString() : null,
          imageUrl: null,
          createdBy: { userId: creator.id, displayName: creator.name, avatarUrl: projectAvatar(creator.image) },
          canResolve: true,
          googleMapsUrl: buildGoogleMapsDirectionsUrl(created.latitude, created.longitude),
          createdAt: created.createdAt.toISOString(),
          resolvedAt: null,
        });
      }

      // SOS: max 1 ACTIVE per member
      const existingSos = await tx.tripCompanionBeacon.findFirst({
        where: { publicationId: id, createdByUserId: actor.userId, kind: "SOS", status: "ACTIVE" },
        select: { id: true },
      });
      if (existingSos) {
        throw new AppError("COMPANION_SOS_ALREADY_ACTIVE", "Bạn đang có một tín hiệu SOS đang mở. Hãy xác nhận Đã an toàn trước khi gửi tín hiệu mới.", 409);
      }

      const sosLabel = COMPANION_SOS_CATEGORY_LABELS[input.sosCategory];
      const created = await tx.tripCompanionBeacon.create({
        data: {
          publicationId: id,
          createdByUserId: actor.userId,
          kind: "SOS",
          sosCategory: input.sosCategory,
          title: sosLabel,
          note: input.note ?? null,
          latitude: input.latitude,
          longitude: input.longitude,
          imageUrl: input.imageUrl ?? null,
        },
      });

      const seqUpdated = await tx.tripCompanionPublication.update({
        where: { id },
        data: { messageSequence: { increment: 1 } },
        select: { messageSequence: true },
      });
      await tx.tripCompanionMessage.create({
        data: {
          publicationId: id,
          sequence: seqUpdated.messageSequence,
          kind: "SYSTEM",
          authorId: null,
          text: `SOS · ${creator.name} cần hỗ trợ: ${sosLabel}${created.note ? ` — ${created.note}` : ""}`,
          notice: {
            type: "SOS_RAISED",
            beaconId: created.id,
            sosCategory: input.sosCategory,
            title: sosLabel,
            latitude: created.latitude,
            longitude: created.longitude,
          },
        },
      });

      await emitUserNotifications(
        tx,
        otherRecipients.map((userId) => ({
          userId,
          type: "COMPANION_SOS" as const,
          priority: "HIGH" as const,
          title: `SOS · ${creator.name} cần hỗ trợ: ${sosLabel}`,
          body: created.note ? `${row.title} · ${created.note}` : `${row.title} · Mở ngay để xem tọa độ và chỉ đường cứu hộ.`,
          href: `/trip-companions/${id}/group?tab=live`,
          dedupeKey: `sos:${created.id}:${userId}`,
        })),
      );

      return companionBeaconDtoSchema.parse({
        id: created.id,
        kind: "SOS",
        status: created.status,
        sosCategory: input.sosCategory,
        sosCategoryLabel: sosLabel,
        title: created.title,
        note: created.note ?? null,
        latitude: created.latitude,
        longitude: created.longitude,
        meetAt: null,
        imageUrl: created.imageUrl ?? null,
        createdBy: { userId: creator.id, displayName: creator.name, avatarUrl: projectAvatar(creator.image) },
        canResolve: true,
        googleMapsUrl: buildGoogleMapsDirectionsUrl(created.latitude, created.longitude),
        createdAt: created.createdAt.toISOString(),
        resolvedAt: null,
      });
    },
  });
}

export async function resolveCompanionBeacon(
  headers: Headers,
  rawId: string,
  rawBeaconId: string,
  idempotencyKey: string,
  deps: CompanionDependencies,
) {
  const id = companionId(rawId);
  const beaconId = companionId(rawBeaconId);
  const now = (deps.now ?? (() => new Date()))();
  const { actor } = await requireGroup(headers, id, deps);

  return executeIdempotentWrite({
    database: deps.database,
    actorId: actor.userId,
    operation: "trip-companions:beacon-resolve",
    key: idempotencyKey,
    input: { publicationId: id, beaconId },
    execute: async (tx) => {
      const row = await lockCompanion(tx, id, actor.userId, headers, deps);
      await groupRelationship(tx, row, actor.userId);
      const beacon = await tx.tripCompanionBeacon.findFirst({
        where: { id: beaconId, publicationId: id },
        include: { createdBy: { select: { id: true, name: true, image: true } } },
      });
      if (!beacon) {
        throw new AppError("COMPANION_BEACON_NOT_FOUND", "Không tìm thấy điểm hẹn hoặc tín hiệu SOS.", 404);
      }
      if (beacon.createdByUserId !== actor.userId && row.trip.userId !== actor.userId) {
        throw new AppError("COMPANION_BEACON_FORBIDDEN", "Chỉ người tạo hoặc chủ chuyến mới có thể đóng mục này.", 403);
      }

      const updated = beacon.status === "RESOLVED"
        ? beacon
        : await tx.tripCompanionBeacon.update({
            where: { id: beaconId },
            data: { status: "RESOLVED", resolvedAt: now, resolvedByUserId: actor.userId },
            include: { createdBy: { select: { id: true, name: true, image: true } } },
          });

      if (beacon.status === "ACTIVE" && beacon.kind === "SOS") {
        const resolver = await tx.user.findUnique({ where: { id: actor.userId }, select: { name: true } });
        const seqUpdated = await tx.tripCompanionPublication.update({
          where: { id },
          data: { messageSequence: { increment: 1 } },
          select: { messageSequence: true },
        });
        await tx.tripCompanionMessage.create({
          data: {
            publicationId: id,
            sequence: seqUpdated.messageSequence,
            kind: "SYSTEM",
            authorId: null,
            text: `${beacon.createdBy.name} đã xác nhận an toàn${actor.userId !== beacon.createdByUserId && resolver ? ` (đóng bởi ${resolver.name})` : ""}.`,
            notice: { type: "SOS_RESOLVED", beaconId: beacon.id },
          },
        });
      }

      return companionBeaconDtoSchema.parse({
        id: updated.id,
        kind: updated.kind,
        status: updated.status,
        sosCategory: updated.sosCategory ?? null,
        sosCategoryLabel: updated.sosCategory ? COMPANION_SOS_CATEGORY_LABELS[updated.sosCategory] : null,
        title: updated.title,
        note: updated.note ?? null,
        latitude: updated.latitude,
        longitude: updated.longitude,
        meetAt: updated.meetAt ? updated.meetAt.toISOString() : null,
        imageUrl: updated.imageUrl ?? null,
        createdBy: {
          userId: updated.createdBy.id,
          displayName: updated.createdBy.name,
          avatarUrl: projectAvatar(updated.createdBy.image),
        },
        canResolve: true,
        googleMapsUrl: buildGoogleMapsDirectionsUrl(updated.latitude, updated.longitude),
        createdAt: updated.createdAt.toISOString(),
        resolvedAt: updated.resolvedAt ? updated.resolvedAt.toISOString() : null,
      });
    },
  });
}

export async function findNearbyRescueForBeacon(
  headers: Headers,
  rawId: string,
  rawBeaconId: string,
  deps: CompanionDependencies & Pick<SafetyAlertDependencies, "placesSearch">,
) {
  const id = companionId(rawId);
  const beaconId = companionId(rawBeaconId);
  await requireGroup(headers, id, deps);
  const beacon = await deps.database.tripCompanionBeacon.findFirst({
    where: { id: beaconId, publicationId: id },
    select: { latitude: true, longitude: true },
  });
  if (!beacon) {
    throw new AppError("COMPANION_BEACON_NOT_FOUND", "Không tìm thấy tín hiệu hỗ trợ.", 404);
  }
  return findNearbyRescueServices(beacon.latitude, beacon.longitude, deps);
}
