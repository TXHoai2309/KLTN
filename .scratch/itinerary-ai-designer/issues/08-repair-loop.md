# 08: Vòng AI tự sửa tối đa 2 lần

**What to build:** Khi lịch vi phạm lằn ranh đỏ, AI nhận danh sách lỗi kèm gợi ý cách sửa và tự sửa trong cùng lượt, tối đa 2 vòng. Còn lỗi thì AI nói rõ với khách bằng lời tự nhiên kèm nút "Rút gọn ngày N" và "Giữ, mình đã biết". Khách chọn giữ thì lỗi được ghi nhận và không nhắc lại.

Spec: bước 2. ADR-59 §4. Thiết kế: artboard "6 · Trạng thái đầu panel", trạng thái C.

**Blocked by:** 06, 07

**Status:** todo

- [ ] Kết quả `proposeItinerary` trả `violations[]`, mỗi lỗi gồm mã, ngày, mô tả cho khách và gợi ý sửa (bỏ điểm X, đổi thứ tự, dời sang ngày Y).
- [ ] Giữ giới hạn `proposeItinerary` 2 lần mỗi lượt; lời nhắc mô tả vòng sửa.
- [ ] Ghi nhận "khách chấp nhận" theo mã lỗi và ngày trong `tripInfo`, giữ qua các lượt sau trừ khi lịch đổi ngày đó.
- [ ] Banner trạng thái C: `role="alert"`, dùng cả chữ lẫn biểu tượng, có 2 nút.
- [ ] Test: lịch vi phạm `DAYLIGHT` thì vòng 2 sửa được; lịch không sửa được thì AI nêu lỗi và có 2 chip; chọn giữ thì không nhắc lại.
