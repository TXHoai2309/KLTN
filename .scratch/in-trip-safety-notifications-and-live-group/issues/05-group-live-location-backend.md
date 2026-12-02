# 05: Chia sẻ vị trí nhóm (3 mức), Tụt đoàn & Tự dọn vòng đời

**Phase:** Phase 2 · **User Stories:** 26–31, 33, 40  
**Blocked by:** 01  
**Status:** ready-for-agent

**What to build:** Xây dựng backend chia sẻ vị trí opt-in cho nhóm đồng hành (`Group live location`) theo `ADR-67`: chỉ lưu duy nhất 1 tọa độ mới nhất (không lưu lịch sử GPS), 3 mức thời hạn, phân loại độ mới, phát hiện tụt đoàn `> 5 km`, và tự động xóa khi rời nhóm hoặc hoàn thành/hủy chuyến.

- [ ] Prisma migration cộng thêm cho `TripCompanionMemberLocation` với **composite PK `(publicationId, userId)`** (`latitude`, `longitude`, `accuracyMeters?`, `source: GPS | MANUAL`, `shareMode: ONE_HOUR | END_OF_DAY | TRIP_END`, `expiresAt`, `updatedAt`; index `(publicationId, expiresAt)`).
- [ ] Tính `expiresAt` chính xác theo múi giờ `Asia/Ho_Chi_Minh`: `ONE_HOUR` (`now + 1h`), `END_OF_DAY` (`23:59:59` hôm nay giờ VN), `TRIP_END` (`23:59:59` ngày cuối chuyến).
- [ ] Quy tắc phân quyền & trạng thái: chỉ `Trip host` và thành viên `ACTIVE` của chuyến `UPCOMING` hoặc `ONGOING` chưa hủy (`canceledAt == null`) được bật/cập nhật/đọc (vẫn mở khi `recruitmentOpen = false` hoặc `WITHDRAWN`); chặn Guest, người ngoài, thành viên `LEFT`/`BANNED`, Admin không thuộc nhóm, và chuyến `COMPLETED` (trả `403`/`404` chuẩn).
- [ ] Độ mới trung thực: `< 5 phút` (`ACTIVE`), `5–30 phút` (`AGING`), `> 30 phút` (`STALE`).
- [ ] Phát hiện tụt đoàn (`Straggler alert`): chỉ so khoảng cách Haversine giữa các thành viên có tín hiệu `< 15 phút`; khi cặp xa nhau nhất `> 5 km`, trả thông tin cặp cách xa + khoảng cách trong `live-state` và bắn thông báo `COMPANION_STRAGGLER` cho cả nhóm (cooldown `15 phút` qua `dedupeKey` theo cửa sổ thời gian).
- [ ] Tự động xóa vị trí khi: người dùng bấm `DELETE /api/trip-companions/[id]/location`, hết hạn `expiresAt` (lọc bỏ & dọn lười), rời nhóm (`LEFT`), bị xóa (`BANNED`), chuyến hoàn thành (`COMPLETED` hoặc `manuallyCompletedAt != null`), hoặc hủy nhóm (`canceledAt != null`).
- [ ] Route Handlers: `GET /api/trip-companions/[id]/live-state`, `PUT /api/trip-companions/[id]/location`, `DELETE /api/trip-companions/[id]/location`.
- [ ] Tests qua Seam 1 (single-row overwrite/0 lịch sử GPS, 3 mức thời hạn, tụt đoàn `> 5 km` + cooldown `15p`, mọi ca dọn vòng đời, phân quyền chặt, giữ xanh test `us35-location-source-audit`) + `tsc --noEmit` + `git diff --check` sạch.
