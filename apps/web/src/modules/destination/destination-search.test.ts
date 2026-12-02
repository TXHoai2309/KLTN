import { test } from "node:test";
import assert from "node:assert/strict";
import type { Database } from "@KLTN/db";
import { listPublicLocations, parsePublicListQuery, publicLocationResponse, publicLocationSelect } from "./public-destination-list";

const rows = [
  { id: "a", name: "Đồng Văn", description: "Di sản cao nguyên", category: "văn hóa - lịch sử", interests: ["CULTURE_HISTORY"], area: "dong-van", visibility: "VISIBLE", latitude: 23, longitude: 105 },
  { id: "b", name: "Mèo Vạc", description: "Chợ và di sản", category: "văn hóa - lịch sử", interests: ["CULTURE_HISTORY"], area: "meo-vac", visibility: "VISIBLE", latitude: 23, longitude: 105 },
  { id: "c", name: "Núi", description: "Cao nguyên", category: "thiên nhiên", interests: ["NATURE"], area: "dong-van", visibility: "VISIBLE", latitude: 23, longitude: 105 },
  { id: "hidden-match", name: "Đồng Văn ẩn", description: "Di sản", category: "văn hóa - lịch sử", interests: ["CULTURE_HISTORY"], area: "dong-van", visibility: "HIDDEN", latitude: 23, longitude: 105 },
  { id: "hidden-only", name: "Riêng", description: "Di sản", category: "thư giãn", interests: ["RELAXATION"], area: "private", visibility: "HIDDEN", latitude: 23, longitude: 105 },
];
function fixture(source = rows) {
  const queries: any[] = [];
  const database = { destination: { findMany: async (query: any) => {
    queries.push(query);
    return source.filter(row => row.visibility === query.where.visibility
      && (!query.where.interests || row.interests.includes(query.where.interests.has))
      && (!query.where.id || query.where.id.in.includes(row.id))
      && (!query.where.area || row.area === query.where.area)
      && (!query.where.OR || query.where.OR.some((condition: any) => {
        const [field, search] = Object.entries(condition)[0]! as [keyof typeof row, any];
        return String(row[field]).toLocaleLowerCase("vi-VN").includes(search.contains.toLocaleLowerCase("vi-VN"));
      })))
      .map(row => Object.fromEntries(Object.keys(query.select).map(key => [key, row[key as keyof typeof row]])));
  } } } as unknown as Pick<Database, "destination">;
  return { database, queries };
}
for (const [query, ids] of [
  ["", ["a", "b", "c"]], ["q=ĐỒNG", ["a"]], ["q=Di sản", ["a", "b"]],
  ["q=absent", []], ["category=văn hóa - lịch sử", ["a", "b"]], ["region=dong-van", ["a", "c"]],
  ["category=Văn hóa - lịch sử&region=dong-van", ["a"]],
  ["q=di sản&category=văn hóa - lịch sử&region=dong-van", ["a"]],
  ["q=Mèo&category=thiên nhiên&region=dong-van", []],
  ["q=%20&category=%20&region=%20", ["a", "b", "c"]], ["category=unknown", []],
] as const) test(`public AND search ${query || "no filter"}`, async () => {
  const f = fixture();
  const data = await listPublicLocations(parsePublicListQuery(new URLSearchParams(query)), f.database);
  assert.deepEqual(data.items.map(item => item.id), ids);
  assert.equal(f.queries.length, Object.keys(parsePublicListQuery(new URLSearchParams(query))).length ? 2 : 1);
  for (const input of f.queries) assert.equal(input.where.visibility, "VISIBLE");
  const { description, ...select } = f.queries[0].select;
  assert.deepEqual(select, publicLocationSelect);
  assert.equal(description, query.includes("q=") && parsePublicListQuery(new URLSearchParams(query)).q ? true : undefined);
  assert.deepEqual(f.queries[0].orderBy, [{ name: "asc" }, { id: "asc" }]);
  assert.equal(f.queries[0].skip, undefined); assert.equal(f.queries[0].take, undefined);
  assert.deepEqual((data as any).filters, { categories: ["Thiên nhiên", "Văn hóa - lịch sử"], regions: ["dong-van", "meo-vac"] });
});
test("empty dataset is successful with empty public options", async () => {
  const response = await publicLocationResponse(new Request("http://localhost/api/destinations"), fixture([]).database);
  assert.equal(response.status, 200); assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), { success: true, data: { items: [], filters: { categories: [], regions: [] } } });
});
test("taxonomy normalizes existing convention; blank is absent; no role bypass", () => {
  assert.deepEqual(parsePublicListQuery(new URLSearchParams("q=%20Cao%20%20nguyên%20&category=%20HERITAGE%20&region=%20DONG-VAN%20")), { q: "Cao nguyên", category: "heritage", region: "dong-van" });
  assert.deepEqual(parsePublicListQuery(new URLSearchParams("q=&category=&region=")), {});
});
test("invalid inputs produce shared400 and never query the database", async () => {
  for (const query of ["q=a&q=b", "category=a&category=b", "region=a&region=b", "role=ADMIN", "area=x", "view=evil", "page=2", `q=${"a".repeat(201)}`, `category=${"a".repeat(101)}`, `region=${"a".repeat(101)}`]) {
    const f = fixture(); const response = await publicLocationResponse(new Request(`http://localhost/api/destinations?${query}`), f.database);
    assert.equal(response.status, 400, query); assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.equal((await response.json()).error.code, "INVALID_EXPLORE_QUERY"); assert.equal(f.queries.length, 0);
  }
});
test("technical failure is sanitized shared500, never successful empty", async () => {
  const old = console.error; console.error = () => {};
  try {
    const response = await publicLocationResponse(new Request("http://localhost/api/destinations?q=match"), { destination: { findMany: async () => { throw Error("secret connection"); } } } as any);
    assert.equal(response.status, 500); assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await response.json(), { success: false, error: { code: "INTERNAL_SERVER_ERROR", message: "Đã xảy ra lỗi hệ thống" } });
  } finally { console.error = old; }
});
test("keyword never reaches SQL, so wildcard characters stay literal", async () => {
  const f = fixture([...rows, { id: "pct", name: "Giảm 100% vé", description: "", category: "x", interests: [], area: "x", visibility: "VISIBLE", latitude: 23, longitude: 105 }]);
  const ids = async (q: string) => (await listPublicLocations({ q }, f.database)).items.map(item => item.id);
  assert.deepEqual(await ids("100%"), ["pct"]);
  assert.deepEqual(await ids("1_0"), []);
  assert.equal(f.queries[0].where.OR, undefined);
});
const plateau = [
  { id: "market", name: "Chợ phiên Đồng Văn", description: "Phiên chợ Chủ nhật", category: "market", interests: [], area: "dong-van", visibility: "VISIBLE", latitude: 23, longitude: 105 },
  { id: "old-town", name: "Phố cổ Đồng Văn", description: "Phố cổ dưới chân núi", category: "heritage", interests: [], area: "dong-van", visibility: "VISIBLE", latitude: 23, longitude: 105 },
  { id: "quan-ba", name: "Cổng trời Quản Bạ", description: "Cửa ngõ cao nguyên đá Đồng Văn", category: "nature", interests: [], area: "quan-ba", visibility: "VISIBLE", latitude: 23, longitude: 105 },
];
for (const q of ["đồng văn", "dong van", "DONG VAN", "Đồng  Văn"]) test(`accent-insensitive name match first: ${q}`, async () => {
  const data = await listPublicLocations(parsePublicListQuery(new URLSearchParams({ q })), fixture(plateau).database);
  assert.deepEqual(data.items.map(item => item.id), ["market", "old-town"]);
});
for (const q of ["đồng vân", "đông văn", "đong van"]) test(`typed accents must match: ${q}`, async () => {
  const data = await listPublicLocations({ q }, fixture(plateau).database);
  assert.deepEqual(data.items.map(item => item.id), []);
});
test("old and new tone placement are the same word", async () => {
  const f = fixture([{ id: "v", name: "Làng Văn hoá Thủy", description: "", category: "x", interests: [], area: "x", visibility: "VISIBLE", latitude: 23, longitude: 105 }]);
  for (const q of ["văn hóa", "Văn hoá", "thuỷ", "van hoa"]) assert.deepEqual((await listPublicLocations({ q }, f.database)).items.map(item => item.id), ["v"], q);
});
test("descriptions are searched only when no name matches", async () => {
  const data = await listPublicLocations({ q: "cua ngo" }, fixture(plateau).database);
  assert.deepEqual(data.items.map(item => item.id), ["quan-ba"]);
});
