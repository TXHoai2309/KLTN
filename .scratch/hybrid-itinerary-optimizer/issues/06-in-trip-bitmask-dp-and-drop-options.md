# 06: Tái xếp lịch In-Trip bằng Bitmask DP & DP drop options

**What to build:** Nâng cấp luồng `In-trip day rescheduling` (`replanTrip`) để sử dụng PostGIS KNN (`<->`) xếp hạng ứng viên lân cận vị trí hiện tại của du khách và dùng trực tiếp Tầng 1 Bitmask DP tối ưu cả thứ tự lẫn `startMinute` cho các lượt chưa qua giờ trong ngày hôm nay tính từ `request.location` tại mốc giờ máy chủ `now` tới `mandatoryEndpoint.deadline`. Giữ bất biến tuyệt đối `Elapsed visit` và các lượt người dùng chỉ định `CHANGE_TIME` tường minh. Khi không có thứ tự nào đi hết tất cả lượt còn lại kịp hạn, không tự xóa lượt khỏi lịch đã lưu mà trích xuất tối đa 3 `DP drop option` trực tiếp từ bảng DP đã tính trả về cho du khách chọn nhanh.

**Blocked by:** 02: Chỉ mục không gian PostGIS & truy vấn lân cận, 03: Tầng 1 — Exact Single-Day Time-Windowed Bitmask DP

**Status:** ready-for-agent

- [ ] Khi `replanTrip` có `request.location`, danh sách ứng viên điểm đến được ưu tiên theo khoảng cách trắc địa PostGIS KNN (`<->`) gần vị trí hiện tại nhất (có fallback Haversine offline).
- [ ] Tầng 1 Bitmask DP tự tối ưu thứ tự và tính `startMinute` khả thi cho các lượt chưa qua giờ trong ngày hôm nay, bảo vệ tuyệt đối mọi `Elapsed visit` và giữ nguyên giờ của lượt có thao tác `CHANGE_TIME` tường minh.
- [ ] Khi có `mandatoryEndpoint` và tồn tại thứ tự khả thi, điểm kết thúc luôn ở cuối ngày và đến nơi `<= deadline`.
- [ ] Khi không thể xếp tất cả lượt còn lại kịp `deadline`, hệ thống không tự ý xóa lượt khỏi bản nháp đề xuất mà trả kèm tối đa 3 `DP drop option` khả thi đọc trực tiếp từ bảng DP (ghi rõ lượt đề xuất bỏ và giờ dự kiến tới điểm kết thúc).
- [ ] Toàn bộ test hiện có của mô-đun `in-trip` tiếp tục PASS cùng các bài test hành vi mới cho DP rescheduling và `DP drop option`.

