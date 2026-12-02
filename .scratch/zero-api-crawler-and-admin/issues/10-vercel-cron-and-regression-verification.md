# 10: Daily 06:00 VN Vercel Cron (/api/cron/crawler) & Cross-Flow Regression Verification

**What to build:** Wire automated daily data freshness on Vercel Hobby using a single scheduled Cron job (`06:00 Asia/Ho_Chi_Minh`, `"0 23 * * *"` UTC) hitting `GET /api/cron/crawler` protected strictly by `Authorization: Bearer ${CRON_SECRET}`. On weekdays (`Monday–Saturday` in Vietnam time), automatically crawl `FLIGHTS` and `FUEL`; on Sundays (`Sunday` in Vietnam time), automatically crawl `ALL` (`TRANSIT`, `LODGING`, `FLIGHTS`, `DINING`, `FUEL`) using the shared concurrency lock, `Source carry-forward`, `>= 60%` gate, and retention rules. Finish with full cross-flow regression verification across all 4 testing seams (`Crawler Pipeline`, `Assistant Runtime & Tools`, `Admin/Cron Route Handlers`, and `Static Province 08 Communes`), TypeScript typecheck, `git diff --check`, and secret/safety hygiene checks.

**Blocked by:** 07: Zero-Firecrawl fetchPage (PoliteFetcher) & Local Snapshot/RAG webSearch; 09: Admin /admin/crawler Part 2 — 5-Tab Data Inspector, Source Toggle, Crawler Exclusion & Rollback

**Status:** ready-for-agent

- [ ] `GET /api/cron/crawler` rejects missing or mismatched `Authorization: Bearer ${CRON_SECRET}` headers with `401` and never leaks secret values in logs or responses.
- [ ] Cron handler evaluates day-of-week strictly in `Asia/Ho_Chi_Minh`: runs `DAILY` (`FLIGHTS + FUEL`) on Monday–Saturday and `ALL` (`TRANSIT + LODGING + FLIGHTS + DINING + FUEL`) on Sunday, recording `trigger = CRON` in `CrawlJob`.
- [ ] Vercel deployment config declares the single daily cron schedule `"0 23 * * *"` targeting `/api/cron/crawler`.
- [ ] All automated test suites across the 4 testing seams plus existing SerpApi, Firecrawl, Google Places, AddressKit, Fuel Price, Feature Matrix, Access Leg, and Reference Itinerary tests pass cleanly.
- [ ] Full TypeScript typecheck (`tsc --noEmit`), `git diff --check`, Prisma migration status check, and bundle/secret audit pass with zero unrelated edits outside `feat/zero-api-crawler-and-admin`.
