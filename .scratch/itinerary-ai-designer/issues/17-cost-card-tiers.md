# 17: Thẻ chi phí đổi hạng

**What to build:** Thẻ chi phí có nút đổi hạng chỗ ở, ăn uống và xe ở Hà Giang. Bấm là server tính lại ngay, mỗi lựa chọn hiện chênh lệch ("+1,2 tr · vượt trần"). Thẻ có thanh ngân sách và mục "Chưa cộng vào tổng" (ghế trẻ em, cọc, dự phòng).

Spec: bước 6. Thiết kế: artboard "5 · Tab Chi phí".

**Blocked by:** 03

**Status:** todo

- [ ] Endpoint hoặc hành động tính lại chi phí với `lodgingTier`, `mealTier`, `rentalTier` mới, dùng `computeTieredTripCost` sẵn có; không gọi mô hình.
- [ ] Tính chênh lệch của từng lựa chọn so với hiện tại.
- [ ] Nút dùng `aria-pressed`, cao ít nhất 44px; trạng thái ngân sách có chữ và biểu tượng.
- [ ] Đổi hạng được ghi lại để lượt chat sau dùng đúng lựa chọn (`priorCost.selections`).
- [ ] Test: đổi sang khách sạn thì tổng tăng đúng; đổi lại thì về số cũ; vượt trần thì nhãn chuyển "Vượt".
