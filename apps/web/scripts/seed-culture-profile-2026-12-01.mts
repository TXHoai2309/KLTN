/**
 * Culture redesign (owner decisions 2026-12-01, Q8): for the 8 sourced culture articles (docs/analysis/21-…),
 *   - attach the ethnic communities each article is about (from its own sourced text),
 *   - copy the legacy main source (sourceTitle/sourceUrl) into the sources list as its first entry.
 * Images are not added: they need usage rights (the owner adds them in Admin).
 *
 *   npx tsx scripts/seed-culture-profile-2026-12-01.mts            # dry run
 *   npx tsx scripts/seed-culture-profile-2026-12-01.mts --write
 *
 * Development only unless --allow-production is given. Re-running changes nothing further.
 */
import "varlock/auto-load";
import { fileURLToPath } from "node:url";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../../packages/db/prisma/generated/client";

const WRITE = process.argv.includes("--write");
const DEV_ENDPOINT = "ep-purple-pond-b3xujb8o";

/** Title prefix → communities named in the article's sourced text. */
const COMMUNITIES: [string, string[]][] = [
  ["Chợ tình Khâu Vai", ["Nùng", "Giáy"]],
  ["Lễ hội Gầu Tào", ["Mông"]],
  ["Khèn Mông", ["Mông"]],
  ["Lễ cầu mưa của người Lô Lô", ["Lô Lô"]],
  ["Dệt lanh ở Lùng Tám", ["Mông"]],
  ["Thắng cố", ["Mông"]],
  ["Lễ hội hoa tam giác mạch", []],
  ["Người Pu Péo", ["Pu Péo"]],
];

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw Error("DATABASE_URL missing");
  const endpoint = new URL(url).hostname.split(".")[0]!.replace(/-pooler$/, "");
  if (endpoint !== DEV_ENDPOINT && !process.argv.includes("--allow-production")) throw Error("Refusing a database outside Development.");
  console.log("endpoint", endpoint, WRITE ? "WRITE" : "dry run");
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    for (const [prefix, names] of COMMUNITIES) {
      const article = await db.cultureContent.findFirst({
        where: { title: { startsWith: prefix } },
        select: { id: true, title: true, sourceTitle: true, sourceUrl: true, communities: { select: { name: true } }, sources: { select: { id: true } } },
      });
      if (!article) { console.log(`missing ${prefix}`); continue; }
      const missing = names.filter(name => !article.communities.some(c => c.name === name));
      const addSource = article.sources.length === 0 && Boolean(article.sourceTitle || article.sourceUrl);
      if (WRITE && (missing.length || addSource)) {
        await db.$transaction(async tx => {
          for (const name of missing) await tx.community.upsert({ where: { name }, create: { name }, update: {} });
          await tx.cultureContent.update({
            where: { id: article.id },
            data: {
              contentRevision: { increment: 1 },
              ...(missing.length ? { communities: { connect: missing.map(name => ({ name })) } } : {}),
              ...(addSource ? { sources: { create: [{ title: (article.sourceTitle || article.sourceUrl)!.slice(0, 300), url: article.sourceUrl, position: 0 }] } } : {}),
            },
          });
        });
      }
      console.log(`${WRITE ? "updated" : "would update"} ${article.title.slice(0, 50)} · +cộng đồng: ${missing.join(", ") || "—"} · +nguồn: ${addSource ? "có" : "không"}`);
    }
  } finally {
    await db.$disconnect();
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
