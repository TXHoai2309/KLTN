# 07: Lằn ranh: khớp xe khách, chỗ ngủ, đi ngược đường

**What to build:** Bộ kiểm tra phát hiện ba loại lịch "không khớp thực tế": lịch bắt đầu trước khi xe khách tới hoặc kết thúc sau giờ xe về; đêm không có chỗ ngủ hoặc chỗ ngủ lệch xa điểm cuối ngày; tuyến đi quay đầu ngược đường.

Spec: bước 2. ADR-59 §4.

**Blocked by:** 02

**Status:** todo

- [ ] `ACCESS_LEG_FIT`: ngày 1 phải bắt đầu từ giờ xe tới cộng thời gian nhận xe trở đi; ngày cuối phải kết thúc trước giờ xe về trừ khoảng đệm; mỗi đêm trong chuyến phải có chỗ ở.
- [ ] `OVERNIGHT_FIT`: đêm neo ở thị trấn có chỗ ở (dùng `OVERNIGHT_TOWN_CENTERS` đã có); quãng ra vào chỗ nghỉ được tính và có kiểm.
- [ ] `BACKTRACK`: dựa trên thời gian đường thật từ `DestinationTravelTime`, không dùng đường chim bay; ngưỡng là phần thời gian thừa so với thứ tự tốt nhất mà 2-opt tìm được. Kèm gợi ý thứ tự tốt hơn để AI dùng ở ticket 08.
- [ ] Các check này không làm mất quyền lưu.
- [ ] Test: ca `06a4bbcf…` ngày 2 (Sủng Là → Mã Pì Lèng → Đồng Văn → Sà Phìn) báo `BACKTRACK`; lịch bắt đầu 07:00 khi xe tới 10:00 báo `ACCESS_LEG_FIT`; đêm "khu vực Sủng Là" với chỗ nghỉ ở Yên Minh báo `OVERNIGHT_FIT`.
