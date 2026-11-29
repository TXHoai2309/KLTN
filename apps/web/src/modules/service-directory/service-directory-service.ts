import type { Database } from "@KLTN/db";
import { requireActor, type AuthorizationDependencies } from "@/server/authorization/guard";
import { AppError } from "@/server/http/app-error";
import { executeIdempotentWrite } from "@/server/http/idempotency";
import { serviceEntryInputSchema, type ServiceEntryDto, type ServiceKind } from "./service-directory-contract";

/** Ticket 18 (ADR-61 §3): admin writes follow SUCCESS / FAILED / UNKNOWN and idempotency; the Admin role is checked on the server. */
export type ServiceDirectoryDependencies = AuthorizationDependencies & { database: Database };

const select = {
  id: true, kind: true, name: true, area: true, url: true, phone: true, schedule: true, vehicleType: true, priceNote: true,
  pickupPoint: true, pickupLatitude: true, pickupLongitude: true, verifiedOn: true, visibility: true, updatedAt: true,
} as const;
type Row = { [K in keyof typeof select]: unknown } & { verifiedOn: Date; updatedAt: Date };
const toDto = (row: Row): ServiceEntryDto => ({ ...(row as unknown as ServiceEntryDto), verifiedOn: row.verifiedOn.toISOString().slice(0, 10), updatedAt: row.updatedAt.toISOString() });

function parseInput(body: unknown) {
  const parsed = serviceEntryInputSchema.safeParse(body);
  if (!parsed.success) throw new AppError("INVALID_SERVICE_ENTRY", parsed.error.issues[0]?.message ?? "Thông tin dịch vụ không hợp lệ.", 400);
  return { ...parsed.data, verifiedOn: new Date(`${parsed.data.verifiedOn}T00:00:00Z`) };
}

export async function listServiceEntries(headers: Headers, deps: ServiceDirectoryDependencies) {
  await requireActor(headers, deps, "admin");
  const rows = await deps.database.serviceDirectoryEntry.findMany({ orderBy: [{ kind: "asc" }, { name: "asc" }], take: 200, select });
  return { items: rows.map(row => toDto(row as Row)) };
}

export async function createServiceEntry(headers: Headers, body: unknown, key: string, deps: ServiceDirectoryDependencies) {
  const actor = await requireActor(headers, deps, "admin");
  const data = parseInput(body);
  return executeIdempotentWrite({
    database: deps.database, actorId: actor.id, operation: "service-directory:create", key, input: body,
    execute: async tx => {
      await requireActor(headers, { ...deps, database: tx as unknown as Database }, "admin");
      return toDto(await tx.serviceDirectoryEntry.create({ data, select }) as Row);
    },
  });
}

/** Full replace of one entry; hiding is `visibility: "HIDDEN"` (entries are never hard-deleted here). */
export async function updateServiceEntry(headers: Headers, id: string, body: unknown, key: string, deps: ServiceDirectoryDependencies) {
  const actor = await requireActor(headers, deps, "admin");
  if (!/^[a-zA-Z0-9_-]{1,64}$/u.test(id)) throw new AppError("SERVICE_ENTRY_NOT_FOUND", "Không tìm thấy dịch vụ.", 404);
  const data = parseInput(body);
  return executeIdempotentWrite({
    database: deps.database, actorId: actor.id, operation: `service-directory:update:${id}`, key, input: body,
    execute: async tx => {
      await requireActor(headers, { ...deps, database: tx as unknown as Database }, "admin");
      const found = await tx.serviceDirectoryEntry.findUnique({ where: { id }, select: { id: true } });
      if (!found) throw new AppError("SERVICE_ENTRY_NOT_FOUND", "Không tìm thấy dịch vụ.", 404);
      return toDto(await tx.serviceDirectoryEntry.update({ where: { id }, data, select }) as Row);
    },
  });
}

/** Public read for planning (ticket 19): visible entries only, filtered by kind and area. */
export async function listVisibleServices(database: Pick<Database, "serviceDirectoryEntry">, filter: { kinds?: readonly ServiceKind[]; area?: string } = {}): Promise<ServiceEntryDto[]> {
  const rows = await database.serviceDirectoryEntry.findMany({
    where: {
      visibility: "VISIBLE",
      ...(filter.kinds?.length ? { kind: { in: [...filter.kinds] } } : {}),
      ...(filter.area ? { area: { contains: filter.area.trim(), mode: "insensitive" as const } } : {}),
    },
    orderBy: [{ verifiedOn: "desc" }, { name: "asc" }],
    take: 20,
    select,
  });
  return rows.map(row => toDto(row as Row));
}
