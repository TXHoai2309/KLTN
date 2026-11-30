# Lịch trình tham khảo: ticket

Spec: [docs/specs/reference-itineraries-spec.md](../../docs/specs/reference-itineraries-spec.md). Dữ liệu nguồn: [19-destination-data-verification-2026-11-30.md](../../docs/analysis/19-destination-data-verification-2026-11-30.md). Trạng thái: `ready-for-agent`, chủ dự án duyệt cách chia ngày 2026-11-30. Chưa bắt đầu code.

| # | Ticket | Bị chặn bởi |
|---|---|---|
| 01 | [Tách khung giờ lập lịch](issues/01-day-window-prefactor.md) | — |
| 02 | [Khung giờ theo từng ngày (ADR-61)](issues/02-per-day-window.md) | 01 |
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
