# 06: Lằn ranh: bữa trưa, trời tối, giờ lái, MOBILITY

**What to build:** Bộ kiểm tra phát hiện ba loại lịch nguy hiểm hoặc khó chịu cho khách: ăn trưa ngoài khung giờ, tới chỗ ngủ sau khi trời tối, lái xe quá lâu so với ngưỡng của đoàn. Bữa trưa thành khối bắt buộc. `MOBILITY` không còn đạt chỉ vì thiếu dữ liệu.

Spec: bước 2. ADR-59 §4, ADR-60 §3, §5.

**Blocked by:** 02

**Status:** todo

- [ ] Hàm thuần `derivePlanningPolicy(profile, transport, season)` trong `trip-planner`: `lunchWindow`, `maxDailyDriveMinutes`, `maxLegMinutes`, `arriveBeforeMinute` (giờ mặt trời lặn trừ khoảng đệm), danh sách nhãn cần tránh.
- [ ] Check `MEAL_WINDOW`, `DAYLIGHT`, `DAILY_DRIVE` trong Validator. Giờ lặn lấy từ dịch vụ thời tiết đã có; không có thì dùng bảng theo mùa (ghi nguồn); không có cả hai thì `INSUFFICIENT_DATA`.
- [ ] Bỏ nhánh "trưa muộn sau điểm cuối" ở `tripsage-timeline.ts:215-226` và `:291-301`. Bữa trưa được đặt chỗ trong `lunchWindow` khi xếp lịch.
- [ ] `MOBILITY` (`planner-validator.ts:53`): hồ sơ có trẻ em hoặc người già mà điểm chưa có `effortLevel` thì `INSUFFICIENT_DATA`.
- [ ] Các check này không làm mất quyền lưu (`eligibleForFinalConfirmation` theo ADR-57).
- [ ] Test: ca `06a4bbcf…` (ăn trưa 16:05, về 20:14) báo đúng 2 vi phạm; lịch chuẩn đạt; trẻ nhỏ có ngưỡng thấp hơn người lớn.
