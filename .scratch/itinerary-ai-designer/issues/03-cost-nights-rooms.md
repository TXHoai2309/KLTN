# 03: Chi phí đúng: số đêm, số phòng, suất ăn trẻ

**What to build:** Bảng chi phí khớp với lịch và hồ sơ đoàn. Xe 03:30 tới lúc 10:00 vẫn cần chỗ ngủ đêm đó. "1 phòng" thì tính 1 phòng. Trẻ dưới 6 tuổi ngủ chung và ăn nửa suất, có ghi rõ. Ghế trẻ em, cọc thuê xe, dự phòng chỉ ghi lưu ý, không cộng vào tổng. Vé thiếu giá vẫn có thể báo "trong ngân sách".

Spec: bước 1. ADR-60 §4.

**Blocked by:** 02

**Status:** todo

- [ ] Sửa `isDirectionOvernight` (`tripsage-cost.ts:195`): chiều đi chỉ trừ đêm khi giờ tới nơi rơi vào sáng hôm sau của chuyến khởi hành buổi tối.
- [ ] Số phòng lấy từ `roomPlan`; mặc định trẻ dưới 6 tuổi không chiếm chỗ (`tripsage-cost.ts:325`).
- [ ] Ăn uống: trẻ tính 0,5 suất, `basis` ghi "bé tính nửa suất" (`tripsage-cost.ts:339`).
- [ ] `assumptions` có dòng về ghế trẻ em, cọc thuê xe, dự phòng 5–10%; các khoản này không cộng vào `total`.
- [ ] `budget.style` "tiết kiệm" chọn hạng thấp làm mặc định khi AI chưa chọn.
- [ ] Test: xe 03:30, 21:00 và 07:00; gia đình 2+1 → 1 phòng, 2,5 suất; đoàn 8 người; ca `06a4bbcf…` ra 4 đêm × 1 phòng.
