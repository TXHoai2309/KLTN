/**
 * Hands a checked `/trips/new` requirement to the assistant chat (TRIP-FORM-TO-ASSISTANT).
 * The traveler sees a readable message; the chat plans from the structured data beside it.
 */
import type { TripsageTripInfo } from "../tripsage-chat/tripsage-chat-context";
import type { TripJourney } from "../trip-origin/trip-origin-contract";
import { INTEREST_OPTIONS, PACE_OPTIONS, type TripRequirementInput } from "./trip-requirement-contract";

export type TripAssistantRequest = { text: string; tripInfo: TripsageTripInfo; journey: TripJourney | null };

const MAX_TEXT_LENGTH = 1000;

const clockText = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const labelOf = (options: readonly { value: string; label: string }[], value: string) => options.find(option => option.value === value)?.label ?? value;

export function buildTripAssistantRequest(requirement: TripRequirementInput): TripAssistantRequest {
  const { startDate, durationDays, transport, interests, pace, companions } = requirement;
  const journey = requirement.journey ?? null;
  const departure = journey?.departureMinute ?? null;

  const text = [
    `Lập giúp mình lịch trình Hà Giang ${durationDays} ngày bằng ${transport === "CAR" ? "ô tô" : "xe máy"}`,
    startDate ? `ngày đi ${startDate.split("-").reverse().join("/")}` : null,
    journey?.origin ? `xuất phát từ ${journey.origin.label}` : null,
    departure !== null ? `khởi hành ${clockText(departure)}` : null,
    companions ? `đi ${companions.groupSize} người` : null,
    interests.length ? `sở thích: ${interests.map(value => labelOf(INTEREST_OPTIONS, value)).join(", ")}` : null,
    pace ? `nhịp đi: ${labelOf(PACE_OPTIONS, pace)}` : null,
  ].filter(Boolean).join(", ");

  return {
    text: `${text.slice(0, MAX_TEXT_LENGTH - 1)}.`,
    tripInfo: {
      durationDays,
      transport,
      ...(startDate ? { startDate } : {}),
      ...(interests.length ? { interests: [...interests] } : {}),
      ...(pace ? { pace } : {}),
      ...(companions ? { travelers: companions.groupSize } : {}),
      ...(departure !== null ? { departureMinute: departure } : {}),
    },
    journey,
  };
}

export type PlanningMode = "assistant" | "manual";

/** "Tự xếp lịch" always uses the rule-based planner; the AI choice uses the assistant only when it can serve the request. */
export function planningRoute({ assistantPlanning, userId, mode }: { assistantPlanning: boolean; userId?: string; mode: PlanningMode }): "assistant" | "planner" {
  return mode === "assistant" && assistantPlanning && userId ? "assistant" : "planner";
}

const HANDOFF_TTL_MS = 5 * 60_000;
let handoff: { principal: string; request: TripAssistantRequest; at: number } | null = null;

/** Same-tab memory only: the request names an origin, so it never goes into a URL or storage. */
export function retainTripAssistantRequest(userId: string, request: TripAssistantRequest, now = Date.now()): void {
  handoff = { principal: `USER:${userId}`, request, at: now };
}

/** Taking the request clears it, so a reload, Back or second mount can never send it again. */
export function consumeTripAssistantRequest(principal: string | undefined, now = Date.now()): TripAssistantRequest | null {
  const retained = handoff;
  handoff = null;
  return retained && retained.principal === principal && now - retained.at <= HANDOFF_TTL_MS ? retained.request : null;
}
