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

**Status:** done

- [x] Bỏ `pace: "PACKED"` cố định ở `TRIP_INFO_DEFAULTS`; nhịp lấy từ `derivePlanningPolicy`.
- [x] Kết quả `proposeItinerary` kèm `planningBrief`: điểm nhấn từng ngày, điểm đã bỏ kèm lý do, phương án B từng ngày, chỉ số tổng thể.
- [x] Sửa lời nhắc ở `tripsage-chat-service.ts:53`, `:68`, `:75`: bỏ giới hạn 3 câu khi có lịch mới, bắt buộc nêu đánh đổi bằng lời tự nhiên, vẫn cấm thuật ngữ nội bộ, vẫn cấm chèn link, không chép bảng giờ vào chat.
- [x] Mô tả điểm trong timeline: 1 câu "vì sao hợp với đoàn"; phần mô tả dài thu vào "Xem thêm".
- [x] Test (fixture mô hình): tin lịch mới có đủ các mục của khung; tin chỉnh nhỏ thì ngắn; điểm nổi bật bị bỏ thì được nêu tên kèm chip.

## Ghi chú hoàn thành

- Nguyên nhân gốc: `pace: "PACKED"` cố định (ADR-46) bất kể đoàn; lời nhắc giới hạn 3 câu khi có lịch nên không nói vì sao, phần bỏ, phương án B; mô tả điểm là đoạn bách khoa dài.
- Đã đổi:
  - `tripsage-chat-context.ts`: `withTripInfoDefaults` lấy nhịp mặc định từ `profilePace` (dùng `derivePlanningPolicy`): chỉ đoàn toàn người lớn, không ràng buộc mới `PACKED`; có trẻ nhỏ/người già `RELAXED`; say xe `MODERATE`. Khách tự chọn nhịp thì vẫn theo khách.
  - `planner-contract.ts` + `tripsage-chat-tools.ts`: thiết kế ngày có `planB`, câu `why` cho từng VISIT (lưu ở `dayDesigns[].visitWhy`), `alternative` (một nút phương án khác). Kết quả `proposeItinerary` có `planningBrief` (điểm nhấn từng ngày: chủ đề, câu vì sao, điểm, nơi ngủ, phương án B; điểm đã bỏ kèm lý do; mong muốn; chỉ số tổng: giờ lái dài nhất, số ngày tới nơi trước khi tối, số lần đổi chỗ ngủ, mong muốn đáp ứng) và `replyMode` (FULL cho lịch mới, SHORT khi chỉ đổi ≤ 1 ngày). Điểm nổi bật bị bỏ có nút "Thêm lại …"; phương án khác thành nút.
  - Lời nhắc: thay giới hạn 3 câu bằng khung tư vấn 8 mục khi lịch mới; trả lời ngắn khi chỉnh nhỏ; giữ cấm link, thuật ngữ nội bộ, chép bảng giờ.
  - Timeline: mô tả điểm là 1 câu "vì sao hợp đoàn" khi có; mô tả danh mục dài vào `details`, hiện dưới "Xem thêm".
- Test `tripsage-reply-frame.vitest.test.ts` (4): nhịp theo hồ sơ; lời nhắc có đủ mục khung và không còn "tối đa 3 câu"; kết quả có `planningBrief`, FULL rồi SHORT sau khi đổi 1 ngày, nút "Thêm lại …" và nút phương án; timeline có câu vì sao và "Xem thêm".
- Chưa kiểm được: việc mô hình thật viết đúng khung chỉ đo ở ticket 20 (test dùng tool, không gọi mô hình).
- Kiểm tra: `vitest run src/modules/tripsage-chat src/modules/trip-planner src/modules/trip-save src/modules/trip-origin src/components/tripsage-chat`: 1063 đạt, 1 lỗi có sẵn (CSS cost card). `tsc --noEmit -p .`: sạch. `git diff --check`: sạch.
