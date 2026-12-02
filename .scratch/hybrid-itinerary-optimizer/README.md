# HaGiang-HybridOpt, In-Trip Bitmask DP & PostGIS: Danh sách Ticket (Đợt 1)

Spec: [docs/specs/hybrid-itinerary-optimizer-spec.md](../../docs/specs/hybrid-itinerary-optimizer-spec.md) · Quyết định kiến trúc: [ADR-67](../../docs/decisions.md) · Từ điển miền: [GLOSSARY.md](../../GLOSSARY.md).

| # | Ticket | Bị chặn bởi | Trạng thái |
|---|---|---|---|
| 01 | [Nạp tri thức miền & bộ đệm định tuyến theo lượt](issues/01-domain-fields-and-route-cache.md) | — | done |
| 02 | [Chỉ mục không gian PostGIS & truy vấn lân cận](issues/02-postgis-spatial-index-and-nearby-query.md) | — | done (đã apply & xác minh trên Neon Dev) |
| 03 | [Tầng 1 — Exact Single-Day Time-Windowed Bitmask DP](issues/03-stage1-single-day-bitmask-dp.md) | 01 | done |
| 04 | [Tầng 2 — Multi-Day Local Search, Substitute Pool & Budget](issues/04-stage2-multi-day-local-search-and-substitutes.md) | 02, 03 | done |
| 05 | [Tích hợp lõi tối ưu vào Chat, Form & AI Tool Trace](issues/05-planner-chat-integration-and-trace.md) | 01, 04 | done |
| 06 | [Tái xếp lịch In-Trip bằng Bitmask DP & DP drop options](issues/06-in-trip-bitmask-dp-and-drop-options.md) | 02, 03 | done |

- **Bắt đầu ngay được:** `01`, `02`.
- **Đường găng:** `01 → 03 → 04 → 05` (song song nhánh `02, 03 → 06`).
- **3 seam kiểm thử đã chốt (Q6):**
  1. `arrangeTripRoute` / `runHybridOptimizer`
  2. `replanTrip`
  3. `findNearbyDestinationsPostGIS` (unit fallback + integration trên Neon Development)

