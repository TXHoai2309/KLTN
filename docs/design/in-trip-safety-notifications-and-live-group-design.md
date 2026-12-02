# Thiết kế Hệ thống & Giao diện: Trung tâm Thông báo, Cảnh báo Tuyến đường, Vị trí Nhóm, Điểm hẹn/SOS & Media Chat (ADR-67)

- **Trạng thái:** Bản thiết kế chờ chủ dự án duyệt trước khi triển khai (`design-review`)
- **Tài liệu gốc:** [Spec đầy đủ](../specs/in-trip-safety-notifications-and-live-group-spec.md) · [ADR-67](../decisions.md#adr-67--in-trip-safety-alerts-notification-center-opt-in-group-live-location-beacons-and-group-chat-media-2026-12-02) · [GLOSSARY.md](../../GLOSSARY.md)
- **Hệ giao diện áp dụng:** [traveler-ui-system.md](traveler-ui-system.md) (token `--tv-*`, phẳng, một nút chính mỗi màn hình, `Be Vietnam Pro` + `Lora`, sáng/tối đạt tương phản AA, không tràn ngang từ `360 px`)

---

## 1. Kiến trúc tổng thể & Bản đồ kết nối

Toàn bộ cụm tính năng vận hành **100% bằng logic hệ thống tất định** (không gọi AI để tạo/duyệt cảnh báo hay xử lý GPS), và nối mượt vào các module sẵn có (`trip-read`, `trip-companions`, `trip-weather`, `tripsage-places`, `cloudinary-provider`, `Saved-trip assistant`).

```mermaid
flowchart LR
  subgraph UI["Màn hình Người dùng"]
    H["Header · Chuông Thông báo"]
    SA["/safety-alerts · Bản đồ & 8 loại"]
    TD["/trips/[id] & /in-trip"]
    CG["/trip-companions/[id]/group"]
  end

  subgraph MOD["Module Nghiệp vụ (Server)"]
    N["notifications"]
    S["safety-alerts"]
    GL["trip-companions · live-location"]
    GB["trip-companions · beacons"]
    GM["trip-companions · chat-media"]
  end

  subgraph EXT["Seam & Dịch vụ sẵn có"]
    DB[("Neon PostgreSQL")]
    CL["Cloudinary (image + video/audio)"]
    GP["Nearby Places (sửa xe / y tế)"]
    WX["Open-Meteo (thời tiết ngày đi)"]
    AI["Saved-trip assistant (chỉ khi user bấm)"]
  end

  H --> N
  SA --> S
  TD --> S
  TD --> AI
  CG --> GL
  CG --> GB
  CG --> GM
  CG --> S

  S -->|"Khớp bán kính 5 km / destinationId"| N
  S --> GP
  S --> CL
  GL -->|"Tụt đoàn > 5 km"| N
  GB -->|"Điểm hẹn / SOS"| N
  GB --> GP
  GB --> CL
  GM --> CL
  N --> WX

  N --> DB
  S --> DB
  GL --> DB
  GB --> DB
  GM --> DB
```

---

## 2. Thiết kế Cơ sở dữ liệu (Prisma Schema)

Tất cả thay đổi đều là **migration cộng thêm (additive)**, không phá bảng hay dữ liệu chuyến đi hiện có.

```mermaid
erDiagram
  User ||--o{ UserNotification : receives
  User ||--o{ RoadSafetyAlert : reports
  User ||--o{ RoadSafetyAlertVote : votes
  RoadSafetyAlert ||--o{ RoadSafetyAlertVote : has
  Destination ||--o{ RoadSafetyAlert : optional_link

  TripCompanionPublication ||--o{ TripCompanionMemberLocation : latest_only
  User ||--o{ TripCompanionMemberLocation : shares
  TripCompanionPublication ||--o{ TripCompanionBeacon : has
  User ||--o{ TripCompanionBeacon : creates

  TripCompanionMessage ||--o{ TripCompanionMessageAttachment : attaches
```

### Chi tiết các bảng mới / mở rộng

| Bảng | Khóa & Chỉ mục chính | Các cột chính | Quy tắc dữ liệu & dọn dẹp |
| --- | --- | --- | --- |
| `user_notification` | PK `id`; Index `(userId, readAt, createdAt)`, `(userId, createdAt)`; Unique `(userId, dedupeKey)` (khi `dedupeKey != null`) | `userId`, `type`, `priority (NORMAL\|HIGH)`, `title`, `body`, `href`, `dedupeKey?`, `metadata?`, `readAt?`, `createdAt` | Chỉ đọc thông báo trong `30 ngày` gần nhất. Xóa cascade theo `User`. |
| `road_safety_alert` | PK `id`; Index `(status, category, createdAt)`, `(destinationId, status)`, `(authorId, createdAt)` | `authorId`, `category` (8 loại), `customTitle?` (bắt buộc khi `OTHER`), `severity (ADVISORY\|HIGH)`, `status (ACTIVE\|RESOLVED\|HIDDEN_BY_ADMIN)`, `description`, `latitude`, `longitude`, `destinationId?`, `radiusKm` (default `5`), `imageUrl?`, `confirmCount`, `resolveVoteCount`, `lastConfirmedAt`, `resolvedAt?`, `resolvedByUserId?`, `hiddenReason?`, `createdAt`, `updatedAt` | **Không TTL tự hết hạn.** **Không gộp GPS** — mỗi báo cáo giữ nguyên tọa độ gốc. Rate-limit đếm theo `(authorId, createdAt >= now - 1h)` tối đa `3`. |
| `road_safety_alert_vote` | Composite PK `(alertId, userId, kind)` | `alertId`, `userId`, `kind (STILL_ACTIVE\|RESOLVED)`, `createdAt` | Mỗi tài khoản chỉ bỏ phiếu 1 lần cho mỗi `kind`. Đủ `2` phiếu `RESOLVED` từ người khác nhau (hoặc `1` từ `authorId`) sẽ chuyển alert sang `RESOLVED` trong 1 transaction. |
| `trip_companion_member_location` | **Composite PK `(publicationId, userId)`**; Index `(publicationId, expiresAt)` | `publicationId`, `userId`, `latitude`, `longitude`, `accuracyMeters?`, `source (GPS\|MANUAL)`, `shareMode (ONE_HOUR\|END_OF_DAY\|TRIP_END)`, `expiresAt`, `updatedAt` | **Tối đa 1 dòng/thành viên (upsert ghi đè), tuyệt đối không lưu lịch sử GPS.** Xóa hàng ngay khi: tắt chia sẻ, hết hạn, rời/bị xóa khỏi nhóm, chuyến `COMPLETED` hoặc `canceledAt != null`. |
| `trip_companion_beacon` | PK `id`; Index `(publicationId, kind, status)`, `(publicationId, createdByUserId, kind, status)` | `publicationId`, `createdByUserId`, `kind (RALLY_POINT\|SOS)`, `status (ACTIVE\|RESOLVED)`, `sosCategory?`, `title`, `note?`, `latitude`, `longitude`, `meetAt?`, `imageUrl?`, `resolvedAt?`, `resolvedByUserId?`, `createdAt`, `updatedAt` | `RALLY_POINT`: tạo mới tự đóng `ACTIVE` cũ trong cùng transaction (tối đa 1 `ACTIVE`/nhóm). `SOS`: tối đa 1 `ACTIVE`/thành viên. Tự đóng khi rời/bị xóa nhóm hoặc chuyến `COMPLETED`/`canceledAt`. |
| `trip_companion_message_attachment` | PK `id`; Index `(messageId, sortOrder)` | `messageId` (FK cascade), `kind (IMAGE\|VOICE)`, `url`, `mimeType`, `byteSize`, `width?`, `height?`, `durationSeconds?`, `sortOrder` | `TripCompanionMessage.text` cho phép rỗng `""` nếu có ít nhất 1 attachment. Tối đa `4` `IMAGE` hoặc `1` `VOICE` mỗi tin nhắn (không trộn ảnh và voice trong cùng 1 bong bóng để UI sạch). |

---

## 3. Thiết kế API Endpoints

Mọi Route Handler mỏng, trả envelope chuẩn (`{ success, data }` / `{ success, error }`), và các lệnh ghi nghiệp vụ quan trọng dùng `executeIdempotentWrite` (`SUCCESS` / `FAILED` / `UNKNOWN`).

### Phase 1 — Thông báo & Cảnh báo tuyến đường

| Method & Path | Quyền | Idempotency | Mục đích |
| --- | --- | --- | --- |
| `GET /api/notifications` | Đã đăng nhập | — | Lấy danh sách thông báo trong 30 ngày (`cursor`, `limit=20`) + `unreadCount`; đồng thời sinh lười thông báo nhắc khởi hành `24h` (dedupe). |
| `POST /api/notifications/[id]/read` | Chủ sở hữu | — | Đánh dấu 1 thông báo đã đọc. |
| `POST /api/notifications/read-all` | Đã đăng nhập | — | Đánh dấu tất cả thông báo chưa đọc của tài khoản là đã đọc. |
| `GET /api/safety-alerts` | Công khai (Guest+) | — | Lấy danh sách cảnh báo `ACTIVE` (kèm bộ đếm theo 8 loại để lọc/nhóm), hỗ trợ lọc `category`, `status=ACTIVE\|RESOLVED`. Không trả email người báo. |
| `POST /api/safety-alerts` | Đã đăng nhập (mọi role) | Có | Tạo cảnh báo mới (rate-limit `3/giờ`), giữ nguyên tọa độ GPS, tự đối chiếu chuyến `UPCOMING (7 ngày)` / `ONGOING` trong bán kính `5 km` hoặc trùng `destinationId` để bắn thông báo; nếu kèm `publicationId` của nhóm đang tham gia thì chèn thêm thẻ `SYSTEM` vào chat nhóm. |
| `POST /api/safety-alerts/images` | Đã đăng nhập | — | Tải 1 ảnh hiện trường (`JPG/PNG/WebP ≤ 4 MB`) lên Cloudinary `KLTN/safety-alerts/...`. |
| `POST /api/safety-alerts/[id]/vote` | Đã đăng nhập | Có | Bỏ phiếu `STILL_ACTIVE` (tăng `confirmCount`, cập nhật `lastConfirmedAt`) hoặc `RESOLVED` (tác giả đóng ngay; cộng đồng đủ `2` người đóng ngay). |
| `POST /api/safety-alerts/[id]/hide` | Chỉ `ADMIN` | Có | Gỡ ngoại lệ hậu kiểm khi phát hiện spam/phá hoại (`status = HIDDEN_BY_ADMIN`, bắt buộc lý do). |
| `GET /api/safety-alerts/[id]/nearby-rescue` | Đã đăng nhập | — | Tìm tiệm sửa xe / trạm y tế / cây xăng gần tọa độ cảnh báo qua seam `searchNearbyServicesFromPlaces`. |
| `GET /api/trips/[id]/safety-alerts` | Chủ chuyến / Thành viên nhóm | — | Trả các cảnh báo `ACTIVE` đang khớp với các điểm dừng trong chuyến đi (`destinationId` hoặc `≤ 5 km`). |

### Phase 2 — Vị trí nhóm, Điểm hẹn/SOS & Media Chat

| Method & Path | Quyền | Idempotency | Mục đích |
| --- | --- | --- | --- |
| `GET /api/trip-companions/[id]/live-state` | Host / Member `ACTIVE` | — | Lấy ảnh chụp hiện tại: danh sách thành viên đang chia sẻ vị trí (lọc bản ghi chưa hết hạn + nhãn độ mới), trạng thái tụt đoàn (`> 5 km`), `activeRallyPoint`, danh sách `activeSos`, và `canShareLive` (khóa khi `COMPLETED` hoặc `canceledAt != null`). |
| `PUT /api/trip-companions/[id]/location` | Host / Member `ACTIVE` (`UPCOMING`/`ONGOING`) | — | Upsert vị trí mới nhất (`latitude`, `longitude`, `source`, `shareMode: ONE_HOUR\|END_OF_DAY\|TRIP_END`), trả lại trạng thái chia sẻ + kích hoạt kiểm tra tụt đoàn (bắn thông báo có cooldown `15 phút`). |
| `DELETE /api/trip-companions/[id]/location` | Host / Member `ACTIVE` | — | Dừng chia sẻ và xóa ngay bản ghi tọa độ của tài khoản hiện tại. |
| `POST /api/trip-companions/[id]/beacons` | Host / Member `ACTIVE` (`UPCOMING`/`ONGOING`) | Có | Tạo `RALLY_POINT` (tự đóng điểm hẹn cũ) hoặc `SOS` (tối đa 1 `ACTIVE`/người); ghi tin `SYSTEM` vào chat nhóm + bắn thông báo. |
| `POST /api/trip-companions/[id]/beacons/[beaconId]/resolve` | Người tạo hoặc Host | Có | Đóng `RALLY_POINT` hoặc xác nhận *"Đã an toàn"* cho `SOS` + ghi tin `SYSTEM` vào chat nhóm. |
| `GET /api/trip-companions/[id]/beacons/[beaconId]/nearby-rescue` | Host / Member `ACTIVE` | — | Tìm tiệm sửa xe / trạm y tế gần tọa độ `SOS`. |
| `POST /api/trip-companions/[id]/media` | Host / Member `ACTIVE` (`canceledAt == null`, **mở cả khi `COMPLETED`**) | — | Tải lên 1 ảnh (`≤ 4 MB`) hoặc 1 tệp voice (`≤ 120s`, `≤ 4 MB`) lên Cloudinary (`KLTN/companion-chat/...` hoặc `KLTN/companion-sos/...`), trả metadata đã xác thực để đính kèm tin nhắn. |
| `POST /api/trip-companions/[id]/messages` *(mở rộng)* | Host / Member `ACTIVE` (`canceledAt == null`, **mở cả khi `COMPLETED`**) | Có | Nhận `text` (tùy chọn khi có `attachments`) + `attachments[]` (tối đa `4` ảnh hoặc `1` voice từ URL Cloudinary hợp lệ thuộc nhóm). |

---

## 4. Thiết kế Giao diện & Trải nghiệm (UI/UX)

Tất cả màn hình dùng token `--tv-*`, nền trang `--tv-ground`, thẻ phẳng `--tv-surface` bo `12px`, không viền đậm, không bóng thừa (`--tv-shadow-float` chỉ cho dropdown, modal, sheet và ô nhập chat).

### Ảnh thiết kế giao diện (UI Mockups)

1. **Trang `/safety-alerts` & Dropdown Chuông Thông báo (Desktop):** ![Safety alerts and notifications](mockups/01-safety-alerts-and-notifications.png)
2. **Tab `Vị trí & An toàn` trong Nhóm đồng hành (Desktop):** ![Companion live location and SOS](mockups/02-companion-live-location-and-sos.png)
3. **Tab `Trò chuyện` nâng cấp Ảnh & Tin nhắn thoại (Desktop + Mobile):** ![Companion chat images and voice](mockups/03-companion-chat-images-and-voice.png)
4. **Mobile `375px` — `/trips/[id]/in-trip` & Sheet *"Báo tình trạng đường"*:** ![Mobile in-trip and report sheet](mockups/04-mobile-in-trip-and-report-sheet.png)

### 4.1 Header & Dropdown Trung tâm Thông báo

**Vị trí trên Header:**
- **Desktop:** `[Logo]  [Trang chủ · Khám phá · Cảnh báo · Trợ lý AI · Chuyến đi · Đồng hành]  [🔔 3] [Chế độ sáng/tối] [UserMenu]`
- **Mobile (`360px`):** `[Logo gọn] ... [🔔 3] [Chế độ sáng/tối] [☰]` — icon chuông `34×34px` đặt ngay cạnh nút đổi theme, đảm bảo tổng chiều rộng `< 360px`, **0 tràn ngang**.
- Chỉ hiện nút chuông khi đã đăng nhập (`Guest` không thấy chuông).

**Wireframe Dropdown Thông báo (`width: 360px` desktop; `calc(100vw - 24px)` căn giữa trên mobile):**
```text
┌─────────────────────────────────────────────┐
│ Thông báo (3 chưa đọc)   Đánh dấu tất cả    │
├─────────────────────────────────────────────┤
│ ● [SOS] Minh cần hỗ trợ: Thủng lốp          │  <- viền trái 3px --tv-danger, nền --tv-warn-bg nhẹ
│   Cung Đồng Văn 3N2Đ · 2 phút trước         │
├─────────────────────────────────────────────┤
│ ● Cảnh báo mới gần tuyến đi của bạn         │  <- chấm 6px --tv-accent (chưa đọc)
│   Sạt lở đất đá gần Đèo Mã Pì Lèng · 15p   │
├─────────────────────────────────────────────┤
│ ● Chuyến Hà Nội → Hà Giang khởi hành mai    │
│   Dự báo Quản Bạ: 16–22°C, ít mưa · 2 giờ   │
├─────────────────────────────────────────────┤
│   Chủ chuyến vừa cập nhật giờ Ngày 2        │  <- đã đọc: không chấm, chữ --tv-ink-2
│   Cung Đồng Văn 3N2Đ · Hôm qua              │
├─────────────────────────────────────────────┤
│              Xem thêm thông báo             │
└─────────────────────────────────────────────┘
```
* **Trạng thái trống:** *"Chưa có thông báo mới. Mọi thay đổi về chuyến đi, nhóm đồng hành và cảnh báo đường đèo sẽ hiện tại đây."*

---

### 4.2 Trang `/safety-alerts` (Cảnh báo tuyến đường)

**Nguyên tắc bố cục:** Câu hỏi chính của trang là *"Đường đèo Hà Giang hiện có chỗ nào nguy hiểm không?"* → **Bản đồ + danh sách theo 8 loại** phải chiếm trung tâm.

**Desktop (`≥ 1024px` — chia 2 cột `42%` danh sách / `58%` bản đồ dính):**
```text
┌─────────────────────────────────────────────────────────────────────────┐
│ Cảnh báo đường đèo Hà Giang                      [ + Báo tình trạng ]  │ <- nút chính duy nhất
│ Dữ liệu cộng đồng theo tọa độ thực · Chỉ mang tính lưu ý khi di chuyển │
│                                                                         │
│ [Tất cả (7)] [Sạt lở (2)] [Tai nạn (1)] [Sương mù (2)] [Sửa đường (1)] │ <- hàng chip nhóm theo 8 loại
│ [Mưa/trơn (1)] [Đóng cửa (0)] [Ùn tắc (0)] [Khác (0)]                  │
├─────────────────────────────┬───────────────────────────────────────────┤
│ ┌─────────────────────────┐ │                                           │
│ │ [Nguy hiểm] Sạt lở đất  │ │         BẢN ĐỒ HÀ GIANG                   │
│ │ Gần Đèo Mã Pì Lèng      │ │     ● (Sạt lở - đỏ)                       │
│ │ Đất đá sạt 1 phần làn...│ │            ▲ (Sương mù - cam)             │
│ │ [Ảnh nhỏ 64x64 nếu có]  │ │        ● (Tai nạn - đỏ)                   │
│ │ Báo 10:15 · 3 xác nhận  │ │                                           │
│ │                         │ │  (Bấm ghim → cuộn & highlight thẻ trái;   │
│ │ [Vẫn còn (3)]           │ │   bấm thẻ trái → pan bản đồ tới đúng GPS) │
│ │ [✓ Đã giải quyết (1/2)] │ │                                           │
│ │ [Tìm cứu hộ gần đây ↗]  │ │                                           │
│ └─────────────────────────┘ │                                           │
└─────────────────────────────┴───────────────────────────────────────────┘
```
* **Mobile (`360px–767px`):**
  * Chip 8 loại cuộn ngang 1 dòng.
  * Thanh chuyển gọn `[Danh sách (7)] | [Bản đồ]` ngay dưới hàng chip.
  * Nút chính `"+ Báo tình trạng đường"` cỡ `lg` dính gọn ở chân màn hình (hoặc ngay đầu trang).
* **Sheet / Modal *"Báo tình trạng đường"* (dùng chung cho `/safety-alerts`, `/trips/[id]/in-trip` và `/trip-companions/[id]/group`):**
  1. Chọn 1 trong **8 loại** (grid 2 cột gọn; chọn *Khác* sẽ mở ô nhập *Tiêu đề ngắn*).
  2. Mức độ: `[Lưu ý]` | `[Nguy hiểm]`.
  3. Vị trí: tự điền GPS hiện tại nếu đã có, hoặc 2 nút `[Lấy vị trí hiện tại]` · `[Chọn trên bản đồ]` + tùy chọn gắn với 1 điểm đến trong danh mục.
  4. Mô tả ngắn (tối đa 500 ký tự, gợi ý nhanh kiểu *"Sạt nửa làn đường, xe máy vẫn lách qua được"*).
  5. Đính kèm 1 ảnh hiện trường *(không bắt buộc)*.
  6. Nút chính: **"Gửi cảnh báo"**.
* **Trên mỗi thẻ cảnh báo:**
  * Hiện rõ **Tác giả** *(tên hiển thị)* + *"Báo lúc HH:MM DD/MM"* + *"Xác nhận gần nhất..."*.
  * Nút **[Vẫn còn (N)]** (toggle 1 lần/user).
  * Nút **[✓ Đã giải quyết]**: nếu là tác giả → hiện *"Tích để đóng ngay"*; nếu là người khác → hiện tiến độ *(ví dụ `1/2 xác nhận đóng`)*.
  * Nút chữ **[Tìm sửa xe / y tế gần đây]**: mở panel gọn liệt kê tối đa 5 cơ sở gần tọa độ cảnh báo kèm khoảng cách (`km`) và link Google Maps (ghi rõ *"Từ Google Maps"*).
  * Nếu là `ADMIN`: trong menu `"⋯"` góc thẻ có thêm nút nguy hiểm **"Ẩn vi phạm"** (hỏi lý do ngắn).

---

### 4.3 Tích hợp trên `/trips/[id]` & `/trips/[id]/in-trip`

* **Banner Cảnh báo an toàn khớp tuyến** (chỉ hiện khi có ≥ 1 cảnh báo `ACTIVE` trùng điểm đến hoặc trong bán kính `5 km` của chuyến `UPCOMING ≤ 7 ngày` / `ONGOING`):
  ```text
  ┌─────────────────────────────────────────────────────────────────────┐
  │ ⚠ Có 2 cảnh báo đường đèo gần lịch trình của bạn                   │
  │ • Sạt lở đất đá cách Đèo Mã Pì Lèng 1,4 km (Báo 10:15 · 3 xác nhận)│
  │ • Sương mù dày gần Cổng trời Quản Bạ (Báo 08:30)                   │
  │ [Xem trên bản đồ cảnh báo]   [Nhờ Trợ lý AI điều chỉnh lịch →]     │
  └─────────────────────────────────────────────────────────────────────┘
  ```
* **Trên `/trips/[id]/in-trip`:**
  * Thêm nút phụ gọn **"Báo tình trạng đường"** trên thanh thao tác đầu workspace.
  * Nếu chuyến có nhóm đồng hành (`companionPublication != null`), hiện 1 dải tóm tắt gọn 1 dòng:
    * Bình thường: `Nhóm đồng hành · 3/4 người đang chia sẻ vị trí   [Mở bản đồ đoàn →]`
    * Khi có SOS: nền đỏ nhẹ `--tv-danger-bg` — `SOS: Minh đang cần hỗ trợ (Thủng lốp)   [Xem vị trí ngay →]`

---

### 4.4 Tab *"Vị trí & An toàn"* trong `/trip-companions/[id]/group?tab=live`

Thanh tab của trang nhóm nâng từ 3 lên **4 tab**:
`[Lịch trình]  [Trò chuyện (2)]  [Vị trí & An toàn]  [Thành viên (4)]`

**Banner SOS toàn cục của nhóm** (hiển thị **trên đầu mọi tab** của `/trip-companions/[id]/group` bất cứ khi nào có ≥ 1 `SOS` đang `ACTIVE`):
```text
┌─────────────────────────────────────────────────────────────────────────┐
│ 🚨 CẦN HỖ TRỢ · Minh báo: Thủng lốp (cách đây 3 phút)                  │
│ "Xe bị đinh đoạn qua dốc 2 km, đang đứng sát lề phải"                  │
│ [Xem trên bản đồ]  [Chỉ đường Google Maps ↗]  [Tìm sửa xe gần đây]     │
│                                                  [✓ Đã an toàn]*        │ <- chỉ hiện cho Minh hoặc Host
└─────────────────────────────────────────────────────────────────────────┘
```

**Bố cục bên trong Tab *"Vị trí & An toàn"* (Desktop 2 cột: Cột trái `380px` điều khiển & danh sách / Cột phải Bản đồ đoàn; Mobile xếp dọc Bản đồ trên, Điều khiển dưới):**
```text
┌─────────────────────────────────┬───────────────────────────────────────┐
│ 1. CHIA SẺ VỊ TRÍ CỦA BẠN       │                                       │
│ Trạng thái: ● Đang chia sẻ      │        BẢN ĐỒ ĐOÀN HÀ GIANG           │
│ Tự tắt lúc: 23:59 hôm nay       │                                       │
│ [1 giờ] [Hết hôm nay ✓] [Hết chuyến]   [Avatar A] ---- 6,2 km ---- [B]  │
│ [Cập nhật tay]  [Dừng chia sẻ]  │                📍 Điểm hẹn 15:00      │
│ ⓘ Chỉ lưu 1 vị trí mới nhất,    │                🚨 SOS Minh            │
│   không lưu lịch sử di chuyển.  │                                       │
│                                 │  ⚠ Cảnh báo tụt đoàn (6,2 km):       │
│ 2. THAO TÁC NHANH TRONG ĐOÀN    │    An và Minh đang cách nhau 6,2 km  │
│ [📍 Ghim điểm hẹn] [🚨 Cần hỗ trợ]                                      │
│ [⚠ Báo tình trạng đường]        │                                       │
│                                 │                                       │
│ 3. ĐIỂM HẸN ĐANG MỞ (nếu có)    │                                       │
│ 📍 Nghỉ uống nước · 15:00       │                                       │
│    Cách bạn 2,4 km · [Chỉ đường]│                                       │
│    [Đóng điểm hẹn]              │                                       │
│                                 │                                       │
│ 4. THÀNH VIÊN (3/4 đang bật)    │                                       │
│ • An (Chủ chuyến)  ● Vừa xong   │                                       │
│ • Lan              ● 2p trước   │                                       │
│ • Minh             ● 14p trước  │                                       │
│ • Hùng             ○ Chưa bật   │                                       │
└─────────────────────────────────┴───────────────────────────────────────┘
```
* **Khi chuyến đã `COMPLETED`:** Khối 1–3 thay bằng 1 thẻ thông báo nhẹ: *"Chuyến đi đã hoàn thành nên chia sẻ vị trí, điểm hẹn và SOS đã đóng tự động. Nhóm vẫn có thể trò chuyện, gửi ảnh và tin nhắn thoại ở tab Trò chuyện."*

---

### 4.5 Nâng cấp Tab *"Trò chuyện"* (`/trip-companions/[id]/group?tab=chat`)

**Ô nhập chat mới (giữ nguyên độ cao gọn `44px`, tự giãn khi có chữ/preview):**
```text
┌─────────────────────────────────────────────────────────────────────────┐
│ [Xem trước ảnh: [img1 ×] [img2 ×]  (2/4 ảnh)]  ← chỉ hiện khi đã chọn  │
│ (hoặc) [● 0:18  ||||||..   [Dừng] [Hủy]]       ← khi đang ghi âm voice │
│ (hoặc) [▶ 0:18  ━━━━━━━━   [Xóa]  [Gửi voice]] ← nghe thử trước khi gửi│
├─────────────────────────────────────────────────────────────────────────┤
│ [🖼]  [🎤]   Nhập tin nhắn cho nhóm...                           [ ➤ ] │
└─────────────────────────────────────────────────────────────────────────┘
```
* **Bong bóng tin nhắn Ảnh:**
  * `1 ảnh`: rộng tối đa `280px`, bo `10px`, giữ đúng tỉ lệ.
  * `2–4 ảnh`: lưới `2 cột` gọn (`gap: 4px`), tối đa `280px` tổng.
  * Bấm bất kỳ ảnh nào → mở **Lightbox** (chuyển ảnh trái/phải, nút đóng `Esc`, hiển thị tên người gửi & giờ).
* **Bong bóng tin nhắn Voice:**
  * Thanh gọn rộng `220–260px`, cao `44px`: nút `[▶ / ⏸]` tròn `32px`, thanh tiến độ, thời lượng `0:24` dùng `tabular-nums`.
  * Dùng thẻ `<audio>` chuẩn với URL Cloudinary `resource_type: "video"` (tự phát được trên Chrome, Edge, Android và Safari iOS).
* **Thẻ tin nhắn hệ thống (`SYSTEM`) mới trong luồng chat:**
  * `SOS_RAISED`: thẻ nền đỏ nhạt `--tv-danger-bg`, viền trái `3px --tv-danger`, nút *"Xem trên bản đồ"* & *"Chỉ đường Google Maps ↗"*.
  * `SOS_RESOLVED`: dòng xám gọn *"✓ Minh đã xác nhận an toàn"*.
  * `RALLY_POINT_CREATED`: thẻ nền `--tv-surface`, viền `1px --tv-line`, ghi giờ hẹn + nút *"Xem điểm hẹn"*.
  * `ROAD_ALERT_REPORTED`: thẻ nền `--tv-warn-bg`, ghi loại sự cố + nút *"Xem cảnh báo"*.
* **Ghi chú khi `COMPLETED`:** Hiện 1 dòng phụ nhẹ phía trên ô nhập: *"Chuyến đi đã hoàn thành — nhóm vẫn có thể tiếp tục nhắn tin, gửi ảnh kỷ niệm và tin nhắn thoại."*

---

## 5. Quy tắc màu sắc & Tránh rối mắt (tuân thủ `traveler-ui-system.md`)

| Ngữ cảnh | Token màu | Ghi chú |
| --- | --- | --- |
| Nút chính duy nhất của màn hình (*Báo tình trạng*, *Gửi tin*, *Bật chia sẻ*) | `--tv-accent` / `--tv-on-accent` | Tối đa 1 nút chính trên mỗi màn hình/modal |
| `SOS` đang hoạt động, Cảnh báo mức `HIGH` (*Sạt lở*, *Tai nạn*) | `--tv-danger` / nền nhẹ `rgb(180 35 24 / .08)` (dark: `.18`) | Chỉ dùng cho tình huống khẩn cấp / lỗi thật |
| Cảnh báo mức `ADVISORY`, Cảnh báo tụt đoàn `> 5 km`, chấm vị trí `5–30 phút` | `--tv-warn-ink` / `--tv-warn-bg` | Không dùng màu đỏ chói |
| Chấm vị trí `< 5 phút` (đang hoạt động), xác nhận *"Đã an toàn"* / *"Đã giải quyết"* | `--tv-accent` | Rõ ràng, nhất quán |
| Chấm vị trí `> 30 phút` (dữ liệu cũ) | `--tv-ink-3` | Hiển thị trung thực giờ cập nhật gần nhất |

---

## 6. Xử lý các tình huống biên (Edge Cases Matrix)

| Tình huống | Cách hệ thống xử lý |
| --- | --- |
| **Người dùng từ chối quyền GPS / máy bàn không có GPS** | Không lỗi trắng; hiện ngay nút **"Chọn vị trí trên bản đồ"** (dùng lại `ManualLocationPicker` đã có) cho cả Chia sẻ nhóm, Điểm hẹn, SOS và Báo tình trạng đường. |
| **Người dùng tắt màn hình điện thoại khi đang chia sẻ GPS** | Phiên chia sẻ vẫn giữ nguyên (`expiresAt` không đổi); khi quá `5 phút` không có tín hiệu mới chuyển chấm vàng, quá `30 phút` chuyển chấm xám *"Vị trí gần nhất lúc HH:MM"* và **loại khỏi phép tính tụt đoàn (`< 15 phút`)** để không báo động giả. Mở lại tab sẽ tự gửi lại tọa độ mới. |
| **Ảnh điện thoại chụp > 4 MB** | Trình duyệt tự nén nhẹ ảnh JPEG/WebP (`maxWidth: 1600px`, chất lượng `0.82`) trước khi gửi lên API; nếu sau nén vẫn `> 4 MB`, báo lỗi rõ tiếng Việt trước khi gọi server. |
| **Trình duyệt không hỗ trợ `MediaRecorder` hoặc bị từ chối quyền Micro** | Ẩn/vô hiệu hóa nút ghi âm kèm lý do ngắn (*"Cấp quyền micro để gửi tin nhắn thoại"*); gửi chữ và ảnh vẫn hoạt động bình thường. |
| **Khác biệt định dạng Voice giữa Chrome (`audio/webm`) và Safari iOS (`audio/mp4`)** | Client chọn MIME theo thứ tự ưu tiên `MediaRecorder.isTypeSupported(...)`; backend chấp nhận cả `audio/webm`, `audio/mp4`, `audio/mpeg`, `audio/ogg` và tải lên Cloudinary `resource_type: "video"` với transcode `.mp3`/`.m4a` tương thích chéo mọi thiết bị. |
| **2 thành viên tạo Điểm hẹn cùng lúc** | Transaction khóa bản ghi `TripCompanionPublication` (`FOR UPDATE`), đóng điểm hẹn cũ và tạo điểm hẹn mới tuần tự → đảm bảo luôn chỉ có đúng `1` `RALLY_POINT` `ACTIVE`. |
| **Chuyến đi chuyển sang `COMPLETED` trong lúc đang chia sẻ GPS** | Mọi endpoint đọc/ghi kiểm tra trạng thái hiệu lực theo ngày VN / `manuallyCompletedAt`: tự bỏ qua và dọn sạch `TripCompanionMemberLocation` + đóng `TripCompanionBeacon`, đồng thời giữ nguyên quyền gửi chữ/ảnh/voice ở tab Trò chuyện. |
| **Người dùng mất mạng khi gửi SOS / tạo cảnh báo** | Áp dụng hợp đồng `SUCCESS` / `FAILED` / `UNKNOWN` với cùng `Idempotency-Key` để bấm thử lại không tạo 2 SOS hay 2 cảnh báo trùng nhau. |

---

## 7. Kịch bản Demo 2 Tab cho Buổi Bảo vệ KLTN (~5 phút)

1. **Chuẩn bị:** Mở **Tab A** (tài khoản Host — chuyến đi Hà Giang `UPCOMING` có nhóm đồng hành) và **Tab B** (tài khoản Thành viên đã tham gia nhóm đó). Bật Chrome DevTools `Sensors` (hoặc dùng chọn vị trí tay).
2. **Demo Cảnh báo đường đèo + Thông báo (1,5 phút):**
   * Ở **Tab B**, mở `/safety-alerts` (hoặc bấm *"Báo tình trạng đường"* trong nhóm) → tạo cảnh báo *Sạt lở đất đá* gần Đèo Mã Pì Lèng (+ đính kèm 1 ảnh) → bấm *"Tìm sửa xe / y tế gần đây"* để thấy danh sách cứu hộ.
   * Quay sang **Tab A**: thấy **Chuông thông báo nhảy số đỏ**, mở dropdown bấm vào → chuyển thẳng tới `/trips/[id]` có **Banner cảnh báo đường đèo** nổi đầu trang!
   * Bấm *"Đã giải quyết"* ở Tab B → cảnh báo đóng ngay lập tức.
3. **Demo Bản đồ Đoàn + Tụt đoàn + Điểm hẹn + SOS (2 phút):**
   * **Tab A** vào tab *Vị trí & An toàn* → bật chia sẻ *"Hết hôm nay"* tại *Phố cổ Đồng Văn* (`23.2768, 105.3627`).
   * **Tab B** bật chia sẻ tại *Dốc Thẩm Mã* (`23.1681, 105.2496` — cách > 15 km) → cả 2 tab hiện **2 avatar trên bản đồ + Banner cảnh báo tụt đoàn + Chuông thông báo**.
   * **Tab A** ghim **Điểm hẹn** (*"Tập trung 15:00"*) → **Tab B** thấy ghim và khoảng cách ngay.
   * **Tab B** bấm **SOS (Thủng lốp)** → **Tab A** bật **Banner đỏ toàn trang + Thẻ SOS đỏ trong chat + Chuông ưu tiên cao + Nút chỉ đường Google Maps & Tìm sửa xe** → Tab B bấm *"Đã an toàn"* để đóng.
4. **Demo Ảnh & Voice trong Chat nhóm (1 phút):**
   * **Tab A** chọn gửi 2 ảnh phong cảnh + **Tab B** bấm nút Micro ghi 5 giây voice, nghe thử rồi gửi → phát trực tiếp voice ngay trên Tab A và mở phóng to ảnh trong Lightbox.
