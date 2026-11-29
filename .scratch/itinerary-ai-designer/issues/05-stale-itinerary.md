# 05: Lịch cần cập nhật khi khách đổi ý

**What to build:** Khách đổi giờ xe, số người, hồ sơ đoàn hoặc số phòng mà lịch chưa được lập lại thì panel hiện "Lịch cần cập nhật" kèm nút cập nhật. Khi đó ẩn kết quả kiểm tra và tổng chi phí, khóa nút Lưu. Không còn chuyện báo "5/5 đạt" cho một lịch đã cũ.

Spec: bước 1. ADR-59 §7. Thiết kế: canvas, artboard "6 · Trạng thái đầu panel", trạng thái B.

**Blocked by:** 02

**Status:** todo

- [ ] Mở rộng `changesItinerary` (`tripsage-chat-context.ts:117`) để xét giờ đi/về, chặng tiếp cận (giờ chạy), `party`, `roomPlan`.
- [ ] Phát cờ lịch cũ trong part dữ liệu; client đọc cờ ở `tripsage-conversation-state.ts`.
- [ ] Banner trạng thái B: chữ và biểu tượng, `role="status"`; tab Chi phí ghi "chờ cập nhật", tab Kiểm tra ghi "chờ"; nút Lưu bị khóa.
- [ ] Lời nhắc: trong lượt có thay đổi gây lịch cũ, AI bắt buộc gọi lại `proposeItinerary`.
- [ ] Test: đổi giờ xe 21:00 → 03:30 thì cờ bật; lập lại lịch thì cờ tắt; server từ chối lưu khi lịch cũ.
