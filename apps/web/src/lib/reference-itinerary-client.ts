import type { MutationOutcome } from "./mutation-contract";
import { fetchAuthWithTimeout } from "./auth-fetch";

/** Reference itineraries spec: browser calls. Writes follow SUCCESS / FAILED / UNKNOWN; retry UNKNOWN with the same key and body. */
export type ReferenceApiFailure = { code: string; message: string; details?: unknown };

export async function referenceWrite<T>(url: string, method: "POST" | "PUT" | "DELETE", input: unknown, key: string, transport: typeof fetch = fetchAuthWithTimeout): Promise<MutationOutcome<T>> {
  const unknown = { status: "UNKNOWN" as const, error: { code: "OPERATION_STATUS_UNKNOWN", message: "Chưa xác định được kết quả. Hãy thử lại." }, retryWithSameKey: true as const };
  try {
    const response = await transport(url, { method, credentials: "same-origin", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body: JSON.stringify(input ?? {}) });
    const body = await response.json().catch(() => null);
    if (response.ok && body?.success === true && body.operationStatus === "SUCCESS") return { status: "SUCCESS", data: body.data as T, replayed: response.headers.get("Idempotency-Replayed") === "true" };
    if (!response.ok && body?.success === false && body.operationStatus === "FAILED" && typeof body.error?.code === "string")
      return { status: "FAILED", httpStatus: response.status, error: { code: body.error.code, message: typeof body.error.message === "string" ? body.error.message : "Không thực hiện được.", details: body.error.details } };
    return unknown;
  } catch { return unknown; }
}

/** Reads and dry runs (no Idempotency-Key). */
export async function referenceRead<T>(url: string, init: { method?: "GET" | "POST"; body?: unknown } = {}, transport: typeof fetch = fetchAuthWithTimeout): Promise<{ ok: true; data: T } | { ok: false; status: number; error: ReferenceApiFailure }> {
  try {
    const response = await transport(url, {
      method: init.method ?? "GET", cache: "no-store", credentials: "same-origin",
      ...(init.body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(init.body) }),
    });
    const body = await response.json().catch(() => null);
    if (response.ok && body?.success === true) return { ok: true, data: body.data as T };
    return { ok: false, status: response.status, error: { code: body?.error?.code ?? "REQUEST_FAILED", message: body?.error?.message ?? "Không tải được dữ liệu.", details: body?.error?.details } };
  } catch {
    return { ok: false, status: 0, error: { code: "NETWORK", message: "Mất kết nối. Hãy thử lại." } };
  }
}

export const newIdempotencyKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`);

export function clockOf(minute: number | null | undefined): string {
  if (minute == null) return "";
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}
export function minuteOf(clock: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(clock.trim());
  if (!match) return null;
  const hours = Number(match[1]), minutes = Number(match[2]);
  return hours < 24 && minutes < 60 ? hours * 60 + minutes : null;
}
