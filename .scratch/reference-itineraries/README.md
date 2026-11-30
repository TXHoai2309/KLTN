# Lịch trình tham khảo: ticket

Spec: [docs/specs/reference-itineraries-spec.md](../../docs/specs/reference-itineraries-spec.md). Dữ liệu nguồn: [19-destination-data-verification-2026-11-30.md](../../docs/analysis/19-destination-data-verification-2026-11-30.md). Trạng thái (2026-11-30, nhánh `feat/reference-itineraries`, chưa commit): 01–11 đã làm (06 chỉ thử qua API, 11 đã tải và lập chỉ mục RAG, chờ Admin duyệt); 12 làm một phần. Chi tiết trong `docs/ai-progress.md`.

| # | Ticket | Bị chặn bởi |
|---|---|---|
| 01 | [Tách khung giờ lập lịch](issues/01-day-window-prefactor.md) | — |
| 02 | [Khung giờ theo từng ngày (ADR-62)](issues/02-per-day-window.md) | 01 |
| 03 | [Tháng đẹp và cờ đường đèo](issues/03-destination-season-pass-fields.md) | — |
| 04 | [Lưu ý ngoài mùa đẹp](issues/04-season-advisory.md) | 03 |
| 05 | [Lưu ý đổ đèo khi tối, ghi chú vùng biên](issues/05-mountain-pass-advisory.md) | 03 |
| 06 | [Admin quản lý lịch tham khảo và cổng Xuất bản](issues/06-reference-itinerary-admin-publish.md) | 02 |
| 07 | [Trang công khai lịch tham khảo](issues/07-public-reference-pages.md) | 06 |
| 08 | ["Dùng làm chuyến của tôi"](issues/08-use-as-my-trip.md) | 06, 07 |
| 09 | [Chuẩn hóa dữ liệu điểm đến và thêm điểm săn mây](issues/09-destination-data-and-cloud-spots.md) | 03 |
| 10 | [Soạn 10–12 lịch tham khảo](issues/10-author-reference-itineraries.md) | 06, 09 |
| 11 | [Nội dung văn hóa từ nguồn gốc](issues/11-culture-content-from-original-sources.md) | — |
| 12 | [Nghiệm thu, thống kê RQ2, hướng dẫn lên prod](issues/12-acceptance-rq2-prod-runbook.md) | 04, 05, 08, 10, 11 |

Bắt đầu được ngay: 01, 03, 11. Đường dài nhất: 01 → 02 → 06 → 07 → 08 → 12.

Seam kiểm thử: (1) bộ lập lịch và Validator; (2) service lịch tham khảo, kiểm bằng integration test với Postgres thật cộng test HTTP mỏng; (3) bộ lưu ý của chuyến.

## Trạng thái từng ticket (2026-11-30)

| # | Trạng thái | Ghi chú |
|---|---|---|
| 01 | Xong | `dayWindow()` là nguồn duy nhất; test cũ không đổi. |
| 02 | Xong | ADR-62; `dayRhythm.days[]`, `recordTripInfo.dayWindows`; form `/trips/new` và màn chỉnh chuyến không có ô nhập riêng (form giao cho Trợ lý theo ADR-59; chuyến đã lưu vốn nhận giờ tự do). |
| 03 | Xong | Migration `20261130120000`; form Admin, trang điểm đến (dòng "Đẹp nhất"). Trang editorial chưa hiện tháng đẹp. |
| 04–05 | Xong | `planningAdvisories` tách khỏi lưu ý thời tiết; hiện trên trang chuyến, bảng thời tiết của Trợ lý; ghi chú vùng biên tĩnh. |
| 06 | Xong, đã thử API và giao diện | Đăng nhập Admin, danh sách, kiểm tra chạy đúng; đã chụp danh sách và trang tạo lịch (máy tính, điện thoại). |
| 07 | Xong, đã thử trình duyệt | Danh sách, lọc, chi tiết, Guest thấy nút đăng nhập. |
| 08 | Xong, đã thử đầu-cuối trên localhost | Khung sao chép dùng `TripJourneyEditor` (nơi xuất phát, giờ đi, hạn về, giờ bắt đầu về khi có ngày về) và 2 ô ngày di chuyển; lịch xếp bằng `planJourney` giữ nguyên cách chia ngày. Đã lưu một chuyến thật trên Dev bằng Google routing (5 ngày, 11 điểm, có `sourceReferenceItineraryId`), gửi lại cùng khóa trả đúng chuyến đó. Thời gian di chuyển đã lưu (Stadia) chỉ dùng khi nhà cung cấp đang bật là Stadia. Giao diện chưa chụp lại trên trình duyệt sau lần sửa cuối. |
| 09 | Xong trên Dev | `docs/analysis/20-destination-data-2026-11-30.sql`; 148 cặp thời gian di chuyển của Phố Bảng chưa nạp do Stadia hết hạn mức. |
| 10 | Xong trên Dev | 12 lịch, đều qua cổng và đang hiện; `scripts/seed-reference-itineraries.mts`. Không có Bắc Mê (Căng Bắc Mê chưa có giờ mở cửa). |
| 11 | Xong (Dev + Prod) | 8 bài văn hóa đang hiện; 4 tài liệu RAG (lễ hội, dân tộc, nghề, ẩm thực) đã tải, lập chỉ mục và cấp quyền hỏi đáp công khai trên Dev và Prod. Danh sách nguồn: `docs/analysis/24-culture-sources-status-2026-11-30.md`. Thiếu đan gùi (chưa có nguồn chính thống). |
| 12 | Đã lên Prod (01/12/2026) | Merge master (ADR-61) + ADR-65; tsc, vitest (1 lỗi CSS có từ trước), `next build` đạt. Prod: 3 migration, SQL file 20 và 22 (Bản Phùng, thôn Tha), 12 lịch tham khảo PASS VISIBLE (`--routes=google`), 8 bài văn hóa hiện, 4 tài liệu RAG. Chưa nạp thời gian di chuyển trên Prod (Stadia 429). |
