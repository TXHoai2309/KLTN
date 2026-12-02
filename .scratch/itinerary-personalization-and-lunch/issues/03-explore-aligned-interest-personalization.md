# 03: Explore-aligned soft interest personalization

**What to build:** Itinerary selection, optimization, and destination lookup read the canonical Explore (`Khám phá`) destination `interests` tags (`NATURE`, `CULTURE_HISTORY`, `ETHNIC_VILLAGES`, `ADVENTURE`, `RELAXATION`) directly, prioritize matching destinations when the traveler states interests (via form or chat), gracefully supplement with on-route/highlight destinations outside the matched set when needed, and return transparent alignment metadata so the assistant can explain how the itinerary matches the traveler's interests.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] Planner candidates carry canonical `interests` from the destination catalog (with legacy `category` fallback when `interests` is absent in fixtures).
- [x] When traveler-stated interests are active, matching destinations are prioritized in initial stop selection, single-day/multi-day value scoring, and free-time fill without acting as a hard filter (if matched stops are insufficient, closed, or off-route, outside stops supplement smoothly).
- [x] When no traveler interests were explicitly stated (system defaults only), classic balanced Hà Giang loop ranking is preserved.
- [x] Destination lookup (`listDestinations`) exposes destination interests and match indicators, prioritizing matching Explore destinations alongside open-day and on-route signals.
- [x] Proposal results include structured interest-alignment summary (matched stops vs supplemented stops) verified by seam tests.

