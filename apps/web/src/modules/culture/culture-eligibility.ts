import type { Prisma } from "@KLTN/db";
export const visibleCultureWhere = { visibility: "VISIBLE", deletedAt: null } as const satisfies Prisma.CultureContentWhereInput;
export function isCulturePublic(record: { visibility: "HIDDEN" | "VISIBLE"; deletedAt?: Date | string | null }) { return record.visibility === visibleCultureWhere.visibility && (record.deletedAt ?? null) === null; }
export const publicCultureSelect = { id: true, title: true, content: true, sourceTitle: true, sourceUrl: true } satisfies Prisma.CultureContentSelect;
