# 03: Cảnh báo Tuyến đường (8 loại) — Schema, Tự vận hành & Đối chiếu chuyến

**Phase:** Phase 1 · **User Stories:** 12–13, 16–25  
**Blocked by:** 01  
**Status:** ready-for-agent

**What to build:** Xây dựng bảng và module nghiệp vụ `safety-alerts` tự vận hành không qua cổng duyệt Admin: 8 loại cảnh báo, giữ nguyên từng tọa độ GPS (không gộp), đóng bằng nút tích *"Đã giải quyết"*, upload 1 ảnh tùy chọn qua Cloudinary, tìm cứu hộ gần điểm cảnh báo, và tự đối chiếu bán kính `5 km` / `destinationId` với chuyến đi.

- [ ] Prisma migration cộng thêm cho `RoadSafetyAlert` (8 loại `LANDSLIDE | ACCIDENT | FOG | ROADWORK | WEATHER_HAZARD | CLOSED | CONGESTION | OTHER`, `customTitle?`, `severity: ADVISORY | HIGH`, `status: ACTIVE | RESOLVED | HIDDEN_BY_ADMIN`, `latitude`, `longitude`, `destinationId?`, `radiusKm` default `5`, `imageUrl?`, `confirmCount`, `resolveVoteCount`, `lastConfirmedAt`, `resolvedAt?`, `resolvedByUserId?`, `hiddenReason?`) và `RoadSafetyAlertVote` (composite PK `(alertId, userId, kind)`).
- [ ] Bất kỳ tài khoản đã đăng nhập nào (`TRAVELER` và `ADMIN` như nhau) đều tạo được cảnh báo trực tiếp, giới hạn `3 cảnh báo / giờ / tài khoản`; bắt buộc `customTitle` khi chọn `OTHER`; **tuyệt đối không gộp 2 tọa độ GPS thành 1 bản ghi**.
- [ ] **Không áp TTL tự hết hạn.** Cơ chế phiếu cộng đồng: `STILL_ACTIVE` (mỗi user 1 lần, tăng `confirmCount`, cập nhật `lastConfirmedAt`) và `RESOLVED` (*Alert resolution*: tác giả bấm là đóng `RESOLVED` ngay; người dùng khác đóng ngay khi đủ `2` người khác nhau tích). Admin có thêm nút ngoại lệ hậu kiểm `POST /api/safety-alerts/[id]/hide` kèm lý do.
- [ ] Upload tối đa 1 ảnh hiện trường tùy chọn (`JPG/PNG/WebP`, `≤ 4 MB`) qua Cloudinary seam (`KLTN/safety-alerts/...`), kiểm MIME & magic bytes.
- [ ] Tự đối chiếu khi tạo cảnh báo mới và khi đọc chuyến đi (`GET /api/trips/[id]/safety-alerts`): khớp các chuyến `UPCOMING` (trong `7 ngày` tới) và `ONGOING` theo `destinationId` hoặc bán kính Haversine `≤ 5 km` → bắn thông báo `SAFETY_ALERT_MATCHED` (cả chủ chuyến và thành viên nhóm `ACTIVE`). Nếu tạo từ nhóm đồng hành (`publicationId`), chèn ngay thẻ `SYSTEM` `ROAD_ALERT_REPORTED` vào chat nhóm.
- [ ] Endpoint `GET /api/safety-alerts/[id]/nearby-rescue` gọi lại seam `searchNearbyServicesFromPlaces` tìm tiệm sửa xe / trạm y tế / cây xăng gần tọa độ cảnh báo.
- [ ] Cảnh báo công khai ẩn hoàn toàn email/thông tin riêng tư người báo; xác nhận không ảnh hưởng `Constraint Validator` hay chặn lưu chuyến.
- [ ] Áp dụng `executeIdempotentWrite` (`SUCCESS/FAILED/UNKNOWN`) cho tạo/vote/hide; unit/service test qua Seam 1, 2, 3 + `tsc --noEmit` + `git diff --check` sạch.
