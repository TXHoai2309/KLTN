# 10: Ngày đi và ngày về có lịch

**What to build:** Ngày đến và ngày về trở thành ngày có lịch thật. Xe tới lúc 10:00 thì ngày đó có nửa ngày gồm nhận xe, ăn trưa, nghỉ trưa và đi nhẹ gần thành phố. Ngày về có hoạt động cho tới trước giờ xe chạy. Không còn hai ngày chỉ có mỗi thẻ xe khách.

Spec: bước 3. ADR-59 §2. Thiết kế: artboard "3 · Ngày đến".

**Blocked by:** 09

**Status:** done

- [x] `planAccessLeg` suy ra mốc bắt đầu ngày 1 (giờ tới cộng thời gian nhận xe) và hạn cuối ngày cuối (giờ xe về trừ khoảng đệm), rồi ghi vào journey.
- [x] Bộ lập lịch nhận ngày đi và ngày về như các ngày có khối; `durationDays` và `tripStartDate`/`tripEndDate` được tính lại cho khớp.
- [x] Đổi giờ xe thì lịch cũ được đánh dấu (ticket 05) và lập lại.
- [x] Panel: tab "Ngày đến" và "Ngày về" hiển thị timeline như ngày thường, có thẻ chặng tiếp cận ở đầu hoặc cuối.
- [x] Test: xe 03:30 → 10:00 thì ngày 1 có ít nhất 2 khối sau 10:30; xe về 13:30 thì ngày cuối kết thúc trước 12:00; xe đêm 21:00 thì không có ngày trống thừa.

## Ghi chú hoàn thành

- Nguyên nhân gốc: `planAccessLeg` chỉ nới `tripStartDate/tripEndDate` và tính lại chi phí; ngày xe tới (10:00) và ngày xe về bị coi là "ngày di chuyển" nằm ngoài lịch, nên trống, và ngày 1 vẫn xuất phát 07:00 hôm sau.
- Đã đổi:
  - `tripsage-access-leg.ts`: `deriveAccessLegSchedule` suy từ giờ các đoạn xe: ngày 1 = ngày xe tới nếu nhận xe xong trước 15:00 (giờ bắt đầu = max(07:00, giờ tới + 45 phút)); ngày cuối = ngày xe về nếu xe chạy từ 12:00 (hạn = giờ xe − 90 phút, tối đa 18:00); tính lại `startDate`, `durationDays`, `tripStartDate`, `tripEndDate`. Thiếu giờ hoặc ngày thì trả null. Hằng `ACCESS_PICKUP_MINUTES`, `ACCESS_RETURN_BUFFER_MINUTES` chuyển về đây (ACCESS_LEG_FIT dùng chung).
  - `tripsage-chat-tools.ts`: `planAccessLeg` áp các mốc này khi lịch bắt đầu ở đúng điểm tập kết của chặng (ghi `tripInfo`, phát `journey`); đổi giờ xe vẫn bật cờ lịch cũ (ticket 05) và `replanRequired`.
  - Panel: tab "Ngày đi"/"Ngày về" riêng chỉ còn khi đó thật là ngày tách khỏi lịch (xe đêm, bay); khi xe tới/về trong một ngày của lịch, thẻ chặng nằm ở đầu ngày 1 và cuối ngày cuối.
  - Bộ nhân vật: ca 06a4bbcf thiết kế 5 ngày 4–8/12 (có chợ phiên Chủ nhật 6/12, Lũng Cú, 2 đêm Đồng Văn).
- Test `tripsage-travel-days.vitest.test.ts` (5): 03:30 → 10:00, về 13:30 cho ngày 1 từ 10:45 và hạn ngày cuối 12:00; xe đêm 21:00 hai chiều không thêm ngày trống; xe về 06:00 bỏ ngày về khỏi lịch; ca 06a4bbcf ngày 1 có ≥ 2 khối sau 10:30, ngày cuối kết thúc trước 12:00; panel hiện thẻ xe trong ngày 1, không còn tab "Ngày đi 4/12". Cập nhật test ticket 07 (đêm chưa có trong lịch, giờ kiểm bằng dữ liệu dựng) và ticket 09 (thứ tự 5 ngày).
- Bộ nhân vật: ca 06a4bbcf "✓ đến · ✓ về · khớp giờ", chợ phiên đã đáp ứng, 4 đêm × 1 phòng.
- Kiểm tra: `vitest run src/modules/tripsage-chat src/modules/trip-planner src/modules/trip-save src/modules/trip-origin src/components/tripsage-chat`: 1053 đạt, 1 lỗi có sẵn (CSS cost card). `tsc --noEmit -p .`: sạch. `git diff --check`: sạch.
