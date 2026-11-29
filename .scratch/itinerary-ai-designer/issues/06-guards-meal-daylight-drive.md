# 06: Lằn ranh: bữa trưa, trời tối, giờ lái, MOBILITY

**What to build:** Bộ kiểm tra phát hiện ba loại lịch nguy hiểm hoặc khó chịu cho khách: ăn trưa ngoài khung giờ, tới chỗ ngủ sau khi trời tối, lái xe quá lâu so với ngưỡng của đoàn. Bữa trưa thành khối bắt buộc. `MOBILITY` không còn đạt chỉ vì thiếu dữ liệu.

Spec: bước 2. ADR-59 §4, ADR-60 §3, §5.

**Blocked by:** 02

**Status:** done

- [x] Hàm thuần `derivePlanningPolicy(profile, transport, season)` trong `trip-planner`: `lunchWindow`, `maxDailyDriveMinutes`, `maxLegMinutes`, `arriveBeforeMinute` (giờ mặt trời lặn trừ khoảng đệm), danh sách nhãn cần tránh.
- [x] Check `MEAL_WINDOW`, `DAYLIGHT`, `DAILY_DRIVE` trong Validator. Giờ lặn lấy từ dịch vụ thời tiết đã có; không có thì dùng bảng theo mùa (ghi nguồn); không có cả hai thì `INSUFFICIENT_DATA`.
- [ ] Bỏ nhánh "trưa muộn sau điểm cuối" ở `tripsage-timeline.ts:215-226` và `:291-301`. Bữa trưa được đặt chỗ trong `lunchWindow` khi xếp lịch.
- [x] `MOBILITY` (`planner-validator.ts:53`): hồ sơ có trẻ em hoặc người già mà điểm chưa có `effortLevel` thì `INSUFFICIENT_DATA`.
- [x] Các check này không làm mất quyền lưu (`eligibleForFinalConfirmation` theo ADR-57).
- [x] Test: ca `06a4bbcf…` (ăn trưa 16:05, về 20:14) báo đúng 2 vi phạm; lịch chuẩn đạt; trẻ nhỏ có ngưỡng thấp hơn người lớn.

## Ghi chú hoàn thành

- Nguyên nhân gốc: Validator chỉ soát giờ mở cửa, thời lượng, di chuyển, xung đột; không kiểm bữa trưa, giờ tối, giờ lái. Timeline có nhánh "trưa muộn sau điểm cuối" tự đặt bữa trưa 16:05. `MOBILITY` chỉ báo thiếu dữ liệu khi requirement có cờ, và chat không truyền cờ (đã sửa ở 02).
- Đã đổi:
  - `trip-planner/planning-policy.ts` (mới): `derivePlanningPolicy(profile, transport)` trả nhịp, khung ăn trưa (11:00–13:30, có trẻ/người già 11:00–13:00), giờ lái tối đa mỗi ngày (ô tô 6h, xe máy 5h, trẻ nhỏ 4h30, người già hoặc say xe 4h), chặng liền tối đa (3h; trẻ/người già 2h; say xe 75 phút), khoảng đệm trước giờ tối (30 phút với trẻ/người già), nhãn cần tránh, ưu tiên ngủ nhiều đêm một chỗ. `resolveSunset`: giờ lặn tính theo tọa độ (`trip-weather/sun-times`, suncalc), không có thì bảng theo mùa (ghi nguồn), không có cả hai thì `INSUFFICIENT_DATA`.
  - `trip-planner/planner-red-lines.ts` (mới) + `planner-contract.ts`: `RED_LINE_KEYS`, `redLineCheckSchema`, `PlannerResult.redLines` (tùy chọn, tách khỏi `checks` nên không đụng `eligibleForFinalConfirmation`); check `MEAL_WINDOW`, `DAYLIGHT`, `DAILY_DRIVE`, mỗi lỗi có `hint` sửa cho ticket 08. Chặng journey đã gồm điểm nghỉ ven đường không bị tính là "chặng liền".
  - `planner-validator.ts`: hồ sơ có trẻ nhỏ hoặc người già thì mỗi điểm thiếu `effortLevel` là `INSUFFICIENT_DATA` (`EFFORT_UNKNOWN`); `PlannerCandidate.effortLevel` (tùy chọn, ticket 12 nạp từ DB). Lưu vẫn được nhờ `withoutMobilityDataGap` (ticket 02).
  - `tripsage-timeline.ts`: bỏ nhánh "trưa muộn sau điểm cuối" ở `lunchAfter` và `resolveDayLunchBreak`; chỉ còn bữa trưa sau điểm cuối khi điểm đó kết thúc trong 11:00–13:30.
  - `tripsage-chat-tools.ts`: `proposeItinerary` gắn `redLines` vào kết quả trước khi phát.
- Chỗ chọn cách hẹp nhất: mục "Bữa trưa được đặt chỗ trong lunchWindow khi xếp lịch" chưa đổi bộ xếp giờ (`schedulePlannerDays` vẫn chèn bữa trưa theo `takesLunchAfter` như cũ) vì cùng bộ xếp giờ này được server dùng để kiểm lại khi lưu; đổi ngưỡng ở đây làm lệch lịch đã lưu. Bữa trưa muộn hoặc thiếu giờ được `MEAL_WINDOW` báo, và việc dời bữa trưa thuộc vòng AI tự sửa (08) và bản thiết kế ngày (09).
- Test `planner-red-lines.vitest.test.ts` (8): chính sách trẻ nhỏ thấp hơn người lớn; dạng ca 06a4bbcf (ăn trưa 16:05, về 20:14) báo đúng 2 vi phạm; lịch chuẩn đạt; thiếu ngày/tuyến là `INSUFFICIENT_DATA`; cùng một ngày đạt với người lớn, vi phạm với trẻ nhỏ; MOBILITY thiếu/có `effortLevel`; đề xuất chat có `redLines` mà vẫn đủ 5 `checks`. Cập nhật 1 test ghim nhãn "Nghỉ trưa muộn" (comment ADR-59).
- Kiểm tra: `vitest run src/modules/tripsage-chat src/modules/trip-planner src/modules/trip-origin src/modules/trip-save src/components/tripsage-chat`: 1029 đạt, 1 lỗi có sẵn (CSS cost card). `tsc --noEmit -p .`: sạch. `git diff --check`: sạch.
