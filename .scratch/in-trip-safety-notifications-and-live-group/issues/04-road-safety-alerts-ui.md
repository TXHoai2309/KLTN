# 04: Trang `/safety-alerts`, Sheet báo đường & Banner trên `/trips/[id]` + `/in-trip`

**Phase:** Phase 1 · **User Stories:** 14–15, 17–21, 23–25  
**Blocked by:** 02, 03  
**Status:** ready-for-agent

**What to build:** Dựng trọn vẹn giao diện Phase 1 theo mockup `01` và `04` (dùng token `--tv-*`, sáng/tối AA, không tràn ngang từ `360px`): trang công khai `/safety-alerts`, modal/bottom-sheet *"Báo tình trạng đường"* dùng chung, và banner cảnh báo khớp tuyến trên trang chuyến đi.

- [ ] Trang `/safety-alerts`:
  - Desktop 2 cột (danh sách trái + bản đồ phải giữ nguyên từng ghim GPS riêng lẻ, chọn thẻ pan bản đồ & ngược lại); Mobile có thanh chuyển `Danh sách | Bản đồ`.
  - Hàng chip lọc & gom số đếm theo đủ **8 loại cảnh báo** (`Tất cả`, `Sạt lở đất đá`, `Tai nạn / sự cố`, `Sương mù dày`, `Sửa đường / tắc`, `Mưa lớn / trơn`, `Đóng cửa / cấm`, `Ùn tắc cục bộ`, `Khác`), kèm chuyển đổi xem `Đang mở` / `Đã giải quyết`.
  - Mỗi thẻ hiển thị mức độ, tọa độ, ảnh thu nhỏ (nếu có), tên hiển thị người báo + thời gian báo/xác nhận, nút **Vẫn còn (N)**, nút **✓ Đã giải quyết** (hiện tiến độ `1/2` hoặc đóng ngay với tác giả), nút **Tìm cứu hộ gần đây** (mở panel danh sách sửa xe/y tế gần điểm cảnh báo + link Google Maps), và menu `"⋯"` có nút **Ẩn vi phạm** chỉ hiện với `ADMIN`.
  - Guest xem đầy đủ bản đồ/danh sách; bấm tạo hoặc vote sẽ chuyển đăng nhập kèm `returnTo=/safety-alerts`.
- [ ] Component dùng chung **Sheet/Modal *"Báo tình trạng đường"***: lưới chọn 8 loại (hiện ô tiêu đề khi chọn *Khác*), mức độ *Lưu ý / Nguy hiểm*, lấy GPS hiện tại hoặc chọn tay trên bản đồ (`ManualLocationPicker`) + liên kết điểm đến tùy chọn, mô tả ngắn, tải 1 ảnh tùy chọn (nén nhẹ ở client `< 4 MB`), gửi theo chuẩn idempotent (`SUCCESS/FAILED/UNKNOWN`).
- [ ] Tích hợp vào `/trips/[id]` và `/trips/[id]/in-trip`:
  - Hiển thị **Banner cảnh báo đường đèo** màu `--tv-warn-bg` khi có cảnh báo `ACTIVE` khớp chuyến (kèm nút *Xem bản đồ* và *Nhờ Trợ lý AI điều chỉnh lịch*).
  - Nút thao tác nhanh *"Báo tình trạng đường"* trên `/trips/[id]/in-trip` (tự điền GPS hiện tại nếu đã có).
- [ ] Test UI component + kiểm tra responsive `375px` & `1440px` + `tsc --noEmit` + `git diff --check` sạch.
