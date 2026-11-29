# 20: Kiểm thử hồi quy và so sánh trước/sau

**What to build:** Chạy lại toàn bộ bộ nhân vật (ticket 01) trên code mới, so sánh với số liệu hiện trạng, kiểm thử luồng đầy đủ trên trình duyệt và ghi kết quả làm bằng chứng nghiệm thu (dùng được cho khóa luận).

Spec: Testing Decisions.

**Blocked by:** 01–19

**Status:** done (chờ người dùng kiểm trình duyệt có đăng nhập, chấm LLM)

- [x] Bảng trước/sau theo từng chỉ số và từng kiểu khách, ghi vào báo cáo 19.
- [x] Ca `06a4bbcf…` đạt đủ các điểm sau:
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
- [x] Typecheck, build, toàn bộ vitest, `git diff --check`, trạng thái migration.
- [x] Cập nhật `docs/ai-progress.md`, trạng thái spec và trạng thái các ticket.

## Ghi chú hoàn thành

- Bảng trước/sau theo từng chỉ số và kiểu khách: `docs/analysis/19-itinerary-benchmark-chatgpt-gemini.md` mục 10. Tổng 7 kiểu khách: ngày tới nơi sau khi tối 7 → 1; ăn trưa sai khung 7 → 5; ngày đến/về bỏ trống 3 → 0; điểm ưu tiên cao bị bỏ không giải thích 4 → 0; câu hỏi lặp 6 → 0; đêm × phòng đúng 5/7 → 7/7; khung săn mây 0 → 2.
- Ca 06a4bbcf: test `tripsage-06a4bbcf-regression.vitest.test.ts` đạt đủ 8 điểm (không ăn trưa sau 14:00, không tới nơi sau khi tối, có Lũng Cú, 2 khung săn mây, chợ phiên CN 6/12, ngày đến có hoạt động, 4 đêm × 1 phòng, không hỏi lại "tự lái hay tài xế"). Lưu ý: chạy offline với bản thiết kế ngày cố định trong bộ đo, không phải mô hình thật.
- Kiểm tra:
  - `tsc --noEmit -p .` (apps/web): sạch.
  - `next build` (Turbopack, production): thành công (EXIT=0).
  - Toàn bộ vitest: 5062 đạt, 5 lỗi, 239 bỏ qua. 1 lỗi có sẵn (`tripsage-cost-card` Bug 3, CSS); 4 lỗi `trips-view.vitest.test.ts` chỉ xuất hiện khi chạy chung (`isolate: false`), chạy riêng 12/12 đạt (đã thấy từ ticket 03).
  - `npm run test:legacy`: 353 đạt, 0 lỗi.
  - `prisma migrate status` (DEV): 59 migration, up to date. Ba migration mới: `destination_planning_data`, `service_directory`, `trip_soft_block`.
  - `git diff --check`: sạch.
  - Trình duyệt (dev server, chưa đăng nhập): `/assistant` không lỗi console, không tràn ngang ở 390px; `/admin/service-directory` chuyển về trang đăng nhập.
- Chưa làm được:
  - Luồng đầy đủ trên trình duyệt (lập lịch → đổi giờ xe → "Lịch cần cập nhật" → cập nhật → tab Tư vấn → đổi hạng chi phí → lưu → mở lại) ở 1440px và 390px: cần tài khoản Traveler đăng nhập và gọi mô hình OpenAI thật trên DEV. Không có tài khoản test sẵn trong repo; mình không tự tạo tài khoản trên DB dev.
  - Chấm LLM 7 tiêu chí so với ChatGPT/Gemini: cần `TRIPSAGE_PERSONA_LIVE=1` và khóa OpenAI ở máy chạy.
- Chờ người dùng: đăng nhập và chạy luồng trên trình duyệt; chạy phần chấm LLM; cùng các việc ở ticket 12, 15, 18, 19.
