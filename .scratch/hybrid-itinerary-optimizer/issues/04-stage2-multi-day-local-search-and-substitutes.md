# 04: Tầng 2 — Multi-Day Local Search, Substitute Pool & Budget

**What to build:** Xây dựng bộ tìm kiếm cục bộ đa ngày (Multi-Day Weighted Set Packing Local Search) đặt trên Tầng 1 Bitmask DP với hàm mục tiêu phân 3 tầng rõ ràng và 5 toán tử láng giềng (`IntraDayDP`, `InterDayRelocate`, `InterDaySwap`, `SubstituteReplace` 100% phía máy chủ, `ValuePerMinuteFill` & `DurationStretch`). Bảo vệ tuyệt đối `Required stop`, `Locked day`, `Night-area preference` và `Excluded destination`, tích hợp ứng viên thay thế ưu tiên từ PostGIS (fallback toàn danh mục), tối ưu chi phí tuyến theo `budgetCap` (chỉ giảm vé & xăng đi vòng, giữ nguyên hạng lưu trú/ăn uống/thuê xe), xuất `OptimizationTrace` chi tiết và hỗ trợ công tắc `optimizerMode: "v1" | "v2"`.

**Blocked by:** 02: Chỉ mục không gian PostGIS & truy vấn lân cận, 03: Tầng 1 — Exact Single-Day Time-Windowed Bitmask DP

**Status:** ready-for-agent

- [ ] Khi Chợ phiên Chủ nhật bị xếp nhầm sang Thứ Bảy trong chuyến có ngày Chủ nhật, `InterDayRelocate` tự động dời điểm đó sang Chủ nhật thay vì xóa bỏ.
- [ ] Khi một `Required stop` đóng cửa mọi ngày trong chuyến (ví dụ Chợ phiên trên chuyến Thứ Ba–Thứ Năm), bộ tối ưu giữ nguyên điểm đó (không xóa, không thay thế) để Validator báo `CLOSED` minh bạch.
- [ ] Khi một ngày có mưa bão nặng trên điểm ngoài trời, `InterDaySwap` đẩy điểm sang ngày khô hơn hoặc `SubstituteReplace` thay điểm không bắt buộc bằng điểm trong nhà khả thi.
- [ ] Khi có `budgetCap` và tổng chi phí ước tính vượt trần, `SubstituteReplace` ưu tiên thay điểm vé đắt / đi vòng xa bằng điểm rẻ hơn hoặc gần tuyến hơn mà không tự hạ hạng lưu trú, ăn uống hay xe thuê của người dùng.
- [ ] Mọi phép biến đổi bảo vệ tuyệt đối `Required stop`, `Locked day`, `Night-area preference` và không bao giờ đưa lại `Excluded destination`; chạy trong ngân sách cục bộ (~250 ms) không gọi API mạng và xuất đủ `OptimizationTrace`.
- [ ] Công tắc `optimizerMode: "v1" | "v2"` cho phép giữ nguyên đường chạy V1 để đối chứng hồi quy và phục vụ benchmark Đợt 2.

