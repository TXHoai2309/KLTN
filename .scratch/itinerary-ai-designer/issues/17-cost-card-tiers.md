# 17: Thẻ chi phí đổi hạng

**What to build:** Thẻ chi phí có nút đổi hạng chỗ ở, ăn uống và xe ở Hà Giang. Bấm là server tính lại ngay, mỗi lựa chọn hiện chênh lệch ("+1,2 tr · vượt trần"). Thẻ có thanh ngân sách và mục "Chưa cộng vào tổng" (ghế trẻ em, cọc, dự phòng).

Spec: bước 6. Thiết kế: artboard "5 · Tab Chi phí".

**Blocked by:** 03

**Status:** done

- [x] Endpoint hoặc hành động tính lại chi phí với `lodgingTier`, `mealTier`, `rentalTier` mới, dùng `computeTieredTripCost` sẵn có; không gọi mô hình.
- [x] Tính chênh lệch của từng lựa chọn so với hiện tại.
- [x] Nút dùng `aria-pressed`, cao ít nhất 44px; trạng thái ngân sách có chữ và biểu tượng.
- [x] Đổi hạng được ghi lại để lượt chat sau dùng đúng lựa chọn (`priorCost.selections`).
- [x] Test: đổi sang khách sạn thì tổng tăng đúng; đổi lại thì về số cũ; vượt trần thì nhãn chuyển "Vượt".

## Ghi chú hoàn thành

- Không phải bug: thẻ chi phí chỉ đổi được hạng bằng cách nhắn cho trợ lý (gọi mô hình).
- Đã đổi:
  - `tripsage-cost-retier.ts` (mới): `retierTripCost` tính lại bằng chính công cụ `estimateCosts` (cùng luật đêm, phòng, suất trẻ, vé, xăng, chặng tiếp cận), không gọi mô hình, không lưu gì; trả `deltas` (chênh lệch tổng của từng lựa chọn chỗ ở, ăn uống, xe; bỏ hạng xe chuyến này không dùng được). `retierTripCostResponseData`: chỉ Traveler đã đăng nhập, cùng origin, JSON, giới hạn kích thước.
  - Route mỏng `POST /api/ai/chat/cost`.
  - `tripsage-cost.ts`: kiểu `CostTierDeltas` (client-safe).
  - `tripsage-cost-card.tsx` + CSS: nhóm nút đổi hạng (`aria-pressed`, cao 44px, mỗi lựa chọn hiện "+1,2 tr · vượt trần"), thanh ngân sách có chữ và ký hiệu (✓ / ⚠) kèm `aria-label`, mục "Chưa cộng vào tổng" từ `notIncluded` (ticket 03).
  - `tripsage-chat-client.tsx` + panel: khi có bảng chi phí mới, tải chênh lệch một lần; bấm đổi hạng thì thay bảng đang hiện bằng bảng server trả về; bảng này được gửi lại ở lượt chat sau (`cost` → `priorCost.selections`) và dùng khi Lưu.
- Test `tripsage-cost-retier.vitest.test.ts` (3): HOMESTAY → HOTEL cộng đúng 4 đêm × 1 phòng × 300.000đ, đổi lại về số cũ; vượt trần thì nhãn "Vượt trần" và nút hiện "vượt trần", nút đang chọn `aria-pressed="true"`, có "Chưa cộng vào tổng"; thiếu bảng chi phí đang hiện thì từ chối.
- Kiểm tra: `vitest run src/modules/tripsage-chat src/components/tripsage-chat src/app/api`: 722 đạt, 1 lỗi có sẵn (CSS cost card Bug 3). Lúc đầu `tripsage-restoration-loop` lỗi vì test cắt mã nguồn quanh `const state = useMemo`; đã dời phần ghi đè chi phí ra sau, không đổi test. `tsc --noEmit -p .`: sạch. `git diff --check`: sạch.
- Còn lại: kiểm trên trình duyệt ở ticket 20.
