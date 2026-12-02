/**
 * Client-safe contract and formatting helpers for ADR-68 role-based AI message quotas.
 * Pure module: never imports server-only, Prisma, or secrets.
 */

export const AI_QUOTA_ENDPOINTS = [
  "ai_chat",
  "ai_ask",
  "ai_planning",
  "trip_edit_ai",
  "in_trip_replan",
  "trip_req_analyze",
] as const;

export type AiQuotaEndpoint = (typeof AI_QUOTA_ENDPOINTS)[number];

export type AiQuotaRole = "GUEST" | "TRAVELER" | "ADMIN";

export type AiQuotaReason =
  | "BURST_LIMIT"
  | "ROLE_WINDOW_LIMIT"
  | "GUEST_NETWORK_LIMIT"
  | "GLOBAL_DAILY_LIMIT";

export type AiQuotaSnapshot = {
  enforced: boolean;
  limit: number | null;
  remaining: number | null;
  windowHours: number | null;
  resetAt: string | null;
};

export type AiQuotaBlockDetails = {
  reason: AiQuotaReason;
  limit: number;
  remaining: 0;
  windowHours: number;
  resetAt: string;
  retryAfterSeconds: number;
  isGuest: boolean;
};

export type AiQuotaUsage24h = {
  total: number;
  guest: number;
  traveler: number;
  admin: number;
  globalDailyLimit: number;
  enabled: boolean;
  unavailable?: boolean;
};

export const AI_QUOTA_HEADERS = {
  limit: "X-AI-Quota-Limit",
  remaining: "X-AI-Quota-Remaining",
  resetAt: "X-AI-Quota-Reset-At",
  windowHours: "X-AI-Quota-Window-Hours",
} as const;

export const AI_QUOTA_LOW_REMAINING_THRESHOLD = 2;

export const UNLIMITED_AI_QUOTA_SNAPSHOT: AiQuotaSnapshot = {
  enforced: false,
  limit: null,
  remaining: null,
  windowHours: null,
  resetAt: null,
};

const VIETNAM_TZ = "Asia/Ho_Chi_Minh";

function vietnamParts(date: Date): { dateKey: string; hhmm: string; ddmm: string } {
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: VIETNAM_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(formatter.formatToParts(date).map(part => [part.type, part.value]));
  const hour = parts.hour === "24" ? "00" : (parts.hour ?? "00");
  const minute = parts.minute ?? "00";
  const day = parts.day ?? "01";
  const month = parts.month ?? "01";
  const year = parts.year ?? "2026";
  return {
    dateKey: `${year}-${month}-${day}`,
    hhmm: `${hour}:${minute}`,
    ddmm: `${day}/${month}`,
  };
}

/** Formats an ISO timestamp into Vietnam clock (`HH:MM`, or `HH:MM ngày DD/MM` when on a different date). */
export function formatVietnamResetClock(iso: string, now = new Date()): string {
  const target = new Date(iso);
  if (!Number.isFinite(target.getTime())) return "ít phút nữa";
  const nowVn = vietnamParts(now);
  const targetVn = vietnamParts(target);
  return targetVn.dateKey === nowVn.dateKey ? targetVn.hhmm : `${targetVn.hhmm} ngày ${targetVn.ddmm}`;
}

export function formatAiQuotaBlockedMessage(details: AiQuotaBlockDetails, now = new Date()): string {
  if (details.reason === "BURST_LIMIT") {
    return `Bạn đang gửi yêu cầu quá nhanh. Hãy đợi khoảng ${Math.max(1, details.retryAfterSeconds)} giây rồi thử lại.`;
  }
  const clock = formatVietnamResetClock(details.resetAt, now);
  if (details.reason === "GLOBAL_DAILY_LIMIT") {
    return `Hệ thống trợ lý AI đã chạm trần lượt dùng trong 24 giờ qua. Bạn vui lòng thử lại lúc ${clock}.`;
  }
  if (details.reason === "GUEST_NETWORK_LIMIT") {
    return `Mạng của bạn đã dùng hết hạn mức hỏi AI trong ${details.windowHours} giờ qua. Bạn có thể hỏi tiếp lúc ${clock} — hoặc đăng nhập để tiếp tục với hạn mức tài khoản riêng.`;
  }
  if (details.isGuest) {
    return `Bạn đã dùng hết ${details.limit}/${details.limit} lượt hỏi AI trong ${details.windowHours} giờ qua. Bạn có thể hỏi tiếp lúc ${clock} — hoặc đăng nhập để có thêm lượt và lập hành trình.`;
  }
  return `Bạn đã dùng hết ${details.limit}/${details.limit} lượt trợ lý AI trong ${details.windowHours} giờ qua. Lượt tiếp theo mở lại lúc ${clock}.`;
}

export function formatAiQuotaLowRemainingMessage(snapshot: AiQuotaSnapshot, isGuest: boolean): string | null {
  if (!snapshot.enforced || snapshot.remaining === null || snapshot.limit === null || snapshot.windowHours === null) {
    return null;
  }
  if (snapshot.remaining > AI_QUOTA_LOW_REMAINING_THRESHOLD) return null;
  if (snapshot.remaining === 0) {
    const clock = snapshot.resetAt ? formatVietnamResetClock(snapshot.resetAt) : null;
    if (isGuest) {
      return clock
        ? `Bạn đã dùng hết ${snapshot.limit}/${snapshot.limit} lượt hỏi AI trong ${snapshot.windowHours} giờ qua. Lượt tiếp theo mở lại lúc ${clock} — hoặc đăng nhập để có thêm lượt.`
        : `Bạn đã dùng hết ${snapshot.limit}/${snapshot.limit} lượt hỏi AI trong ${snapshot.windowHours} giờ qua. Đăng nhập để có thêm lượt.`;
    }
    return clock
      ? `Bạn đã dùng hết ${snapshot.limit}/${snapshot.limit} lượt trợ lý AI trong ${snapshot.windowHours} giờ qua. Lượt tiếp theo mở lại lúc ${clock}.`
      : `Bạn đã dùng hết ${snapshot.limit}/${snapshot.limit} lượt trợ lý AI trong ${snapshot.windowHours} giờ qua.`;
  }
  const suffix = isGuest ? " — đăng nhập để có thêm lượt và lập hành trình." : ".";
  return `Còn ${snapshot.remaining}/${snapshot.limit} lượt trợ lý AI trong khung ${snapshot.windowHours} giờ${suffix}`;
}

export function applyAiQuotaHeaders(headers: Headers, snapshot: AiQuotaSnapshot | null | undefined): void {
  if (!snapshot || !snapshot.enforced || snapshot.limit === null || snapshot.remaining === null) return;
  headers.set(AI_QUOTA_HEADERS.limit, String(snapshot.limit));
  headers.set(AI_QUOTA_HEADERS.remaining, String(snapshot.remaining));
  if (snapshot.windowHours !== null) headers.set(AI_QUOTA_HEADERS.windowHours, String(snapshot.windowHours));
  if (snapshot.resetAt) headers.set(AI_QUOTA_HEADERS.resetAt, snapshot.resetAt);
}

export function readAiQuotaHeaders(headers: Headers): AiQuotaSnapshot | null {
  const rawLimit = headers.get(AI_QUOTA_HEADERS.limit);
  const rawRemaining = headers.get(AI_QUOTA_HEADERS.remaining);
  if (rawLimit === null || rawRemaining === null) return null;
  const limit = Number(rawLimit);
  const remaining = Number(rawRemaining);
  if (!Number.isInteger(limit) || limit < 1 || !Number.isInteger(remaining) || remaining < 0) return null;
  const rawHours = headers.get(AI_QUOTA_HEADERS.windowHours);
  const windowHours = rawHours !== null && Number.isInteger(Number(rawHours)) && Number(rawHours) >= 1 ? Number(rawHours) : null;
  const resetAt = headers.get(AI_QUOTA_HEADERS.resetAt);
  return {
    enforced: true,
    limit,
    remaining,
    windowHours,
    resetAt: resetAt && Number.isFinite(Date.parse(resetAt)) ? resetAt : null,
  };
}

const VALID_REASONS = new Set<string>(["BURST_LIMIT", "ROLE_WINDOW_LIMIT", "GUEST_NETWORK_LIMIT", "GLOBAL_DAILY_LIMIT"]);

export function extractAiQuotaBlockDetails(details: unknown): AiQuotaBlockDetails | null {
  if (!details || typeof details !== "object") return null;
  const raw = "quota" in details ? (details as { quota?: unknown }).quota : details;
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (
    typeof record.reason !== "string"
    || !VALID_REASONS.has(record.reason)
    || typeof record.limit !== "number"
    || typeof record.windowHours !== "number"
    || typeof record.resetAt !== "string"
    || typeof record.retryAfterSeconds !== "number"
    || typeof record.isGuest !== "boolean"
  ) {
    return null;
  }
  return {
    reason: record.reason as AiQuotaReason,
    limit: record.limit,
    remaining: 0,
    windowHours: record.windowHours,
    resetAt: record.resetAt,
    retryAfterSeconds: record.retryAfterSeconds,
    isGuest: record.isGuest,
  };
}
