# 09: Admin /admin/crawler Part 2 — 5-Tab Data Inspector, Source Toggle, Crawler Exclusion & Rollback

**What to build:** Complete the Admin data governance workbench inside `/admin/crawler` so Administrators can inspect, audit, suppress bad data, control sources, and restore prior snapshots without editing code or manually overwriting crawled fields. Implement thin server-protected Admin endpoints for reading snapshot items by kind and version, toggling individual source URLs on or off (`CrawlerSourceRule`), adding or removing persistent `Crawler exclusion` rules (`CrawlerItemExclusion`), and executing atomic 1-click snapshot rollback (`CrawledCatalogSnapshot` reactivation + immediate runtime cache invalidation). Add the interactive **5-tab Data Inspector** (`Xe & Tàu`, `Homestay`, `Vé máy bay`, `Ẩm thực & Cà phê`, `Giá xăng`) featuring search, cluster/province/type filters, snapshot version selector, direct verification links (`sourceUrl ↗`), raw JSON viewer, inline Hide/Unhide exclusion toggle per item, source on/off controls, and 1-click Rollback on any retained prior snapshot.

**Blocked by:** 08: Admin /admin/crawler Part 1 — Live SSE Crawl Runner, Trigger API & Crawl History

**Status:** ready-for-agent

- [ ] 5-tab Data Inspector displays structured tables for `TRANSIT`, `LODGING`, `FLIGHTS`, `DINING`, and `FUEL` with search/filtering, version switching across retained snapshots, one-click `sourceUrl ↗` verification links, and a raw JSON modal/drawer.
- [ ] Admin can toggle any configured source URL on or off (`PATCH /api/admin/crawler/sources`); disabled sources are skipped and not carried forward on subsequent crawl runs.
- [ ] Admin can hide or restore any individual crawled record via persistent `Crawler exclusion` (`POST`/`DELETE /api/admin/crawler/exclusions`); hidden records disappear immediately from traveler-facing lookups and remain excluded across future crawl runs without modifying raw snapshot payloads.
- [ ] Admin can execute 1-click Rollback (`POST /api/admin/crawler/rollback`) to atomically reactivate any retained prior `Catalog snapshot` for a given domain, immediately invalidating runtime memory caches so travelers see the restored version.
- [ ] Route handler seam tests verify `ADMIN`-only enforcement, atomic rollback transaction semantics, source toggle persistence, and immediate exclusion filtering on runtime reads.
