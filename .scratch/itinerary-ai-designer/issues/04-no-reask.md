# 04: Không hỏi lại điều đã biết

**What to build:** Trợ lý không hỏi lại những gì khách đã nói hoặc đã chọn, ví dụ "tự lái hay có tài xế" sau khi đã chọn tự lái. Khi cần hỏi thì hỏi điều có tác động lớn nhất theo thứ tự: ngày đi, rồi hồ sơ đoàn, rồi phương tiện.

Spec: bước 1. ADR-60 §6.

**Blocked by:** 02

**Status:** done

- [x] Lớp lọc tất định ở bước đối chiếu quick replies (`tripsage-chat-service.ts`): bỏ nút về trường đã ghi trong `tripInfo` hoặc lựa chọn chi phí (`rentalTier`, `lodgingTier`…).
- [x] Câu hỏi cuối tin trùng trường đã ghi thì được thay bằng câu hỏi ưu tiên kế tiếp. Không còn câu hỏi nào thì mời lưu.
- [x] Lời nhắc ghi rõ thứ tự ưu tiên khi hỏi.
- [x] Test: ca `06a4bbcf…` lượt 3 không còn hỏi "tự lái hay tài xế"; khách đã nêu ngày thì không hỏi lại ngày.

## Ghi chú hoàn thành

- Nguyên nhân gốc: luật "không hỏi lại" chỉ nằm trong lời nhắc; không có lớp tất định nào đối chiếu câu hỏi cuối tin và nút trả lời nhanh với `tripInfo`, lựa chọn chi phí hay lời khách đã nói.
- Đã đổi:
  - `tripsage-known-questions.ts` (mới): `knownTripFields` (trường đã ghi và không phải giả định, cộng lời khách như "tự lái"), `replaceRepeatedQuestion` (thay bằng câu kế tiếp theo thứ tự ngày đi → hồ sơ đoàn → phương tiện, hết thì "Lưu chuyến này nhé?"), `filterKnownFieldReplies`.
  - `tripsage-chat-service.ts`: lọc nút ở `emitQuickReplies`; giữ dòng cuối của mỗi khối văn bản cho tới khi khối kết thúc rồi mới thả ra, để thay câu hỏi lặp trước khi khách thấy (văn bản lưu cũng là bản đã thay); nút của câu hỏi thay thế được ưu tiên. Lời nhắc thêm thứ tự hỏi và ví dụ "đã chọn tự lái thì không hỏi tự lái hay tài xế".
  - `persona-metrics.ts` dùng chung `questionField`; bộ nhân vật dùng bộ lọc thật.
- Test `tripsage-known-questions.vitest.test.ts` (6): hàm thuần, ca 06a4bbcf không còn câu hỏi lặp, và một lượt chat qua `tripsageChatResponse` với mô hình giả: câu "tự lái hay tài xế?" bị thay, nút "Tự lái", "Có tài xế" bị bỏ. Lúc viết test phát hiện thêm lỗi `\b` sau chữ có dấu ("Có tài xế" không khớp), đã sửa.
- Kiểm tra: `vitest run src/modules/tripsage-chat src/components/tripsage-chat`: 667 đạt, 1 lỗi có sẵn (CSS cost card Bug 3). `tsc --noEmit -p .`: sạch. `git diff --check`: sạch.
- Còn lại: dòng cuối của mỗi khối hiện ra chậm hơn một nhịp (đợi hết khối). Câu hỏi "ngày đầu đi nhẹ hay nghỉ" (E12, không phải trường đã biết) không bị chặn; việc lập lại lịch khi khách đổi ý thuộc ticket 05.
