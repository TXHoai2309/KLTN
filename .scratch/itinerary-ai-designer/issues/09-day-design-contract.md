# 09: Bản thiết kế ngày: AI thiết kế, server thôi tự sắp

**What to build:** AI gửi **bản thiết kế ngày** thay cho danh sách ID:
- thứ tự các khối trong ngày (tham quan, dừng ngắm, ăn, nghỉ, trải nghiệm, tự do);
- nơi ngủ từng đêm (thị trấn hoặc bản, được ngủ nhiều đêm một chỗ);
- khối gợi ý mềm có `placeId`.

Server tính giờ bằng đường thật và chạy Validator, **không** tự sắp lại thứ tự hay tự lấp điểm. Kết quả: lịch linh hoạt theo từng khách, không còn ngày trống chỉ vì hết "điểm trong danh mục".

Spec: bước 3. ADR-59 §1–3, §6 (thay một phần ADR-55).

**Blocked by:** 08

**Status:** todo

- [ ] Schema đầu vào mới cho `proposeItinerary` (khối, loại khối, thời lượng mong muốn, nơi ngủ). Giữ tương thích đọc với lịch cũ đã lưu.
- [ ] Bộ xếp giờ nhận chuỗi khối theo đúng thứ tự AI đưa; tắt `arrangeTripRoute` sắp lại và `fill` trong luồng này.
- [ ] Điểm ưu tiên cao bị bỏ thì được liệt kê trong kết quả kèm lý do; không lấp bằng điểm ưu tiên thấp.
- [ ] Sửa lời nhắc ở `tripsage-chat-service.ts:82`: bỏ câu "máy chủ tự sắp… chỉ là gợi ý", mô tả vai trò thiết kế, khối thời gian, ngủ nhiều đêm một chỗ khi có trẻ nhỏ.
- [ ] Cập nhật các test đang ghim thứ tự do server sắp hoặc hành vi `fill`, có comment dẫn ADR-59.
- [ ] Chạy bộ nhân vật (ticket 01): ca `06a4bbcf…` có Lũng Cú, không có Pả Vi Thượng, có khối ăn trưa và nghỉ.
