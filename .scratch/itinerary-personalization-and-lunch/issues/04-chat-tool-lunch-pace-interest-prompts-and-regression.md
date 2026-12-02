# 04: Chat assistant tool wiring, personalization prompts, and end-to-end regression

**What to build:** The chat assistant can record per-day lunch preferences (resolving short codes or stop names), naturally ask or offer quick choices for travel pace and interests without blocking itinerary creation, and transparently explain lunch adjustments, shortened-visit advisories, and interest alignment in natural Vietnamese prose.

**Blocked by:** 01: Per-day lunch placement in scheduling, DP, and timeline; 02: Pace-adaptive flexible duration & constraint-aware lunch rescheduling; 03: Explore-aligned soft interest personalization

**Status:** done

- [x] `recordTripInfo` accepts per-day lunch anchor/time updates in `dayWindows` (resolving destination short codes `D1..Dn`, IDs, or names), merges per-day overrides cleanly without wiping sibling days, and forwards them to planning and Save.
- [x] System instructions guide the assistant to execute lunch-shift requests via `recordTripInfo` + `proposeItinerary`, naturally ask/offer soft pace and interest personalization chips when helpful, explain any shortened-visit warnings, and explain interest matches vs supplemented stops.
- [x] End-to-end chat tool tests verify a multi-turn lunch-shift conversation ("sau Dốc Thẩm Mã thì nghỉ ăn"), pace/interest recording, and transparent tool output notes.
- [x] Full relevant Vitest suites, monorepo `check-types`, and `git diff --check` pass cleanly.

