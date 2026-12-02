# 09: UI Chat nhóm nâng cấp — Lưới ảnh, Lightbox, Ghi âm Voice & Thẻ hệ thống

**Phase:** Phase 2 · **User Stories:** 41–45  
**Blocked by:** 06, 08  
**Status:** ready-for-agent

**What to build:** Nâng cấp tab `Trò chuyện` trong `/trip-companions/[id]/group?tab=chat` theo mockup `03-companion-chat-images-and-voice.png` để mọi thành viên gửi ảnh và tin nhắn thoại mượt mà trên cả máy tính lẫn điện thoại `360px+` (kể cả sau khi chuyến `COMPLETED`).

- [ ] Nâng cấp ô nhập chat:
  - Nút **Chọn ảnh** (chọn `1–4 ảnh`, tự nén nhẹ ảnh lớn ở trình duyệt về `< 4 MB` `maxWidth: 1600px`, hiện dải xem trước có nút `×` xóa từng ảnh, có thể gửi kèm chú thích hoặc chỉ gửi ảnh).
  - Nút **Ghi âm Voice** dùng `MediaRecorder` (tự chọn MIME hỗ trợ theo trình duyệt `audio/webm` / `audio/mp4` cho Safari iOS): hiển thị thanh đang ghi `● 0:18 / 2:00`, nút *Dừng* / *Hủy*, sau khi dừng chuyển sang **khung nghe thử** có *Phát / Xóa / Gửi*; tự dừng ở `2:00`; nếu trình duyệt không hỗ trợ hoặc từ chối quyền Micro thì thông báo rõ mà không ảnh hưởng gửi chữ/ảnh.
- [ ] Hiển thị bong bóng media trong luồng chat:
  - **Lưới ảnh** đẹp cho `1`, `2`, `3`, `4` ảnh (`object-fit: cover`, bo góc `8–10px`), bấm vào mở **Lightbox** xem phóng to, chuyển trái/phải và đóng bằng `Esc`.
  - **Bong bóng Voice** gọn (`220–260px`): nút phát/tạm dừng, thanh tiến độ, thời lượng `tabular-nums`, chỉ phát 1 voice tại một thời điểm (bấm voice mới tự dừng voice đang chạy).
- [ ] Render các thẻ tin nhắn hệ thống (`SYSTEM`) mới: `SOS_RAISED` (thẻ đỏ có nút *Xem bản đồ* & *Chỉ đường Google Maps ↗*), `SOS_RESOLVED` (dòng xác nhận an toàn), `RALLY_POINT_CREATED` (thẻ điểm hẹn có giờ hẹn & nút *Xem điểm hẹn*), `ROAD_ALERT_REPORTED` (thẻ cam có link *Xem cảnh báo*).
- [ ] Khi chuyến `COMPLETED` (nhưng chưa hủy): hiện dòng ghi chú nhẹ trên ô nhập xác nhận nhóm vẫn tiếp tục nhắn tin, gửi ảnh và tin nhắn thoại được bình thường.
- [ ] Test UI (Seam 4 mock `MediaRecorder` ghi/dừng/nghe thử/từ chối mic, chọn 4 ảnh & chặn ảnh thứ 5, Lightbox `Esc`, render 4 thẻ `SYSTEM` mới) + `tsc --noEmit` + `git diff --check` sạch.
