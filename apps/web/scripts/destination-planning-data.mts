import "varlock/auto-load";
import { readFileSync, writeFileSync } from "node:fs";
import { Pool } from "pg";
import { destinationPlanningSchema } from "../src/modules/destination/destination-planning-contract";
import { proposeDestinationPlanning } from "../src/modules/destination/destination-planning-proposal";
import { isFeaturedDestination } from "../src/modules/trip-planner/planner-candidates";

/**
 * Ticket 12. Two modes:
 *   --propose <out.json>                 read-only: drafts planning data for every public destination (approved: false).
 *   --apply <file.json> --host=<part>    writes ONLY items an admin set to "approved": true. Idempotent (sets values).
 * --host must be a substring of the DATABASE_URL host, so the production database is never written by accident.
 */
const args = process.argv.slice(2);
const mode = args[0];
const file = args[1];
const url = process.env.DATABASE_URL;
if (!url || !file || (mode !== "--propose" && mode !== "--apply")) {
  console.error("Usage: tsx scripts/destination-planning-data.mts --propose <out.json> | --apply <file.json> --host=<part>");
  process.exit(2);
}
const host = new URL(url).hostname;
const pool = new Pool({ connectionString: url });

if (mode === "--propose") {
  const { rows } = await pool.query<{ id: string; name: string; category: string; bestVisitTime: string | null; visitNotes: string | null; shortDescription: string | null; description: string; markets: string | null }>(
    `select d.id, d.name, d.category, d."bestVisitTime", d."visitNotes", d."shortDescription", d.description,
       (select string_agg(o."dayOfWeek"::text || ':' || o.status::text, ',' order by o."dayOfWeek") from opening_day o where o."destinationId" = d.id) as markets
     from destination d where d.visibility = 'VISIBLE' and d."deletedAt" is null order by d.name`,
  );
  const items = rows.map(row => {
    const proposal = proposeDestinationPlanning({ name: row.name, category: row.category, bestVisitTime: row.bestVisitTime, visitNotes: row.visitNotes, description: row.shortDescription ?? row.description.slice(0, 600), featured: isFeaturedDestination({ name: row.name }) });
    const { evidence, ...data } = proposal;
    return { id: row.id, name: row.name, ...data, evidence, openingDays: row.markets, approved: false };
  });
  writeFileSync(file, `${JSON.stringify({ generatedFrom: host, generatedAt: new Date().toISOString().slice(0, 10), note: "Đề xuất tự động, chờ admin duyệt. Sửa giá trị nếu cần rồi đặt approved: true cho từng điểm.", items }, null, 2)}\n`);
  console.log(`Proposed ${items.length} destinations from ${host} -> ${file}`);
} else {
  const expected = args.find(a => a.startsWith("--host="))?.slice(7);
  if (!expected || !host.includes(expected)) { console.error(`Refusing to write: --host=${expected ?? ""} does not match ${host}.`); process.exit(2); }
  const { items } = JSON.parse(readFileSync(file, "utf8")) as { items: { id: string; approved?: boolean; priority: unknown; experienceTags: unknown; effortLevel: unknown; visitWindows: unknown }[] };
  let applied = 0;
  for (const item of items.filter(i => i.approved === true)) {
    const data = destinationPlanningSchema.parse({ priority: item.priority, experienceTags: item.experienceTags, effortLevel: item.effortLevel, visitWindows: item.visitWindows });
    const result = await pool.query(
      `update destination set priority = $2, "experienceTags" = $3, "effortLevel" = $4::"DestinationEffortLevel", "visitWindows" = $5, "updatedAt" = now()
       where id = $1 and "deletedAt" is null
         and (priority is distinct from $2 or "experienceTags" is distinct from $3 or "effortLevel" is distinct from $4::"DestinationEffortLevel" or "visitWindows" is distinct from $5)`,
      [item.id, data.priority, data.experienceTags, data.effortLevel, data.visitWindows],
    );
    applied += result.rowCount ?? 0;
  }
  console.log(`Applied ${applied} changed destinations on ${host} (approved: ${items.filter(i => i.approved === true).length}).`);
}
await pool.end();
