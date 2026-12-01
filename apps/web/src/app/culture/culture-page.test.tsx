import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

async function source(path: string) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("Culture is browsed inside Khám phá (owner 2026-12-01): /culture redirects there and the header has no culture item", async () => {
  const [page, header, explore] = await Promise.all([
    source("./page.tsx"),
    source("../../components/header.tsx"),
    source("../explore/culture-results.tsx"),
  ]);

  assert.match(page, /redirect\("\/explore#explore-culture-title"\)/);
  assert.doesNotMatch(header, /to: "\/culture"/);
  assert.match(explore, /\/culture\/\$\{encodeURIComponent\(item\.id\)\}/);
});
