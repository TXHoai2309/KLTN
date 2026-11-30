import "server-only";
import { db } from "@/services";

/** Every non-deleted destination, hidden ones marked, for the stop picker. */
export async function destinationOptions() {
  const rows = await db.destination.findMany({ where: { deletedAt: null }, select: { id: true, name: true, area: true, visibility: true, suggestedDurationMinutes: true }, orderBy: { name: "asc" }, take: 500 });
  return rows.map(row => ({ id: row.id, name: row.name, area: row.area, visible: row.visibility === "VISIBLE", suggestedDurationMinutes: row.suggestedDurationMinutes }));
}
