import { z } from "zod";
import { tripRequirementInputSchema } from "../trip-requirement/trip-requirement-contract";
import { publicHttpsUrl } from "../content-profile/content-profile-contract";
import { plannerRouteGeometrySchema } from "./planner-route-geometry";
import { journeyPlanSchema } from "../trip-origin/journey-route-contract";
import { ASSUMABLE_FIELDS, blockingAssumedFields } from "../trip-validation/trip-proposal-contract";

export const PLANNER_PHASES = ["PRELIMINARY_PROPOSAL", "FINAL_CONFIRMATION", "OFFICIAL_SAVE"] as const;
export const CHECK_KEYS = ["OPENING_HOURS", "MINIMUM_DURATION", "TRAVEL_TIME", "SCHEDULE_CONFLICTS", "MOBILITY"] as const;
/** Vietnamese UI labels for a place outside the KLTN catalogue; the only source shown is the plain text "Google Maps". */
export const EXTERNAL_PLACE_LABEL = "ngoài danh mục (chưa kiểm)";
export const EXTERNAL_STAY_ESTIMATE_LABEL = "ước tính";
export const EXTERNAL_PLACE_SOURCE_LABEL = "Nguồn: Google Maps";
export const checkStatusSchema = z.enum(["PASS", "VIOLATION", "INSUFFICIENT_DATA"]);
export type CheckStatus = z.infer<typeof checkStatusSchema>;
const id = z.string().min(1).max(128);
const minute = z.number().int().min(0).max(1440);
export const plannerDestinationSchema = z.object({
  id, name: z.string().min(1).max(200), description: z.string().max(1000), area: z.string().max(100),
  address: z.string().max(1000).nullable(), category: z.string().max(100),
  latitude: z.number().finite().min(-90).max(90), longitude: z.number().finite().min(-180).max(180),
  image: z.object({ url: publicHttpsUrl, alt: z.string().max(300), author: z.string().max(200).nullable(), sourceUrl: publicHttpsUrl.nullable() }).strict().nullable(),
  /** Optional verified Google Maps URL from the destination catalog (Place preview, Ticket 09). */
  googleMapsUrl: publicHttpsUrl.nullable().optional(),
  /** Present only for a place outside the KLTN catalogue (Google Places). Absent means a KLTN destination; old data parses unchanged. */
  external: z.literal(true).optional(),
}).strict();
export const travelLegSchema = z.object({
  fromDestinationId: id, toDestinationId: id,
  status: z.enum(["VERIFIED", "INSUFFICIENT_DATA"]),
  reason: z.enum(["NOT_CONFIGURED", "TIMEOUT", "UNAVAILABLE", "UNSUPPORTED_MODE", "NO_ROUTE", "INVALID_RESPONSE"]).nullable(),
  durationSeconds: z.number().finite().nonnegative().max(604800).nullable(),
  distanceMeters: z.number().finite().nonnegative().max(10_000_000).nullable(),
  provider: z.enum(["STADIA_MAPS", "GOOGLE_MAPS"]).nullable(),
  geometry: plannerRouteGeometrySchema.optional(),
}).strict().superRefine((leg, ctx) => {
  if (leg.status === "VERIFIED" && (leg.durationSeconds === null || leg.distanceMeters === null || leg.provider === null || leg.reason !== null))
    ctx.addIssue({ code: "custom", message: "Verified route requires provider metrics." });
  if (leg.status === "INSUFFICIENT_DATA" && (leg.durationSeconds !== null || leg.distanceMeters !== null || leg.provider !== null || leg.reason === null || leg.geometry !== undefined))
    ctx.addIssue({ code: "custom", message: "Missing route cannot contain factual metrics." });
});
export type TravelLeg = z.infer<typeof travelLegSchema>;
export const plannerStopSchema = z.object({
  order: z.number().int().min(1).max(8), destination: plannerDestinationSchema,
  arrivalMinute: minute.nullable(), departureMinute: minute.nullable(), visitDurationMinutes: z.number().int().min(1).max(10080),
  /** Present only when the traveler explicitly chose this visit's duration (ADR-48/ADR-51). */
  userChosenDuration: z.literal(true).optional(),
  scheduleState: z.enum(["PLANNED", "TIME_UNKNOWN", "UNSCHEDULED"]), inbound: travelLegSchema.nullable(),
  validationStatus: checkStatusSchema,
}).strict();
export type PlannerStop = z.infer<typeof plannerStopSchema>;
export const plannerDaySchema = z.object({
  journeyDayKind: z.enum(["VISITS", "OUTBOUND_ONLY", "RETURN_ONLY", "EMPTY"]).optional(),
  day: z.number().int().min(1).max(14), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  stops: z.array(plannerStopSchema).max(8), distanceMeters: z.number().nonnegative().nullable(), travelSeconds: z.number().nonnegative().nullable(),
}).strict();
export type PlannerDay = z.infer<typeof plannerDaySchema>;
const issueSchema = z.object({ code: z.string().max(80), message: z.string().max(500), day: z.number().int().min(1).max(14).nullable(), destinationId: id.nullable() }).strict();
export const plannerCheckSchema = z.object({ key: z.enum(CHECK_KEYS), status: checkStatusSchema, issues: z.array(issueSchema).max(80) }).strict();
export type PlannerCheck = z.infer<typeof plannerCheckSchema>;
/**
 * Kept as optional shapes after ADR-62 so the panel and saved trips still read older proposals; the current planner never emits them.
 * Ticket 06/07 (ADR-59 §4): red lines, same PASS / VIOLATION / INSUFFICIENT_DATA vocabulary as `checks` but kept apart so
 * they never take away Save (ADR-57). Missing data is never a pass.
 */
export const RED_LINE_KEYS = ["MEAL_WINDOW", "DAYLIGHT", "DAILY_DRIVE", "ACCESS_LEG_FIT", "OVERNIGHT_FIT", "BACKTRACK"] as const;
export type RedLineKey = (typeof RED_LINE_KEYS)[number];
const redLineIssueSchema = issueSchema.extend({
  hint: z.string().max(300).optional(),
  /** BACKTRACK: the better order of the day's stop ids (ticket 07/08). */
  order: z.array(id).max(9).optional(),
  /** Ticket 08: the traveler chose to keep this issue ("Giữ, mình đã biết"); still shown, never turned into a pass. */
  accepted: z.literal(true).optional(),
}).strict();
export const redLineCheckSchema = z.object({ key: z.enum(RED_LINE_KEYS), status: checkStatusSchema, issues: z.array(redLineIssueSchema).max(40) }).strict();
export type RedLineCheck = z.infer<typeof redLineCheckSchema>;
export type RedLineIssue = z.infer<typeof redLineIssueSchema>;
/**
 * Ticket 09 (ADR-59 §1–2, §5): the model's day design. Visits are scheduled and checked; soft blocks (meal, rest, viewpoint,
 * cloud watching, experience, free time, market) are suggestions kept with the plan and never counted by the Validator.
 */
export const SOFT_BLOCK_KINDS = ["MEAL", "REST", "VIEWPOINT", "CLOUD", "EXPERIENCE", "FREE", "MARKET"] as const;
export type SoftBlockKind = (typeof SOFT_BLOCK_KINDS)[number];
export const softBlockSchema = z.object({
  kind: z.enum(SOFT_BLOCK_KINDS),
  title: z.string().trim().min(1).max(80),
  minutes: z.number().int().min(5).max(240),
  /** Number of the day's visits before this block (0 = before the first visit). */
  afterVisit: z.number().int().min(0).max(8),
  /** Google place id from this turn's searchPlaces; the UI builds the Maps link from it (ADR-61 §1). */
  placeId: z.string().regex(/^[A-Za-z0-9_-]{1,300}$/u).optional(),
  note: z.string().trim().max(160).optional(),
}).strict();
export type SoftBlock = z.infer<typeof softBlockSchema>;
export const dayDesignSchema = z.object({
  day: z.number().int().min(1).max(14),
  theme: z.string().trim().max(80).optional(),
  why: z.string().trim().max(220).optional(),
  overnightTown: z.string().trim().max(60).optional(),
  softBlocks: z.array(softBlockSchema).max(8),
  /** Ticket 14: the day's fallback if it rains, fog is thick or a child is tired. */
  planB: z.string().trim().max(220).optional(),
  /** Ticket 14: one sentence per visit on why it suits this party (destination id → sentence). */
  visitWhy: z.record(z.string().min(1).max(128), z.string().trim().min(1).max(160)).optional(),
}).strict();
export type DayDesign = z.infer<typeof dayDesignSchema>;
export const plannerResultSchema = z.object({
  journeyPlan: journeyPlanSchema.optional(),
  proposalId: id, phase: z.literal("PRELIMINARY_PROPOSAL"),
  status: z.enum(["PROPOSAL_READY", "INSUFFICIENT_DATA", "NO_FEASIBLE_ITINERARY"]),
  requirement: tripRequirementInputSchema, timezone: z.literal("Asia/Ho_Chi_Minh"),
  days: z.array(plannerDaySchema).min(1).max(14), checks: z.array(plannerCheckSchema).length(CHECK_KEYS.length),
  warnings: z.array(issueSchema).max(80), reasonCodes: z.array(z.string().max(80)).max(30),
  /** Assumed first-cluster fields for an Assumed draft (ADR-44). Present only when at least one field is assumed. */
  assumedFields: z.array(z.enum(ASSUMABLE_FIELDS)).max(ASSUMABLE_FIELDS.length).optional(),
  eligibleForFinalConfirmation: z.boolean(),
  /** Ticket 15: featured stops left out of the plan and why (shown under "Mình chủ động không đưa vào"). */
  redLines: z.array(redLineCheckSchema).max(RED_LINE_KEYS.length).optional(),
  dayDesigns: z.array(dayDesignSchema).max(14).optional(),
  excluded: z.array(z.object({ name: z.string().min(1).max(200), reason: z.string().min(1).max(120) }).strict()).max(8).optional(),
}).strict().superRefine((proposal, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: "custom", message });
  if (proposal.days.length !== proposal.requirement.durationDays || proposal.days.some((day, index) => day.day !== index + 1)) fail("Day sequence mismatch.");
  if (new Set(proposal.checks.map(check => check.key)).size !== CHECK_KEYS.length) fail("Check keys mismatch.");
  const allPass = proposal.checks.every(check => check.status === "PASS");
  if (proposal.status === "PROPOSAL_READY" && !allPass) fail("Missing data is not a pass.");
  if (proposal.eligibleForFinalConfirmation && (!allPass || !proposal.requirement.startDate || blockingAssumedFields(proposal.assumedFields).length > 0)) fail("Final confirmation is blocked.");
  const ids = proposal.days.flatMap(day => day.stops.map(stop => stop.destination.id));
  if (new Set(ids).size !== ids.length || ids.length > 28) fail("Duplicate or unbounded stops.");
  for (const day of proposal.days) {
    if ((proposal.requirement.startDate === null) !== (day.date === null)) fail("Relative days cannot invent calendar dates.");
    day.stops.forEach((stop, index) => {
      if (stop.order !== index + 1) fail("Stop order mismatch.");
      if (stop.scheduleState === "PLANNED" && (stop.arrivalMinute === null || stop.departureMinute === null || stop.departureMinute - stop.arrivalMinute !== stop.visitDurationMinutes)) fail("Planned time mismatch.");
      if (stop.scheduleState !== "PLANNED" && (stop.arrivalMinute !== null || stop.departureMinute !== null)) fail("Unknown times cannot be factual.");
    });
  }
});
export type PlannerResult = z.infer<typeof plannerResultSchema>;
export const plannerRequestSchema = z.object({ requirement: tripRequirementInputSchema }).strict();
