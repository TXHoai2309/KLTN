import type { Database } from "@KLTN/db";
import { describe, expect, it } from "vitest";
import { serviceEntryInputSchema } from "./service-directory-contract";
import { createServiceEntry, listVisibleServices, updateServiceEntry, type ServiceDirectoryDependencies } from "./service-directory-service";

/** Ticket 18 (ADR-61 §3): Admin-only writes on the server, public HTTPS links, visible-only public read. */
const valid = {
  kind: "BUS_OPERATOR", name: "Nhà xe Mẫu", area: "Hà Nội", url: "https://example.vn/dat-ve", phone: "0912 345 678", schedule: "21:00, 22:00",
  vehicleType: "Giường nằm cabin đôi", priceNote: "300.000–450.000đ", pickupPoint: "Bến xe Mỹ Đình", pickupLatitude: 21.0287, pickupLongitude: 105.7782,
  verifiedOn: "2026-11-29", visibility: "VISIBLE",
};

function fixture(role: "ADMIN" | "TRAVELER") {
  const rows: Record<string, unknown>[] = [];
  const records: { scope: string; key: string; requestHash: string; responseJson: string }[] = [];
  const entry = {
    create: async ({ data }: { data: Record<string, unknown> }) => { const row = { id: `s${rows.length + 1}`, ...data, updatedAt: new Date("2026-11-29T00:00:00Z") }; rows.push(row); return row; },
    findUnique: async ({ where }: { where: { id: string } }) => rows.find(r => r.id === where.id) ?? null,
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => Object.assign(rows.find(r => r.id === where.id)!, data),
    findMany: async ({ where }: { where: { visibility?: string; kind?: { in: string[] } } }) => rows.filter(r => (!where.visibility || r.visibility === where.visibility) && (!where.kind || where.kind.in.includes(r.kind as string))),
  };
  const database = {
    user: { findUnique: async () => ({ id: "actor", role, status: "ACTIVE" }) },
    serviceDirectoryEntry: entry,
    idempotencyRecord: { findUnique: async () => null },
    $transaction: async (callback: (tx: unknown) => Promise<unknown>) => callback({
      user: database.user, serviceDirectoryEntry: entry,
      idempotencyRecord: { create: async ({ data }: { data: typeof records[number] }) => { records.push(data); }, update: async () => {} },
    }),
  };
  const deps = { database: database as unknown as Database, resolveSession: async () => ({ user: { id: "actor" } }) } as unknown as ServiceDirectoryDependencies;
  return { deps, rows };
}

describe("service directory (ticket 18)", () => {
  it("accepts only public HTTPS links", () => {
    expect(serviceEntryInputSchema.safeParse(valid).success).toBe(true);
    for (const url of ["http://example.vn", "https://localhost/x", "https://user:pass@example.vn", "javascript:alert(1)", "https://10.0.0.1/x"])
      expect(serviceEntryInputSchema.safeParse({ ...valid, url }).success, url).toBe(false);
    expect(serviceEntryInputSchema.safeParse({ ...valid, url: null }).success).toBe(true);
    expect(serviceEntryInputSchema.safeParse({ ...valid, pickupLongitude: null }).success).toBe(false);
  });

  it("an Admin creates and hides an entry (SUCCESS)", async () => {
    const { deps, rows } = fixture("ADMIN");
    const created = await createServiceEntry(new Headers(), valid, "k1", deps);
    expect(created).toMatchObject({ status: "SUCCESS", data: { name: "Nhà xe Mẫu", verifiedOn: "2026-11-29" } });
    const hidden = await updateServiceEntry(new Headers(), "s1", { ...valid, visibility: "HIDDEN" }, "k2", deps);
    expect(hidden).toMatchObject({ status: "SUCCESS", data: { visibility: "HIDDEN" } });
    expect(rows).toHaveLength(1);
  });

  it("a Traveler cannot write, and a bad link is refused on the server", async () => {
    const traveler = fixture("TRAVELER");
    await expect(createServiceEntry(new Headers(), valid, "k3", traveler.deps)).rejects.toMatchObject({ status: 403 });
    expect(traveler.rows).toHaveLength(0);
    const admin = fixture("ADMIN");
    await expect(createServiceEntry(new Headers(), { ...valid, url: "http://example.vn" }, "k4", admin.deps)).rejects.toMatchObject({ code: "INVALID_SERVICE_ENTRY" });
  });

  it("public read returns only visible entries of the asked kind", async () => {
    const { deps } = fixture("ADMIN");
    await createServiceEntry(new Headers(), valid, "a", deps);
    await createServiceEntry(new Headers(), { ...valid, name: "Ẩn", visibility: "HIDDEN" }, "b", deps);
    await createServiceEntry(new Headers(), { ...valid, name: "Thuyền", kind: "BOAT" }, "c", deps);
    const buses = await listVisibleServices(deps.database, { kinds: ["BUS_OPERATOR"] });
    expect(buses.map(s => s.name)).toEqual(["Nhà xe Mẫu"]);
  });
});
