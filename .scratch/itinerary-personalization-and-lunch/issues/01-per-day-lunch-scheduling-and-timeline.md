# 01: Per-day lunch placement in scheduling, DP, and timeline

**What to build:** Travelers can specify when or after which stop they want lunch on a given day (e.g., after Dốc Thẩm Mã or around 11:30), and the planner, Stage 1 single-day DP, real-route day scheduler, Save proposal contract, and day timeline all honor that lunch placement while enforcing opening hours, drive/rest times, and day-end bounds.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] A per-day schedule preference accepts an optional lunch anchor destination (`lunchAfterDestinationId`) and/or preferred lunch start clock (`lunchStartMinute`), while remaining backwards-compatible with existing day windows and Save validation.
- [x] Single-day Bitmask DP and real-route day scheduling place the lunch break at the requested anchor or near the preferred start clock when feasible, shifting downstream visits and respecting opening hours, drive/rest buffers, and day end.
- [x] The generated day timeline renders the lunch item at the scheduled anchor/clock instead of dropping it or emitting a trailing `16:45–17:45` late-lunch fallback when an explicit lunch gap was scheduled.
- [x] Automated seam tests verify schema parsing, DP lunch placement, real-route scheduling, timeline rendering, and Save contract passthrough.

