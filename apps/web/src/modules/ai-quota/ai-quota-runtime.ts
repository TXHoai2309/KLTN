import "server-only";
import { db } from "@/services";
import { aiLimitsSettings, qaSettings } from "../runtime-config/runtime-config-service";
import { createAiQuotaGuard, resolveAiQuotaNetworkId, type AiQuotaGuard, type AiQuotaReservation, type AiQuotaReserveInput } from "./ai-quota-service";
import type { AiQuotaEndpoint, AiQuotaRole, AiQuotaUsage24h } from "./ai-quota-contract";

let cachedGuard: AiQuotaGuard | null = null;

export function aiQuotaRuntimeGuard(): AiQuotaGuard {
  if (!cachedGuard) {
    cachedGuard = createAiQuotaGuard({
      db,
      settings: () => aiLimitsSettings(),
    });
  }
  return cachedGuard;
}

export async function reserveUserAiQuota(input: {
  userId: string;
  role?: string | null;
  endpoint: AiQuotaEndpoint;
  requestKey?: string | null;
}): Promise<AiQuotaReservation> {
  const role: AiQuotaRole = input.role === "ADMIN" ? "ADMIN" : "TRAVELER";
  const reserveInput: AiQuotaReserveInput = {
    principalKind: "USER",
    principalId: input.userId,
    role,
    endpoint: input.endpoint,
    requestKey: input.requestKey,
  };
  return aiQuotaRuntimeGuard().reserve(reserveInput);
}

export async function resolveRuntimeGuestNetworkId(headers: Headers): Promise<string> {
  const vercel = process.env.VERCEL === "1";
  const localNetworkId = !vercel ? (await qaSettings().catch(() => null))?.localNetworkId : undefined;
  return resolveAiQuotaNetworkId({
    headers,
    secret: process.env.QA_NETWORK_HMAC_SECRET,
    vercel,
    localNetworkId,
  });
}

export async function getRuntimeAiQuotaUsage24h(): Promise<AiQuotaUsage24h> {
  return aiQuotaRuntimeGuard().usage24h();
}
