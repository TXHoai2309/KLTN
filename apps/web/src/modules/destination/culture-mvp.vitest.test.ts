import { it, expect } from "vitest";
import { readFile } from "node:fs/promises";
import { mvpFeatures } from "@/lib/mvp-features";
it("Culture presentation is ON (owner decision 2026-12-01) and still gated by the single mvpFeatures flag", async () => {
  expect(mvpFeatures.culture).toBe(true);
  for (const path of [
    // header.tsx: culture is no longer a top-level menu item (owner 2026-12-01); it lives inside Khám phá.
    "../../components/user-menu.tsx",
    "../../app/page.tsx",
    "../../app/explore/page.tsx",
    "../../app/explore/loading.tsx",
    "../../app/destinations/[id]/destination-detail.tsx",
    // US-34 owner decision 2026-10-21 restores all three groups only in Favorites.
  ]) {
    expect(await readFile(new URL(path, import.meta.url), "utf8")).toContain(
      "mvpFeatures.culture",
    );
  }
  for (const path of [
    // /culture itself always redirects to Khám phá (owner 2026-12-01); the article page keeps the flag guard.
    "../../app/culture/[slug]/page.tsx",
  ]) {
    expect(await readFile(new URL(path, import.meta.url), "utf8")).toContain(
      'if (!mvpFeatures.culture) redirect("/explore")',
    );
  }
  for (const path of [
    "../../app/api/culture/route.ts",
    "../../app/api/admin/culture/route.ts",
    "../culture/culture-service.ts",
  ]) {
    const source = await readFile(new URL(path, import.meta.url), "utf8");
    expect(source).not.toContain("mvpFeatures");
  }
});
