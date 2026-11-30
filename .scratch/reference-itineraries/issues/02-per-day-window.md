# 02: Khung giờ theo từng ngày, 05:00–21:00 (ADR-62)

**What to build:** Người dùng đặt được giờ bắt đầu và giờ kết thúc riêng cho từng ngày của chuyến, trong khoảng 05:00–21:00, mặc định 08:00–18:00. Làm được ở form tạo chuyến, trong Trợ lý và ở màn chỉnh chuyến. Bộ lập lịch xếp được điểm ghé lúc bình minh, ví dụ săn mây lúc 05:30, miễn điểm đó đã mở cửa. Validator chấp nhận lịch trong khung của ngày. Chuyến đã lưu trước đây giữ nguyên.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] Ghi ADR-62 vào sổ quyết định (nội dung theo spec `reference-itineraries-spec.md`). `firstDayStartMinute` của ADR-60 trở thành giờ bắt đầu của Ngày 1, tương thích ngược.
- [ ] Yêu cầu chuyến nhận `startMinute`/`endMinute` theo từng ngày. Giá trị ngoài 05:00–21:00 hoặc bắt đầu ≥ kết thúc thì bị từ chối kèm lỗi rõ ràng.
- [ ] Bộ lập lịch không còn ép giờ đến về 08:00. Một điểm mở cửa 05:00 được xếp lúc 05:30 khi ngày bắt đầu 05:00. Điểm mở 07:00 thì không bao giờ bị xếp trước 07:00.
- [ ] Mốc xuất phát sớm nhất của Validator đi theo giờ bắt đầu của ngày, sàn 05:00.
- [ ] Lưu ý "đi trước bình minh" và `AFTER_SUNSET` vẫn hiện đúng khi đặt giờ sớm hoặc muộn.
- [ ] Trợ lý hiểu các câu như "ngày 2 dậy 5h săn mây" và ghi vào khung giờ của ngày đó.
- [ ] Chuyến không đặt khung giờ cho kết quả giống hệt trước khi sửa (test hồi quy).
- [ ] Test ở seam bộ lập lịch/Validator cho 05:00, 21:00, khung không hợp lệ và chuyến cũ.
