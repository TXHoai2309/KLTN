import type { Database, Prisma } from "@KLTN/db";
import { visibleDestinationWhere } from "./destination-eligibility";
import { apiSuccess } from "@/server/http/api-response";
import { handleApiError } from "@/server/http/error-handler";
import { publicHttpsUrl } from "../content-profile/content-profile-contract";
import { destinationMediaWhere, isDestinationMediaUsable } from "./destination-media-eligibility";
import { cleanAreaDisplayLabel } from "@/lib/traveler-display-clean";
import { isDestinationOpenToday, resolveExploreDisplayArea } from "./explore-filter-sort";
import { destinationScheduleRulesSelect } from "./destination-visit-timing";
import { destinationInterestFilterLabels, destinationInterestFromFilter } from "./destination-interests";
import { addressSearchText } from "./address-contract";

import { parsePublicListQuery, publicLocationListSchema, type DestinationSearch, type PublicLocationList } from "./public-destination-query";
export { parsePublicListQuery, publicLocationSchema, type PublicLocation } from "./public-destination-query";
export const publicLocationSelect = { id: true, name: true, area: true, category: true, interests: true, latitude: true, longitude: true,
  address: true,
  openingDays: { select: { dayOfWeek: true, status: true } },
  scheduleRules: destinationScheduleRulesSelect,
  _count: { select: { favorites: true } },
  media: { where: destinationMediaWhere, take: 20, orderBy: [{ isCover: "desc" }, { position: "asc" }, { id: "asc" }], select: { url: true, alt: true, websiteRights: true, storageReference: true } },
} satisfies Prisma.DestinationSelect;

export async function listPublicLocations(input: DestinationSearch, database: Pick<Database, "destination">): Promise<PublicLocationList> {
  // Validate direct service callers as well as HTTP input; visibility is never caller-controlled.
  const search = parsePublicListQuery(new URLSearchParams(input));
  // "Loại hình" filters by one of the many interests; an unknown label matches nothing.
  const interest = search.category ? destinationInterestFromFilter(search.category) : null;
  const where: Prisma.DestinationWhereInput = {
    ...visibleDestinationWhere,
    ...(search.category ? (interest ? { interests: { has: interest } } : { id: { in: [] } }) : {}),
    ...(search.region ? { area: search.region } : {}),
  };
  const orderBy = [{ name: "asc" }, { id: "asc" }] satisfies Prisma.DestinationOrderByWithRelationInput[];
  const q = search.q;
  const [rows, options] = await Promise.all([
    // The keyword is matched in matchKeyword, so it never reaches SQL.
    q
      ? database.destination.findMany({ where, select: { ...publicLocationSelect, description: true }, orderBy }).then(found => matchKeyword(found, q))
      : database.destination.findMany({ where, select: publicLocationSelect, orderBy }),
    search.q || search.category || search.region
      ? database.destination.findMany({ where: visibleDestinationWhere, select: { interests: true, area: true } })
      : Promise.resolve(null),
  ]);
  // The unfiltered query returns the complete public dataset, so it already
  // contains every filter option. Filtered searches still need global options.
  const filterRows = options ?? rows;
  const unique = (values: string[]) => [...new Set(values.filter(value => value.trim()))].sort((a, b) => a.localeCompare(b, "vi"));
  const realRegions = unique(filterRows.map(row => row.area).filter(area => cleanAreaDisplayLabel(area) !== null));
  // Corrupt legacy coordinates cannot crash the whole list or reach marker projection.
  return publicLocationListSchema.parse({ filters: { categories: destinationInterestFilterLabels(filterRows.flatMap(row => row.interests)), regions: realRegions }, items: projectPublicLocationRows(rows) });
}
/** Explicit public allowlist shared with Home, even when its select has prose. */
export function projectPublicLocationRows(rows: readonly Prisma.DestinationGetPayload<{ select: typeof publicLocationSelect }>[]) {
  return rows.map(({ id, name, area, category, latitude, longitude, address, openingDays, scheduleRules, _count, media }) => {
    const safeLat = validAxis(latitude, 90);
    const safeLng = validAxis(longitude, 180);
    const explicitArea = cleanAreaDisplayLabel(area);
    const inferredArea = !explicitArea && address !== undefined
      ? resolveExploreDisplayArea({ area, address, latitude: safeLat, longitude: safeLng })
      : null;
    return {
      id, name, area, category, latitude: safeLat, longitude: safeLng,
      ...(media ? { image: (() => { const image = media.find(m => isDestinationMediaUsable(m, id)); return image ? { url: image.url, alt: image.alt } : null; })() } : {}),
      ...(inferredArea ? { inferredArea } : {}),
      ...(openingDays !== undefined ? { openToday: isDestinationOpenToday(openingDays, undefined, scheduleRules) } : {}),
      ...(_count !== undefined && typeof _count?.favorites === "number" ? { favoriteCount: _count.favorites } : {}),
    };
  });
}
/** Lowercase, accents kept; the old and new tone placement ("hòa" / "hoà", "thủy" / "thuỷ") compare equal. */
const accentedText = (value: string) => value.toLocaleLowerCase("vi").normalize("NFD")
  .replace(/(o)([\u0300\u0301\u0303\u0309\u0323])([ae])/g, "$1$3$2")
  .replace(/(u)([\u0300\u0301\u0303\u0309\u0323])(y)/g, "$1$3$2")
  .normalize("NFC");
/**
 * A keyword typed without accents matches any accents ("dong van" finds "Đồng Văn"); one typed with accents must match
 * them ("đồng vân" does not). Names win: descriptions are searched only when no name matches, because most Hà Giang
 * descriptions mention the Đồng Văn plateau and would otherwise flood a name search.
 * shortcut: filters the public list in memory (tens of rows); move to Postgres unaccent if it grows to thousands.
 */
function matchKeyword<T extends { name: string; description: string }>(rows: readonly T[], q: string): T[] {
  const accented = addressSearchText(q) !== q.toLocaleLowerCase("vi").trim();
  const text = accented ? accentedText : addressSearchText;
  const needle = text(q);
  const byName = rows.filter(row => text(row.name).includes(needle));
  return byName.length ? byName : rows.filter(row => text(row.description).includes(needle));
}
function validAxis(value: unknown, limit: number): number | null {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit ? value : null;
}
export async function publicLocationResponse(request: Request, database: Pick<Database, "destination">) {
  let response: Response;
  try { response = apiSuccess(await listPublicLocations(parsePublicListQuery(new URL(request.url).searchParams), database)); }
  catch (error) { response = handleApiError(error); }
  response.headers.set("Cache-Control", "no-store");
  return response;
}
