# 04: Không hỏi lại điều đã biết

**What to build:** Trợ lý không hỏi lại những gì khách đã nói hoặc đã chọn, ví dụ "tự lái hay có tài xế" sau khi đã chọn tự lái. Khi cần hỏi thì hỏi điều có tác động lớn nhất theo thứ tự: ngày đi, rồi hồ sơ đoàn, rồi phương tiện.

Spec: bước 1. ADR-60 §6.

**Blocked by:** 02

**Status:** todo

- [ ] Lớp lọc tất định ở bước đối chiếu quick replies (`tripsage-chat-service.ts`): bỏ nút về trường đã ghi trong `tripInfo` hoặc lựa chọn chi phí (`rentalTier`, `lodgingTier`…).
- [ ] Câu hỏi cuối tin trùng trường đã ghi thì được thay bằng câu hỏi ưu tiên kế tiếp. Không còn câu hỏi nào thì mời lưu.
- [ ] Lời nhắc ghi rõ thứ tự ưu tiên khi hỏi.
- [ ] Test: ca `06a4bbcf…` lượt 3 không còn hỏi "tự lái hay tài xế"; khách đã nêu ngày thì không hỏi lại ngày.
