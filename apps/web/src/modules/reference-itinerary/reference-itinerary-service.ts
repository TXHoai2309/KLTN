import { Prisma, type Database } from "@KLTN/db";
import { requireActor, type AuthorizationDependencies } from "@/server/authorization/guard";
import { AppError } from "@/server/http/app-error";
import { executeIdempotentWrite } from "@/server/http/idempotency";
import { saveTrip, type TripSaveDependencies } from "../trip-save/trip-save-service";
import { haNoiDefaultOrigin, missingOriginFields } from "../trip-origin/trip-origin-contract";
import { assertJourneyCoverage } from "../trip-origin/trip-origin-service";
import { destinationMediaWhere, isDestinationMediaUsable } from "../destination/destination-media-eligibility";
import {
  daysBucket,
  referenceCopyInputSchema,
  referenceItineraryInputSchema,
  referenceListQuerySchema,
  referencePublishInputSchema,
  referenceSlugSchema,
  type ReferenceItineraryDto,
  type ReferenceItinerarySummaryDto,
  type ReferenceListQuery,
} from "./reference-itinerary-contract";
import { referenceAdvisories, referenceCostBasis, referenceSaveExtras } from "./reference-itinerary-extras";
import { DEFAULT_REFERENCE_TRAVELERS, estimateReferenceCost, type ReferenceFuelPrice } from "./reference-itinerary-cost";
import { readCachedReferenceSuggestions } from "./reference-itinerary-suggestions";
import { daySummaries, planIssues, planReferenceItinerary, referencePlanToProposal, type ReferencePlan, type ReferencePlanDependencies } from "./reference-itinerary-plan";

export type ReferenceItineraryDependencies = AuthorizationDependencies & {
  database: Database;
  plan: ReferencePlanDependencies;
  tripSave?: TripSaveDependencies;
  /** REF-06: live fuel price for the pinned cost; null or failure uses the fixed reference price. */
  fuelPrice?: () => Promise<ReferenceFuelPrice>;
  now?: () => Date;
};

const select = {
  id: true, slug: true, title: true, summary: true, durationDays: true, transports: true, themes: true, pace: true, bestMonths: true,
  sourceNote: true, reviewedAt: true, visibility: true, publishedAt: true, publishedValidation: true, updatedAt: true, deletedAt: true,
  days: {
    orderBy: { dayIndex: "asc" },
    select: {
      dayIndex: true, overnightTown: true, note: true, startMinute: true, endMinute: true,
      stops: {
        orderBy: { order: "asc" },
        select: {
          order: true, destinationId: true, plannedDurationMinutes: true,
          destination: {
            select: {
              name: true, area: true, visibility: true, deletedAt: true, suggestedDurationMinutes: true,
              latitude: true, longitude: true, isOutdoor: true, bestMonths: true, isMountainPass: true, ticketPrice: true,
              media: { where: destinationMediaWhere, take: 4, orderBy: [{ isCover: "desc" }, { position: "asc" }, { id: "asc" }], select: { url: true, alt: true, websiteRights: true, storageReference: true } },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.ReferenceItinerarySelect;
type Row = Prisma.ReferenceItineraryGetPayload<{ select: typeof select }>;

const notFound = () => new AppError("REFERENCE_ITINERARY_NOT_FOUND", "Không tìm thấy lịch trình tham khảo.", 404);
const validateId = (id: string) => { if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw notFound(); return id; };
const issues = (error: { issues: { path: PropertyKey[]; message: string }[] }) => error.issues.map(issue => ({ path: issue.path.map(String).join("."), message: issue.message }));

function imageOf(destinationId: string, media: Row["days"][number]["stops"][number]["destination"]["media"]) {
  const usable = media.find(item => isDestinationMediaUsable(item, destinationId));
  return usable ? { url: usable.url, alt: usable.alt } : null;
}

export function toReferenceDto(row: Row): ReferenceItineraryDto {
  return {
    id: row.id, slug: row.slug, title: row.title, summary: row.summary, durationDays: row.durationDays,
    transports: row.transports, themes: row.themes, pace: row.pace, bestMonths: row.bestMonths,
    sourceNote: row.sourceNote, reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString().slice(0, 10) : null,
    visibility: row.visibility, publishedAt: row.publishedAt?.toISOString() ?? null, publishedValidation: row.publishedValidation ?? null,
    updatedAt: row.updatedAt.toISOString(),
    days: row.days.map(day => ({
      dayIndex: day.dayIndex, overnightTown: day.overnightTown, note: day.note, startMinute: day.startMinute, endMinute: day.endMinute,
      stops: day.stops.map(stop => ({
        order: stop.order, destinationId: stop.destinationId, name: stop.destination.name, area: stop.destination.area,
        visible: stop.destination.visibility === "VISIBLE" && stop.destination.deletedAt === null,
        plannedDurationMinutes: stop.plannedDurationMinutes, suggestedDurationMinutes: stop.destination.suggestedDurationMinutes,
        image: imageOf(stop.destinationId, stop.destination.media),
        facts: {
          latitude: stop.destination.latitude, longitude: stop.destination.longitude, isOutdoor: stop.destination.isOutdoor,
          bestMonths: stop.destination.bestMonths, isMountainPass: stop.destination.isMountainPass, ticketPrice: stop.destination.ticketPrice,
        },
      })),
    })),
  };
}
function toSummary(dto: ReferenceItineraryDto): ReferenceItinerarySummaryDto {
  const stops = dto.days.flatMap(day => day.stops);
  return {
    id: dto.id, slug: dto.slug, title: dto.title, summary: dto.summary, durationDays: dto.durationDays, transports: dto.transports,
    themes: dto.themes, pace: dto.pace, bestMonths: dto.bestMonths, visibility: dto.visibility, updatedAt: dto.updatedAt,
    stopCount: stops.length, areas: [...new Set(dto.days.map(day => day.overnightTown).filter((town): town is string => Boolean(town)))],
    coverImage: stops.find(stop => stop.image)?.image ?? null,
  };
}
const planSource = (dto: ReferenceItineraryDto) => ({
  durationDays: dto.durationDays, pace: dto.pace,
  days: dto.days.map(day => ({ dayIndex: day.dayIndex, startMinute: day.startMinute, endMinute: day.endMinute, stops: day.stops.map(stop => ({ destinationId: stop.destinationId, plannedDurationMinutes: stop.plannedDurationMinutes })) })),
});
function planResult(dto: ReferenceItineraryDto, plan: ReferencePlan) {
  const names = new Map(dto.days.flatMap(day => day.stops.map(stop => [stop.destinationId, stop.name] as const)));
  return {
    passes: plan.passes,
    checks: plan.checks.map(check => ({ key: check.key, status: check.status })),
    issues: planIssues(plan, names),
    unavailable: plan.unavailableDestinationIds.map(id => ({ destinationId: id, name: names.get(id) ?? id })),
    legs: (plan.journeyPlan?.legs ?? []).filter(leg => leg.kind !== "TRANSFER").map(leg => ({
      kind: leg.kind, day: leg.day, startMinute: leg.startMinute, endMinute: leg.endMinute, verified: leg.route.status === "VERIFIED",
      drivingMinutes: leg.route.durationSeconds == null ? null : Math.round(leg.route.durationSeconds / 60),
    })),
    /** Spec S4: per-day yardstick for the Admin (stops, first/last clock, free time before 17:00, return coach on final day). Never a rule. */
    daySummary: daySummaries(plan),
    dayOffset: plan.dayOffset,
    wayToHaGiang: plan.wayToHaGiang ?? "COACH",
    coach: plan.coach ?? null,
    ownVehicle: plan.ownVehicle ?? null,
    flightAvailability: plan.flightAvailability ?? null,
    warnings: plan.warnings ?? [],
    days: plan.days.map(day => ({
      day: day.day, date: day.date,
      stops: day.stops.map(stop => ({ destinationId: stop.destination.id, name: stop.destination.name, arrivalMinute: stop.arrivalMinute, departureMinute: stop.departureMinute, scheduleState: stop.scheduleState })),
    })),
    /** Spec S7: season, mountain-pass and sun notes for these dates. Always shown; never part of the checks. */
    advisories: referenceAdvisories(dto, plan),
    /** Spec S5: what the browser needs to run the shared cost function for any group size. */
    costBasis: referenceCostBasis(dto, plan),
    /** Spec R4/R8: the full scheduled days for the same timeline cards an AI trip uses. Public destinations only. */
    timeline: { startDate: plan.requirement.startDate, transport: plan.requirement.transport, days: plan.days, journeyPlan: plan.journeyPlan },
  };
}
export type ReferencePlanResult = ReturnType<typeof planResult>;

// ---------- Admin ----------

export async function listReferenceItineraries(headers: Headers, deps: ReferenceItineraryDependencies) {
  await requireActor(headers, deps, "admin");
  const rows = await deps.database.referenceItinerary.findMany({ where: { deletedAt: null }, select, orderBy: [{ updatedAt: "desc" }], take: 200 });
  return { items: rows.map(row => toSummary(toReferenceDto(row))) };
}

export async function getReferenceItinerary(headers: Headers, id: string, deps: ReferenceItineraryDependencies) {
  await requireActor(headers, deps, "admin");
  const row = await deps.database.referenceItinerary.findFirst({ where: { id: validateId(id), deletedAt: null }, select });
  if (!row) throw notFound();
  return toReferenceDto(row);
}

/** Q2/Q6: create or replace an itinerary's content. Saving never publishes; editing a published one hides it until re-checked. */
export async function writeReferenceItinerary(headers: Headers, body: unknown, key: string, id: string | null, deps: ReferenceItineraryDependencies) {
  const actor = await requireActor(headers, deps, "admin");
  if (id !== null) validateId(id);
  const parsed = referenceItineraryInputSchema.safeParse(body);
  if (!parsed.success) throw new AppError("INVALID_REFERENCE_ITINERARY", "Dữ liệu lịch trình tham khảo không hợp lệ.", 400, issues(parsed.error));
  const input = parsed.data;
  return executeIdempotentWrite({
    database: deps.database, actorId: actor.id, operation: id === null ? "reference-itinerary:create" : "reference-itinerary:update", key, input: { id, ...input },
    execute: async tx => {
      await requireActor(headers, { ...deps, database: tx as unknown as Database }, "admin");
      const ids = [...new Set(input.days.flatMap(day => day.stops.map(stop => stop.destinationId)))];
      const existing = await tx.destination.findMany({ where: { id: { in: ids }, deletedAt: null }, select: { id: true } });
      if (existing.length !== ids.length) throw new AppError("INVALID_REFERENCE_DESTINATIONS", "Có điểm ghé không tồn tại hoặc đã bị xóa.", 400);
      const clash = await tx.referenceItinerary.findFirst({ where: { slug: input.slug, ...(id ? { NOT: { id } } : {}) }, select: { id: true } });
      if (clash) throw new AppError("REFERENCE_SLUG_TAKEN", "Slug đã được dùng cho lịch khác.", 409);
      const fields = {
        slug: input.slug, title: input.title, summary: input.summary, durationDays: input.durationDays, transports: input.transports,
        themes: input.themes, pace: input.pace, bestMonths: input.bestMonths, sourceNote: input.sourceNote ?? null,
        reviewedAt: input.reviewedAt ? new Date(`${input.reviewedAt}T00:00:00.000Z`) : null,
      };
      const days = input.days.map(day => ({
        dayIndex: day.dayIndex, overnightTown: day.overnightTown ?? null, note: day.note ?? null, startMinute: day.startMinute ?? null, endMinute: day.endMinute ?? null,
        stops: { create: day.stops.map((stop, index) => ({ order: index + 1, destinationId: stop.destinationId, plannedDurationMinutes: stop.plannedDurationMinutes ?? null })) },
      }));
      if (id === null) return toReferenceDto(await tx.referenceItinerary.create({ data: { ...fields, visibility: "HIDDEN", days: { create: days } }, select }));
      const current = await tx.referenceItinerary.findFirst({ where: { id, deletedAt: null }, select: { id: true } });
      if (!current) throw notFound();
      return toReferenceDto(await tx.referenceItinerary.update({ where: { id }, data: { ...fields, visibility: "HIDDEN", publishedValidation: Prisma.DbNull, publishedAt: null, days: { deleteMany: {}, create: days } }, select }));
    },
  });
}

/** Q19: publish only when every stop is visible and the checks pass on the Admin's sample date. Advisories never block. */
export async function publishReferenceItinerary(headers: Headers, id: string, body: unknown, key: string, deps: ReferenceItineraryDependencies) {
  const actor = await requireActor(headers, deps, "admin");
  validateId(id);
  const parsed = referencePublishInputSchema.safeParse(body);
  if (!parsed.success) throw new AppError("INVALID_REFERENCE_PUBLISH", "Cần ngày mẫu và phương tiện hợp lệ.", 400, issues(parsed.error));
  const row = await deps.database.referenceItinerary.findFirst({ where: { id, deletedAt: null }, select });
  if (!row) throw notFound();
  const dto = toReferenceDto(row);
  if (!dto.transports.includes(parsed.data.transport)) throw new AppError("REFERENCE_TRANSPORT_NOT_LISTED", "Phương tiện mẫu phải là một phương tiện của lịch.", 400);
  const plan = await planReferenceItinerary(planSource(dto), { startDate: parsed.data.sampleStartDate, transport: parsed.data.transport, wayToHaGiang: "COACH", origin: haNoiDefaultOrigin(), isSampleOrigin: true }, deps.plan);
  const result = planResult(dto, plan);
  if (!plan.passes) throw new AppError("REFERENCE_CHECKS_FAILED", "Lịch chưa qua kiểm tra nên chưa xuất bản được.", 422, result);
  const checkedAt = (deps.now ?? (() => new Date()))().toISOString();
  const publishedValidation = { sampleStartDate: parsed.data.sampleStartDate, transport: parsed.data.transport, checkedAt, checks: result.checks, daySummary: result.daySummary };
  return executeIdempotentWrite({
    database: deps.database, actorId: actor.id, operation: "reference-itinerary:publish", key, input: { id, ...parsed.data, updatedAt: dto.updatedAt },
    execute: async tx => {
      await requireActor(headers, { ...deps, database: tx as unknown as Database }, "admin");
      const current = await tx.referenceItinerary.findFirst({ where: { id, deletedAt: null }, select: { updatedAt: true } });
      if (!current) throw notFound();
      if (current.updatedAt.toISOString() !== dto.updatedAt) throw new AppError("REFERENCE_CHANGED", "Lịch vừa được sửa. Hãy kiểm tra lại rồi xuất bản.", 409);
      return toReferenceDto(await tx.referenceItinerary.update({ where: { id }, data: { visibility: "VISIBLE", publishedAt: new Date(checkedAt), publishedValidation }, select }));
    },
  });
}

/** Dry run of the gate for the editor: same checks, nothing written. */
export async function checkReferenceItinerary(headers: Headers, id: string, body: unknown, deps: ReferenceItineraryDependencies) {
  await requireActor(headers, deps, "admin");
  const parsed = referencePublishInputSchema.safeParse(body);
  if (!parsed.success) throw new AppError("INVALID_REFERENCE_PUBLISH", "Cần ngày mẫu và phương tiện hợp lệ.", 400, issues(parsed.error));
  const dto = await getReferenceItinerary(headers, id, deps);
  return planResult(dto, await planReferenceItinerary(planSource(dto), { startDate: parsed.data.sampleStartDate, transport: parsed.data.transport, wayToHaGiang: "COACH", origin: haNoiDefaultOrigin(), isSampleOrigin: true }, deps.plan));
}

export async function hideReferenceItinerary(headers: Headers, id: string, key: string, deps: ReferenceItineraryDependencies) {
  const actor = await requireActor(headers, deps, "admin");
  validateId(id);
  return executeIdempotentWrite({
    database: deps.database, actorId: actor.id, operation: "reference-itinerary:hide", key, input: { id },
    execute: async tx => {
      await requireActor(headers, { ...deps, database: tx as unknown as Database }, "admin");
      const current = await tx.referenceItinerary.findFirst({ where: { id, deletedAt: null }, select: { id: true } });
      if (!current) throw notFound();
      return toReferenceDto(await tx.referenceItinerary.update({ where: { id }, data: { visibility: "HIDDEN" }, select }));
    },
  });
}

/** Soft delete: copied trips keep their own content; their source link is kept for statistics. */
export async function deleteReferenceItinerary(headers: Headers, id: string, key: string, deps: ReferenceItineraryDependencies) {
  const actor = await requireActor(headers, deps, "admin");
  validateId(id);
  return executeIdempotentWrite({
    database: deps.database, actorId: actor.id, operation: "reference-itinerary:delete", key, input: { id },
    execute: async tx => {
      await requireActor(headers, { ...deps, database: tx as unknown as Database }, "admin");
      const current = await tx.referenceItinerary.findFirst({ where: { id, deletedAt: null }, select: { id: true } });
      if (!current) throw notFound();
      const deletedAt = (deps.now ?? (() => new Date()))();
      await tx.referenceItinerary.update({ where: { id }, data: { deletedAt, visibility: "HIDDEN" } });
      return { id, deletedAt: deletedAt.toISOString() };
    },
  });
}

// ---------- Public ----------

const publishedWhere = { visibility: "VISIBLE", deletedAt: null } satisfies Prisma.ReferenceItineraryWhereInput;
/** A published itinerary whose stops are all still public; otherwise it is not shown (Q19 holds after publishing too). */
const allStopsVisible = (dto: ReferenceItineraryDto) => dto.days.every(day => day.stops.every(stop => stop.visible));

export function parseReferenceListQuery(params: URLSearchParams): ReferenceListQuery {
  const raw = Object.fromEntries(params.entries());
  const parsed = referenceListQuerySchema.safeParse(raw);
  if (!parsed.success) throw new AppError("INVALID_REFERENCE_QUERY", "Bộ lọc không hợp lệ.", 400);
  return parsed.data;
}

export async function listPublishedReferenceItineraries(query: ReferenceListQuery, database: Pick<Database, "referenceItinerary">) {
  const rows = await database.referenceItinerary.findMany({
    where: { ...publishedWhere, ...(query.theme ? { themes: { has: query.theme } } : {}), ...(query.transport ? { transports: { has: query.transport } } : {}) },
    select, orderBy: [{ durationDays: "asc" }, { title: "asc" }], take: 100,
  });
  return {
    items: rows.map(toReferenceDto).filter(allStopsVisible).filter(dto => !query.days || daysBucket(dto.durationDays) === query.days).map(toSummary),
  };
}

export async function getPublishedReferenceItinerary(slug: string, database: Pick<Database, "referenceItinerary" | "cultureDestination">) {
  if (!referenceSlugSchema.safeParse(slug).success) throw notFound();
  const row = await database.referenceItinerary.findFirst({ where: { slug, ...publishedWhere }, select });
  if (!row) throw notFound();
  const dto = toReferenceDto(row);
  if (!allStopsVisible(dto)) throw notFound();
  const ids = dto.days.flatMap(day => day.stops.map(stop => stop.destinationId));
  const links = await database.cultureDestination.findMany({
    where: { destinationId: { in: ids }, culture: { visibility: "VISIBLE" } },
    select: { culture: { select: { id: true, title: true, sourceTitle: true, sourceUrl: true } } },
    take: 40,
  });
  const culture = [...new Map(links.map(link => [link.culture.id, link.culture])).values()].slice(0, 12);
  return { ...dto, publishedValidation: undefined, relatedCulture: culture };
}

// ---------- Traveler: "Dùng làm chuyến của tôi" (Q8) ----------

async function publishedForCopy(slug: string, database: Database) {
  if (!referenceSlugSchema.safeParse(slug).success) throw notFound();
  const row = await database.referenceItinerary.findFirst({ where: { slug, ...publishedWhere }, select });
  if (!row) throw notFound();
  return toReferenceDto(row);
}
function parseCopy(body: unknown, dto: ReferenceItineraryDto) {
  const parsed = referenceCopyInputSchema.safeParse(body);
  if (!parsed.success) throw new AppError("INVALID_REFERENCE_COPY", "Cần ngày đi và phương tiện hợp lệ.", 400, issues(parsed.error));
  if (!dto.transports.includes(parsed.data.transport)) throw new AppError("REFERENCE_TRANSPORT_NOT_LISTED", "Lịch này không dành cho phương tiện đã chọn.", 400);
  return parsed.data;
}

/** Preview: scheduled clocks and check results for the traveler's date/way/origin; nothing is written. */
export async function previewReferenceCopy(headers: Headers, slug: string, body: unknown, deps: ReferenceItineraryDependencies) {
  await requireActor(headers, deps, "traveler");
  const dto = await publishedForCopy(slug, deps.database);
  const options = parseCopy(body, dto);
  return planResult(dto, await planReferenceItinerary(planSource(dto), {
    startDate: options.startDate,
    transport: options.transport,
    wayToHaGiang: options.wayToHaGiang,
    origin: options.origin ?? null,
    isSampleOrigin: !options.origin && options.wayToHaGiang === "COACH",
    travelers: options.travelers,
  }, deps.plan));
}

// ---------- Public sample timeline (spec R4 + ADR-64 T7) ----------

const SAMPLE_TTL_MS = 6 * 60 * 60_000;
const SAMPLE_CACHE_LIMIT = 64;
const sampleCache = new Map<string, { at: number; value: ReferenceSampleTimeline | null }>();
const sampleSchema = referencePublishInputSchema;

export type ReferenceSampleTimeline = ReferencePlanResult & {
  sampleStartDate: string;
  transport: ReferenceItineraryDto["transports"][number];
  /** False when the itinerary has no recorded publish check and a fallback date was used. */
  fromPublishCheck: boolean;
};

/** The date and transport the Admin checked when publishing (Q19); otherwise two weeks out with the first transport. */
export function sampleOptionsOf(dto: Pick<ReferenceItineraryDto, "publishedValidation" | "transports">, now: Date) {
  const recorded = sampleSchema.safeParse(
    dto.publishedValidation && typeof dto.publishedValidation === "object"
      ? { sampleStartDate: (dto.publishedValidation as { sampleStartDate?: unknown }).sampleStartDate, transport: (dto.publishedValidation as { transport?: unknown }).transport }
      : null,
  );
  if (recorded.success && dto.transports.includes(recorded.data.transport)) {
    return { startDate: recorded.data.sampleStartDate, transport: recorded.data.transport, fromPublishCheck: true };
  }
  const fallback = new Date(now.getTime() + 14 * 864e5).toISOString().slice(0, 10);
  return { startDate: fallback, transport: dto.transports[0] ?? "MOTORCYCLE", fromPublishCheck: false };
}

/**
 * Spec R4 + ADR-64 T7: anyone can see the itinerary scheduled on its sample date assuming sleeper coach from Hà Nội.
 * Writes nothing and needs no sign-in. Cached per itinerary revision so page views do not re-route every leg.
 * Returns null when planning fails; the page then shows the written stop order without clocks.
 */
export async function getReferenceSampleTimeline(slug: string, deps: Pick<ReferenceItineraryDependencies, "database" | "plan" | "now">): Promise<ReferenceSampleTimeline | null> {
  const dto = await publishedForCopy(slug, deps.database);
  const now = (deps.now ?? (() => new Date()))();
  const options = sampleOptionsOf(dto, now);
  const providerKey = deps.plan.routingProviderKey ? await deps.plan.routingProviderKey().catch(() => "") : "";
  const key = `${dto.id}:${dto.updatedAt}:${options.startDate}:${options.transport}:coach-hn-v2${providerKey ? `:${providerKey}` : ""}`;
  const cached = sampleCache.get(key);
  // A failed attempt is retried after a few minutes instead of being kept for the full TTL.
  if (cached && now.getTime() - cached.at < (cached.value ? SAMPLE_TTL_MS : 5 * 60_000)) return cached.value;
  let value: ReferenceSampleTimeline | null;
  try {
    const plan = await planReferenceItinerary(planSource(dto), {
      startDate: options.startDate,
      transport: options.transport,
      wayToHaGiang: "COACH",
      origin: haNoiDefaultOrigin(),
      isSampleOrigin: true,
    }, deps.plan);
    value = { ...planResult(dto, plan), sampleStartDate: options.startDate, transport: options.transport, fromPublishCheck: options.fromPublishCheck };
  } catch {
    value = null;
  }
  if (sampleCache.size >= SAMPLE_CACHE_LIMIT) sampleCache.delete(sampleCache.keys().next().value!);
  sampleCache.set(key, { at: now.getTime(), value });
  return value;
}

/** Save the copy as the traveler's own trip through the regular Save, recording the source reference (Q13 + ADR-64). */
export async function copyReferenceToTrip(headers: Headers, slug: string, body: unknown, key: string, deps: ReferenceItineraryDependencies) {
  await requireActor(headers, deps, "traveler");
  if (!deps.tripSave) throw new AppError("TRIP_SAVE_UNAVAILABLE", "Chưa lưu được chuyến lúc này. Vui lòng thử lại.", 503);
  const dto = await publishedForCopy(slug, deps.database);
  const options = parseCopy(body, dto);
  // Every saved trip needs a confirmed home origin; clocks and travel days are calculated on the server.
  const homeJourney = options.origin ? { origin: options.origin, departureMinute: null, returnDepartureMinute: null } : null;
  const missing = missingOriginFields(homeJourney);
  if (missing.length) throw new AppError("TRIP_JOURNEY_REQUIRED", "Cần chọn và xác nhận nơi xuất phát trên bản đồ trước khi lưu.", 422, { missing });
  if (homeJourney) assertJourneyCoverage(homeJourney);
  const plan = await planReferenceItinerary(planSource(dto), {
    startDate: options.startDate,
    transport: options.transport,
    wayToHaGiang: options.wayToHaGiang,
    origin: options.origin ?? null,
    isSampleOrigin: false,
    travelers: options.travelers,
  }, deps.plan);
  if (!plan.passes) throw new AppError("REFERENCE_COPY_CHECKS_FAILED", "Lịch với ngày đã chọn chưa qua kiểm tra nên chưa lưu được.", 422, planResult(dto, plan));
  const validation = { checkedAt: (deps.now ?? (() => new Date()))().toISOString(), startDate: options.startDate, transport: options.transport, checks: plan.checks.map(check => ({ key: check.key, status: check.status })) };
  // REF-06 (S8) + T5: real cost with group size, way to Hà Giang, and cached Google Maps suggestions.
  const fuel = deps.fuelPrice ? await deps.fuelPrice().catch(() => null) : null;
  const travelers = options.travelers ?? DEFAULT_REFERENCE_TRAVELERS;
  const cost = estimateReferenceCost(referenceCostBasis(dto, plan), travelers, fuel);
  const suggestions = await readCachedReferenceSuggestions(dto, deps.database);
  const accessLeg = plan.coach?.accessLeg ?? null;
  const extras = referenceSaveExtras({ cost, suggestions, dayOffset: plan.dayOffset, tripDays: plan.requirement.durationDays, accessLeg });
  const request = { confirm: true as const, proposal: referencePlanToProposal(plan), pinnedItems: extras.pinnedItems, ...(extras.nearbySuggestions.length ? { nearbySuggestions: extras.nearbySuggestions } : {}) };
  return saveTrip(headers, request, key, deps.tripSave, (deps.now ?? (() => new Date()))(), {
    // The key is bound to the traveler's own payload: a retry replays the trip even if the fuel price or cache moved.
    idempotencyInput: { operation: "reference-itinerary:copy", slug, input: options },
    sourceReference: {
      id: dto.id,
      validation,
      assertStillPublished: async transaction => {
        const current = await transaction.referenceItinerary.findFirst({ where: { id: dto.id, ...publishedWhere }, select: { id: true } });
        if (!current) throw new AppError("REFERENCE_UNAVAILABLE", "Lịch trình tham khảo vừa bị ẩn nên chưa lưu được.", 409);
      },
    },
  });
}
