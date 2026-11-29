# 01: Bộ kiểm thử theo nhân vật, đo hiện trạng

**What to build:** Một bộ kiểm thử chạy luồng lập lịch `tripsage-chat` với 6 kiểu khách cộng ca `06a4bbcf-15df-4ed9-9708-f16cd8409a64`, đo các chỉ số tất định. Bộ này chạy ngay trên code hiện tại để ghi lại số liệu **trước khi sửa**, rồi chạy lại sau mỗi ticket.

Spec: `docs/specs/itinerary-ai-designer-spec.md` (bước 0, Testing Decisions).

**Blocked by:** None (can start immediately)

**Status:** done

- [x] 6 kiểu khách có lời yêu cầu mẫu: gia đình có trẻ dưới 6 tuổi; người già say xe; nhóm phượt xe máy; cặp đôi ngân sách thấp; đoàn 8 người; khách TP.HCM bay ra. Cộng ca `06a4bbcf…` làm fixture.
- [x] Hàm đo thuần trên kết quả lập lịch:
  - bữa trưa trong khung
  - tới chỗ ngủ trước khi trời tối
  - giờ lái lớn nhất trong ngày
  - khớp giờ xe khách
  - điểm ưu tiên cao bị bỏ mà không giải thích
  - mong muốn không có khối đáp ứng
  - câu hỏi lặp lại thông tin đã biết
  - số đêm và số phòng
- [x] Chạy được offline bằng fixture định tuyến (giống các test `tripsage-*-regression` hiện có). Chế độ gọi mô hình thật được bật bằng cờ riêng, mặc định tắt.
- [x] Có phần chấm bằng LLM theo 7 tiêu chí của báo cáo 19 để theo dõi xu hướng; không làm test fail.
- [x] Ghi bảng số liệu hiện trạng vào `docs/analysis/19-…` (mục mới "Số liệu trước khi sửa").
- [x] Typecheck, vitest, `git diff --check` sạch.

## Ghi chú hoàn thành

- Không phải bug, là hạ tầng đo. Bộ đo chạy công cụ thật (`createTripsageChatTools`: `planAccessLeg` → `proposeItinerary` → `estimateCosts`) với danh mục và định tuyến giả lập, không gọi mô hình.
- File mới:
  - `apps/web/src/modules/tripsage-chat/persona-metrics.ts`: hàm đo thuần (ăn trưa ngoài 11:00–13:30, tới nơi sau giờ lặn, giờ lái dài nhất, khớp xe khách, điểm ưu tiên cao bị bỏ không giải thích, mong muốn chưa đáp ứng, khung săn mây, câu hỏi lặp, số đêm × phòng) và lời nhắc chấm LLM 7 tiêu chí.
  - `apps/web/src/modules/trip-planner/planner-daylight.ts`: bảng giờ mặt trời lặn theo mùa ở Hà Giang (dùng lại ở ticket 06).
  - `apps/web/src/modules/tripsage-chat/__fixtures__/persona-catalog.ts`, `__fixtures__/persona-cases.ts`: 20 điểm, 6 kiểu khách + ca 06a4bbcf, hàm `runPersona` và dòng báo cáo.
  - `apps/web/src/modules/tripsage-chat/tripsage-persona-harness.vitest.test.ts`.
- Báo cáo: mục 9 "Số liệu trước khi sửa" trong `docs/analysis/19-itinerary-benchmark-chatgpt-gemini.md`.
- Kiểm tra:
  - `PERSONA_REPORT=1 npx vitest run --config vitest.config.mts src/modules/tripsage-chat/tripsage-persona-harness.vitest.test.ts`: 14 đạt, 1 bỏ qua (chấm LLM, chỉ chạy khi `TRIPSAGE_PERSONA_LIVE=1`).
  - `tsc --noEmit -p .` (apps/web): sạch.
  - `git diff --check`: sạch.
- Còn lại: phần chấm LLM chưa chạy với mô hình thật (cần khóa OpenAI ở máy chạy). Ca 06a4bbcf là bản dựng lại từ báo cáo 19 (ngày, xe 03:30/13:30, lựa chọn điểm), không phải bản ghi JSON gốc.
