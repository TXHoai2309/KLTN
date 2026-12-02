# 06: Điểm hẹn tập kết (`Rally point`) & Tín hiệu `SOS` trong nhóm

**Phase:** Phase 2 · **User Stories:** 34–40  
**Blocked by:** 01, 05  
**Status:** ready-for-agent

**What to build:** Xây dựng backend quản lý Điểm hẹn tập kết và tín hiệu SOS khẩn cấp trong nhóm đồng hành, ghi thẻ thông báo hệ thống vào Chat nhóm, bắn thông báo lên Chuông, tìm cứu hộ gần tọa độ SOS, và tự đóng khi rời nhóm hoặc hoàn thành/hủy chuyến.

- [ ] Prisma migration cộng thêm cho `TripCompanionBeacon` (`id`, `publicationId`, `createdByUserId`, `kind: RALLY_POINT | SOS`, `status: ACTIVE | RESOLVED`, `sosCategory?`, `title`, `note?`, `latitude`, `longitude`, `meetAt?`, `imageUrl?`, `resolvedAt?`, `resolvedByUserId?`, `createdAt`, `updatedAt`).
- [ ] `RALLY_POINT`: cả `Trip host` và thành viên `ACTIVE` (`UPCOMING`/`ONGOING`, chưa hủy) đều tạo được; dùng transaction khóa `TripCompanionPublication` để tự đóng điểm hẹn `ACTIVE` cũ trước khi tạo điểm mới (đảm bảo tối đa `1 ACTIVE` / nhóm). Ghi tin `SYSTEM` (`RALLY_POINT_CREATED`) vào `TripCompanionMessage` và bắn thông báo `COMPANION_RALLY_POINT`. Người tạo hoặc Host đóng được.
- [ ] `SOS`: mọi thành viên `ACTIVE` / Host đều gửi được (6 loại `FLAT_TIRE | OUT_OF_FUEL | LOST | WEATHER | MEDICAL | OTHER`, tối đa `1 ACTIVE` mỗi thành viên, ảnh tùy chọn `≤ 4 MB` qua Cloudinary `KLTN/companion-sos/`). Ghi tin `SYSTEM` (`SOS_RAISED`) vào Chat nhóm + bắn thông báo ưu tiên `HIGH` (`COMPANION_SOS`) tới mọi thành viên khác trong nhóm. Chỉ người gửi hoặc Host bấm *"Đã an toàn"* (`RESOLVED`, ghi tin `SOS_RESOLVED`).
- [ ] Endpoint `GET /api/trip-companions/[id]/beacons/[beaconId]/nearby-rescue` gọi lại seam `searchNearbyServicesFromPlaces` tìm sửa xe / trạm y tế gần tọa độ SOS.
- [ ] Mở rộng `GET /api/trip-companions/[id]/live-state` trả kèm `activeRallyPoint` và `activeSos[]`.
- [ ] Tự động đóng beacon khi rời nhóm / bị xóa (đóng SOS của thành viên đó) và khi chuyến `COMPLETED` hoặc `canceledAt != null` (đóng toàn bộ điểm hẹn & SOS còn mở của nhóm).
- [ ] Áp dụng `executeIdempotentWrite` (`SUCCESS/FAILED/UNKNOWN`) cho tạo và đóng beacon; unit/service test qua Seam 1, 2, 3 + `tsc --noEmit` + `git diff --check` sạch.
