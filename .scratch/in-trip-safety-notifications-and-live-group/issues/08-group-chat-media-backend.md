# 08: Cloudinary Media Provider (Ảnh + Voice) & API Chat nhóm mở cả sau `COMPLETED`

**Phase:** Phase 2 · **User Stories:** 41–45  
**Blocked by:** None (can start immediately in parallel with Phase 1)  
**Status:** ready-for-agent

**What to build:** Mở rộng tầng Cloudinary provider dùng chung để hỗ trợ cả ảnh và tệp âm thanh (`resource_type: "video"`), tạo bảng đính kèm tin nhắn nhóm và nâng cấp API Chat nhóm cho phép gửi **1–4 ảnh** hoặc **1 tin nhắn thoại (≤ 2 phút)** tự do xuyên suốt đoạn chat, kể cả sau khi chuyến `COMPLETED`.

- [ ] Prisma migration cộng thêm cho `TripCompanionMessageAttachment` (`id`, `messageId` FK cascade, `kind: IMAGE | VOICE`, `url`, `mimeType`, `byteSize`, `width?`, `height?`, `durationSeconds?`, `sortOrder`; index `(messageId, sortOrder)`).
- [ ] Mở rộng shared Cloudinary provider seam thêm phương thức tải âm thanh (`resource_type: "video"`, trả `secure_url` + `duration` chuẩn hóa `.mp3`/`.m4a` tương thích chéo Chrome/Android/Safari iOS), tổ chức thư mục `KLTN/companion-chat/images/`, `KLTN/companion-chat/voice/`, `KLTN/companion-sos/`.
- [ ] Route Handler `POST /api/trip-companions/[id]/media`: xác thực thành viên `ACTIVE` / Host và `!canceledAt` (**cho phép cả khi chuyến `COMPLETED`**); kiểm MIME & magic bytes; giới hạn `≤ 4 MB` mỗi tệp (dưới trần `4.5 MB` Vercel Functions), ảnh `JPG/PNG/WebP`, voice `audio/webm | audio/mp4 | audio/mpeg | audio/ogg` độ dài `≤ 120 giây`.
- [ ] Mở rộng `companionSendSchema`, `sendCompanionMessage`, `getCompanionHistory` và `companion-delta-service`:
  - Cho phép `text = ""` khi có ít nhất 1 đính kèm; cho phép `1–4` ảnh **hoặc** `1` voice (không trộn ảnh và voice trong cùng 1 tin).
  - Xác thực URL đính kèm thuộc đúng Cloudinary prefix của nhóm (chống gán URL ngoài).
  - Giữ lịch sử ảnh/voice cho nhóm khi người gửi rời nhóm (`LEFT`), chặn upload/gửi mới với `LEFT`/`BANNED`/`canceledAt != null` và người ngoài.
  - Giữ `canSend = !row.canceledAt` (giữ mở sau `COMPLETED`).
- [ ] Unit/service tests qua Seam 1 & Seam 2 (ảnh 1–4, voice ≤ 120s, quá 4 MB/quá 120s/sai MIME bị từ chối, mở sau `COMPLETED`, khóa khi `canceledAt`/`LEFT`/`BANNED`, không lộ secret) + `tsc --noEmit` + `git diff --check` sạch.
