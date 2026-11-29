# 07: Lằn ranh: khớp xe khách, chỗ ngủ, đi ngược đường

**What to build:** Bộ kiểm tra phát hiện ba loại lịch "không khớp thực tế": lịch bắt đầu trước khi xe khách tới hoặc kết thúc sau giờ xe về; đêm không có chỗ ngủ hoặc chỗ ngủ lệch xa điểm cuối ngày; tuyến đi quay đầu ngược đường.

Spec: bước 2. ADR-59 §4.

**Blocked by:** 02

**Status:** done

- [x] `ACCESS_LEG_FIT`: ngày 1 phải bắt đầu từ giờ xe tới cộng thời gian nhận xe trở đi; ngày cuối phải kết thúc trước giờ xe về trừ khoảng đệm; mỗi đêm trong chuyến phải có chỗ ở.
- [x] `OVERNIGHT_FIT`: đêm neo ở thị trấn có chỗ ở (dùng `OVERNIGHT_TOWN_CENTERS` đã có); quãng ra vào chỗ nghỉ được tính và có kiểm.
- [x] `BACKTRACK`: dựa trên thời gian đường thật từ `DestinationTravelTime`, không dùng đường chim bay; ngưỡng là phần thời gian thừa so với thứ tự tốt nhất mà 2-opt tìm được. Kèm gợi ý thứ tự tốt hơn để AI dùng ở ticket 08.
- [x] Các check này không làm mất quyền lưu.
- [x] Test: ca `06a4bbcf…` ngày 2 (Sủng Là → Mã Pì Lèng → Đồng Văn → Sà Phìn) báo `BACKTRACK`; lịch bắt đầu 07:00 khi xe tới 10:00 báo `ACCESS_LEG_FIT`; đêm "khu vực Sủng Là" với chỗ nghỉ ở Yên Minh báo `OVERNIGHT_FIT`.

## Ghi chú hoàn thành

- Nguyên nhân gốc: không có kiểm tra nào đối chiếu lịch với giờ xe khách (E6), với chỗ ngủ thật của đêm (E10, `LODGING_LEGS_NOT_INCLUDED` chỉ là cảnh báo) hay với thứ tự đi trên đường thật (E9, thứ tự tính bằng đường chim bay).
- Đã đổi:
  - `trip-planner/planner-red-lines.ts`: `validateAccessLegFit` (ngày 1 không bắt đầu trước giờ xe tới + 45 phút nhận xe; ngày cuối kết thúc trước giờ xe về − 60 phút; mỗi đêm từ ngày xe tới tới đêm trước chuyến về phải có trong lịch), `validateOvernightFit` (đêm neo vào thị trấn trong `OVERNIGHT_TOWN_CENTERS`, chỗ ngủ cách điểm cuối ngày ≤ 15 km, quãng nhận phòng có định tuyến, thiếu thì `INSUFFICIENT_DATA`), `validateBacktrack` (thời gian đường thật từ `DestinationTravelTime` qua `travelLookup`; ngày bắt đầu từ điểm cuối hôm trước, ngày cuối và đêm khách chốt (ADR-53) giữ điểm cuối; 2-opt tìm thứ tự tốt hơn, thừa quá max(20 phút, 25%) là vi phạm, kèm `order` và `hint` cho ticket 08).
  - `planner-contract.ts`: issue của red line có thêm `order`.
  - `tripsage-access-leg.ts`: `accessLegClocks` (chuyển từ bộ đo sang code chạy thật).
  - `tripsage-chat-tools.ts`: `proposeItinerary` chạy đủ 6 red line (ACCESS_LEG_FIT chỉ khi có chặng tiếp cận), sau khi đã suy ra ngày đi/về của cả chuyến. Không check nào đụng `checks` hay `eligibleForFinalConfirmation`.
- Test `planner-red-lines-fit.vitest.test.ts` (8): ngày 2 ca 06a4bbcf báo `BACKTRACK` kèm thứ tự Dinh họ Vương → Đồng Văn → Mã Pì Lèng; vòng xuôi đạt; thiếu thời gian đường là `INSUFFICIENT_DATA`; bắt đầu 07:00 khi xe tới 10:00 báo `ACCESS_LEG_FIT`; ca 06a4bbcf báo đêm 4/12 và 7/12 chưa có trong lịch; "khu vực Sủng Là" ngủ ở Yên Minh 21,6 km báo `OVERNIGHT_FIT`; lịch vẫn giữ 5 `checks` và luật lưu.
- Kiểm tra: `vitest run src/modules/tripsage-chat src/modules/trip-planner src/modules/trip-origin src/modules/trip-save src/components/tripsage-chat`: 1038 đạt, 1 lỗi có sẵn (CSS cost card). `tsc --noEmit -p .`: sạch. `git diff --check`: sạch.
- Còn lại: khi DB chưa cache cặp điểm thì BACKTRACK là `INSUFFICIENT_DATA` (đúng bất biến, không đoán bằng đường chim bay).
