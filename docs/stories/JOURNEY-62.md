# JOURNEY-62: Bỏ "Giờ muốn về"

Status: IMPLEMENTED (2026-11-30). Chưa commit.

Nguồn: [ADR-63](../decisions.md), [reference-itineraries-spec.md](../specs/reference-itineraries-spec.md) §Vòng 2, R5.

## Phạm vi

- Bỏ `returnDeadlineMinute` khỏi hợp đồng journey (`trip-origin-contract.ts`), danh sách trường còn thiếu và nhãn "Chưa chọn hạn trở về ngày cuối".
- Bỏ ô "Hạn trở về ngày cuối" ở mọi form: journey editor, modal nơi xuất phát của trợ lý, modal chỉnh hành trình, form tạo chuyến.
- Trợ lý: bỏ khỏi `recordTripInfo`, ngữ cảnh và `DEFAULT_RETURN_DEADLINE_MINUTE`; không hỏi giờ về nữa.
- Bỏ lưu ý "về muộn" (`journey-planner.ts`, `ItineraryOriginReturnCard`, màn chỉnh chuyến); thẻ chặng về chỉ hiện giờ dự kiến về tới nơi.
- Dữ liệu cũ có trường này vẫn đọc được; giá trị bị bỏ qua khi đọc.

## Tiêu chí chấp nhận

- Lưu chuyến (form, trợ lý, chuyến đi gợi ý) không còn đòi giờ về.
- Chạy xe qua nửa đêm vẫn là vi phạm của Validator.
- Chuyến và hội thoại đã lưu có giá trị cũ mở được, không lỗi parse.
- Cập nhật các test đang kiểm trường này; typecheck, test liên quan và `git diff --check` đạt. Không cần migration.

## Kết quả

- Hợp đồng: `tripJourneySchema` bỏ trường, lọc bỏ `returnDeadlineMinute` khi đọc dữ liệu cũ (`journey-adr62.vitest.test.ts`). `tripInfoSchema` giữ trường ở dạng optional chỉ để hội thoại cũ parse được; `recordTripInfo` không nhận nữa.
- Bỏ cảnh báo `RETURN_DEADLINE_MISSED` ở journey planner, màn chỉnh chuyến và lưu chuyến; bỏ ô và nhãn ở journey editor, 2 modal, phần review, trang chuyến, màn chỉnh chuyến, form tạo chuyến; bỏ khỏi prompt trợ lý và trợ lý chỉnh chuyến (`originClocks`).
- Journey editor: ô "Giờ bắt đầu về" nằm cùng hàng với giờ khởi hành khi ngày cuối chỉ di chuyển.
- Kiểm tra: `tsc --noEmit` sạch; vitest `src/modules src/lib src/components src/app`: 5020 đạt, 1 lỗi có từ trước (`tripsage-cost-card` kiểm CSS, vẫn lỗi khi gỡ thay đổi này).
- Ghi chú chạy test trên Windows: phải chạy vitest từ đường dẫn ổ đĩa chữ hoa (`D:\...`); chạy từ `/d/...` làm Vite nạp vitest hai lần và mọi test báo "failed to find the current suite".
