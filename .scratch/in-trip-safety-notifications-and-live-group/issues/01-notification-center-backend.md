# 01: Trung tâm Thông báo — Schema, Service, API & Sự kiện sẵn có

**Phase:** Phase 1 · **User Stories:** 1–11  
**Blocked by:** None (can start immediately)  
**Status:** ready-for-agent

**What to build:** Tạo bảng `user_notification`, module nghiệp vụ `notifications` và các Route Handler đọc/đánh dấu đã đọc, đồng thời nối phát sinh thông báo tự động cho các sự kiện sẵn có của nhóm đồng hành và nhắc chuyến đi sắp khởi hành `24 giờ` (kèm tóm tắt thời tiết ngày đầu khi có).

- [ ] Prisma migration cộng thêm cho `UserNotification` (`id`, `userId`, `type`, `priority: NORMAL | HIGH`, `title`, `body`, `href`, `dedupeKey?`, `metadata?`, `readAt?`, `createdAt`; index `(userId, readAt, createdAt)`, `(userId, createdAt)` và unique `(userId, dedupeKey)` khi không null).
- [ ] Module `notifications` dùng dependency injection (`database`, `auth`, `now`, seam `trip-weather`): hỗ trợ tạo thông báo có chống trùng bằng `dedupeKey`, đọc cửa sổ `30 ngày` gần nhất có phân trang (`cursor`, `limit=20`) + `unreadCount`, đánh dấu đã đọc 1 mục và đánh dấu đọc tất cả.
- [ ] Sinh lười thông báo nhắc khởi hành trước `24 giờ` cho chuyến `UPCOMING` của tài khoản (kèm tóm tắt thời tiết Ngày 1 nếu Open-Meteo có dữ liệu, lỗi thời tiết vẫn tạo nhắc bình thường).
- [ ] Gắn phát thông báo vào các luồng sẵn có của `trip-companions`: chủ chuyến sửa lịch trình nhóm (`COMPANION_ITINERARY_CHANGED`), thành viên tham gia / rời nhóm (báo cho Host), thành viên bị xóa (báo cho người bị xóa). **Tuyệt đối không** bắn thông báo lên chuông cho tin nhắn chat thường.
- [ ] Thin Route Handlers: `GET /api/notifications`, `POST /api/notifications/[id]/read`, `POST /api/notifications/read-all` với kiểm quyền chủ sở hữu trên server (Guest 401, tài nguyên không thuộc user 404).
- [ ] Unit/service tests qua Seam 1 & Seam 3 (đọc/phân trang, `dedupeKey`, nhắc `24h`, cô lập chủ sở hữu, không bắn cho chat thường) + `tsc --noEmit` + `git diff --check` sạch.
