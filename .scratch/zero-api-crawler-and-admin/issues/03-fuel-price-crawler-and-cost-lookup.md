# 03: Daily Zone 2 Fuel Price Crawler (FUEL) & DB-Backed Cost Calculator

**What to build:** Replace the undocumented live network request made during traveler chat turns with a managed `FUEL` crawler that collects Zone 2 retail petrol prices (RON 95 / E5 RON 92 for mountainous provinces including Hà Giang) from Petrolimex's public price feed with a verified public HTML fallback source, validates plausible VND/liter bounds via Zod, and publishes the result as an active `FUEL` `Catalog snapshot`. Update the Assistant's runtime fuel-price provider so `estimateCosts` reads directly from the active database snapshot (falling back to the bundled static/fixed reference price if empty) and exposes the update date (`DD/MM/YYYY`) plus a gentle staleness flag when older than `3` days.

**Blocked by:** 01: Crawler Persistence Foundation, Parallel Fetcher & TRANSIT DB Snapshot Tracer Bullet

**Status:** ready-for-agent

- [ ] `FUEL` crawler fetches and parses Zone 2 RON 95 / E5 RON 92 prices from Petrolimex JSON (and falls back cleanly to the public HTML backup source if the primary fails), rejecting out-of-range or malformed prices via Zod.
- [ ] Running the `FUEL` crawl publishes a validated `Catalog snapshot` under `kind = FUEL` with `Source carry-forward` and retention rules inherited from Ticket `01`.
- [ ] The Assistant cost estimator reads Zone 2 petrol price from the active DB snapshot (`< 5ms`, zero live external network call during chat), surfaces update date and staleness warning when older than `3` days, and falls back safely to the approved fixed reference price when no snapshot exists.
- [ ] Existing fuel-price unit tests remain green and new seam tests verify primary parsing, HTML backup parsing, DB-to-fallback behavior, and the `> 3` day staleness threshold.
