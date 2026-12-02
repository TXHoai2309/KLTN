# 02: Pace-adaptive flexible duration & constraint-aware lunch rescheduling

**What to build:** When shifting lunch or packing a tight day causes a downstream stop to hit closing time or day end (such as Day 2 Quản Bạ → Dốc Thẩm Mã → Phố cổ Đồng Văn → Cột cờ Lũng Cú closing at 17:00), the optimizer and repair loop re-schedule using soft pace-adaptive strategies (`PACKED`, `MODERATE`, `RELAXED`) — reordering, shifting stops across days, or gently trimming visit durations with transparent advisory warnings — so travelers can still save valid plans while seeing clear short-visit notices instead of being silently stuck on the old schedule.

**Blocked by:** 01: Per-day lunch placement in scheduling, DP, and timeline

**Status:** done

- [x] Changing per-day lunch preferences triggers full re-optimization and rescheduling rather than being bypassed as an unchanged stop reshuffle.
- [x] Conflict resolution differentiates softly by `pace`: `PACKED` favors keeping all stops via reorder and gentle trimming before cross-day moves; `MODERATE` balances cross-day rebalancing with gentle trimming; `RELAXED` protects full suggested visit durations, favors stretching over filler stops, and prefers cross-day moves before gentle trimming.
- [x] Trimmed visits emit clear traveler-facing advisory warnings (`SHORTENED_VISIT_ADVISORY` when below suggested duration, and `USER_SHORT_VISIT` via ADR-51 parity if gently trimmed below catalog minimum on a tight traveler-requested adjustment) while keeping plans saveable and never weakening missing-data `INSUFFICIENT_DATA` fail-closed checks.
- [x] Default scheduling avoids absurd trailing `16:45+` lunches when a gentle feasible adjustment yields a midday lunch break.
- [x] Seam and regression tests cover the exact Day 2 Dốc Thẩm Mã → Phố cổ Đồng Văn → Cột cờ Lũng Cú lunch-shift case, all three paces, and Save re-validation parity.

