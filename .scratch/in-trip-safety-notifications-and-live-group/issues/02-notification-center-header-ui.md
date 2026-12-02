# 02: Chuông Thông báo trên Header & Dropdown (Desktop + Mobile)

**Phase:** Phase 1 · **User Stories:** 1–5, 11  
**Blocked by:** 01  
**Status:** ready-for-agent

**What to build:** Thêm icon Chuông Thông báo và Dropdown xem nhanh trên `Header` dùng đúng token `--tv-*` (theo mockup `01-safety-alerts-and-notifications.png`), đảm bảo hiển thị gọn đẹp cả Desktop lẫn Mobile `360px+` ở Light/Dark mode.

- [ ] Chỉ hiển thị icon Chuông (`34×34px`) cho tài khoản đã đăng nhập (`Guest` không thấy); badge số chưa đọc hiển thị `1..9+` bằng `tabular-nums`.
- [ ] Dropdown (`360–380px` Desktop, `calc(100vw - 24px)` căn gọn trên Mobile `360px+`, bóng `--tv-shadow-float`): danh sách tối đa 20 mục, nút *"Đánh dấu tất cả"*, nút *"Xem thêm"*, trạng thái trống lịch sự và trạng thái lỗi an toàn.
- [ ] Phân biệt trực quan thông báo ưu tiên `HIGH` (viền trái `--tv-danger`, nền đỏ nhạt) với thông báo `NORMAL` (chấm xanh `--tv-accent` khi chưa đọc, mờ gọn khi đã đọc).
- [ ] Bấm vào một thông báo → đánh dấu đã đọc và điều hướng thẳng tới `href` đích; đóng dropdown khi bấm `Esc` hoặc click ra ngoài.
- [ ] Polling nhẹ mỗi `20–30 giây` chỉ khi `document.visibilityState === "visible"` (tự tạm dừng khi ẩn tab và làm mới ngay khi quay lại tab).
- [ ] Bổ sung link gọn **"Cảnh báo"** (`/safety-alerts`) trên `Header` (Desktop + Mobile drawer) không làm tràn ngang ở `360px`.
- [ ] Test UI cho dropdown/header (Guest ẩn chuông, badge `9+`, mark-all-read, pause polling khi tab ẩn) + `tsc --noEmit` + `git diff --check` sạch.
