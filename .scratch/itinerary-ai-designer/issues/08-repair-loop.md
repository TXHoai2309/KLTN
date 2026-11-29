# 08: Vòng AI tự sửa tối đa 2 lần

**What to build:** Khi lịch vi phạm lằn ranh đỏ, AI nhận danh sách lỗi kèm gợi ý cách sửa và tự sửa trong cùng lượt, tối đa 2 vòng. Còn lỗi thì AI nói rõ với khách bằng lời tự nhiên kèm nút "Rút gọn ngày N" và "Giữ, mình đã biết". Khách chọn giữ thì lỗi được ghi nhận và không nhắc lại.

Spec: bước 2. ADR-59 §4. Thiết kế: artboard "6 · Trạng thái đầu panel", trạng thái C.

**Blocked by:** 06, 07

**Status:** done

- [x] Kết quả `proposeItinerary` trả `violations[]`, mỗi lỗi gồm mã, ngày, mô tả cho khách và gợi ý sửa (bỏ điểm X, đổi thứ tự, dời sang ngày Y).
- [x] Giữ giới hạn `proposeItinerary` 2 lần mỗi lượt; lời nhắc mô tả vòng sửa.
- [x] Ghi nhận "khách chấp nhận" theo mã lỗi và ngày trong `tripInfo`, giữ qua các lượt sau trừ khi lịch đổi ngày đó.
- [x] Banner trạng thái C: `role="alert"`, dùng cả chữ lẫn biểu tượng, có 2 nút.
- [x] Test: lịch vi phạm `DAYLIGHT` thì vòng 2 sửa được; lịch không sửa được thì AI nêu lỗi và có 2 chip; chọn giữ thì không nhắc lại.

## Ghi chú hoàn thành

- Nguyên nhân gốc: kết quả `proposeItinerary` chỉ báo `problems` của 5 check lõi; lằn ranh đỏ (06, 07) chưa được trả về cho mô hình kèm gợi ý sửa, chưa có nút cho khách quyết, chưa có chỗ ghi "khách chấp nhận".
- Đã đổi:
  - `tripsage-chat-tools.ts`: kết quả có `violations[]` (mã check, mã lỗi, ngày, mô tả cho khách, `hint` sửa) và `redLineRepair` (vòng 1: sửa theo hint rồi gọi lại; vòng cuối: nói rõ với khách, chuyến vẫn lưu được). Giữ giới hạn 2 lần `proposeItinerary` mỗi lượt. Nút "Rút gọn ngày N" + "Giữ, mình đã biết"; lần đề xuất sau sạch lỗi thì thay bằng nút trung tính.
  - `tripsage-chat-context.ts`: `tripInfo.acceptedRedLines` (mã check, mã lỗi, ngày, `dayKey` = id các điểm của ngày đó). Tóm tắt lịch gửi lên server có `violations`, nên chip "Giữ, mình đã biết" được ghi nhận ngay cả khi lượt đó không lập lịch mới. Mỗi lần lập lịch, chấp nhận chỉ còn hiệu lực với ngày không đổi; issue được chấp nhận mang `accepted: true` (vẫn hiện, không thành PASS) và không gửi lại cho mô hình.
  - `planner-contract.ts`: issue red line có `accepted`.
  - Lời nhắc: mô tả vòng tự sửa và luật không nhắc lại lỗi khách đã giữ.
  - Panel: banner trạng thái C `role="alert"` (biểu tượng + chữ, tối đa 3 lỗi, 2 nút cao 44px); khi khách đã giữ hết thì chỉ còn ghi chú `role="status"`.
- Test `tripsage-repair-loop.vitest.test.ts` (4): vòng 1 có violations + hint + 2 chip, vòng 2 với lịch nhẹ hơn giảm lỗi DAYLIGHT; sau 2 lần vẫn lỗi thì có lời dặn giải thích, giữ chip, lần thứ 3 bị `PROPOSAL_LIMIT`; "Giữ, mình đã biết" ghi nhận, lập lại cùng lịch không còn violations, đổi ngày khác không làm mất chấp nhận của ngày không đổi; panel trạng thái C và trạng thái đã giữ.
- Kiểm tra: `vitest run src/modules/tripsage-chat src/modules/trip-planner src/modules/trip-save src/components/tripsage-chat`: 931 đạt, 1 lỗi có sẵn (CSS cost card). `tsc --noEmit -p .`: sạch. `git diff --check`: sạch.
- Còn lại: việc mô hình thật có sửa đúng theo hint hay không chỉ đo được ở ticket 20 (bộ nhân vật dùng lựa chọn cố định).
