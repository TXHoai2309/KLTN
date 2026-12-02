# 05: Tích hợp lõi tối ưu vào Chat, Form & AI Tool Trace

**What to build:** Kết nối lõi tối ưu hai tầng `HaGiang-HybridOpt` làm bộ tối ưu mặc định (`v2`) cho cả luồng lập lịch Hội thoại (nhận `Initial seed` ngữ nghĩa từ LLM) và luồng Biểu mẫu (nhận `Initial seed` tất định từ form), đồng thời giữ nguyên 100% hợp đồng `PlannerResult`, Constraint Validator độc lập và Save re-validation. Bổ sung 1 vòng tái tối ưu có giới hạn khi định tuyến thật lệch lớn so với ước lượng trước khi fallback về cắt gọt quá giờ, ghi `OptimizationTrace` vào dấu vết công cụ Admin AI Tool Trace, và giữ lời văn trả lời du khách tự nhiên kèm tên điểm thay thế/điều chỉnh thực tế.

**Blocked by:** 01: Nạp tri thức miền & bộ đệm định tuyến theo lượt, 04: Tầng 2 — Multi-Day Local Search, Substitute Pool & Budget

**Status:** ready-for-agent

- [ ] Luồng hội thoại truyền đủ `requiredIds`, `llmPreferredIds`, `budgetCapVnd`, `travelers` và bộ đệm định tuyến theo lượt vào lõi tối ưu hai tầng; sau định tuyến thật, nếu phát sinh vi phạm do lệch chặng, chạy tối đa 1 vòng tái tối ưu Tầng 2 bằng thời gian thật trước khi rơi về `repairOvertimeItinerary`.
- [ ] Luồng biểu mẫu (`/trips/new`) chạy cùng lõi tối ưu hai tầng mà không phá vỡ bất kỳ bài test hiện có nào của `trip-planner` hoặc `trip-save`.
- [ ] Dấu vết `OptimizationTrace` (điểm trước/sau, các phép `relocate`/`swap`/`substitute`/`fill`, số trạng thái DP, thời gian ms, nguồn PostGIS/cache) được ghi vào tool trace cho màn hình Admin AI Tool Trace, trong khi lời văn cho du khách chỉ giải thích tự nhiên không chứa thuật ngữ nội bộ.
- [ ] Toàn bộ test cũ của `planner-route`, `planner-service`, `tripsage-chat`, `trip-save` đều PASS và `npm run check-types` sạch.

