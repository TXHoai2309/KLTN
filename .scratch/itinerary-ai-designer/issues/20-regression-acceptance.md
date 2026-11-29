# 20: Kiểm thử hồi quy và so sánh trước/sau

**What to build:** Chạy lại toàn bộ bộ nhân vật (ticket 01) trên code mới, so sánh với số liệu hiện trạng, kiểm thử luồng đầy đủ trên trình duyệt và ghi kết quả làm bằng chứng nghiệm thu (dùng được cho khóa luận).

Spec: Testing Decisions.

**Blocked by:** 01–19

**Status:** todo

- [ ] Bảng trước/sau theo từng chỉ số và từng kiểu khách, ghi vào báo cáo 19.
- [ ] Ca `06a4bbcf…` đạt đủ các điểm sau:
  - không ăn trưa sau 14:00
  - không lái sau khi tối
  - có Lũng Cú
  - có ít nhất 2 khung săn mây
  - có chợ phiên CN 6/12
  - ngày đến có hoạt động
  - 4 đêm × 1 phòng
  - không hỏi lại "tự lái hay tài xế"
- [ ] Kiểm luồng trên trình duyệt (dev server): lập lịch → đổi giờ xe → "Lịch cần cập nhật" → cập nhật → tab Tư vấn → đổi hạng chi phí → lưu chuyến → mở lại chuyến đã lưu. Kiểm ở 1440px và 390px.
- [ ] Chấm bằng LLM theo 7 tiêu chí; ghi lại để so với ChatGPT và Gemini.
- [ ] Typecheck, build, toàn bộ vitest, `git diff --check`, trạng thái migration.
- [ ] Cập nhật `docs/ai-progress.md`, trạng thái spec và trạng thái các ticket.
