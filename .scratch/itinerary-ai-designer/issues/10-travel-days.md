# 10: Ngày đi và ngày về có lịch

**What to build:** Ngày đến và ngày về trở thành ngày có lịch thật. Xe tới lúc 10:00 thì ngày đó có nửa ngày gồm nhận xe, ăn trưa, nghỉ trưa và đi nhẹ gần thành phố. Ngày về có hoạt động cho tới trước giờ xe chạy. Không còn hai ngày chỉ có mỗi thẻ xe khách.

Spec: bước 3. ADR-59 §2. Thiết kế: artboard "3 · Ngày đến".

**Blocked by:** 09

**Status:** todo

- [ ] `planAccessLeg` suy ra mốc bắt đầu ngày 1 (giờ tới cộng thời gian nhận xe) và hạn cuối ngày cuối (giờ xe về trừ khoảng đệm), rồi ghi vào journey.
- [ ] Bộ lập lịch nhận ngày đi và ngày về như các ngày có khối; `durationDays` và `tripStartDate`/`tripEndDate` được tính lại cho khớp.
- [ ] Đổi giờ xe thì lịch cũ được đánh dấu (ticket 05) và lập lại.
- [ ] Panel: tab "Ngày đến" và "Ngày về" hiển thị timeline như ngày thường, có thẻ chặng tiếp cận ở đầu hoặc cuối.
- [ ] Test: xe 03:30 → 10:00 thì ngày 1 có ít nhất 2 khối sau 10:30; xe về 13:30 thì ngày cuối kết thúc trước 12:00; xe đêm 21:00 thì không có ngày trống thừa.
