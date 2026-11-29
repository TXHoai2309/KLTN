# 14: Nhịp theo hồ sơ và khung trả lời mới

**What to build:** Nhịp đi suy ra từ hồ sơ đoàn: chỉ đoàn toàn người lớn mới mặc định đi dày. Khi có lịch mới, tin trả lời theo khung tư vấn:
- đề xuất 1–2 câu
- bảng ngày – đi đâu – ngủ đâu
- vì sao xếp vậy
- những gì không đưa vào
- từng mong muốn
- chi phí một dòng
- phương án dự phòng
- một câu hỏi có tác động lớn nhất

Khi chỉ chỉnh nhỏ thì trả lời ngắn. Mô tả điểm trong lịch là 1 câu "vì sao hợp với đoàn". Kèm 1 dòng phương án khác có nút bấm.

Spec: bước 5. ADR-60 §3 (thay mặc định `PACKED` của ADR-46). Thiết kế: artboard "1 · Tin trả lời mới trong chat".

**Blocked by:** 09

**Status:** todo

- [ ] Bỏ `pace: "PACKED"` cố định ở `TRIP_INFO_DEFAULTS`; nhịp lấy từ `derivePlanningPolicy`.
- [ ] Kết quả `proposeItinerary` kèm `planningBrief`: điểm nhấn từng ngày, điểm đã bỏ kèm lý do, phương án B từng ngày, chỉ số tổng thể.
- [ ] Sửa lời nhắc ở `tripsage-chat-service.ts:53`, `:68`, `:75`: bỏ giới hạn 3 câu khi có lịch mới, bắt buộc nêu đánh đổi bằng lời tự nhiên, vẫn cấm thuật ngữ nội bộ, vẫn cấm chèn link, không chép bảng giờ vào chat.
- [ ] Mô tả điểm trong timeline: 1 câu "vì sao hợp với đoàn"; phần mô tả dài thu vào "Xem thêm".
- [ ] Test (fixture mô hình): tin lịch mới có đủ các mục của khung; tin chỉnh nhỏ thì ngắn; điểm nổi bật bị bỏ thì được nêu tên kèm chip.
