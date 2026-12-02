import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const fixture = vi.hoisted(() => ({ role: "ADMIN" as string, reads: 0, writes: 0, quotaReads: 0 }));
vi.mock("@/server/authorization/server", () => ({ authorizationDependencies: {} }));
vi.mock("@/server/authorization/guard", () => ({ requireActor: async () => {
  if (fixture.role !== "ADMIN") { const { AppError } = await import("@/server/http/app-error"); throw new AppError("FORBIDDEN", "Forbidden", 403); }
  return { id: "admin-1", role: "ADMIN" };
} }));
vi.mock("@/modules/runtime-config/runtime-config-service", () => ({
  configurationOverview: async () => { fixture.reads++; return { scope: "LOCAL", services: [], readOnly: {} }; },
  configurationHistory: async () => [],
  updateConfiguration: async () => { fixture.writes++; return { status: "SUCCESS", data: { service: "OPENAI", version: 1 } }; },
  rewrapConfiguration: async () => ({ status: "SUCCESS", data: { scope: "LOCAL", rewrapped: 0 } }),
}));
vi.mock("@/modules/ai-quota/ai-quota-runtime", () => ({
  getRuntimeAiQuotaUsage24h: async () => {
    fixture.quotaReads++;
    return { total: 42, guest: 12, traveler: 30, admin: 0, globalDailyLimit: 10_000, enabled: true };
  },
}));
import { GET, PATCH } from "./route";

afterEach(() => { fixture.role = "ADMIN"; fixture.reads = 0; fixture.writes = 0; fixture.quotaReads = 0; });
afterAll(() => { vi.doUnmock("@/server/authorization/server"); vi.doUnmock("@/server/authorization/guard"); vi.doUnmock("@/modules/runtime-config/runtime-config-service"); vi.doUnmock("@/modules/ai-quota/ai-quota-runtime"); vi.resetModules(); });
describe("Admin settings HTTP boundary", () => {
  it("rejects a non-Admin before reading the request body", async () => {
    fixture.role = "TRAVELER";
    const request = new Request("http://localhost:3010/api/admin/settings", { method: "PATCH", headers: { "Idempotency-Key": "one" }, body: "invalid json" });
    const response = await PATCH(request);
    expect(response.status).toBe(403);
    expect(fixture.writes).toBe(0);
    const read = await GET(new Request("http://localhost:3010/api/admin/settings"));
    expect(read.status).not.toBe(200);
    expect(fixture.reads).toBe(0);
  });

  it("rejects cross-origin and malformed JSON as known failures", async () => {
    const wrongOrigin = await PATCH(new Request("http://localhost:3010/api/admin/settings", { method: "PATCH", headers: { "Idempotency-Key": "one", origin: "https://elsewhere.example" }, body: "{}" }));
    expect(wrongOrigin.status).toBe(403);
    const malformed = await PATCH(new Request("http://localhost:3010/api/admin/settings", { method: "PATCH", headers: { "Idempotency-Key": "two" }, body: "invalid json" }));
    expect(malformed.status).toBe(400);
    expect(fixture.writes).toBe(0);
  });

  it("never returns a submitted secret in the mutation response", async () => {
    const secret = "fixture-private-secret";
    const response = await PATCH(new Request("http://localhost:3010/api/admin/settings", { method: "PATCH", headers: { "Idempotency-Key": "one" }, body: JSON.stringify({ service: "OPENAI", changes: { apiKey: secret } }) }));
    expect(response.status).toBe(200);
    expect(await response.text()).not.toContain(secret);
    expect(fixture.writes).toBe(1);
  });

  it("returns 24-hour AI quota usage overview for Admin and skips it for non-Admin", async () => {
    const adminRead = await GET(new Request("http://localhost:3010/api/admin/settings"));
    expect(adminRead.status).toBe(200);
    const json = await adminRead.json() as { success: boolean; data: { aiQuotaUsage24h: { total: number; guest: number; traveler: number } } };
    expect(json.success).toBe(true);
    expect(json.data.aiQuotaUsage24h).toMatchObject({ total: 42, guest: 12, traveler: 30, globalDailyLimit: 10_000, enabled: true });
    expect(fixture.quotaReads).toBe(1);

    fixture.role = "TRAVELER";
    const blocked = await GET(new Request("http://localhost:3010/api/admin/settings"));
    expect(blocked.status).toBe(403);
    expect(fixture.quotaReads).toBe(1);
  });
});
