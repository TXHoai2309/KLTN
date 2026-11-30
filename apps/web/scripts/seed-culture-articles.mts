/**
 * Ticket 11 (reference itineraries spec Q12): load the sourced culture articles from
 * docs/analysis/21-culture-articles-2026-11-30.md as CultureContent, linked to destinations by name.
 *
 *   npx tsx scripts/seed-culture-articles.mts           # dry run
 *   npx tsx scripts/seed-culture-articles.mts --write   # upsert by title, HIDDEN (Admin reviews, then shows)
 *   npx tsx scripts/seed-culture-articles.mts --write --show   # also sets VISIBLE (owner approved, 2026-11-30)
 *
 * Development only unless --allow-production is given. Never touches RAG documents: those need upload, indexing
 * and Admin approval before public Q&A (product spec), which this script does not shortcut.
 */
import "varlock/auto-load";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../../packages/db/prisma/generated/client";

const WRITE = process.argv.includes("--write");
const SHOW = process.argv.includes("--show");
const SOURCE = fileURLToPath(new URL("../../../docs/analysis/21-culture-articles-2026-11-30.md", import.meta.url));

type Article = { title: string; category: string; destinations: string[]; sourceTitle: string; sourceUrl: string; shortDescription: string; content: string };

export function parseArticles(markdown: string): Article[] {
  return [...markdown.matchAll(/### ARTICLE\s*\n([\s\S]*?)\n### END/g)].map(match => {
    const body = match[1]!;
    const field = (name: string) => (new RegExp(`^${name}:[ \\t]*(.*)$`, "m").exec(body)?.[1] ?? "").trim();
    const content = (/^content:\s*\n([\s\S]*)$/m.exec(body)?.[1] ?? "").trim();
    return {
      title: field("title"), category: field("category"), sourceTitle: field("sourceTitle"), sourceUrl: field("sourceUrl"),
      shortDescription: field("shortDescription"), content,
      destinations: field("destinations").split(",").map(name => name.trim()).filter(Boolean),
    };
  }).filter(article => article.title && article.content && /^https:\/\//.test(article.sourceUrl));
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw Error("DATABASE_URL missing");
  const endpoint = new URL(url).hostname.split(".")[0]!.replace(/-pooler$/, "");
  if (endpoint !== "ep-purple-pond-b3xujb8o" && !process.argv.includes("--allow-production")) throw Error("Refusing a database outside Development.");
  const articles = parseArticles(readFileSync(SOURCE, "utf8"));
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    const destinations = await db.destination.findMany({ where: { deletedAt: null }, select: { id: true, name: true } });
    const byName = new Map(destinations.map(row => [row.name, row.id]));
    for (const article of articles) {
      const ids = article.destinations.map(name => byName.get(name)).filter((id): id is string => Boolean(id));
      const unknown = article.destinations.filter(name => !byName.has(name));
      let action = "dry-run";
      if (WRITE) {
        const data = {
          title: article.title.slice(0, 200), content: article.content, category: article.category.slice(0, 200) || null,
          shortDescription: article.shortDescription.slice(0, 1000) || null, sourceTitle: article.sourceTitle.slice(0, 300) || null, sourceUrl: article.sourceUrl.slice(0, 2000),
        };
        action = await db.$transaction(async tx => {
          const existing = await tx.cultureContent.findFirst({ where: { title: data.title }, select: { id: true } });
          const links = { deleteMany: {}, create: ids.map(destinationId => ({ destinationId })) };
          if (existing) { await tx.cultureContent.update({ where: { id: existing.id }, data: { ...data, ...(SHOW ? { visibility: "VISIBLE" as const } : {}), contentRevision: { increment: 1 }, destinations: links } }); return "updated"; }
          await tx.cultureContent.create({ data: { ...data, visibility: SHOW ? "VISIBLE" : "HIDDEN", destinations: { create: ids.map(destinationId => ({ destinationId })) } } });
          return "created";
        });
      }
      console.log(`${action} ${article.title} · ${ids.length} điểm${unknown.length ? ` · không khớp: ${unknown.join(", ")}` : ""}`);
    }
    if (!articles.length) console.log("Không đọc được bài nào.");
  } finally {
    await db.$disconnect();
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
