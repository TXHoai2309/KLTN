# 01: Bộ kiểm thử theo nhân vật, đo hiện trạng

**What to build:** Một bộ kiểm thử chạy luồng lập lịch `tripsage-chat` với 6 kiểu khách cộng ca `06a4bbcf-15df-4ed9-9708-f16cd8409a64`, đo các chỉ số tất định. Bộ này chạy ngay trên code hiện tại để ghi lại số liệu **trước khi sửa**, rồi chạy lại sau mỗi ticket.

Spec: `docs/specs/itinerary-ai-designer-spec.md` (bước 0, Testing Decisions).

**Blocked by:** None (can start immediately)

**Status:** todo

- [ ] 6 kiểu khách có lời yêu cầu mẫu: gia đình có trẻ dưới 6 tuổi; người già say xe; nhóm phượt xe máy; cặp đôi ngân sách thấp; đoàn 8 người; khách TP.HCM bay ra. Cộng ca `06a4bbcf…` làm fixture.
- [ ] Hàm đo thuần trên kết quả lập lịch:
  - bữa trưa trong khung
  - tới chỗ ngủ trước khi trời tối
  - giờ lái lớn nhất trong ngày
  - khớp giờ xe khách
  - điểm ưu tiên cao bị bỏ mà không giải thích
  - mong muốn không có khối đáp ứng
  - câu hỏi lặp lại thông tin đã biết
  - số đêm và số phòng
- [ ] Chạy được offline bằng fixture định tuyến (giống các test `tripsage-*-regression` hiện có). Chế độ gọi mô hình thật được bật bằng cờ riêng, mặc định tắt.
- [ ] Có phần chấm bằng LLM theo 7 tiêu chí của báo cáo 19 để theo dõi xu hướng; không làm test fail.
- [ ] Ghi bảng số liệu hiện trạng vào `docs/analysis/19-…` (mục mới "Số liệu trước khi sửa").
- [ ] Typecheck, vitest, `git diff --check` sạch.
