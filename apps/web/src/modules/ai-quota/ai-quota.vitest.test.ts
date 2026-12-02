import { createElement } from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { MockLanguageModelV4 } from "ai/test";
import { simulateReadableStream } from "ai";
import { Prisma, type Database } from "@KLTN/db";
import type { AuthorizationDependencies } from "@/server/authorization/guard";
import {
  aiLimitsSettingsSchema,
  DEFAULT_AI_LIMITS_SETTINGS,
  updateSchema,
  type AiLimitsSettings,
} from "../runtime-config/runtime-config-contract";
import {
  AI_QUOTA_ENDPOINTS,
  AI_QUOTA_HEADERS,
  applyAiQuotaHeaders,
  extractAiQuotaBlockDetails,
  formatAiQuotaBlockedMessage,
  formatAiQuotaLowRemainingMessage,
  formatVietnamResetClock,
  readAiQuotaHeaders,
  UNLIMITED_AI_QUOTA_SNAPSHOT,
  type AiQuotaBlockDetails,
  type AiQuotaSnapshot,
} from "./ai-quota-contract";
import { createAiQuotaGuard, resolveAiQuotaNetworkId } from "./ai-quota-service";
import { tripsageChatResponse } from "../tripsage-chat/tripsage-chat-http";
import { TRIP_INFO_FIXTURE } from "../tripsage-chat/tripsage-chat-fixtures";
import { COMPLETE_JOURNEY_FIXTURE } from "../trip-origin/trip-origin-fixtures";
import { fixtureRoutes, planningCandidate, planningNow } from "@/test/planning-fixtures";
import { createQaHttpHandlers } from "../ai/qa-http";
import { QA_INSUFFICIENT_SOURCE_MESSAGE, type QaCompletedTurn } from "../ai/qa-contract";
import { planningResponse } from "../assistant-planning/planning-http";
import { aiEditResponse } from "../trip-edit/ai-edit-http";
import { replanResponse } from "../in-trip/replan-http";
import { analyzePreferencesResponse } from "../preference-extraction/preference-extraction-http";
import { classifyChatError, createTripsageChatFetch } from "../tripsage-chat/tripsage-chat-errors";
import { AssistantHttpTransport } from "@/components/assistant/assistant-http-transport";
import { AssistantController, type AssistantAttempt } from "@/components/assistant/assistant-controller";
import { decideInTripReplanResponse } from "@/lib/in-trip-client";
import { decideAnalyzeTripNeedsResponse } from "@/lib/preference-extraction-client";
import { requestAiTripEdit } from "@/lib/trip-edit-client";
import { resolveAiStreamOutcome } from "../trip-edit/ai-stream-outcome";
import NaturalLanguageInput from "@/app/trips/new/natural-language-input";
import { TripsageChatNotice } from "@/components/tripsage-chat/tripsage-chat-notice";
import { PreferenceExtractionError } from "../preference-extraction/preference-extraction-errors";

type QuotaRow = {
  id: string;
  principalKind: string;
  principalId: string;
  networkId: string | null;
  role: string;
  endpoint: string;
  requestKey: string | null;
  status: string;
  createdAt: Date;
  expiresAt: Date;
};

/**
 * In-memory PostgreSQL ledger simulator matching the exact parameterized Prisma.sql
 * statements executed by `createAiQuotaGuard`.
 */
function createMockQuotaDb(options?: { failTransaction?: Error; failUsage24h?: unknown }) {
  const rows: QuotaRow[] = [];

  const handleQueryRaw = async (sqlObj: Prisma.Sql) => {
    const text = sqlObj.strings.join(" ");
    const values = sqlObj.values;

    if (text.includes("pg_advisory_xact_lock")) {
      return [{ locked: "1" }];
    }
    if (text.includes("clock_timestamp()")) {
      return [{ now: new Date() }];
    }
    if (text.includes("SELECT id, status FROM")) {
      const [principalKind, principalId, endpoint, requestKey] = values as [string, string, string, string];
      const hit = rows.find(
        row =>
          row.principalKind === principalKind &&
          row.principalId === principalId &&
          row.endpoint === endpoint &&
          row.requestKey === requestKey,
      );
      return hit ? [{ id: hit.id, status: hit.status }] : [];
    }
    if (text.includes("GROUP BY role")) {
      if (options?.failUsage24h) throw options.failUsage24h;
      const [dailyStart] = values as [Date];
      const counts = new Map<string, number>();
      for (const row of rows) {
        if ((row.status === "RESERVED" || row.status === "COMMITTED") && row.createdAt.getTime() > dailyStart.getTime()) {
          counts.set(row.role, (counts.get(row.role) ?? 0) + 1);
        }
      }
      return [...counts.entries()].map(([role, count]) => ({ role, count: BigInt(count) }));
    }
    if (text.includes("SELECT COUNT(*)::bigint AS used")) {
      let filtered: QuotaRow[] = [];
      if (text.includes('"principalKind" =')) {
        const [principalKind, principalId, cutoff] = values as [string, string, Date];
        filtered = rows.filter(
          row =>
            row.principalKind === principalKind &&
            row.principalId === principalId &&
            (row.status === "RESERVED" || row.status === "COMMITTED") &&
            row.createdAt.getTime() > cutoff.getTime(),
        );
      } else if (text.includes("role = 'GUEST' AND \"networkId\" =")) {
        const [networkId, cutoff] = values as [string, Date];
        filtered = rows.filter(
          row =>
            row.role === "GUEST" &&
            row.networkId === networkId &&
            (row.status === "RESERVED" || row.status === "COMMITTED") &&
            row.createdAt.getTime() > cutoff.getTime(),
        );
      } else if (text.includes("role IN ('GUEST', 'TRAVELER')")) {
        const [cutoff] = values as [Date];
        filtered = rows.filter(
          row =>
            (row.role === "GUEST" || row.role === "TRAVELER") &&
            (row.status === "RESERVED" || row.status === "COMMITTED") &&
            row.createdAt.getTime() > cutoff.getTime(),
        );
      }
      const oldest = filtered.reduce<Date | null>(
        (min, row) => (!min || row.createdAt.getTime() < min.getTime() ? row.createdAt : min),
        null,
      );
      return [{ used: BigInt(filtered.length), oldest }];
    }
    throw new Error(`Unexpected $queryRaw SQL in test simulator: ${text}`);
  };

  const handleExecuteRaw = async (sqlObj: Prisma.Sql) => {
    const text = sqlObj.strings.join(" ");
    const values = sqlObj.values;

    if (text.includes("SET status = 'RELEASED' WHERE status = 'RESERVED'")) {
      const [staleCutoff] = values as [Date];
      let updated = 0;
      for (const row of rows) {
        if (row.status === "RESERVED" && row.createdAt.getTime() <= staleCutoff.getTime()) {
          row.status = "RELEASED";
          updated += 1;
        }
      }
      return updated;
    }
    if (text.includes("DELETE FROM")) {
      const [now] = values as [Date];
      let removed = 0;
      for (let i = rows.length - 1; i >= 0 && removed < 200; i -= 1) {
        if (rows[i]!.expiresAt.getTime() <= now.getTime()) {
          rows.splice(i, 1);
          removed += 1;
        }
      }
      return removed;
    }
    if (text.includes("SET status = 'RESERVED', role =")) {
      const [role, networkId, createdAt, expiresAt, id] = values as [string, string | null, Date, Date, string];
      const hit = rows.find(row => row.id === id);
      if (hit) {
        hit.status = "RESERVED";
        hit.role = role;
        hit.networkId = networkId;
        hit.createdAt = createdAt;
        hit.expiresAt = expiresAt;
        return 1;
      }
      return 0;
    }
    if (text.includes("INSERT INTO")) {
      const [id, principalKind, principalId, networkId, role, endpoint, requestKey, createdAt, expiresAt] = values as [
        string,
        string,
        string,
        string | null,
        string,
        string,
        string | null,
        Date,
        Date,
      ];
      rows.push({
        id,
        principalKind,
        principalId,
        networkId,
        role,
        endpoint,
        requestKey,
        status: "RESERVED",
        createdAt,
        expiresAt,
      });
      return 1;
    }
    if (text.includes("SET status =") && text.includes("AND status = 'RESERVED'")) {
      const [nextStatus, eventId] = values as [string, string];
      const hit = rows.find(row => row.id === eventId && row.status === "RESERVED");
      if (hit) {
        hit.status = nextStatus;
        return 1;
      }
      return 0;
    }
    throw new Error(`Unexpected $executeRaw SQL in test simulator: ${text}`);
  };

  const tx = {
    $queryRaw: handleQueryRaw,
    $executeRaw: handleExecuteRaw,
  };

  const db = {
    $queryRaw: handleQueryRaw,
    $executeRaw: handleExecuteRaw,
    $transaction: async <T>(fn: (client: typeof tx) => Promise<T>): Promise<T> => {
      if (options?.failTransaction) throw options.failTransaction;
      const snapshot = rows.map(row => ({ ...row }));
      try {
        return await fn(tx);
      } catch (error) {
        rows.length = 0;
        rows.push(...snapshot);
        throw error;
      }
    },
  } as unknown as Pick<Database, "$transaction" | "$queryRaw" | "$executeRaw">;

  return { db, rows };
}

const NET_A = "a".repeat(64);
const NET_B = "b".repeat(64);

function makeGuard(initialSettings: Partial<AiLimitsSettings> = {}, startIso = "2026-12-02T03:00:00.000Z", dbOpts?: { failTransaction?: Error; failUsage24h?: unknown }) {
  let nowMs = Date.parse(startIso);
  let settings: AiLimitsSettings = { ...DEFAULT_AI_LIMITS_SETTINGS, ...initialSettings };
  const sim = createMockQuotaDb(dbOpts);
  const guard = createAiQuotaGuard({
    db: sim.db,
    settings: async () => settings,
    now: () => new Date(nowMs),
  });
  return {
    guard,
    rows: sim.rows,
    advanceMs: (ms: number) => { nowMs += ms; },
    setNow: (iso: string) => { nowMs = Date.parse(iso); },
    setSettings: (patch: Partial<AiLimitsSettings>) => { settings = { ...settings, ...patch }; },
    now: () => new Date(nowMs),
  };
}

function authAs(userId: string, role: "TRAVELER" | "ADMIN" = "TRAVELER"): AuthorizationDependencies {
  return {
    database: {
      user: {
        findUnique: async () => ({ id: userId, role, status: "ACTIVE" }),
      },
    },
    resolveSession: async () => ({ user: { id: userId } }),
  } as unknown as AuthorizationDependencies;
}

afterEach(() => vi.restoreAllMocks());

describe("AI_LIMITS runtime config schema & bounds (ADR-68)", () => {
  it("enforces owner-approved defaults and rejects out-of-range or unknown fields", () => {
    expect(DEFAULT_AI_LIMITS_SETTINGS).toEqual({
      enabled: true,
      guestMaxMessages: 100,
      guestWindowHours: 5,
      guestNetworkMaxMessages: 200,
      travelerMaxMessages: 300,
      travelerWindowHours: 5,
      adminMaxMessages: 0,
      adminWindowHours: 5,
      globalDailyMaxMessages: 10_000,
      burstPerMinute: 8,
    });
    expect(aiLimitsSettingsSchema.parse(DEFAULT_AI_LIMITS_SETTINGS)).toEqual(DEFAULT_AI_LIMITS_SETTINGS);

    expect(aiLimitsSettingsSchema.safeParse({ ...DEFAULT_AI_LIMITS_SETTINGS, guestMaxMessages: -1 }).success).toBe(false);
    expect(aiLimitsSettingsSchema.safeParse({ ...DEFAULT_AI_LIMITS_SETTINGS, travelerMaxMessages: 100_001 }).success).toBe(false);
    expect(aiLimitsSettingsSchema.safeParse({ ...DEFAULT_AI_LIMITS_SETTINGS, guestWindowHours: 0 }).success).toBe(false);
    expect(aiLimitsSettingsSchema.safeParse({ ...DEFAULT_AI_LIMITS_SETTINGS, travelerWindowHours: 169 }).success).toBe(false);
    expect(aiLimitsSettingsSchema.safeParse({ ...DEFAULT_AI_LIMITS_SETTINGS, burstPerMinute: 2.5 }).success).toBe(false);
    expect(aiLimitsSettingsSchema.safeParse({ ...DEFAULT_AI_LIMITS_SETTINGS, unknownField: 1 }).success).toBe(false);

    expect(updateSchema.safeParse({ service: "AI_LIMITS", changes: { enabled: false, travelerMaxMessages: 50, travelerWindowHours: 24 } }).success).toBe(true);
    expect(updateSchema.safeParse({ service: "AI_LIMITS", changes: { guestWindowHours: 200 } }).success).toBe(false);
  });
});

describe("AI quota client-safe contract & formatting", () => {
  it("formats Vietnam reset clock in Asia/Ho_Chi_Minh for same-day and next-day timestamps", () => {
    const now = new Date("2026-12-02T03:00:00.000Z"); // 10:00 VN
    expect(formatVietnamResetClock("2026-12-02T08:40:00.000Z", now)).toBe("15:40");
    expect(formatVietnamResetClock("2026-12-02T18:15:00.000Z", now)).toBe("01:15 ngày 03/12");
    expect(formatVietnamResetClock("not-a-date", now)).toBe("ít phút nữa");
  });

  it("formats blocked and low-remaining Vietnamese copy cleanly", () => {
    const now = new Date("2026-12-02T03:00:00.000Z");
    const base: AiQuotaBlockDetails = {
      reason: "ROLE_WINDOW_LIMIT",
      limit: 100,
      remaining: 0,
      windowHours: 5,
      resetAt: "2026-12-02T08:00:00.000Z",
      retryAfterSeconds: 18000,
      isGuest: true,
    };
    expect(formatAiQuotaBlockedMessage(base, now)).toContain("100/100");
    expect(formatAiQuotaBlockedMessage(base, now)).toContain("15:00");
    expect(formatAiQuotaBlockedMessage(base, now)).toContain("đăng nhập");
    expect(formatAiQuotaBlockedMessage({ ...base, isGuest: false, limit: 300 }, now)).toContain("300/300");
    expect(formatAiQuotaBlockedMessage({ ...base, reason: "GUEST_NETWORK_LIMIT" }, now)).toContain("Mạng của bạn");
    expect(formatAiQuotaBlockedMessage({ ...base, reason: "GLOBAL_DAILY_LIMIT" }, now)).toContain("24 giờ");
    expect(formatAiQuotaBlockedMessage({ ...base, reason: "BURST_LIMIT", retryAfterSeconds: 17 }, now)).toContain("17 giây");

    expect(formatAiQuotaLowRemainingMessage(UNLIMITED_AI_QUOTA_SNAPSHOT, false)).toBeNull();
    expect(formatAiQuotaLowRemainingMessage({ enforced: true, limit: 100, remaining: 3, windowHours: 5, resetAt: null }, true)).toBeNull();
    expect(formatAiQuotaLowRemainingMessage({ enforced: true, limit: 100, remaining: 2, windowHours: 5, resetAt: null }, true)).toContain("Còn 2/100");
    expect(formatAiQuotaLowRemainingMessage({ enforced: true, limit: 300, remaining: 1, windowHours: 5, resetAt: null }, false)).toContain("Còn 1/300");
  });

  it("round-trips quota headers and validates block details strictly", () => {
    const headers = new Headers();
    const snap: AiQuotaSnapshot = {
      enforced: true,
      limit: 300,
      remaining: 2,
      windowHours: 5,
      resetAt: "2026-12-02T08:00:00.000Z",
    };
    applyAiQuotaHeaders(headers, snap);
    expect(headers.get(AI_QUOTA_HEADERS.limit)).toBe("300");
    expect(headers.get(AI_QUOTA_HEADERS.remaining)).toBe("2");
    expect(readAiQuotaHeaders(headers)).toEqual(snap);

    const unlimitedHeaders = new Headers();
    applyAiQuotaHeaders(unlimitedHeaders, UNLIMITED_AI_QUOTA_SNAPSHOT);
    expect(readAiQuotaHeaders(unlimitedHeaders)).toBeNull();

    expect(extractAiQuotaBlockDetails({
      quota: {
        reason: "ROLE_WINDOW_LIMIT",
        limit: 300,
        remaining: 0,
        windowHours: 5,
        resetAt: "2026-12-02T08:00:00.000Z",
        retryAfterSeconds: 120,
        isGuest: false,
      },
    })).toMatchObject({ reason: "ROLE_WINDOW_LIMIT", limit: 300, remaining: 0, isGuest: false });
    expect(extractAiQuotaBlockDetails({ quota: { reason: "BOGUS" } })).toBeNull();
  });
});

describe("Durable AI quota guard (createAiQuotaGuard & resolveAiQuotaNetworkId)", () => {
  it("enforces sliding window expiry down to the exact second", async () => {
    const h = makeGuard({ travelerMaxMessages: 2, travelerWindowHours: 1, burstPerMinute: 0 });
    const r1 = await h.guard.reserve({ principalKind: "USER", principalId: "u1", role: "TRAVELER", endpoint: "ai_chat", requestKey: "k1" });
    await r1.commit();
    expect(r1.snapshot).toMatchObject({ enforced: true, limit: 2, remaining: 1, windowHours: 1 });

    h.advanceMs(60_000);
    const r2 = await h.guard.reserve({ principalKind: "USER", principalId: "u1", role: "TRAVELER", endpoint: "ai_chat", requestKey: "k2" });
    await r2.commit();
    expect(r2.snapshot.remaining).toBe(0);

    // 1 second before the first turn expires (T0 + 3599s) -> still blocked
    h.advanceMs(3_539_000);
    await expect(
      h.guard.reserve({ principalKind: "USER", principalId: "u1", role: "TRAVELER", endpoint: "ai_chat", requestKey: "k3" }),
    ).rejects.toMatchObject({
      code: "RATE_LIMITED",
      status: 429,
      details: {
        retryAfterSeconds: 1,
        quota: {
          reason: "ROLE_WINDOW_LIMIT",
          limit: 2,
          remaining: 0,
          windowHours: 1,
          resetAt: "2026-12-02T04:00:00.000Z",
          isGuest: false,
        },
      },
    });

    // Exactly 1 second later (T0 + 3600s) -> oldest event drops out, turn succeeds!
    h.advanceMs(1_000);
    const r3 = await h.guard.reserve({ principalKind: "USER", principalId: "u1", role: "TRAVELER", endpoint: "ai_chat", requestKey: "k3" });
    await r3.commit();
    expect(r3.snapshot.remaining).toBe(0);
    expect(r3.snapshot.resetAt).toBe("2026-12-02T04:01:00.000Z");
  });

  it("enforces 60-second anti-spam burst cap and unblocks cleanly once 60s passes", async () => {
    const h = makeGuard({ burstPerMinute: 2, travelerMaxMessages: 300 });
    await (await h.guard.reserve({ principalKind: "USER", principalId: "u1", role: "TRAVELER", endpoint: "ai_chat", requestKey: "b1" })).commit();
    h.advanceMs(10_000);
    await (await h.guard.reserve({ principalKind: "USER", principalId: "u1", role: "TRAVELER", endpoint: "ai_chat", requestKey: "b2" })).commit();
    h.advanceMs(10_000);

    await expect(
      h.guard.reserve({ principalKind: "USER", principalId: "u1", role: "TRAVELER", endpoint: "ai_chat", requestKey: "b3" }),
    ).rejects.toMatchObject({
      code: "RATE_LIMITED",
      status: 429,
      details: {
        retryAfterSeconds: 40,
        quota: { reason: "BURST_LIMIT", limit: 2, remaining: 0 },
      },
    });

    h.advanceMs(40_000);
    const r3 = await h.guard.reserve({ principalKind: "USER", principalId: "u1", role: "TRAVELER", endpoint: "ai_chat", requestKey: "b3" });
    await r3.commit();
    expect(r3.snapshot.enforced).toBe(true);
  });

  it("pairs Guest cookie quota with 2x networkId cap to block cookie-clearing / Incognito evasion", async () => {
    const h = makeGuard({ guestMaxMessages: 2, guestNetworkMaxMessages: 3, guestWindowHours: 5, burstPerMinute: 0 });
    await (await h.guard.reserve({ principalKind: "GUEST", principalId: "guest-cookie-1", role: "GUEST", endpoint: "ai_ask", networkId: NET_A, requestKey: "g1" })).commit();
    await (await h.guard.reserve({ principalKind: "GUEST", principalId: "guest-cookie-1", role: "GUEST", endpoint: "ai_ask", networkId: NET_A, requestKey: "g2" })).commit();

    // Cookie 1 hits personal limit
    await expect(
      h.guard.reserve({ principalKind: "GUEST", principalId: "guest-cookie-1", role: "GUEST", endpoint: "ai_ask", networkId: NET_A, requestKey: "g3" }),
    ).rejects.toMatchObject({
      status: 429,
      details: { quota: { reason: "ROLE_WINDOW_LIMIT", limit: 2, isGuest: true } },
    });

    // User clears cookie / opens Incognito on the same Wi-Fi (NET_A) -> gets 1 remaining network slot, then blocked by network cap
    const incognito1 = await h.guard.reserve({ principalKind: "GUEST", principalId: "guest-cookie-2", role: "GUEST", endpoint: "ai_ask", networkId: NET_A, requestKey: "g4" });
    await incognito1.commit();
    expect(incognito1.snapshot).toMatchObject({ limit: 3, remaining: 0 });

    await expect(
      h.guard.reserve({ principalKind: "GUEST", principalId: "guest-cookie-2", role: "GUEST", endpoint: "ai_ask", networkId: NET_A, requestKey: "g5" }),
    ).rejects.toMatchObject({
      status: 429,
      details: { quota: { reason: "GUEST_NETWORK_LIMIT", limit: 3, isGuest: true } },
    });

    // Guest on another network (NET_B) is unaffected
    const otherNet = await h.guard.reserve({ principalKind: "GUEST", principalId: "guest-cookie-3", role: "GUEST", endpoint: "ai_ask", networkId: NET_B, requestKey: "g6" });
    await otherNet.commit();
    expect(otherNet.snapshot.remaining).toBe(1);
  });

  it("shares one TRAVELER quota pool across all 6 covered endpoints", async () => {
    const h = makeGuard({ travelerMaxMessages: 6, burstPerMinute: 0 });
    for (let i = 0; i < AI_QUOTA_ENDPOINTS.length; i += 1) {
      const res = await h.guard.reserve({
        principalKind: "USER",
        principalId: "traveler-1",
        role: "TRAVELER",
        endpoint: AI_QUOTA_ENDPOINTS[i]!,
        requestKey: `ep-${i}`,
      });
      await res.commit();
      expect(res.snapshot.remaining).toBe(6 - (i + 1));
    }

    await expect(
      h.guard.reserve({
        principalKind: "USER",
        principalId: "traveler-1",
        role: "TRAVELER",
        endpoint: "trip_req_analyze",
        requestKey: "ep-over",
      }),
    ).rejects.toMatchObject({
      status: 429,
      details: { quota: { reason: "ROLE_WINDOW_LIMIT", limit: 6, remaining: 0 } },
    });
  });

  it("exempts ADMIN by default (adminMaxMessages=0) and enforces optional Admin cap when > 0", async () => {
    const h = makeGuard({ adminMaxMessages: 0, globalDailyMaxMessages: 1, burstPerMinute: 1 });
    // Fill global ceiling with a traveler
    await (await h.guard.reserve({ principalKind: "USER", principalId: "u1", role: "TRAVELER", endpoint: "ai_chat", requestKey: "t1" })).commit();

    // Exempt Admin bypasses burst, role window, and global cap without inserting rows
    for (let i = 0; i < 3; i += 1) {
      const adminRes = await h.guard.reserve({ principalKind: "USER", principalId: "admin-1", role: "ADMIN", endpoint: "ai_chat", requestKey: `a-${i}` });
      await adminRes.commit();
      expect(adminRes.snapshot).toEqual(UNLIMITED_AI_QUOTA_SNAPSHOT);
      expect(adminRes.eventId).toBeNull();
    }
    expect(h.rows).toHaveLength(1);

    // Admin sets explicit Admin cap = 2
    h.setSettings({ adminMaxMessages: 2, burstPerMinute: 0 });
    await (await h.guard.reserve({ principalKind: "USER", principalId: "admin-1", role: "ADMIN", endpoint: "ai_chat", requestKey: "ac-1" })).commit();
    await (await h.guard.reserve({ principalKind: "USER", principalId: "admin-1", role: "ADMIN", endpoint: "ai_chat", requestKey: "ac-2" })).commit();
    await expect(
      h.guard.reserve({ principalKind: "USER", principalId: "admin-1", role: "ADMIN", endpoint: "ai_chat", requestKey: "ac-3" }),
    ).rejects.toMatchObject({
      status: 429,
      details: { quota: { reason: "ROLE_WINDOW_LIMIT", limit: 2 } },
    });

    const stats = await h.guard.usage24h();
    expect(stats).toMatchObject({ total: 1, guest: 0, traveler: 1, admin: 2, globalDailyLimit: 1, enabled: true });
  });

  it("enforces globalDailyMaxMessages across GUEST + TRAVELER", async () => {
    const h = makeGuard({ globalDailyMaxMessages: 2, burstPerMinute: 0 });
    await (await h.guard.reserve({ principalKind: "GUEST", principalId: "g1", role: "GUEST", endpoint: "ai_ask", networkId: NET_A, requestKey: "g1" })).commit();
    await (await h.guard.reserve({ principalKind: "USER", principalId: "u1", role: "TRAVELER", endpoint: "ai_chat", requestKey: "u1" })).commit();

    await expect(
      h.guard.reserve({ principalKind: "USER", principalId: "u2", role: "TRAVELER", endpoint: "ai_chat", requestKey: "u2" }),
    ).rejects.toMatchObject({
      status: 429,
      details: { quota: { reason: "GLOBAL_DAILY_LIMIT", limit: 2, windowHours: 24 } },
    });
  });

  it("never double-charges idempotent replays and refunds turns released on 5xx/timeout", async () => {
    const h = makeGuard({ travelerMaxMessages: 2, burstPerMinute: 0 });
    const first = await h.guard.reserve({ principalKind: "USER", principalId: "u1", role: "TRAVELER", endpoint: "ai_chat", requestKey: "same-key" });
    await first.commit();
    const replay = await h.guard.reserve({ principalKind: "USER", principalId: "u1", role: "TRAVELER", endpoint: "ai_chat", requestKey: "same-key" });
    expect(replay.replayed).toBe(true);
    expect(replay.eventId).toBe(first.eventId);
    expect(replay.snapshot.remaining).toBe(1);
    expect(h.rows).toHaveLength(1);

    // 5xx/timeout refunds turn via release(), and retrying with same requestKey reactivates cleanly
    const failedTurn = await h.guard.reserve({ principalKind: "USER", principalId: "u1", role: "TRAVELER", endpoint: "ai_chat", requestKey: "retry-after-5xx" });
    await failedTurn.release();
    expect(h.rows.find(row => row.id === failedTurn.eventId)?.status).toBe("RELEASED");

    const retried = await h.guard.reserve({ principalKind: "USER", principalId: "u1", role: "TRAVELER", endpoint: "ai_chat", requestKey: "retry-after-5xx" });
    expect(retried.replayed).toBe(false);
    expect(retried.snapshot.remaining).toBe(0);
    await retried.commit();
    expect(h.rows).toHaveLength(2);
  });

  it("releases stale RESERVED leases older than 6 minutes automatically", async () => {
    const h = makeGuard({ travelerMaxMessages: 1, burstPerMinute: 0 });
    // Crashed lambda leaves a RESERVED slot without committing or releasing
    await h.guard.reserve({ principalKind: "USER", principalId: "u1", role: "TRAVELER", endpoint: "ai_chat", requestKey: "crashed" });
    h.advanceMs(6 * 60 * 1000 + 1_000);

    const fresh = await h.guard.reserve({ principalKind: "USER", principalId: "u1", role: "TRAVELER", endpoint: "ai_chat", requestKey: "after-crash" });
    await fresh.commit();
    expect(fresh.snapshot.remaining).toBe(0);
  });

  it("gives a capped Guest a fresh independent quota after signing in as TRAVELER", async () => {
    const h = makeGuard({ guestMaxMessages: 1, travelerMaxMessages: 3, burstPerMinute: 0 });
    await (await h.guard.reserve({ principalKind: "GUEST", principalId: "guest-1", role: "GUEST", endpoint: "ai_ask", networkId: NET_A, requestKey: "g1" })).commit();
    await expect(
      h.guard.reserve({ principalKind: "GUEST", principalId: "guest-1", role: "GUEST", endpoint: "ai_ask", networkId: NET_A, requestKey: "g2" }),
    ).rejects.toMatchObject({ status: 429 });

    const traveler = await h.guard.reserve({ principalKind: "USER", principalId: "traveler-new", role: "TRAVELER", endpoint: "ai_chat", requestKey: "u1" });
    await traveler.commit();
    expect(traveler.snapshot).toMatchObject({ limit: 3, remaining: 2 });
  });

  it("applies Admin CMS config changes immediately on the next request", async () => {
    const h = makeGuard({ travelerMaxMessages: 1, burstPerMinute: 0 });
    await (await h.guard.reserve({ principalKind: "USER", principalId: "u1", role: "TRAVELER", endpoint: "ai_chat", requestKey: "c1" })).commit();
    await expect(
      h.guard.reserve({ principalKind: "USER", principalId: "u1", role: "TRAVELER", endpoint: "ai_chat", requestKey: "c2" }),
    ).rejects.toMatchObject({ status: 429 });

    // Admin raises limit -> immediately unblocked
    h.setSettings({ travelerMaxMessages: 5 });
    const raised = await h.guard.reserve({ principalKind: "USER", principalId: "u1", role: "TRAVELER", endpoint: "ai_chat", requestKey: "c2" });
    await raised.commit();
    expect(raised.snapshot).toMatchObject({ limit: 5, remaining: 3 });

    // Admin turns off master toggle -> unlimited immediately
    h.setSettings({ enabled: false });
    const disabledRes = await h.guard.reserve({ principalKind: "USER", principalId: "u1", role: "TRAVELER", endpoint: "ai_chat", requestKey: "c3" });
    expect(disabledRes.snapshot).toEqual(UNLIMITED_AI_QUOTA_SNAPSHOT);
  });

  it("fails closed with 503 AI_QUOTA_UNAVAILABLE when DB fails and degrades usage24h cleanly on P2021", async () => {
    const broken = makeGuard({}, "2026-12-02T03:00:00.000Z", {
      failTransaction: new Error("connection refused"),
      failUsage24h: Object.assign(new Error("relation does not exist"), { code: "P2021" }),
    });
    await expect(
      broken.guard.reserve({ principalKind: "USER", principalId: "u1", role: "TRAVELER", endpoint: "ai_chat" }),
    ).rejects.toMatchObject({ code: "AI_QUOTA_UNAVAILABLE", status: 503 });

    expect(await broken.guard.usage24h()).toMatchObject({
      total: 0,
      guest: 0,
      traveler: 0,
      admin: 0,
      unavailable: true,
    });
  });

  it("resolves Guest networkId strictly on Vercel and falls back safely to local-dev on LOCAL", () => {
    const secret = "test-hmac-secret-at-least-32-chars!!";
    const localDefault = resolveAiQuotaNetworkId({ headers: new Headers(), vercel: false });
    expect(localDefault).toMatch(/^[a-f0-9]{64}$/);
    expect(resolveAiQuotaNetworkId({ headers: new Headers(), vercel: false })).toBe(localDefault);

    const localNamed = resolveAiQuotaNetworkId({ headers: new Headers(), vercel: false, localNetworkId: "qa-dev-box" });
    expect(localNamed).toMatch(/^[a-f0-9]{64}$/);
    expect(localNamed).not.toBe(localDefault);

    // Vercel: fails closed without secret or valid x-vercel-forwarded-for, normalizes IPv6 /64
    expect(() => resolveAiQuotaNetworkId({ headers: new Headers({ "x-vercel-forwarded-for": "203.0.113.1" }), vercel: true })).toThrow(/không khả dụng/i);
    expect(() => resolveAiQuotaNetworkId({ headers: new Headers(), secret, vercel: true })).toThrow(/không khả dụng/i);
    const v6a = resolveAiQuotaNetworkId({ headers: new Headers({ "x-vercel-forwarded-for": "2001:db8:abcd:1::10" }), secret, vercel: true });
    const v6b = resolveAiQuotaNetworkId({ headers: new Headers({ "x-vercel-forwarded-for": "2001:db8:abcd:1::ffff" }), secret, vercel: true });
    expect(v6a).toBe(v6b);
  });
});

describe("HTTP handler integration across all 6 covered AI routes", () => {
  it("POST /api/ai/chat attaches quota headers on 200, refunds on error, and returns 429 + Retry-After when capped", async () => {
    const h = makeGuard({ travelerMaxMessages: 1, burstPerMinute: 0 });
    const usage = { inputTokens: { total: 3, noCache: 3, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 3, text: 3, reasoning: 0 } };
    const okModel = new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: "stream-start", warnings: [] },
            { type: "text-start", id: "t" },
            { type: "text-delta", id: "t", delta: "Chào bạn!" },
            { type: "text-end", id: "t" },
            { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage },
          ] as never[],
        }),
      }),
    });
    const chatReq = (id: string) =>
      new Request("https://app.test/api/ai/chat", {
        method: "POST",
        headers: { origin: "https://app.test", "content-type": "application/json" },
        body: JSON.stringify({
          messages: [{ id, role: "user", parts: [{ type: "text", text: "Hà Giang có gì đẹp?" }] }],
          journey: COMPLETE_JOURNEY_FIXTURE,
          tripInfo: TRIP_INFO_FIXTURE,
        }),
      });
    const planning = () => ({
      candidates: async () => [planningCandidate("a"), planningCandidate("b")],
      routes: {
        route: fixtureRoutes.route,
        coordinateRoute: async () => ({ status: "VERIFIED" as const, reason: null, durationSeconds: 3600, distanceMeters: 50_000, provider: "STADIA_MAPS" as const }),
      },
      now: () => planningNow,
    });

    // Provider error before stream starts refunds the turn
    const errRes = await tripsageChatResponse(chatReq("m-err"), {
      authorization: authAs("u-chat"),
      model: async () => { throw new Error("provider down"); },
      env: { TRIPSAGE_CHAT_ENABLED: "true" },
      planning,
      quota: h.guard,
    });
    expect(errRes.status).toBe(503);
    expect(h.rows[0]?.status).toBe("RELEASED");

    // Next valid request succeeds with X-AI-Quota headers
    const okRes = await tripsageChatResponse(chatReq("m-ok"), {
      authorization: authAs("u-chat"),
      model: async () => okModel,
      env: { TRIPSAGE_CHAT_ENABLED: "true" },
      planning,
      quota: h.guard,
    });
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get(AI_QUOTA_HEADERS.limit)).toBe("1");
    expect(okRes.headers.get(AI_QUOTA_HEADERS.remaining)).toBe("0");
    await okRes.text();

    // Subsequent request returns 429 with Retry-After & structured quota details
    const blockedRes = await tripsageChatResponse(chatReq("m-blocked"), {
      authorization: authAs("u-chat"),
      model: async () => okModel,
      env: { TRIPSAGE_CHAT_ENABLED: "true" },
      planning,
      quota: h.guard,
    });
    expect(blockedRes.status).toBe(429);
    expect(Number(blockedRes.headers.get("Retry-After"))).toBeGreaterThan(0);
    const blockedBody = await blockedRes.json() as { error: { code: string; message: string; details: unknown } };
    expect(blockedBody.error.code).toBe("RATE_LIMITED");
    expect(blockedBody.error.message).toContain("1/1");
    expect(extractAiQuotaBlockDetails(blockedBody.error.details)).toMatchObject({ reason: "ROLE_WINDOW_LIMIT", limit: 1, remaining: 0 });
  });

  it("POST /api/ai/ask enforces Guest quota, refunds on provider throw, and returns 429 with Vietnam clock", async () => {
    const h = makeGuard({ guestMaxMessages: 1, burstPerMinute: 0 });
    const completed: QaCompletedTurn = {
      conversationId: "conv1",
      turnId: "turn1",
      turnState: "COMPLETED",
      context: { type: "GENERAL" },
      status: "INSUFFICIENT_SOURCE",
      answerParts: [],
      citations: [],
      message: QA_INSUFFICIENT_SOURCE_MESSAGE,
    };
    const makeReq = (key: string) =>
      new Request("https://app.test/api/ai/ask", {
        method: "POST",
        headers: { origin: "https://app.test", "content-type": "application/json", "Idempotency-Key": key },
        body: JSON.stringify({ question: "Đèo Mã Pí Lèng dài bao nhiêu km?" }),
      });

    let failOnce = true;
    const handlers = createQaHttpHandlers({
      enabled: () => true,
      resolve: async () => ({ kind: "GUEST", id: "guest-1", role: "GUEST", networkId: NET_A }),
      quota: h.guard,
      ask: async () => {
        if (failOnce) {
          failOnce = false;
          throw new Error("provider timeout");
        }
        return { data: completed, replayed: false };
      },
      history: async () => [],
      delete: async () => undefined,
    });

    // First call throws -> refunded
    const failed = await handlers.ask(makeReq("ask-key-1"));
    expect(failed.status).toBe(503);
    expect(h.rows[0]?.status).toBe("RELEASED");

    // Retry succeeds -> headers present
    const ok = await handlers.ask(makeReq("ask-key-1"));
    expect(ok.status).toBe(200);
    expect(ok.headers.get(AI_QUOTA_HEADERS.limit)).toBe("1");
    expect(ok.headers.get(AI_QUOTA_HEADERS.remaining)).toBe("0");

    // Second question -> 429 with structured quota & Retry-After
    const blocked = await handlers.ask(makeReq("ask-key-2"));
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThan(0);
    const body = await blocked.json() as { error: { code: string; message: string; details: unknown } };
    expect(body.error.code).toBe("RATE_LIMITED");
    expect(body.error.message).toContain("đăng nhập");
    expect(extractAiQuotaBlockDetails(body.error.details)).toMatchObject({ reason: "ROLE_WINDOW_LIMIT", isGuest: true });
  });

  it("POST /api/ai/planning charges TURN/LOCATION, skips START, and blocks when capped", async () => {
    const h = makeGuard({ travelerMaxMessages: 1, burstPerMinute: 0 });
    const makeReq = (body: unknown, key: string) =>
      new Request("https://app.test/api/ai/planning", {
        method: "POST",
        headers: { origin: "https://app.test", "content-type": "application/json", "Idempotency-Key": key },
        body: JSON.stringify(body),
      });

    const v2 = vi.fn(async () => ({ ok: true }));
    const deps = { authorization: authAs("u-plan"), quota: h.guard, v2 };

    // START does not consume quota
    const startRes = await planningResponse(makeReq({ action: "ASSISTANT_V2", operation: "START", context: { type: "GENERAL" } }, "plan-start-1"), deps);
    expect(startRes.status).toBe(200);
    expect(startRes.headers.get(AI_QUOTA_HEADERS.limit)).toBeNull();
    expect(h.rows).toHaveLength(0);

    // TURN consumes quota
    const sessionId = "11111111-1111-4111-8111-111111111111";
    const turn1 = await planningResponse(makeReq({ action: "ASSISTANT_V2", operation: "TURN", sessionId, text: "Đi 3 ngày" }, "plan-turn-1"), deps);
    expect(turn1.status).toBe(200);
    expect(turn1.headers.get(AI_QUOTA_HEADERS.remaining)).toBe("0");

    // Second TURN is blocked with 429
    const turn2 = await planningResponse(makeReq({ action: "ASSISTANT_V2", operation: "TURN", sessionId, text: "Đổi sang 4 ngày" }, "plan-turn-2"), deps);
    expect(turn2.status).toBe(429);
    expect(Number(turn2.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(v2).toHaveBeenCalledTimes(2);
  });

  it("POST /api/trips/[id]/edits/ai, /in-trip/replan, and /trip-requirements/analyze share quota and return 429 with Retry-After", async () => {
    const h = makeGuard({ travelerMaxMessages: 1, burstPerMinute: 0 });
    const authorization = authAs("u-shared");

    // 1. Spend the sole turn on /api/trip-requirements/analyze
    const analyzeReq = (text: string) =>
      new Request("https://app.test/api/trip-requirements/analyze", {
        method: "POST",
        headers: { origin: "https://app.test", "content-type": "application/json" },
        body: JSON.stringify({ text }),
      });

    // Provider error on analyze refunds cleanly
    const failedAnalyze = await analyzePreferencesResponse(analyzeReq("Đi Hà Giang 3 ngày xe máy"), {
      authorization,
      quota: h.guard,
      llm: { complete: async () => { throw new PreferenceExtractionError("PROVIDER_UNAVAILABLE", true, { providerStatus: 503 }); } },
      now: () => new Date("2026-12-02T03:00:00.000Z"),
    });
    expect(failedAnalyze.status).toBe(503);
    expect(h.rows[0]?.status).toBe("RELEASED");

    const okAnalyze = await analyzePreferencesResponse(analyzeReq("Đi Hà Giang 3 ngày xe máy"), {
      authorization,
      quota: h.guard,
      llm: {
        complete: async () => ({
          model: "gpt-test",
          rawText: JSON.stringify({
            fields: {
              startDate: { status: "MISSING", value: null, sourceText: null, note: null },
              durationDays: { status: "EXTRACTED", value: 3, sourceText: "3 ngày", note: null },
              transport: { status: "EXTRACTED", value: "MOTORCYCLE", sourceText: "xe máy", note: null },
              companions: { status: "MISSING", value: null, sourceText: null, note: null },
              interests: { status: "MISSING", value: null, sourceText: null, note: null },
              pace: { status: "MISSING", value: null, sourceText: null, note: null },
              mobilityConstraints: { status: "MISSING", value: null, sourceText: null, note: null },
            },
          }),
        }),
      },
      now: () => new Date("2026-12-02T03:00:00.000Z"),
    });
    expect(okAnalyze.status).toBe(200);
    expect(okAnalyze.headers.get(AI_QUOTA_HEADERS.remaining)).toBe("0");

    // 2. Saved-trip AI edit for the SAME traveler is immediately blocked 429
    const editRes = await aiEditResponse(
      new Request("https://app.test/api/trips/trip-1/edits/ai", {
        method: "POST",
        headers: { origin: "https://app.test", "content-type": "application/json" },
        body: JSON.stringify({ baseRevision: "2026-12-02T03:00:00.000Z", message: "Thêm điểm ăn trưa" }),
      }),
      "trip-1",
      {
        authorization,
        quota: h.guard,
        service: { database: {} as never, llm: { complete: async () => ({ model: "gpt-test", rawText: "{}" }) }, getRoute: async () => ({ kind: "ok", durationSeconds: 600 }) },
        now: () => new Date("2026-12-02T03:00:00.000Z"),
      },
    );
    expect(editRes.status).toBe(429);
    expect(Number(editRes.headers.get("Retry-After"))).toBeGreaterThan(0);
    const editJson = await editRes.json() as { error: { code: string; message: string; details: unknown } };
    expect(editJson.error.code).toBe("RATE_LIMITED");
    expect(editJson.error.message).toContain("1/1");

    // 3. In-trip replan for the SAME traveler is also immediately blocked 429
    const replanRes = await replanResponse(
      new Request("https://app.test/api/trips/trip-1/in-trip/replan", {
        method: "POST",
        headers: { origin: "https://app.test", "content-type": "application/json" },
        body: JSON.stringify({
          baseRevision: "2026-12-02T03:00:00.000Z",
          location: { source: "GPS", latitude: 22.823, longitude: 104.983, accuracyMeters: 10, capturedAt: "2026-12-02T03:00:00.000Z" },
          need: "Trời mưa muốn nghỉ sớm",
        }),
      }),
      "trip-1",
      {
        authorization,
        quota: h.guard,
        service: { database: {} as never, llm: { complete: async () => ({ model: "gpt-test", rawText: "{}" }) }, now: () => new Date("2026-12-02T03:00:00.000Z") },
      },
    );
    expect(replanRes.status).toBe(429);
    expect(Number(replanRes.headers.get("Retry-After"))).toBeGreaterThan(0);
    const replanJson = await replanRes.json() as { error: { code: string; message: string; details: unknown } };
    expect(replanJson.error.code).toBe("RATE_LIMITED");
    expect(replanJson.error.message).toContain("1/1");
  });
});

describe("Frontend quota header & 429 UX preservation across surfaces", () => {
  const sampleQuotaDetails: AiQuotaBlockDetails = {
    reason: "ROLE_WINDOW_LIMIT",
    limit: 300,
    remaining: 0,
    windowHours: 5,
    resetAt: "2026-12-02T08:40:00.000Z",
    retryAfterSeconds: 18000,
    isGuest: false,
  };
  const serverQuotaMessage = "Bạn đã dùng hết 300/300 lượt trợ lý AI trong 5 giờ qua. Lượt tiếp theo mở lại lúc 15:40.";

  it("TripsageChat fetch wrapper reads quota headers on 200 and preserves structured 429 quota message", async () => {
    const quotaSpy = vi.fn();
    const okFetch = createTripsageChatFetch(
      (async () =>
        new Response("ok", {
          status: 200,
          headers: {
            [AI_QUOTA_HEADERS.limit]: "300",
            [AI_QUOTA_HEADERS.remaining]: "2",
            [AI_QUOTA_HEADERS.windowHours]: "5",
            [AI_QUOTA_HEADERS.resetAt]: "2026-12-02T08:40:00.000Z",
          },
        })) as unknown as typeof fetch,
      { onQuota: quotaSpy },
    );
    await okFetch("/api/ai/chat");
    expect(quotaSpy).toHaveBeenCalledWith({
      enforced: true,
      limit: 300,
      remaining: 2,
      windowHours: 5,
      resetAt: "2026-12-02T08:40:00.000Z",
    });

    const blockedFetch = createTripsageChatFetch((async () =>
      new Response(
        JSON.stringify({
          success: false,
          error: { code: "RATE_LIMITED", message: serverQuotaMessage, details: { retryAfterSeconds: 18000, quota: sampleQuotaDetails } },
        }),
        { status: 429, headers: { "Retry-After": "18000" } },
      )) as unknown as typeof fetch);

    let caught: unknown;
    try { await blockedFetch("/api/ai/chat"); } catch (err) { caught = err; }
    const notice = classifyChatError(caught);
    expect(notice).toMatchObject({ kind: "RATE_LIMITED", message: serverQuotaMessage, retryAfterSeconds: 18000, canResend: true });
  });

  it("Guest AssistantHttpTransport & AssistantController track low-remaining headers and 429 quota block", async () => {
    const completedTurn: QaCompletedTurn = {
      conversationId: "conv-g",
      turnId: "turn-g1",
      turnState: "COMPLETED",
      context: { type: "GENERAL" },
      status: "INSUFFICIENT_SOURCE",
      answerParts: [],
      citations: [],
      message: QA_INSUFFICIENT_SOURCE_MESSAGE,
    };
    const guestBlockedMsg = "Bạn đã dùng hết 100/100 lượt hỏi AI trong 5 giờ qua. Bạn có thể hỏi tiếp lúc 15:40 — hoặc đăng nhập để có thêm lượt và lập hành trình.";
    let call = 0;
    const transport = new AssistantHttpTransport((async () => {
      call += 1;
      if (call === 1) {
        return new Response(JSON.stringify({ success: true, operationStatus: "SUCCESS", data: completedTurn }), {
          status: 200,
          headers: {
            "content-type": "application/json",
            [AI_QUOTA_HEADERS.limit]: "100",
            [AI_QUOTA_HEADERS.remaining]: "1",
            [AI_QUOTA_HEADERS.windowHours]: "5",
            [AI_QUOTA_HEADERS.resetAt]: "2026-12-02T08:40:00.000Z",
          },
        });
      }
      return new Response(
        JSON.stringify({
          success: false,
          operationStatus: "FAILED",
          error: {
            code: "RATE_LIMITED",
            message: guestBlockedMsg,
            details: { quota: { ...sampleQuotaDetails, limit: 100, isGuest: true } },
          },
        }),
        { status: 429, headers: { "content-type": "application/json", "Retry-After": "18000" } },
      );
    }) as unknown as typeof fetch);

    let seq = 0;
    const controller = new AssistantController(transport, "GUEST:g1", () => `k_${++seq}`);
    controller.setDraft("Câu hỏi 1");
    controller.submit();
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(controller.getSnapshot().quota).toMatchObject({ enforced: true, limit: 100, remaining: 1, windowHours: 5 });

    // Preserved across newConversation for same identity
    controller.newConversation();
    expect(controller.getSnapshot().quota?.remaining).toBe(1);

    // 429 stores quotaBlock & exact server message
    controller.setDraft("Câu hỏi 2");
    controller.submit();
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(controller.getSnapshot().pending).toMatchObject({
      phase: "failed",
      code: "RATE_LIMITED",
      message: guestBlockedMsg,
      quotaBlock: { reason: "ROLE_WINDOW_LIMIT", limit: 100, isGuest: true },
    });

    // Cleared on identity change (Guest -> Traveler)
    controller.changeIdentity("USER:u1");
    expect(controller.getSnapshot().quota).toBeNull();

    // Direct transport read check
    const attempt: AssistantAttempt = { id: "a", key: "a", generation: 0, identity: "GUEST:g1", payload: { question: "Q", context: { type: "GENERAL" } }, body: '{"question":"Q","context":{"type":"GENERAL"}}' };
    const raw = await transport.send(attempt, new AbortController().signal);
    expect(raw.kind).toBe("response");
  });

  it("non-assistant AI clients (/trips/[id]/edit, /in-trip, /trips/new analyze) preserve exact 429 Vietnamese message", async () => {
    const quota429Body = {
      success: false,
      error: {
        code: "RATE_LIMITED",
        message: serverQuotaMessage,
        details: { retryAfterSeconds: 18000, quota: sampleQuotaDetails },
      },
    };

    // 1. Saved-trip AI edit client + stream outcome resolver
    const editOutcome = await requestAiTripEdit(
      "trip-1",
      { baseRevision: "2026-12-02T03:00:00.000Z", message: "Thêm điểm" },
      { fetcher: (async () => new Response(JSON.stringify(quota429Body), { status: 429 })) as unknown as typeof fetch },
    );
    expect(editOutcome).toMatchObject({ kind: "FAILED", status: 429, code: "RATE_LIMITED", message: serverQuotaMessage });
    const editDecision = resolveAiStreamOutcome(editOutcome, { prompt: "Thêm điểm", steps: [] });
    expect(editDecision).toMatchObject({ action: "ERROR", message: serverQuotaMessage });

    // 2. In-trip replan client
    const inTripOutcome = decideInTripReplanResponse({ kind: "http", status: 429, body: quota429Body });
    expect(inTripOutcome).toEqual({ kind: "FAILED", status: 429, code: "RATE_LIMITED", message: serverQuotaMessage });

    // 3. Preference analyze client + NaturalLanguageInput heading
    const analyzeOutcome = decideAnalyzeTripNeedsResponse({ kind: "http", status: 429, body: quota429Body });
    expect(analyzeOutcome).toEqual({ kind: "FAILED", status: 429, code: "RATE_LIMITED", message: serverQuotaMessage });

    const html = renderToStaticMarkup(
      createElement(NaturalLanguageInput, {
        status: { kind: "failure", code: "RATE_LIMITED", message: serverQuotaMessage },
        onAnalyze: vi.fn(),
      }),
    );
    expect(html).toContain("Đã chạm hạn mức trợ lý AI");
    expect(html).toContain("15:40");
    expect(html).not.toContain("Trợ lý AI tạm thời không khả dụng");
  });

  it("renders 429 quota notice in TripsageChatNotice and keeps Guest/Admin UI wired to client-safe quota contract only", () => {
    const noticeHtml = renderToStaticMarkup(
      createElement(TripsageChatNotice, {
        notice: { kind: "RATE_LIMITED", message: serverQuotaMessage, retryAfterSeconds: 18000, canResend: true },
        onResend: vi.fn(),
      }),
    );
    expect(noticeHtml).toContain('role="alert"');
    expect(noticeHtml).toContain("300/300");
    expect(noticeHtml).toContain("15:40");

    const webSrc = resolve(__dirname, "../..");
    const guestUi = readFileSync(resolve(webSrc, "components/assistant/assistant-v2-guest-chat.tsx"), "utf8");
    const tripsageUi = readFileSync(resolve(webSrc, "components/tripsage-chat/tripsage-chat-client.tsx"), "utf8");
    const settingsUi = readFileSync(resolve(webSrc, "app/admin/settings/settings-client.tsx"), "utf8");

    // Client components only import client-safe ai-quota-contract, never server-only quota modules
    for (const source of [guestUi, tripsageUi, settingsUi]) {
      expect(source).not.toMatch(/ai-quota-service|ai-quota-runtime/);
    }
    expect(guestUi).toContain("formatAiQuotaLowRemainingMessage");
    expect(guestUi).toContain('data-testid="ai-quota-low-remaining"');
    expect(guestUi).toContain('href="/login?returnTo=%2Fassistant"');
    expect(tripsageUi).toContain("formatAiQuotaLowRemainingMessage");
    expect(tripsageUi).toContain('data-testid="ai-quota-low-remaining"');
    expect(settingsUi).toContain('AI_LIMITS: "Giới hạn tin nhắn AI"');
    expect(settingsUi).toContain('data-testid="ai-quota-usage-24h"');
  });
});
