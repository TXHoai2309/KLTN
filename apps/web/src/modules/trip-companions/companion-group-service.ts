import type { Database, Prisma } from "@KLTN/db";
import { requireTraveler } from "@/server/auth/require-traveler";
import { AppError } from "@/server/http/app-error";
import { executeIdempotentWrite } from "@/server/http/idempotency";
import { isDestinationPublic } from "../destination/destination-eligibility";
import { destinationMediaWhere, isDestinationMediaUsable } from "../destination/destination-media-eligibility";
import { externalPlaceView } from "../trip-read/external-place-cache";
import { vietnamDateOf } from "../trip-requirement/trip-requirement-readiness";
import { companionIdSchema } from "./companion-contract";
import { readPinnedItems, shareablePins } from "../trip-save/trip-pin-contract";
import { journeyVisitFingerprint, savedJourneySchema } from "../trip-origin/journey-saved-contract";
import { hubAt } from "../tripsage-chat/trip-hubs";

/** The route from the trip's start, shared only when that start is a fixed public hub; any other origin stays with the host. */
function sharedMeetingPoint(snapshot: unknown, days: readonly { dayIndex: number; visits: readonly { order: number; startMinute: number; plannedDurationMinutes: number; destination: { id: string } | null }[] }[]) {
  const parsed = savedJourneySchema.safeParse(snapshot);
  const origin = parsed.success ? parsed.data.journey.origin : null;
  const hub = origin ? hubAt(origin) : null;
  if (!parsed.success || !hub) return undefined;
  const fingerprint = journeyVisitFingerprint(days.map(day => ({ dayIndex: day.dayIndex, visits: day.visits.map(visit => ({ destinationId: visit.destination?.id ?? "", order: visit.order, startMinute: visit.startMinute, plannedDurationMinutes: visit.plannedDurationMinutes })) })));
  return {
    origin: { label: hub.name, latitude: hub.latitude, longitude: hub.longitude, source: "MANUAL" as const, confirmed: true },
    plan: parsed.data.visitFingerprint === fingerprint ? parsed.data.plan : null,
  };
}
import { companionConfirmSchema, companionGroupMutationSchema, companionGroupSchema } from "./companion-group-contract";
import { getPublicCompanion, companionTripSelect, projectCompanionIntroduction, type CompanionDependencies } from "./companion-service";
import { emitUserNotifications } from "../notifications/notification-service";

export const groupUnavailable = () => new AppError("COMPANION_GROUP_FORBIDDEN", "Bạn không có quyền truy cập nhóm này.", 403);
export const groupMissing = () => new AppError("COMPANION_NOT_FOUND", "Không tìm thấy chuyến đồng hành.", 404);
export function companionId(id: string) {
  const parsed = companionIdSchema.safeParse(id);
  if (!parsed.success) throw new AppError("INVALID_COMPANION_INPUT", "Mã chuyến không hợp lệ.", 400);
  return parsed.data;
}
export function confirmed(input: unknown) {
  if (!companionConfirmSchema.safeParse(input).success) throw new AppError("INVALID_COMPANION_INPUT", "Cần xác nhận thao tác.", 400);
  return { confirm: true as const };
}
export const groupInclude = { trip: { select: { userId: true, startDate: true, manuallyCompletedAt: true } } } satisfies Prisma.TripCompanionPublicationInclude;
export type GroupRow = Prisma.TripCompanionPublicationGetPayload<{ include: typeof groupInclude }>;

/** All group writes use user SHARE -> Trip UPDATE -> publication UPDATE, in that order. */
export async function lockCompanion(tx: Prisma.TransactionClient, id: string, actorId: string, headers: Headers, deps: CompanionDependencies) {
  await tx.$queryRaw`SELECT "id" FROM "user" WHERE "id" = ${actorId} FOR SHARE`;
  const checkedActor = await requireTraveler(headers, { ...deps, database: tx as Database });
  if (checkedActor.userId !== actorId) throw new AppError("UNAUTHENTICATED", "Phiên đăng nhập đã thay đổi.", 401);
  const target = await tx.tripCompanionPublication.findUnique({ where: { id }, select: { tripId: true } });
  if (!target) throw groupMissing();
  await tx.$queryRaw`SELECT "id" FROM "trip" WHERE "id" = ${target.tripId} FOR UPDATE`;
  await tx.$queryRaw`SELECT "id" FROM "trip_companion_publication" WHERE "id" = ${id} FOR UPDATE`;
  const row = await tx.tripCompanionPublication.findUnique({ where: { id }, include: groupInclude });
  if (!row) throw groupMissing();
  return row;
}
export async function groupRelationship(reader: Pick<Prisma.TransactionClient, "tripCompanionMembership">, row: GroupRow, actorId: string) {
  if (row.trip.userId === actorId) return "HOST" as const;
  const membership = await reader.tripCompanionMembership.findUnique({ where: { publicationId_userId: { publicationId: row.id, userId: actorId } }, select: { state: true } });
  if (membership?.state !== "ACTIVE") throw groupUnavailable();
  return "MEMBER" as const;
}
export async function requireGroup(headers: Headers, id: string, deps: CompanionDependencies) {
  const actor = await requireTraveler(headers, deps);
  const row = await deps.database.tripCompanionPublication.findUnique({ where: { id: companionId(id) }, include: groupInclude });
  if (!row) throw groupUnavailable();
  const relationship = await groupRelationship(deps.database, row, actor.userId);
  return { actor, row, relationship };
}
export function ensureCompanionUpcoming(row: GroupRow, deps: CompanionDependencies) {
  if (row.canceledAt || row.trip.manuallyCompletedAt || row.trip.startDate.toISOString().slice(0, 10) <= vietnamDateOf((deps.now ?? (() => new Date()))())) {
    throw new AppError("COMPANION_RECRUITMENT_CLOSED", "Chuyến không còn nhận người mới.", 409);
  }
}
export function assertCompanionCanSend(row: Pick<GroupRow, "canceledAt">) {
  if (row.canceledAt) throw new AppError("COMPANION_CANCELED", "Chuyến đồng hành đã hủy. Bạn vẫn có thể đọc lịch sử nhóm.", 409);
}
export function ensureRecruitable(row: GroupRow, deps: CompanionDependencies) {
  ensureCompanionUpcoming(row, deps);
  if (row.visibility !== "PUBLIC" || !row.recruitmentOpen) throw new AppError("COMPANION_RECRUITMENT_CLOSED", "Chuyến không còn nhận người mới.", 409);
}
export const activeMembers = (tx: Pick<Prisma.TransactionClient, "tripCompanionMembership">, publicationId: string) =>
  tx.tripCompanionMembership.count({ where: { publicationId, state: "ACTIVE" } });
const banned = () => new AppError("COMPANION_BANNED", "Bạn không thể tham gia lại nhóm này.", 403);

export async function joinCompanion(headers: Headers, rawId: string, input: unknown, key: string, deps: CompanionDependencies) {
  const id = companionId(rawId), payload = confirmed(input), actor = await requireTraveler(headers, deps);
  // Public existence/visibility is established before replay, independently of knowing an ID.
  await getPublicCompanion(id, deps.database);
  const prior = await deps.database.tripCompanionMembership.findUnique({ where: { publicationId_userId: { publicationId: id, userId: actor.userId } }, select: { state: true } });
  if (prior?.state === "BANNED") throw banned();
  return executeIdempotentWrite({ database: deps.database, actorId: actor.userId, operation: "trip-companions:join", key,
    input: { publicationId: id, ...payload }, execute: async tx => {
      const row = await lockCompanion(tx, id, actor.userId, headers, deps);
      if (row.trip.userId === actor.userId) return companionGroupMutationSchema.parse({ publicationId: id });
      const membership = await tx.tripCompanionMembership.findUnique({ where: { publicationId_userId: { publicationId: id, userId: actor.userId } } });
      if (membership?.state === "BANNED") throw banned();
      if (membership?.state === "ACTIVE") return companionGroupMutationSchema.parse({ publicationId: id });
      ensureRecruitable(row, deps);
      if (await activeMembers(tx, id) >= row.additionalCapacity) throw new AppError("COMPANION_FULL", "Chỗ tìm thêm vừa hết.", 409);
      await tx.tripCompanionMembership.upsert({
        where: { publicationId_userId: { publicationId: id, userId: actor.userId } },
        create: { publicationId: id, userId: actor.userId }, update: { state: "ACTIVE" },
      });
      await tx.tripCompanionPublication.update({ where: { id }, data: { everHadMembers: true } });
      const joiner = tx.user?.findUnique ? await tx.user.findUnique({ where: { id: actor.userId }, select: { name: true } }) : null;
      await emitUserNotifications(tx, [{
        userId: row.trip.userId,
        type: "COMPANION_MEMBER_JOINED",
        title: `${joiner?.name ?? "Thành viên mới"} đã tham gia nhóm`,
        body: `${row.title} · Mở trang nhóm để xem danh sách thành viên.`,
        href: `/trip-companions/${id}/group?tab=members`,
        dedupeKey: `join:${id}:${actor.userId}:${Date.now()}`,
      }]);
      return companionGroupMutationSchema.parse({ publicationId: id });
    } });
}

export async function leaveCompanion(headers: Headers, rawId: string, input: unknown, key: string, deps: CompanionDependencies) {
  const id = companionId(rawId), payload = confirmed(input), actor = await requireTraveler(headers, deps);
  return executeIdempotentWrite({ database: deps.database, actorId: actor.userId, operation: "trip-companions:leave", key,
    input: { publicationId: id, ...payload }, execute: async tx => {
      const row = await lockCompanion(tx, id, actor.userId, headers, deps);
      if (row.trip.userId === actor.userId) throw new AppError("COMPANION_HOST_CANNOT_LEAVE", "Chủ chuyến không thể tự rời nhóm.", 409);
      const membership = await tx.tripCompanionMembership.findUnique({ where: { publicationId_userId: { publicationId: id, userId: actor.userId } } });
      if (!membership || (membership.state !== "ACTIVE" && membership.state !== "LEFT")) throw groupUnavailable();
      if (membership.state === "ACTIVE") {
        await tx.tripCompanionMembership.update({
          where: { publicationId_userId: { publicationId: id, userId: actor.userId } }, data: { state: "LEFT" },
        });
        // ADR-67: Clear member live location and active SOS upon leaving.
        if (tx.tripCompanionMemberLocation?.deleteMany) {
          await tx.tripCompanionMemberLocation.deleteMany({ where: { publicationId: id, userId: actor.userId } });
        }
        if (tx.tripCompanionBeacon?.updateMany) {
          await tx.tripCompanionBeacon.updateMany({
            where: { publicationId: id, createdByUserId: actor.userId, kind: "SOS", status: "ACTIVE" },
            data: { status: "RESOLVED", resolvedAt: (deps.now ?? (() => new Date()))(), resolvedByUserId: actor.userId },
          });
        }
        const leaver = tx.user?.findUnique ? await tx.user.findUnique({ where: { id: actor.userId }, select: { name: true } }) : null;
        await emitUserNotifications(tx, [{
          userId: row.trip.userId,
          type: "COMPANION_MEMBER_LEFT",
          title: `${leaver?.name ?? "Một thành viên"} đã rời nhóm`,
          body: `${row.title} · Một chỗ tìm thêm đã được hoàn lại.`,
          href: `/trip-companions/${id}/group?tab=members`,
          dedupeKey: `leave:${id}:${actor.userId}:${Date.now()}`,
        }]);
      }
      return companionGroupMutationSchema.parse({ publicationId: id });
    } });
}

export async function getCompanionGroup(headers: Headers, rawId: string, deps: CompanionDependencies) {
  const id = companionId(rawId);
  return deps.database.$transaction(async tx => {
    const scoped = { ...deps, database: tx as Database };
    const { row, relationship } = await requireGroup(headers, id, scoped);
    const projected = await tx.trip.findUniqueOrThrow({ where: { id: row.tripId }, select: {
      ...companionTripSelect, journeySnapshot: true,
      pinnedItems: { orderBy: { sortOrder: "asc" }, select: { payload: true } },
      chosenLodgings: {
        orderBy: [{ nightIndex: "asc" }, { id: "asc" }],
        select: { id: true, nightIndex: true, externalPlace: { select: { providerPlaceId: true, name: true, latitude: true, longitude: true, fetchedAt: true } } },
      },
      nearbySuggestions: {
        orderBy: [{ dayIndex: "asc" }, { sortOrder: "asc" }],
        select: { dayIndex: true, slot: true, kind: true, placeId: true, name: true, distanceKm: true },
      },
      days: { orderBy: { dayIndex: "asc" }, select: {
        dayIndex: true, localDate: true,
        visits: { orderBy: { order: "asc" }, select: { id: true, order: true, startMinute: true, plannedDurationMinutes: true,
          destination: { select: { id: true, name: true, area: true, visibility: true, deletedAt: true, latitude: true, longitude: true, media: { where: destinationMediaWhere, take: 20, orderBy: [{ isCover: "desc" }, { position: "asc" }, { id: "asc" }], select: { id: true, url: true, alt: true, websiteRights: true, storageReference: true } } } },
        } },
      } },
    } });
    const count = await activeMembers(tx, id);
    const sharedPins = shareablePins(readPinnedItems(projected.pinnedItems));
    const meetingPoint = sharedMeetingPoint(projected.journeySnapshot, projected.days);
    const now = (deps.now ?? (() => new Date()))();
    const chosenLodgings = ((projected as { chosenLodgings?: { nightIndex: number; externalPlace: { providerPlaceId: string; name: string | null; latitude: number | null; longitude: number | null; fetchedAt: Date } }[] }).chosenLodgings ?? []).map(item => ({
      nightIndex: item.nightIndex,
      name: externalPlaceView(item.externalPlace, now, false).name,
      placeId: item.externalPlace.providerPlaceId,
    }));
    const nearbySuggestions = ((projected as { nearbySuggestions?: { dayIndex: number; slot: string; kind: string; placeId: string; name: string; distanceKm: number }[] }).nearbySuggestions ?? [])
      .filter((item): item is { dayIndex: number; slot: string; kind: "ACTIVITY" | "EVENING"; placeId: string; name: string; distanceKm: number } => item.kind === "ACTIVITY" || item.kind === "EVENING");
    return companionGroupSchema.parse({ publicationId: id, relationship, memberCount: count + 1, itineraryRevision: row.itineraryRevision.toString(), canSend: !row.canceledAt, canceledAt: row.canceledAt?.toISOString() ?? null,
      introduction: projectCompanionIntroduction(projected, row, false, count),
      ...(sharedPins.length ? { sharedPins } : {}),
      ...(chosenLodgings.length ? { chosenLodgings } : {}),
      ...(nearbySuggestions.length ? { nearbySuggestions } : {}),
      ...(meetingPoint ? { meetingPoint } : {}),
      itinerary: { days: projected.days.map(day => ({ dayIndex: day.dayIndex, localDate: day.localDate.toISOString().slice(0, 10),
        visits: day.visits.flatMap(visit => visit.destination ? [visit as typeof visit & { destination: NonNullable<typeof visit.destination> }] : []).map(visit => {
          const visible = isDestinationPublic(visit.destination);
          const image = visible ? visit.destination.media?.find(media => isDestinationMediaUsable(media, visit.destination.id)) : undefined;
          const area = (visit.destination as { area?: string }).area;
          return {
            visitId: visit.id, order: visit.order, startMinute: visit.startMinute, plannedDurationMinutes: visit.plannedDurationMinutes,
            destination: {
              destinationId: visible ? visit.destination.id : null,
              name: visible ? visit.destination.name : "Điểm đến không còn khả dụng",
              ...(visible && area ? { area } : {}),
              availability: visible ? "AVAILABLE" : "UNAVAILABLE",
              latitude: visible ? visit.destination.latitude : null,
              longitude: visible ? visit.destination.longitude : null,
              ...(image ? { image: { url: image.url, alt: image.alt } } : {}),
            },
          };
        }),
      })) },
    });
  }, { isolationLevel: "RepeatableRead" });
}
