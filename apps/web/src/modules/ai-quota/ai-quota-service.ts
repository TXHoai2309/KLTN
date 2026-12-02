import "server-only";
import { createHmac, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { Prisma, type Database } from "@KLTN/db";
import { AppError } from "@/server/http/app-error";
import type { AiLimitsSettings } from "../runtime-config/runtime-config-contract";
import {
  formatAiQuotaBlockedMessage,
  UNLIMITED_AI_QUOTA_SNAPSHOT,
  type AiQuotaBlockDetails,
  type AiQuotaEndpoint,
  type AiQuotaRole,
  type AiQuotaSnapshot,
  type AiQuotaUsage24h,
} from "./ai-quota-contract";

type QuotaDb = Pick<Database, "$transaction" | "$queryRaw" | "$executeRaw">;
type Tx = Prisma.TransactionClient;

const STALE_RESERVED_MS = 6 * 60 * 1000;
const RETENTION_MIN_DAYS = 7;
const BURST_WINDOW_MS = 60 * 1000;
const GLOBAL_DAILY_WINDOW_MS = 24 * 60 * 60 * 1000;
const LOCAL_FALLBACK_NETWORK_IDENTITY = "local-dev";
const LOCAL_FALLBACK_HMAC_SECRET = "local-dev-ai-quota-hmac-key-v1-000000";

export type AiQuotaReservation = {
  eventId: string | null;
  replayed: boolean;
  snapshot: AiQuotaSnapshot;
  commit: () => Promise<void>;
  release: () => Promise<void>;
};

export type AiQuotaReserveInput = {
  principalKind: "GUEST" | "USER";
  principalId: string;
  role: AiQuotaRole;
  endpoint: AiQuotaEndpoint;
  networkId?: string | null;
  requestKey?: string | null;
};

export type AiQuotaGuard = {
  reserve(input: AiQuotaReserveInput): Promise<AiQuotaReservation>;
  usage24h(): Promise<AiQuotaUsage24h>;
};

const unavailable = () =>
  new AppError("AI_QUOTA_UNAVAILABLE", "Hệ thống kiểm soát hạn mức AI tạm thời không khả dụng. Vui lòng thử lại sau.", 503);

function canonicalizeIp(identity: string): string {
  if (isIP(identity) !== 6) return identity;
  const normalized = new URL(`http://[${identity}]/`).hostname.slice(1, -1);
  const [left, right] = normalized.split("::");
  const head = left ? left.split(":") : [];
  const tail = right ? right.split(":") : [];
  const full = right === undefined ? head : [...head, ...Array(8 - head.length - tail.length).fill("0"), ...tail];
  return `${full.slice(0, 4).map(part => part.padStart(4, "0")).join(":")}/64`;
}

/**
 * ADR-68 Q12: resolves a hashed network identity for Guest anti-evasion.
 * On Vercel (`vercel === true`), requires `x-vercel-forwarded-for` + 32+ char secret (IPv6 normalized to /64).
 * On `LOCAL` (`vercel === false`), falls back cleanly to `"local-dev"` when `localNetworkId` is unset.
 */
export function resolveAiQuotaNetworkId(options: {
  headers: Headers;
  secret?: string;
  vercel: boolean;
  localNetworkId?: string;
}): string {
  if (options.vercel) {
    if (!options.secret || options.secret.length < 32) throw unavailable();
    const raw = options.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() ?? "";
    if (!raw || !isIP(raw) || raw.length > 128) throw unavailable();
    const canonical = canonicalizeIp(raw);
    return createHmac("sha256", options.secret).update(`qa-network-v1:${canonical}`).digest("hex");
  }
  const secret = options.secret && options.secret.length >= 32 ? options.secret : LOCAL_FALLBACK_HMAC_SECRET;
  const raw = options.localNetworkId?.trim() || LOCAL_FALLBACK_NETWORK_IDENTITY;
  return createHmac("sha256", secret).update(`qa-network-v1:${raw.slice(0, 128)}`).digest("hex");
}

type WindowStats = { used: number; oldest: Date | null };

async function queryWindow(
  tx: Tx,
  whereSql: Prisma.Sql,
): Promise<WindowStats> {
  const rows = await tx.$queryRaw<Array<{ used: bigint | number; oldest: Date | null }>>(
    Prisma.sql`SELECT COUNT(*)::bigint AS used, MIN("createdAt") AS oldest FROM "ai_message_quota_event" WHERE ${whereSql}`,
  );
  const row = rows[0];
  return { used: Number(row?.used ?? 0), oldest: row?.oldest ?? null };
}

function roleCeiling(settings: AiLimitsSettings, role: AiQuotaRole): { max: number; windowHours: number } {
  if (role === "GUEST") return { max: settings.guestMaxMessages, windowHours: settings.guestWindowHours };
  if (role === "ADMIN") return { max: settings.adminMaxMessages, windowHours: settings.adminWindowHours };
  return { max: settings.travelerMaxMessages, windowHours: settings.travelerWindowHours };
}

function buildBlockedError(
  reason: AiQuotaBlockDetails["reason"],
  limit: number,
  windowHours: number,
  windowMs: number,
  oldest: Date | null,
  now: Date,
  isGuest: boolean,
): AppError {
  const resetMs = oldest ? oldest.getTime() + windowMs : now.getTime() + windowMs;
  const clampedResetMs = Math.max(now.getTime() + 1000, resetMs);
  const retryAfterSeconds = Math.max(1, Math.ceil((clampedResetMs - now.getTime()) / 1000));
  const resetAt = new Date(clampedResetMs).toISOString();
  const quota: AiQuotaBlockDetails = {
    reason,
    limit,
    remaining: 0,
    windowHours,
    resetAt,
    retryAfterSeconds,
    isGuest,
  };
  return new AppError("RATE_LIMITED", formatAiQuotaBlockedMessage(quota, now), 429, {
    retryAfterSeconds,
    quota,
  });
}

function computeSnapshot(input: {
  roleMax: number;
  roleUsedAfter: number;
  roleOldest: Date | null;
  windowHours: number;
  networkMax: number;
  networkUsedAfter: number;
  networkOldest: Date | null;
  now: Date;
}): AiQuotaSnapshot {
  const windowMs = input.windowHours * 3600 * 1000;
  const candidates: Array<{ limit: number; remaining: number; resetAt: string }> = [];
  if (input.roleMax > 0) {
    const oldest = input.roleOldest ?? input.now;
    candidates.push({
      limit: input.roleMax,
      remaining: Math.max(0, input.roleMax - input.roleUsedAfter),
      resetAt: new Date(oldest.getTime() + windowMs).toISOString(),
    });
  }
  if (input.networkMax > 0) {
    const oldest = input.networkOldest ?? input.now;
    candidates.push({
      limit: input.networkMax,
      remaining: Math.max(0, input.networkMax - input.networkUsedAfter),
      resetAt: new Date(oldest.getTime() + windowMs).toISOString(),
    });
  }
  if (candidates.length === 0) return UNLIMITED_AI_QUOTA_SNAPSHOT;
  candidates.sort((a, b) => a.remaining - b.remaining || a.limit - b.limit);
  const tightest = candidates[0]!;
  return {
    enforced: true,
    limit: tightest.limit,
    remaining: tightest.remaining,
    windowHours: input.windowHours,
    resetAt: tightest.resetAt,
  };
}

export function createAiQuotaGuard(deps: {
  db: QuotaDb;
  settings: () => Promise<AiLimitsSettings>;
  now?: () => Date;
}): AiQuotaGuard {
  const markStatus = async (eventId: string, nextStatus: "COMMITTED" | "RELEASED") => {
    try {
      await deps.db.$executeRaw(
        Prisma.sql`UPDATE "ai_message_quota_event" SET status = ${nextStatus} WHERE id = ${eventId} AND status = 'RESERVED'`,
      );
    } catch {
      // Best-effort status transition; stale RESERVED rows expire after STALE_RESERVED_MS.
    }
  };

  return {
    async reserve(input: AiQuotaReserveInput): Promise<AiQuotaReservation> {
      let settings: AiLimitsSettings;
      try {
        settings = await deps.settings();
      } catch (error) {
        if (error instanceof AppError) throw error;
        throw unavailable();
      }

      if (!settings.enabled) {
        return {
          eventId: null,
          replayed: false,
          snapshot: UNLIMITED_AI_QUOTA_SNAPSHOT,
          commit: async () => {},
          release: async () => {},
        };
      }

      // ADR-68 Q2: Admin with adminMaxMessages === 0 is completely exempt.
      if (input.role === "ADMIN" && settings.adminMaxMessages === 0) {
        return {
          eventId: null,
          replayed: false,
          snapshot: UNLIMITED_AI_QUOTA_SNAPSHOT,
          commit: async () => {},
          release: async () => {},
        };
      }

      const isGuest = input.role === "GUEST";
      const networkId = isGuest ? (input.networkId ?? null) : null;
      if (isGuest && settings.guestNetworkMaxMessages > 0 && (!networkId || !/^[a-f0-9]{64}$/u.test(networkId))) {
        throw unavailable();
      }

      const normalizedKey = input.requestKey?.trim() ? input.requestKey.trim().slice(0, 200) : null;
      const { max: roleMax, windowHours } = roleCeiling(settings, input.role);
      const windowMs = windowHours * 3600 * 1000;
      const networkMax = isGuest ? settings.guestNetworkMaxMessages : 0;

      try {
        const result = await deps.db.$transaction(async tx => {
          // Serialize admission atomically so concurrent requests cannot race past ceilings.
          if (settings.globalDailyMaxMessages > 0 && input.role !== "ADMIN") {
            await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended('ai-quota-global-v1', 0))::text AS locked`);
          } else {
            const principalLock = `ai-quota-principal:${input.principalKind}:${input.principalId}`;
            await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${principalLock}, 0))::text AS locked`);
            if (isGuest && networkId && networkMax > 0) {
              const netLock = `ai-quota-network:${networkId}`;
              await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${netLock}, 0))::text AS locked`);
            }
          }

          const now = deps.now?.() ?? (await tx.$queryRaw<Array<{ now: Date }>>(Prisma.sql`SELECT clock_timestamp() AS now`))[0]!.now;
          const staleCutoff = new Date(now.getTime() - STALE_RESERVED_MS);

          // Release abandoned RESERVED slots (crashed lambdas) and prune a bounded batch of expired events.
          await tx.$executeRaw(
            Prisma.sql`UPDATE "ai_message_quota_event" SET status = 'RELEASED' WHERE status = 'RESERVED' AND "createdAt" <= ${staleCutoff}`,
          );
          await tx.$executeRaw(
            Prisma.sql`DELETE FROM "ai_message_quota_event" WHERE ctid IN (SELECT ctid FROM "ai_message_quota_event" WHERE "expiresAt" <= ${now} LIMIT 200)`,
          );

          const windowStart = new Date(now.getTime() - windowMs);
          const burstStart = new Date(now.getTime() - BURST_WINDOW_MS);
          const dailyStart = new Date(now.getTime() - GLOBAL_DAILY_WINDOW_MS);

          // Check idempotent replay first: never double-charge identical request keys.
          let existingRow: { id: string; status: string } | null = null;
          if (normalizedKey) {
            const found = await tx.$queryRaw<Array<{ id: string; status: string }>>(
              Prisma.sql`SELECT id, status FROM "ai_message_quota_event" WHERE "principalKind" = ${input.principalKind} AND "principalId" = ${input.principalId} AND endpoint = ${input.endpoint} AND "requestKey" = ${normalizedKey} LIMIT 1`,
            );
            existingRow = found[0] ?? null;
          }

          if (existingRow && (existingRow.status === "RESERVED" || existingRow.status === "COMMITTED")) {
            const roleStats = roleMax > 0
              ? await queryWindow(tx, Prisma.sql`"principalKind" = ${input.principalKind} AND "principalId" = ${input.principalId} AND status IN ('RESERVED', 'COMMITTED') AND "createdAt" > ${windowStart}`)
              : { used: 0, oldest: null };
            const netStats = networkMax > 0 && networkId
              ? await queryWindow(tx, Prisma.sql`role = 'GUEST' AND "networkId" = ${networkId} AND status IN ('RESERVED', 'COMMITTED') AND "createdAt" > ${windowStart}`)
              : { used: 0, oldest: null };
            return {
              eventId: existingRow.id,
              replayed: true,
              snapshot: computeSnapshot({
                roleMax,
                roleUsedAfter: roleStats.used,
                roleOldest: roleStats.oldest,
                windowHours,
                networkMax,
                networkUsedAfter: netStats.used,
                networkOldest: netStats.oldest,
                now,
              }),
            };
          }

          // 1. Short-term anti-spam burst cap (60s)
          if (settings.burstPerMinute > 0) {
            const burstStats = await queryWindow(
              tx,
              Prisma.sql`"principalKind" = ${input.principalKind} AND "principalId" = ${input.principalId} AND status IN ('RESERVED', 'COMMITTED') AND "createdAt" > ${burstStart}`,
            );
            if (burstStats.used >= settings.burstPerMinute) {
              throw buildBlockedError("BURST_LIMIT", settings.burstPerMinute, windowHours, BURST_WINDOW_MS, burstStats.oldest, now, isGuest);
            }
          }

          // 2. Per-identity rolling window cap
          const roleStats = roleMax > 0
            ? await queryWindow(
                tx,
                Prisma.sql`"principalKind" = ${input.principalKind} AND "principalId" = ${input.principalId} AND status IN ('RESERVED', 'COMMITTED') AND "createdAt" > ${windowStart}`,
              )
            : { used: 0, oldest: null };
          if (roleMax > 0 && roleStats.used >= roleMax) {
            throw buildBlockedError("ROLE_WINDOW_LIMIT", roleMax, windowHours, windowMs, roleStats.oldest, now, isGuest);
          }

          // 3. Guest network anti-evasion cap (stops cookie clearing / Incognito)
          const netStats = networkMax > 0 && networkId
            ? await queryWindow(
                tx,
                Prisma.sql`role = 'GUEST' AND "networkId" = ${networkId} AND status IN ('RESERVED', 'COMMITTED') AND "createdAt" > ${windowStart}`,
              )
            : { used: 0, oldest: null };
          if (networkMax > 0 && netStats.used >= networkMax) {
            throw buildBlockedError("GUEST_NETWORK_LIMIT", networkMax, windowHours, windowMs, netStats.oldest, now, true);
          }

          // 4. Global 24-hour ceiling (GUEST + TRAVELER; excludes ADMIN)
          if (input.role !== "ADMIN" && settings.globalDailyMaxMessages > 0) {
            const globalStats = await queryWindow(
              tx,
              Prisma.sql`role IN ('GUEST', 'TRAVELER') AND status IN ('RESERVED', 'COMMITTED') AND "createdAt" > ${dailyStart}`,
            );
            if (globalStats.used >= settings.globalDailyMaxMessages) {
              throw buildBlockedError("GLOBAL_DAILY_LIMIT", settings.globalDailyMaxMessages, 24, GLOBAL_DAILY_WINDOW_MS, globalStats.oldest, now, isGuest);
            }
          }

          // 5. Reserve slot durably
          const retentionMs = Math.max(RETENTION_MIN_DAYS * 24 * 3600 * 1000, (windowHours + 24) * 3600 * 1000);
          const expiresAt = new Date(now.getTime() + retentionMs);
          let eventId: string;
          if (existingRow) {
            // Previously RELEASED (refunded) key retried after an earlier 5xx failure: reactivate cleanly.
            eventId = existingRow.id;
            await tx.$executeRaw(
              Prisma.sql`UPDATE "ai_message_quota_event" SET status = 'RESERVED', role = ${input.role}, "networkId" = ${networkId}, "createdAt" = ${now}, "expiresAt" = ${expiresAt} WHERE id = ${eventId}`,
            );
          } else {
            eventId = randomUUID();
            await tx.$executeRaw(
              Prisma.sql`INSERT INTO "ai_message_quota_event"(id, "principalKind", "principalId", "networkId", role, endpoint, "requestKey", status, "createdAt", "expiresAt") VALUES(${eventId}, ${input.principalKind}, ${input.principalId}, ${networkId}, ${input.role}, ${input.endpoint}, ${normalizedKey}, 'RESERVED', ${now}, ${expiresAt})`,
            );
          }

          const snapshot = computeSnapshot({
            roleMax,
            roleUsedAfter: roleStats.used + 1,
            roleOldest: roleStats.oldest ?? now,
            windowHours,
            networkMax,
            networkUsedAfter: netStats.used + 1,
            networkOldest: netStats.oldest ?? now,
            now,
          });
          return { eventId, replayed: false, snapshot };
        }, { timeout: 10_000 });

        let settled = result.replayed;
        const commit = async () => {
          if (settled) return;
          settled = true;
          await markStatus(result.eventId, "COMMITTED");
        };
        const release = async () => {
          if (settled) return;
          settled = true;
          await markStatus(result.eventId, "RELEASED");
        };
        return { eventId: result.eventId, replayed: result.replayed, snapshot: result.snapshot, commit, release };
      } catch (error) {
        if (error instanceof AppError) throw error;
        throw unavailable();
      }
    },

    async usage24h(): Promise<AiQuotaUsage24h> {
      const settings = await deps.settings();
      const now = deps.now?.() ?? new Date();
      const dailyStart = new Date(now.getTime() - GLOBAL_DAILY_WINDOW_MS);
      try {
        const rows = await deps.db.$queryRaw<Array<{ role: string; count: bigint | number }>>(
          Prisma.sql`SELECT role, COUNT(*)::bigint AS count FROM "ai_message_quota_event" WHERE status IN ('RESERVED', 'COMMITTED') AND "createdAt" > ${dailyStart} GROUP BY role`,
        );
        let guest = 0;
        let traveler = 0;
        let admin = 0;
        for (const row of rows) {
          const n = Number(row.count ?? 0);
          if (row.role === "GUEST") guest += n;
          else if (row.role === "TRAVELER") traveler += n;
          else if (row.role === "ADMIN") admin += n;
        }
        return {
          total: guest + traveler,
          guest,
          traveler,
          admin,
          globalDailyLimit: settings.globalDailyMaxMessages,
          enabled: settings.enabled,
        };
      } catch (error) {
        // Table not yet migrated before deploy: keep Admin Settings readable.
        const code = error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code) : "";
        const message = error instanceof Error ? error.message : "";
        if (code === "P2021" || /does not exist|42P01/iu.test(message)) {
          return {
            total: 0,
            guest: 0,
            traveler: 0,
            admin: 0,
            globalDailyLimit: settings.globalDailyMaxMessages,
            enabled: settings.enabled,
            unavailable: true,
          };
        }
        throw error;
      }
    },
  };
}
