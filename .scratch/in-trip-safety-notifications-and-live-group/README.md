# Thông báo, Cảnh báo đường đèo, Vị trí nhóm, Điểm hẹn/SOS & Media Chat (ADR-67): Danh sách ticket

- **Spec:** [in-trip-safety-notifications-and-live-group-spec.md](../../docs/specs/in-trip-safety-notifications-and-live-group-spec.md) (`ready-for-agent`, 45 User Stories)
- **Thiết kế & 4 ảnh mockup:** [in-trip-safety-notifications-and-live-group-design.md](../../docs/design/in-trip-safety-notifications-and-live-group-design.md)
- **ADR & Glossary:** [ADR-67](../../docs/decisions.md#adr-67--in-trip-safety-alerts-notification-center-opt-in-group-live-location-beacons-and-group-chat-media-2026-12-02) · [GLOSSARY.md](../../GLOSSARY.md)
- **Trạng thái (2026-12-02):** `implemented` trên nhánh `feat/in-trip-safety-and-live-group` — đã hoàn thành đủ 10/10 ticket (Phase 1 + Phase 2 + nghiệm thu E2E thực tế trên Neon Dev DB, Cloudinary & Google Places).

## Bản đồ 10 lát cắt dọc (Phase 1 & Phase 2)

| # | Phase | Trạng thái | Ticket | Bị chặn bởi | User Stories |
| --- | --- | --- | --- | --- | --- |
| 01 | Phase 1 | `done` | [Trung tâm Thông báo: Schema, Service, API & Sự kiện sẵn có](issues/01-notification-center-backend.md) | — | US 1–11 |
| 02 | Phase 1 | `done` | [Chuông Thông báo trên Header & Dropdown (Desktop + Mobile)](issues/02-notification-center-header-ui.md) | 01 | US 1–5, 11 |
| 03 | Phase 1 | `done` | [Cảnh báo Tuyến đường (8 loại): Schema, Tự vận hành & Đối chiếu chuyến](issues/03-road-safety-alerts-backend.md) | 01 | US 12–13, 16–25 |
| 04 | Phase 1 | `done` | [Trang `/safety-alerts`, Sheet báo đường & Banner trên `/trips/[id]` + `/in-trip`](issues/04-road-safety-alerts-ui.md) | 02, 03 | US 14–15, 17–21, 23–25 |
| 05 | Phase 2 | `done` | [Chia sẻ vị trí nhóm (3 mức), Tụt đoàn & Tự dọn vòng đời](issues/05-group-live-location-backend.md) | 01 | US 26–31, 33, 40 |
| 06 | Phase 2 | `done` | [Điểm hẹn tập kết & Tín hiệu SOS trong nhóm](issues/06-group-beacons-rally-sos-backend.md) | 01, 05 | US 34–40 |
| 07 | Phase 2 | `done` | [Tab `Vị trí & An toàn`, Banner SOS toàn trang & Dải nhóm trên `/in-trip`](issues/07-group-live-map-and-sos-ui.md) | 04, 05, 06 | US 26–32, 34–39 |
| 08 | Phase 2 | `done` | [Cloudinary Media Provider (Ảnh + Voice) & API Chat nhóm mở cả sau `COMPLETED`](issues/08-group-chat-media-backend.md) | — | US 41–45 |
| 09 | Phase 2 | `done` | [UI Chat nhóm nâng cấp: Lưới ảnh, Lightbox, Ghi âm Voice & Thẻ hệ thống](issues/09-group-chat-media-ui.md) | 06, 08 | US 41–45 |
| 10 | Kiểm thử | `done` | [Nghiệm thu đầu-cuối 2 Tab (Desktop + Mobile `360px+`, Light/Dark) & Bàn giao](issues/10-e2e-acceptance-and-demo-verification.md) | 04, 07, 09 | US 1–45 |

- **Bắt đầu được ngay (song song):** `01` và `08`.
- **Đường dài nhất (critical path):** `01 → 03 → 04 → 07 → 10` (và nhánh `01 → 05 → 06 → 07 → 10`).
- **Mốc hoàn thành Phase 1:** sau Ticket `04` (đã có trọn bộ Chuông Thông báo + Cảnh báo đường đèo tự vận hành 8 loại).
- **Mốc hoàn thành Phase 2:** sau Ticket `10` (đủ trọn bộ Vị trí nhóm + Điểm hẹn + SOS + Ảnh/Voice Chat + kiểm thử 2 tab).

## 4 Testing Seams dùng chung
1. **Service / Route Handler boundary (`database`, `auth`, `now`)** theo chuẩn `CompanionDependencies`.
2. **Cloudinary Media Provider seam** (mở rộng 1 seam duy nhất cho cả `image` và `video`/audio).
3. **Existing Weather & Nearby Places seams** (`trip-weather`, `searchNearbyServicesFromPlaces`).
4. **Browser API boundary** (`navigator.geolocation`, `MediaRecorder`) cho kiểm thử UI/2-tab.
