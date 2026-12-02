# 07: Tab `Vị trí & An toàn`, Banner SOS toàn trang & Dải nhóm trên `/in-trip`

**Phase:** Phase 2 · **User Stories:** 26–32, 34–39  
**Blocked by:** 04, 05, 06  
**Status:** ready-for-agent

**What to build:** Hoàn thiện giao diện Bản đồ đoàn & An toàn theo mockup `02` và `04` (tuân thủ `--tv-*`, sáng/tối AA, Mobile `360px+` không tràn ngang): tab mới `?tab=live` trong `/trip-companions/[id]/group`, banner SOS toàn trang trên mọi tab, và dải tóm tắt nhóm trên `/trips/[id]/in-trip`.

- [ ] Nâng thanh tab của `/trip-companions/[id]/group` thành 4 tab: `Lịch trình` · `Trò chuyện` · `Vị trí & An toàn` (`?tab=live`) · `Thành viên`.
- [ ] **Banner SOS toàn trang** đặt trên đầu mọi tab của `/trip-companions/[id]/group` khi có ≥ 1 `SOS` `ACTIVE`: hiển thị người báo, loại sự cố, ghi chú, nút *Xem trên bản đồ*, *Chỉ đường Google Maps ↗*, *Tìm sửa xe / y tế gần đây*, và nút *✓ Đã an toàn* (chỉ cho người gửi hoặc Host).
- [ ] Bên trong tab `Vị trí & An toàn`:
  - Khối **Chia sẻ vị trí của bạn**: 3 nút thời hạn (`1 giờ` | `Hết hôm nay` mặc định | `Hết chuyến`), nút *Chấm vị trí tay* (`ManualLocationPicker` khi GPS bị từ chối hoặc test/demo), nút *Dừng chia sẻ*, ghi chú quyền riêng tư không lưu lịch sử; khi đang bật & tab đang mở thì đẩy GPS mỗi ~15–20 giây.
  - Khối **Thao tác nhanh**: *Ghim điểm hẹn* (modal GPS / chấm tay / điểm đến + giờ hẹn + ghi chú), *Gửi SOS khẩn cấp* (modal 1 chạm 6 loại + ảnh tùy chọn), *Báo tình trạng đường* (mở sheet dùng chung của Ticket 04 kèm `publicationId`).
  - Thẻ **Điểm hẹn đang mở** (khoảng cách từ mình, nút *Chỉ đường ↗*, nút *Đã tập trung*).
  - Danh sách **Thành viên đoàn** với chấm độ mới xanh (`< 5p`), vàng (`5–30p`), xám (`> 30p` / tắt) và khoảng cách tới mình.
  - **Bản đồ đoàn** hiển thị avatar từng thành viên đang bật, đường nối cặp tụt đoàn (`> 5 km`) kèm **Banner cảnh báo tụt đoàn**, ghim Điểm hẹn và ghim SOS đỏ; polling `live-state` mỗi `5–8 giây` khi tab đang mở.
- [ ] Khi chuyến `COMPLETED`: khóa sạch khối chia sẻ/điểm hẹn/SOS và hiện thông báo gọn nhắc nhóm vẫn có thể trò chuyện, gửi ảnh và voice ở tab `Trò chuyện`.
- [ ] Trên `/trips/[id]/in-trip` của Host: nếu chuyến có nhóm đồng hành, hiện **dải tóm tắt 1 dòng** (*"Nhóm đồng hành · X/Y đang chia sẻ vị trí"* hoặc dải đỏ nếu có SOS) kèm link mở thẳng `/trip-companions/[id]/group?tab=live`.
- [ ] Test UI (Seam 4 mock `navigator.geolocation` allow/deny + manual picker, trạng thái `COMPLETED`, banner SOS) + `tsc --noEmit` + `git diff --check` sạch.
