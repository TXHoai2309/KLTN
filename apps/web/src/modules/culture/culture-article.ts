import type { Database } from "@KLTN/db";
import { visibleCultureWhere } from "./culture-eligibility";
import { cultureMediaWhere, isCultureMediaUsable } from "./culture-image";
import { destinationMediaWhere, isDestinationMediaUsable } from "../destination/destination-media-eligibility";
import { visibleDestinationWhere } from "../destination/destination-eligibility";
import { publicHttpsUrl } from "../content-profile/content-profile-contract";
import { resolveExploreDisplayArea } from "../destination/explore-filter-sort";
import { cleanAreaDisplayLabel } from "@/lib/traveler-display-clean";

export type CultureArticleImage = { url: string; alt: string; caption: string | null; author: string | null; sourceUrl: string | null };
export type CultureArticle = {
  id: string;
  title: string;
  shortDescription: string | null;
  category: string | null;
  communities: string[];
  body: string;
  updatedAt: string;
  /** Cover first: the image marked as cover, otherwise the first public image. */
  images: CultureArticleImage[];
  destinations: { id: string; name: string; area: string; category: string; imageUrl: string | null; imageAlt: string | null }[];
  itineraries: { slug: string; title: string; summary: string; durationDays: number }[];
  sources: { title: string; url: string | null; publisher: string | null; publishedOn: string | null }[];
};

const usableUrl = (url: string | null | undefined) => (url && publicHttpsUrl.safeParse(url).success ? url : null);

/** Public culture article page (owner redesign 2026-12-01). Returns null when the article is missing or hidden. */
export async function getCultureArticle(id: string, database: Database): Promise<CultureArticle | null> {
  const row = await database.cultureContent.findFirst({
    where: { id, ...visibleCultureWhere },
    select: {
      id: true, title: true, content: true, shortDescription: true, category: true, updatedAt: true,
      sourceTitle: true, sourceUrl: true,
      communities: { select: { name: true }, orderBy: { name: "asc" } },
      media: { where: cultureMediaWhere, orderBy: [{ isCover: "desc" }, { position: "asc" }, { id: "asc" }], select: { url: true, alt: true, caption: true, author: true, sourceUrl: true, websiteRights: true } },
      // A source is shown as a citation (name + link) only; the form keeps just those two fields (owner 2026-12-01).
      sources: { orderBy: { position: "asc" }, select: { title: true, url: true, publisher: true, publishedOn: true } },
      destinations: {
        where: { destination: visibleDestinationWhere },
        orderBy: { destinationId: "asc" },
        select: { destination: { select: {
          id: true, name: true, area: true, category: true, address: true, latitude: true, longitude: true,
          media: { where: destinationMediaWhere, take: 5, orderBy: [{ isCover: "desc" }, { position: "asc" }, { id: "asc" }], select: { url: true, alt: true, websiteRights: true, storageReference: true } },
        } } },
      },
    },
  });
  if (!row) return null;

  const destinations = row.destinations.map(({ destination: d }) => {
    const image = d.media.find(m => isDestinationMediaUsable(m, d.id));
    // Same area label as the Explore cards (placeholder areas such as "khu vực Hà Giang" resolve from the address).
    const area = cleanAreaDisplayLabel(d.area) ?? resolveExploreDisplayArea({ area: d.area, address: d.address, latitude: d.latitude, longitude: d.longitude }) ?? "Hà Giang";
    return { id: d.id, name: d.name, area, category: d.category, imageUrl: image?.url ?? null, imageAlt: image?.alt ?? null };
  });
  const destinationIds = destinations.map(d => d.id);
  const itineraries = destinationIds.length === 0 ? [] : await database.referenceItinerary.findMany({
    where: { visibility: "VISIBLE", deletedAt: null, days: { some: { stops: { some: { destinationId: { in: destinationIds } } } } } },
    orderBy: [{ durationDays: "asc" }, { title: "asc" }],
    take: 6,
    select: { slug: true, title: true, summary: true, durationDays: true },
  });

  // The main source (shown on cards) first, then the other sources of the article.
  const main = row.sourceTitle || row.sourceUrl ? [{ title: row.sourceTitle || row.sourceUrl!, url: usableUrl(row.sourceUrl), publisher: null, publishedOn: null }] : [];
  const extra = row.sources
    .filter(s => !main.some(m => (m.url && m.url === s.url) || m.title === s.title))
    .map(s => ({ title: s.title, url: usableUrl(s.url), publisher: s.publisher, publishedOn: s.publishedOn ?? null }));

  return {
    id: row.id,
    title: row.title,
    shortDescription: row.shortDescription?.trim() || null,
    category: row.category,
    communities: row.communities.map(c => c.name),
    body: row.content,
    updatedAt: row.updatedAt.toISOString(),
    images: row.media.filter(isCultureMediaUsable).map(({ websiteRights: _rights, ...image }) => image),
    destinations,
    itineraries,
    sources: [...main, ...extra],
  };
}
