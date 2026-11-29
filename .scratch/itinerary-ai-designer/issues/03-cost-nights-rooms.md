# 03: Chi phí đúng: số đêm, số phòng, suất ăn trẻ

**What to build:** Bảng chi phí khớp với lịch và hồ sơ đoàn. Xe 03:30 tới lúc 10:00 vẫn cần chỗ ngủ đêm đó. "1 phòng" thì tính 1 phòng. Trẻ dưới 6 tuổi ngủ chung và ăn nửa suất, có ghi rõ. Ghế trẻ em, cọc thuê xe, dự phòng chỉ ghi lưu ý, không cộng vào tổng. Vé thiếu giá vẫn có thể báo "trong ngân sách".

Spec: bước 1. ADR-60 §4.

**Blocked by:** 02

**Status:** done

- [x] Sửa `isDirectionOvernight` (`tripsage-cost.ts:195`): chiều đi chỉ trừ đêm khi giờ tới nơi rơi vào sáng hôm sau của chuyến khởi hành buổi tối.
- [x] Số phòng lấy từ `roomPlan`; mặc định trẻ dưới 6 tuổi không chiếm chỗ (`tripsage-cost.ts:325`).
- [x] Ăn uống: trẻ tính 0,5 suất, `basis` ghi "bé tính nửa suất" (`tripsage-cost.ts:339`).
- [x] `assumptions` có dòng về ghế trẻ em, cọc thuê xe, dự phòng 5–10%; các khoản này không cộng vào `total`.
- [x] `budget.style` "tiết kiệm" chọn hạng thấp làm mặc định khi AI chưa chọn.
- [x] Test: xe 03:30, 21:00 và 07:00; gia đình 2+1 → 1 phòng, 2,5 suất; đoàn 8 người; ca `06a4bbcf…` ra 4 đêm × 1 phòng.

## Ghi chú hoàn thành

- Nguyên nhân gốc:
  - `isDirectionOvernight` coi mọi xe khởi hành trước 04:00 là xe đêm ở cả chiều đi, nên xe 03:30 tới 10:00 bị trừ mất đêm tới nơi.
  - Số phòng cố định `ceil(người/2)`, ăn uống tính trẻ như người lớn, không có chỗ ghi khoản chưa cộng.
- Đã đổi:
  - `tripsage-cost.ts`: chiều đi chỉ trừ đêm khi xe khởi hành từ 18:00 và tới nơi sau nửa đêm; chiều về giữ nguyên. `computeTieredTripCost` nhận `youngChildren`, `rooms`, `familyRoom`: trẻ ≤ 5 tuổi ngủ chung, ăn nửa suất (basis ghi "bé tính nửa suất"). Thêm `notIncluded` (ghế trẻ em khi thuê ô tô, cọc thuê xe, dự phòng 5–10%) vào `costPartSchema`, không cộng vào `total`. Vé thiếu giá không làm mất "trong ngân sách" (Q4, giữ nguyên hành vi).
  - `tripsage-chat-tools.ts`: truyền số trẻ nhỏ và `roomPlan` vào bảng chi phí; `estimateCosts` cho bỏ trống hạng, khi đó hạng lấy theo `budget.style` (tiết kiệm → ăn BUDGET, phòng DORM hoặc HOMESTAY nếu có trẻ/người già); trần ngân sách mặc định lấy từ `budget.capVnd`.
- Test mới `tripsage-cost-profile.vitest.test.ts` (thấy FAIL trước khi sửa: "3 đêm × 2 phòng"): xe 03:30, 21:00, 07:00; gia đình 2+1 → 1 phòng, 2,5 suất; đoàn 8 người → 4 phòng; ca 06a4bbcf → 4 đêm × 1 phòng; phong cách tiết kiệm.
- Kiểm tra:
  - `vitest run src/modules/tripsage-chat src/modules/trip-planner src/modules/trip-save src/components/tripsage-chat src/app/trips`: 955 đạt. `trips-view.vitest.test.ts` lỗi khi chạy song song nặng, chạy riêng 12/12 đạt. `tripsage-cost-card` Bug 3 (CSS) là lỗi có sẵn.
  - Bộ nhân vật: ca 06a4bbcf và family-under6 chuyển sang đúng đêm × phòng (7/7 đúng).
  - `tsc --noEmit -p .`: sạch. `git diff --check`: sạch.
- Còn lại: thẻ chi phí chưa hiện mục "Chưa cộng vào tổng" (ticket 17).
