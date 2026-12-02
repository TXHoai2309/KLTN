# Tổng hợp công việc & chỉnh sửa (02/12/2026 – 03/12/2026)

- **Phạm vi:** Toàn bộ tính năng mới, bản sửa lỗi, tinh chỉnh UI/UX, tài liệu kiến trúc và migration cơ sở dữ liệu do **Tô Xuân Hoài** thực hiện từ sáng ngày **02/12/2026** đến rạng sáng **03/12/2026 (~05:00)**.
- **Số lượng đợt lớn:** **6 nhóm công việc chính** tương ứng **6 quyết định kiến trúc (`ADR-67` → `ADR-72`)**, **11 commit** (bao gồm `35519f60` trên `origin/master` / bản đang có trong working tree), và **9 Prisma migration (đều là additive / mở rộng an toàn)**.

---

## 1. Bảng tổng quan nhanh

| STT | Mảng công việc | ADR | Commit chính | Migration DB | Trọng tâm |
| --- | --- | --- | --- | --- | --- |
| 1 | Kiểm soát hạn mức tin nhắn AI theo vai trò (CMS Admin) | `ADR-68` | `59ab21a4`, `2a6fb25c` | `20261202103000` | Cấp hạn mức bền trên PostgreSQL cho 6 API AI + thẻ cấu hình gọn 4 ô trong `/admin/settings` |
| 2 | Zero-API Polite Crawler, Neon Snapshots, Vé bay 60 ngày & `/admin/crawler` | `ADR-69` | `c9762a48`, `771b9405`, `4698b82b` | `20261202131000`, `20261202175000` | Tự thu thập 8 lĩnh vực không phụ thuộc SerpApi/Firecrawl/Places lặp, Cron `06:00 VN`, bảng kiểm duyệt Admin |
| 3 | Tách công tắc nhà cung cấp tính tuyến & Cache chống gọi trùng | `ADR-70` | `a4eea1c1` | *(Không cần)* | Giữ Google Maps hiển thị, tách riêng tính tuyến sang Stadia Maps (cắt chi phí SKU `TWO_WHEELER`) + memoize theo phiên |
| 4 | Trung tâm Thông báo, Cảnh báo đường đèo 8 loại, Vị trí nhóm, Điểm hẹn/SOS & Ảnh/Thoại chat nhóm | `ADR-67` | `59486c4b`, `e8905edb`, `5f9f2b47`, `fccf2855` | `20261202110000`, `20261202163500`, `20261202180000`, `20261202194500` | Đầy đủ Phase 1 + Phase 2 và 2 vòng sửa lỗi/tinh chỉnh UX thực tế trên Dev DB |
| 5 | Làm giàu dữ liệu OpenStreetMap Overpass & Tự động Geocode 4 lớp | `ADR-71` | `079dfb57` | `20261203013500` | Nạp POI mở OSM, định vị 4 lớp kèm cache DB, lưu sẵn `googleMapsUrl`, sửa gán cụm & lỗi hiện `0 km` |
| 6 | Khóa ghim chính chủ Google Places Pro, Lọc rác & Admin ghim đè tay | `ADR-72` | `35519f60` *(cũng đang hiện diện trên working tree)* | `20261203040000` | Khóa `googlePlaceId` trong 5.000 lượt miễn phí/tháng, lọc bài rác/chống link mở rỗng, thêm nút Admin dán link đè |

---

## 2. Chi tiết từng hạng mục đã làm & đã sửa

### 2.1. Kiểm soát hạn mức tin nhắn AI theo vai trò trong CMS Admin (`ADR-68`)

- **Commit:** `59ab21a4` (02/12 11:06) · `2a6fb25c` (02/12 14:02)
- **Tài liệu:** [docs/decisions.md](decisions.md) (`ADR-68`), [docs/specs/cms-ai-message-quota-spec.md](specs/cms-ai-message-quota-spec.md), [GLOSSARY.md](../GLOSSARY.md)

- **Đã xây dựng mới:**
  - **Cơ sở dữ liệu & Module backend (`apps/web/src/modules/ai-quota/`):**
    - Thêm bảng `ai_message_quota_event` (`packages/db/prisma/schema/ai-quota.prisma`, migration `20261202103000_add_ai_message_quota_event`) lưu sự kiện trượt (`RESERVED` / `COMMITTED` / `RELEASED`).
    - Dùng **cửa sổ trượt (sliding window)** nguyên tử dưới `pg_advisory_xact_lock`, chống trừ trùng khi gửi lại cùng `requestKey` (idempotent replay), tự động hoàn lượt (`RELEASED`) khi OpenAI/server gặp `5xx` hoặc timeout, và chặn an toàn `503` (fail-closed) nếu DB lỗi.
    - Xác định danh tính gộp chung trên toàn tài khoản (không bị lách bằng cách mở hội thoại/tab mới): `userId` cho `TRAVELER`/`ADMIN`; cặp `guestId` + `networkId` (băm HMAC-SHA256 từ `x-vercel-forwarded-for`, IPv6 `/64`; fallback `"local-dev"` trên môi trường `LOCAL`).
  - **Tích hợp đủ 6 endpoint AI phía người dùng:** `POST /api/ai/chat`, `POST /api/ai/ask`, `POST /api/ai/planning`, `POST /api/trips/[id]/edits/ai`, `POST /api/trips/[id]/in-trip/replan`, `POST /api/trip-requirements/analyze`. Gắn header `X-AI-Quota-Limit`, `X-AI-Quota-Remaining`, `X-AI-Quota-Reset-At`, `X-AI-Quota-Window-Hours` và `Retry-After` khi trả `429`.
  - **Giao diện người dùng khi gần hết / chạm hạn mức:**
    - Không gây rối khi còn nhiều lượt; chỉ hiện nhắc nhẹ dưới ô nhập khi `remaining <= 2`.
    - Khi bị `429`, hiển thị thông báo tiếng Việt có đúng giờ mở lại `HH:MM` theo múi giờ Việt Nam (`Asia/Ho_Chi_Minh`); với Khách vãng lai bổ sung nút **Đăng nhập để tiếp tục** (`/login?returnTo=%2Fassistant`).
    - Cập nhật `/trips/new` (`natural-language-input.tsx`, `trip-requirement-form.tsx`) hiển thị đúng tiêu đề *"Đã chạm hạn mức trợ lý AI"* thay vì báo lỗi dịch vụ không khả dụng.
- **Đã tinh gọn & sửa lỗi (đợt follow-up `2a6fb25c`):**
  - Rút gọn thẻ **"Giới hạn tin nhắn AI"** (`AI_LIMITS`) trong `/admin/settings` từ 10 ô xuống đúng **4 ô (2×2)** dễ hiểu:
    1. `Bật kiểm soát hạn mức AI` (`enabled`, mặc định `true`)
    2. `Khung thời gian (giờ)` dùng chung (`windowHours`, mặc định `5`, biên `1..168`)
    3. `Khách vãng lai` (`guestMaxMessages`, mặc định `100`, trần mạng tự động tính `2×`)
    4. `Khách đã đăng ký` (`travelerMaxMessages`, mặc định `300`)
  - Quản trị viên (`ADMIN`) luôn miễn giới hạn; bỏ trần tổng 24 giờ toàn hệ thống (`globalDailyMaxMessages`) và chống gửi dồn 60 giây (`burstPerMinute`) ở cả UI lẫn backend, đồng thời giữ tương thích ngược khi đọc bản ghi mã hóa cũ trong DB.
  - Dọn mô tả thẻ thống kê 24 giờ gọn 1 dòng, bỏ dòng *"Triển khai hoặc mặc định"* lặp lại và nút thừa; chuyển màu `.assistant-quota-*` trong `assistant.css` sang token `--tv-*` để đạt kiểm tra `traveler-tokens-audit`.
- **Kiểm chứng:** 26/26 suite (334/334 test) ở đợt đầu và 135/135 test ở đợt tinh gọn đều đạt; `tsc --noEmit` 0 lỗi trong phạm vi `ADR-68`.

---

### 2.2. Hệ thống Zero-API Polite Crawler, Neon Snapshots, Vé bay 60 ngày & `/admin/crawler` (`ADR-69`)

- **Commit:** `c9762a48` (02/12 17:11) · `4698b82b` (02/12 19:00) · `771b9405` (02/12 23:49)
- **Tài liệu:** [docs/decisions.md](decisions.md) (`ADR-69`), [docs/specs/zero-api-crawler-and-admin-spec.md](specs/zero-api-crawler-and-admin-spec.md), [GLOSSARY.md](../GLOSSARY.md)

- **Đã xây dựng mới:**
  - **Kiến trúc Zero-API trên Vercel Fluid Compute + Neon PostgreSQL (không cần VPS ngoài):**
    - Thêm 4 bảng trong `packages/db/prisma/schema/crawler.prisma` (migration `20261202131000_add_zero_api_crawler_tables`): `crawl_job`, `crawled_catalog_snapshot`, `crawler_source_rule`, `crawler_item_exclusion`.
    - Nâng cấp `PoliteFetcher`: tuân thủ `robots.txt` (RFC 9309), hàng đợi tuần tự theo domain với delay `>= 1.2s`, chặn SSRF địa chỉ IP nội bộ (`isPrivateOrReservedIp`), chạy song song theo lĩnh vực (`runParallelByDomain`) trong giới hạn `maxDuration = 300s`.
    - Cơ chế an toàn: **Auto-Publish có Carry-Forward** (một nguồn lỗi vẫn giữ lại bản ghi sạch của nguồn đó từ bản chụp trước), **sàn dữ liệu `>= 60%`** (dưới ngưỡng thì đánh dấu `FAILED` và giữ nguyên snapshot cũ), khóa chống chạy đồng thời (`409 Conflict`, lease 6 phút), tự dọn giữ tối đa `10` snapshot/miền & `100` job, tự fallback về `.generated.json` nếu DB chưa có bản chụp.
  - **Thu thập & đấu nối đủ 8 lĩnh vực dữ liệu vào luồng ứng dụng:**
    1. **`TRANSIT` (Xe khách & tàu hỏa):** 6 tỉnh/thành demo (Hà Nội, Hải Phòng, Thái Bình, Nghệ An, Đà Nẵng, TP. Hồ Chí Minh), có giờ xuất bến chiều đi/về, loại xe, thời lượng chạy; nối trực tiếp giá & thời lượng vào `buildAccessLeg`.
    2. **`LODGING` (Homestay / khách sạn 10 cụm Hà Giang):** phủ đủ 10 cụm cho 34/34 điểm đến `VISIBLE`, có giờ nhận/trả phòng (`checkInOut`), SĐT `tel:`, thay thế mặc định cho SerpApi `searchHotels`.
    3. **`FLIGHTS` (8 đường bay nội địa đến `HAN`):** `SGN`, `DAD`, `VII`, `HUI`, `CXR`, `DLI`, `VCA`, `PQC` → `HAN`; tách bạch giá hãng tham khảo (1 chiều / khứ hồi) với bảng giá sàn theo ngày (*"chưa gồm thuế phí"*), kèm thời lượng bay, tần suất, khung giờ bay sớm/muộn nhất.
    4. **`DINING` (Quán ăn / cà phê / chợ đêm 10 cụm):** có giờ mở cửa (`openingHours`), thay thế mặc định cho Google Places trong gợi ý hành trình (giữ Google Places chỉ làm fallback khi tìm điểm lạ hoặc cấp cứu `115`).
    5. **`ACTIVITIES` (Điểm check-in phụ & chợ phiên):** đối chiếu tự động với bảng `Destination` thực trong DB (`getLiveExploreDestinationNames`) để loại bỏ 56 điểm trùng trang Khám phá, giữ các điểm phụ + lịch họp chợ phiên (Du Già Thứ Sáu, Quyết Tiến Thứ Bảy, Hoàng Su Phì / Xín Mần Chủ Nhật...) và giá vé tham khảo.
    6. **`RENTALS` (Thuê xe máy & ô tô tại Hà Giang):** danh sách cơ sở tại TP Hà Giang & Đồng Văn, ghi rõ tiện ích phòng nghỉ/tắm miễn phí sáng sớm sau xe đêm.
    7. **`FUEL` (Giá xăng dầu Vùng 2):** Petrolimex Zone 2 JSON + dự phòng `webgia.com`.
    8. **`ADMIN_UNITS` (124 xã/phường tỉnh 08):** đóng gói tĩnh tại local (0 request ra ngoài lúc chạy) kèm nút đồng bộ lại khi cần.
  - **Tìm kiếm web không cần Firecrawl:** `createPoliteWebLookup` dùng `PoliteFetcher` cho `fetchPage` và tra cứu nội bộ trên toàn bộ snapshot + tài liệu RAG đã duyệt cho `webSearch`.
  - **Mở rộng vé máy bay 60 ngày + Cache On-Demand 24h (`4698b82b`):**
    - Thêm bảng `flight_month_fare_cache` (migration `20261202175000_add_flight_month_fare_cache`).
    - Cào sẵn lịch giá ngày trong `>= 60 ngày`; khi khách chọn ngày xa hơn 60 ngày, tự động tra theo yêu cầu (có chống gọi trùng singleflight, timeout `4.5s`, cache 24 giờ trên DB + 5 phút RAM), hiển thị `selectedDepartDateFloor` / `selectedReturnDateFloor` trên `FlightsCard`.
  - **Trang quản trị `/admin/crawler` & Cron hằng ngày:**
    - Bảng điều khiển hoàn chỉnh gồm: thẻ tổng quan `4×2` cho 8 lĩnh vực, console log SSE trực tiếp (thu gọn/ẩn/xóa log, giờ Việt Nam), ngăn kéo lịch sử crawl chi tiết từng URL + SHA-256 + diff, bảng kiểm duyệt 8 tab tách cột riêng cho từng miền (riêng `TRANSIT` tách tab Xe khách / Tàu hỏa; riêng `FLIGHTS` có **3 chế độ**: *Bảng giá theo hãng* / *Lịch giá 60 ngày* / *Cache On-Demand > 60 ngày*), modal xem/copy/tải `JSON gốc`, bật/tắt nguồn, loại trừ mục (`Crawler exclusion`), và Rollback 1 chạm.
    - Thêm `GET /api/cron/crawler` (bảo vệ bằng `CRON_SECRET`) và cấu hình `"crons": [{ "path": "/api/cron/crawler", "schedule": "0 23 * * *" }]` trong `vercel.json` (`06:00` giờ VN: Thứ 2–Thứ 7 chạy `FLIGHTS + FUEL`, Chủ nhật chạy toàn bộ).
- **Đã sửa lỗi:**
  - Sửa lỗi React 19 trùng `key` khi batch nhiều dòng log SSE liên tiếp (`33 Issues`) bằng cách tăng `logSeqRef.current` đồng bộ trước `setLogs`.
  - Sửa lỗi gán cụm sai trong `ha-giang-clusters.ts` bằng khớp nguyên từ (`"yen phu"` không còn khớp nhầm cụm chữ `"chuyên phục vụ"` ở Bắc Mê).
  - Sửa `place-preview-url.ts` để các gợi ý `crawled:*` mở được *"Xem nhanh"* và Google Maps sạch mà không sinh `query_place_id` giả.
- **Kiểm chứng:** 26/26 suite (224/224 test) cho đợt nền tảng + 11/11 suite crawler/inspector (44/44 test) + 3/3 suite `tripsage-chat` (21/21 test); `tsc --noEmit` 0 lỗi.

---

### 2.3. Tách công tắc nhà cung cấp tính tuyến (`MAPS.routingProvider`) & Cache chống gọi trùng (`ADR-70`)

- **Commit:** `a4eea1c1` (02/12 19:43)
- **Tài liệu:** [docs/decisions.md](decisions.md) (`ADR-70`)

- **Nguyên nhân cần sửa:** Google Routes API xếp `travelMode: "TWO_WHEELER"` (xe máy) vào gói trả phí `Routes: Compute Routes Enterprise` (chỉ có 1.000 lượt miễn phí/tháng, dẫn tới cước vượt định mức ~€39,45). Ngoài ra, các vòng lặp lập lịch / sửa lịch quá giờ gọi lặp lại cùng một chặng đường nhiều lần trong 1 lượt.
- **Đã làm & sửa:**
  - Thêm trường `routingProvider: "AUTO" | "GOOGLE" | "STADIA"` (mặc định `"AUTO"`, tương thích ngược bản ghi cũ, **không cần migration**) vào `MAPS` trong `runtime-config-contract.ts`, `runtime-config-service.ts` và ô chọn **"Nhà cung cấp tính tuyến & km"** trong `/admin/settings`.
  - Giữ **Google Maps** cho bản đồ giao diện và tìm điểm xuất phát (`MAPS.provider`), trong khi `createRuntimeRouting()` và `reference-itinerary-server.ts` đọc riêng `resolveRoutingProvider(settings)` để định tuyến bằng **Stadia Maps**; cache singleton refresh mỗi `10s`, memoize khóa `STADIA` tránh hỏi DB lặp theo từng chặng, và gắn `routingProviderKey` vào khóa `sampleCache` của lịch tham khảo để đổi cài đặt trong Admin có hiệu lực ngay.
  - Thêm `memoizeRouteProvider` trong `planner-routes.ts` và bọc quanh `createPlannerService.propose`, `scheduleSelection`, `repairOvertimeItinerary`, `proposeItinerary`, `seed-reference-itineraries.mts`: chỉ lưu cache kết quả `VERIFIED` trong phạm vi 1 phiên xử lý; kết quả lỗi/timeout tự hủy để cho phép thử lại.
- **Kiểm chứng:** Thăm dò Stadia live (`motorcycle`, TP Hà Giang → Cổng trời Quản Bạ) trả `HTTP 200 OK` (`345 ms`, `47.57 km`, hết 429); 10/10 suite (153/153 test) và `tsc --noEmit` đạt.

---

### 2.4. An toàn trong chuyến đi, Trung tâm Thông báo, Vị trí nhóm, Điểm hẹn/SOS & Ảnh/Thoại Chat nhóm (`ADR-67`)

- **Commit:** `59486c4b` (02/12 11:25) · `e8905edb` (02/12 23:50) · `5f9f2b47` (03/12 03:50) · Merge vào `master` `fccf2855` (03/12 03:50)
- **Tài liệu:** [docs/decisions.md](decisions.md) (`ADR-67`), [docs/specs/in-trip-safety-notifications-and-live-group-spec.md](specs/in-trip-safety-notifications-and-live-group-spec.md), [docs/design/in-trip-safety-notifications-and-live-group-design.md](design/in-trip-safety-notifications-and-live-group-design.md) (+ 4 mockup PNG)

- **Phase 1 — Trung tâm Thông báo & Cảnh báo đường đèo tự vận hành (8 loại):**
  - Thêm bảng `user_notification`, `road_safety_alert`, `road_safety_alert_vote` (migration `20261202110000_in_trip_safety_notifications_and_live_group`).
  - **Trung tâm Thông báo (`apps/web/src/modules/notifications/`):** chuông `<NotificationBell />` trên Header (cửa sổ 30 ngày, phân trang 20 mục, đánh dấu đọc tất cả, chống trùng bằng `dedupeKey`, tự nhắc trước chuyến 24 giờ kèm tóm tắt thời tiết Ngày 1). Chỉ báo các sự kiện quan trọng (sửa lịch nhóm, thành viên vào/rời/bị mời rời, hủy nhóm, SOS, Điểm hẹn, tụt đoàn, cảnh báo khớp hành trình); không làm phiền cho chat nhóm thường.
  - **Cảnh báo đường đèo tự vận hành (`/safety-alerts`):** mọi người dùng đã đăng nhập báo trực tiếp **8 loại** (`LANDSLIDE`, `ACCIDENT`, `FOG`, `ROADWORK`, `WEATHER_HAZARD`, `CLOSED`, `CONGESTION`, `OTHER`), giữ nguyên từng tọa độ GPS độc lập (không gộp), không tự hết hạn theo TTL (tác giả giải quyết ngay hoặc cộng đồng `>= 2` người xác nhận *"Đường đã thông"*, có nút *"Vẫn còn sự cố"*, Admin giữ nút hậu kiểm *"Ẩn vi phạm"*), tra cứu cứu hộ/sửa xe/y tế gần nhất qua Google Places, và tự động khớp chuyến `UPCOMING` (`<= 7 ngày`) / `ONGOING` (trùng `destinationId` hoặc bán kính `<= 5 km`) để hiện `<TripSafetyBanner />` trên `/trips`, `/trips/[id]` và `/trips/[id]/in-trip` (chỉ mang tính lưu ý, không ảnh hưởng Constraint Validator).
- **Phase 2 — Vị trí nhóm Opt-In, Điểm hẹn/SOS & Media Chat nhóm:**
  - Thêm bảng `trip_companion_member_location`, `trip_companion_beacon`, `trip_companion_message_attachment`.
  - **Vị trí nhóm Opt-In:** lưu tối đa **1 dòng tọa độ mới nhất** mỗi `(publicationId, userId)` (tuyệt đối không lưu lịch sử GPS, tự xóa ngay khi tắt/hết hạn/rời nhóm/bị xóa/hoàn thành/hủy chuyến); 3 chế độ thời hạn (`1 giờ`, `Hết hôm nay 23:59 VN` mặc định, `Hết chuyến`) + chấm thủ công trên bản đồ; 3 mức độ mới tín hiệu (`< 5p`, `5–30p`, `> 30p`); cảnh báo tụt đoàn khi hai thành viên có tín hiệu mới (`< 15p`) cách nhau `> 5 km` (cooldown 15 phút).
  - **Điểm hẹn tập kết & SOS:** tối đa 1 Điểm hẹn `ACTIVE` mỗi nhóm (tạo mới tự đóng điểm cũ nguyên tử); SOS 6 loại kèm ảnh, banner đỏ toàn trang trên mọi tab nhóm, thẻ `SYSTEM` nổi bật trong chat, link chỉ đường Google Maps và tra cứu cứu hộ gần nhất; tích hợp thanh `<InTripCompanionStrip />` trên `/trips/[id]/in-trip`.
  - **Ảnh & tin nhắn thoại trong chat nhóm (`POST /api/trip-companions/[id]/media`):** gửi `1–4` ảnh/tin (tự nén phía client `<= 4 MB`, Lightbox xem ảnh) và ghi âm thoại trực tiếp trên trình duyệt (`MediaRecorder`, `<= 120s`, `<= 4 MB`, tải lên Cloudinary `resource_type: "video"`). Bảo toàn quy tắc sản phẩm: khi chuyến `COMPLETED`, chỉ khóa GPS/Điểm hẹn/SOS còn **chat chữ + ảnh + thoại vẫn mở bình thường**; chỉ khóa chat khi nhóm bị hủy hoặc mất tư cách thành viên.
- **2 đợt sửa lỗi & tinh chỉnh UX thực chiến sau kiểm thử (`e8905edb`, `5f9f2b47`):**
  1. **Trạng thái phối hợp cứu hộ & cảnh báo quá cũ (`e8905edb`):** thêm cột `rescueContactedAt` / `rescueContactedByUserId` / `rescueNote` (migration `20261202163500_road_safety_alert_rescue_status`) và API `POST /api/safety-alerts/[id]/rescue-status` cho nút **"Đã gọi cứu hộ"**, gắn cờ `isStale` cho cảnh báo quá 24 giờ chưa được xác nhận lại.
  2. **Hiển thị bản đồ rỗng & sửa đọc tọa độ GPS (`e8905edb`):** thêm prop `showEmptyMap` vào `DestinationMap` để bản đồ `/safety-alerts` và bản đồ đoàn vẫn mở sẵn bản đồ Hà Giang khi chưa có điểm nào; thêm `parseBrowserGeolocationCoords` tránh lỗi khi tiện ích giả lập GPS trả kinh/vĩ độ dạng chuỗi.
  3. **Bắt buộc ảnh hiện trường lúc báo & lúc giải quyết (`5f9f2b47`):** thêm cột `resolvedImageUrl` (migration `20261202180000_road_safety_alert_resolved_image`), bắt buộc ảnh Cloudinary hợp lệ (`KLTN/safety-alerts`) cả khi tạo báo cáo lẫn khi bấm *"Đường đã thông"* (kèm hộp thoại đối chiếu ảnh *Lúc báo* và *Đã thông*), nới giới hạn lên `30 cảnh báo/giờ` (miễn cho `ADMIN`).
  4. **Sửa lỗi không gửi được tin nhắn thoại / ảnh không kèm chữ (`5f9f2b47`):** gỡ constraint cũ `trip_companion_message_text_check` trong Postgres (migration `20261202194500_companion_chat_allow_media_only_text`) để gửi voice/ảnh không cần nhập text vẫn lưu thành công.
  5. **Chọn ghim bản đồ 2 chiều không remount (`5f9f2b47`):** thêm `selectedId` / `onSelectDestination` trên cả Google Map & MapLibre renderer cho `/safety-alerts` và bản đồ đoàn, phân biệt màu ghim (Điểm hẹn vàng nổi bật, SOS đỏ, thành viên xanh).
  6. **Rút gọn luồng Chủ chuyến (`HOST`) & tinh gọn giao diện nhóm + ghim khung chat (`5f9f2b47`):**
     - Trên `/trips`, mọi chuyến đã có `publicationId` (cả Chủ chuyến lẫn Thành viên) bấm thẻ đi thẳng `/trip-companions/[publicationId]/group`; giữ lối vào *"Quản lý tuyển"*, *"Chỉnh sửa lịch gốc"*, *"Chi tiết chuyến gốc"* trong menu `•••`; trên `/trips/[id]` đổi nút *"Tìm bạn đồng hành"* thành *"Vào nhóm đồng hành"* khi đã đăng tuyển.
     - Thay khối hero to trên `/trip-companions/[id]/group` bằng header editorial 1 dải mảnh chuẩn `traveler-ui-system` và thanh tab gạch chân mảnh.
     - Khóa tab `Trò chuyện nhóm` đúng `calc(100dvh - var(--header-height))`, bỏ thanh tiêu đề phụ thừa để chỉ cuộn danh sách tin nhắn và ghim ô nhập sát đáy (hết lỗi 2 thanh cuộn).
     - Nâng cấp trình phát Voice thành **dải waveform 22 cột bấm tua được** (hỗ trợ mũi tên trái/phải), đảo tương phản trắng sắc nét trên bong bóng tin của mình ở cả Light & Dark mode.
  7. **Sửa lỗi UI/Dev phát sinh:** sửa xếp chồng chữ trên `NotificationBell`, lỗi layering/đóng menu `•••` trên `/trips`, lỗi tràn ngang mobile `375px` (`min-width: 0` trên grid item `.sa-page` & `.clive-grid`), và tắt `turbopackFileSystemCacheForDev` trên Windows (`win32`) trong `apps/web/next.config.ts` để hết vòng lặp reload của Next.js `16.4.6`.
- **Kiểm chứng:** E2E thực tế 2 tài khoản (`Host` + `Member`) trên server build production kết nối Neon Dev DB + Cloudinary thật + Google Places thật (7/7 chặng qua, dọn sạch dữ liệu test); 14/14 suite ban đầu (162/162 test) + 10/10 suite sau tinh chỉnh (64/64 test) + `test:map` (27/27 test); `next build --webpack` và `tsc --noEmit` đều đạt.

---

### 2.5. Làm giàu dữ liệu OpenStreetMap Overpass, Tự động Geocode 4 lớp & Lưu sẵn `googleMapsUrl` (`ADR-71`)

- **Commit:** `079dfb57` (03/12 02:39)
- **Tài liệu:** [docs/decisions.md](decisions.md) (`ADR-71`), [docs/specs/zero-api-crawler-and-admin-spec.md](specs/zero-api-crawler-and-admin-spec.md) (Phụ lục 2), [GLOSSARY.md](../GLOSSARY.md)

- **Vấn đề giải quyết:** Catalog crawl từ blog trước đó chỉ có ~272 mục (một số cụm rất thưa hoặc rỗng như ăn uống Bắc Mê), toàn bộ đều dùng tọa độ tâm cụm nên các địa điểm trong cùng cụm trả về khoảng cách giống hệt nhau (thậm chí hiện `0 km`), chưa lưu sẵn `googleMapsUrl` trong DB và modal *"Xem nhanh"* không nhúng được bản đồ khi tắt key Google Maps phía trình duyệt.
- **Đã làm & sửa:**
  - **Nguồn mở OpenStreetMap Overpass (`apps/web/src/modules/crawler/osm-overpass.ts`):**
    - Bổ sung nguồn OSM Overpass (0 API key, đa mirror dự phòng, có thể bật/tắt trong Admin, được bảo vệ bởi Carry-Forward) cho cả 4 miền địa điểm (`LODGING`, `DINING`, `ACTIVITIES`, `RENTALS`) trong khung tọa độ Hà Giang.
    - Lọc bỏ tên tiếng Trung qua biên giới, tên rác ngắn/chung chung và các điểm trùng với bảng `Destination` của Khám phá; tự gán vào cụm gần nhất (`<= 25 km`). Khi một mục blog khớp tên với POI OSM cùng cụm, giữ nguyên giá/mô tả từ blog nhưng kế thừa tọa độ GPS thật từ OSM (`coordinateSource = "OSM_OVERPASS"`). Nâng trần catalog (`LODGING 500`, `DINING 400`, `ACTIVITIES 200`, `RENTALS 100`).
  - **Phễu tự động geocode 4 lớp (`crawler-geocoder.ts`) + Cache DB `crawler_geocode_cache`:**
    - Thêm bảng `crawler_geocode_cache` (migration `20261203013500_add_crawler_geocode_cache`, TTL 90 ngày cho HIT / 14 ngày cho MISS, tự dọn trong Cron `06:00`).
    - Thứ tự phân giải: **(0) Carry-forward** từ snapshot trước → **(1) DB Cache** → **(2) Link Google Maps nhúng trong HTML (`HTML_LINK`)** → **(3) Khớp OSM cục bộ (`OSM_OVERPASS`)** → **(4) Stadia Geocoding v2** → **Nominatim/OSM** (delay `>= 1.1s`).
    - Áp **Cổng kiểm định 4 lớp (Sanity Gate)** để không bao giờ lưu tọa độ sai: trong khung Hà Giang, đúng cấp điểm/địa chỉ (loại tâm xã/huyện/tỉnh), lệch tâm cụm `<= 25 km`, và trùng từ khóa tên/đường. Nếu trượt thì giữ an toàn tọa độ tâm cụm (`CLUSTER_FALLBACK`).
  - **Lưu sẵn `googleMapsUrl` & nối đầy đủ sang hành trình:**
    - Lưu `googleMapsUrl`, `coordinateSource`, `geocodedAt` trực tiếp trong snapshot và `.generated.json`; truyền qua `ExternalPlaceSuggestion` → `TimelineSuggestion` & `HotelsPart`; hiện link **`Google Maps ↗`** trên `HotelsCard`.
    - `PlacePreviewModal` tự fallback sang iframe Google Maps không cần API key khi chạy với Stadia Maps.
    - Trang `/admin/crawler` đọc trực tiếp `googleMapsUrl` từ DB, hiện tọa độ + huy hiệu độ chính xác và bộ lọc nhanh *"Chưa định vị"*.
  - **Sửa 2 lỗi thực tế:**
    - Sửa `ha-giang-clusters.ts`: bỏ câu lệnh bỏ qua nhầm cụm `tp-ha-giang` ở bước khớp từ khóa và chuẩn hóa danh sách phường trung tâm (`phuong tran phu`, `phuong nguyen trai`...).
    - Sửa lỗi hiển thị giả **`0 km`** (`isArtificialZeroKm` trong `tripsage-timeline-view.tsx`): với các mục chỉ có tọa độ tâm cụm (`coordinatesExact === false`) và khoảng cách `< 0.1 km`, hiển thị **"cùng khu vực"** thay vì *"cách khoảng 0 km"*, đồng thời ưu tiên xếp hạng các mục đã định vị tọa độ thực lên trước.

---

### 2.6. Khóa ghim chính chủ Google Places Text Search Pro, Lọc rác & Nút Admin ghim đè tay (`ADR-72`)

- **Commit:** `35519f60` (03/12 04:25 trên `origin/master`; bản cục bộ hiện cũng đang chứa nguyên vẹn thay đổi này trong working tree)
- **Tài liệu:** [docs/decisions.md](decisions.md) (`ADR-72`), [docs/specs/zero-api-crawler-and-admin-spec.md](specs/zero-api-crawler-and-admin-spec.md) (Phụ lục 3), [GLOSSARY.md](../GLOSSARY.md)

- **Vấn đề giải quyết sau khi kiểm tra trực tiếp `/admin/crawler`:**
  1. Một số POI OSM vùng cao bị lệch 100–550m so với ghim Google Maps thật (ví dụ *Má Lé Homestay*), và link tìm theo chữ (`?api=1&query=...`) mở ra danh sách nhiều kết quả thay vì 1 thẻ địa điểm duy nhất.
  2. Chuỗi địa chỉ hành chính cũ dài dòng (`Tổ/Thôn/Xã/Huyện/Hà Giang`) dễ bị Google Maps trả về trang rỗng do xung đột sau sáp nhập địa giới (`Hà Giang` ↔ `Tuyên Quang`), kèm một số tiêu đề blog tổng hợp & node rác OSM lọt vào catalog.
- **Đã làm & sửa:**
  - **Khóa ghim chính chủ qua Google Places API (New) Text Search Pro (`GOOGLE_PLACES`):**
    - Gọi `POST https://places.googleapis.com/v1/places:searchText` phía server bằng `GOOGLE_MAPS_API_KEY` sẵn có với FieldMask gói Pro (`places.id, displayName, formattedAddress, location, googleMapsUri, types` — nằm trong **5.000 lượt miễn phí/tháng = 0 USD**), khoanh vùng cứng theo hình chữ nhật của cụm (`locationRestriction.rectangle`) để miễn nhiễm hoàn toàn với thay đổi tên tỉnh `Hà Giang` / `Tuyên Quang`.
    - Lưu vĩnh viễn `googlePlaceId` và link chính chủ `https://www.google.com/maps/search/?api=1&query=<Tên>&query_place_id=<id>`; áp TTL 30 ngày cho tọa độ `lat/lng` lấy từ Google trong `crawler_geocode_cache` đúng điều khoản Google Maps Platform (ToS §3.2.3b); giới hạn tối đa **40 lượt/lần chạy web/Cron** (0 lượt lúc người dùng chat).
  - **Lọc rác danh mục & chống link mở rỗng:**
    - Lọc bỏ tiêu đề bài listicle (*"Những Homestay... 2020"*, *"Đặc sản... nổi tiếng"*), cắt câu khẩu hiệu thừa sau dấu `–`, loại node rác OSM (`1 cave ngay đg`, `100 year old tree`) trong parser & `osm-overpass.ts`.
    - Siết `matchLocalOsmPoi` để chỉ trùng tên xã/thôn không còn ghép nhầm homestay hàng xóm.
    - Chống mở rỗng tuyệt đối: có `googlePlaceId` → mở thẳng thẻ chính chủ bằng `query_place_id`; Google xác nhận không có thẻ quán nhưng có tọa độ thật (OSM/Stadia/HTML) → mở thẳng tọa độ `query=<lat>,<lng>`; chỉ có tâm cụm (`CLUSTER_FALLBACK`) → rút gọn query còn `<Tên sạch>, <Tên cụm>`.
  - **Tính năng Admin ghim đè tay (`Admin map pin override`):**
    - Thêm cột `googlePlaceId`, `googleMapsUrl` vào `crawler_geocode_cache` và tạo bảng mới `crawler_item_override` (migration `20261203040000_add_crawler_google_place_and_overrides`).
    - Thêm Route Handler `PUT /api/admin/crawler/overrides` và `DELETE /api/admin/crawler/overrides` (chỉ quyền `admin`, kiểm tra same-origin, tự giải mã link rút gọn `maps.app.goo.gl` / `goo.gl/maps` theo danh sách host Google an toàn chống SSRF, tự trích tọa độ `!3d...!4d...` / `@lat,lng` trong khung Hà Giang, xóa cache tức thì).
    - Nâng cấp giao diện `/admin/crawler` (`crawler-inspector-table.tsx`, `crawler-admin-client.tsx`): thêm huy hiệu **`Ghim Admin`** và **`Google Maps ✓`**, cùng nút **Sửa ghim** mở modal dán link Google Maps / tọa độ / ghi chú hoặc gỡ ghim đè. Bản ghi đè có hiệu lực ngay khi đọc (`readActiveCatalog`) và luôn giữ ưu tiên cao nhất (`coordinateSource = "ADMIN_PIN"`) xuyên qua mọi lần cào sau.
- **Kết quả dữ liệu thực tế trên 4 danh mục địa điểm sau khi chạy backfill (tổng 720 mục):**
  - `LODGING`: **345** mục (`235` Google Places · `64` OSM · `12` Stadia · `1` HTML · `33` Tâm cụm)
  - `DINING`: **255** mục (`127` Google Places · `99` OSM · `2` Stadia · `27` Tâm cụm)
  - `ACTIVITIES`: **101** mục (`36` Google Places · `47` OSM · `18` Tâm cụm)
  - `RENTALS`: **19** mục (`6` Google Places · `4` OSM · `2` Stadia · `7` Tâm cụm)
  - **Tổng hợp:** **720/720 (100%)** đã có sẵn `googleMapsUrl`; **635/720 (88,2%)** đã định vị tọa độ thực; **404/720 (56,1%)** đã khóa `googlePlaceId` chính chủ Google Maps.

---

## 3. Danh sách 9 Prisma Migration đã tạo (02/12 – 03/12/2026)

Tất cả đều là migration mở rộng (`additive`) hoặc nới lỏng constraint an toàn, không xóa dữ liệu người dùng:

| STT | Thư mục migration (`packages/db/prisma/migrations/`) | ADR | Thay đổi chính trên DB |
| --- | --- | --- | --- |
| 1 | `20261202103000_add_ai_message_quota_event` | `ADR-68` | Tạo bảng `ai_message_quota_event` + index cửa sổ trượt & replay |
| 2 | `20261202110000_in_trip_safety_notifications_and_live_group` | `ADR-67` | Tạo `user_notification`, `road_safety_alert`, `road_safety_alert_vote`, `trip_companion_member_location`, `trip_companion_beacon`, `trip_companion_message_attachment` |
| 3 | `20261202131000_add_zero_api_crawler_tables` | `ADR-69` | Tạo `crawl_job`, `crawled_catalog_snapshot`, `crawler_source_rule`, `crawler_item_exclusion` |
| 4 | `20261202163500_road_safety_alert_rescue_status` | `ADR-67` | Thêm cột `rescueContactedAt`, `rescueContactedByUserId`, `rescueNote` vào `road_safety_alert` |
| 5 | `20261202175000_add_flight_month_fare_cache` | `ADR-69` | Tạo bảng `flight_month_fare_cache` (cache On-Demand giá vé bay ngoài 60 ngày) |
| 6 | `20261202180000_road_safety_alert_resolved_image` | `ADR-67` | Thêm cột `resolvedImageUrl` vào `road_safety_alert` (ảnh xác nhận đường đã thông) |
| 7 | `20261202194500_companion_chat_allow_media_only_text` | `ADR-67` | Gỡ constraint `trip_companion_message_text_check` cho phép gửi voice/ảnh không kèm chữ |
| 8 | `20261203013500_add_crawler_geocode_cache` | `ADR-71` | Tạo bảng `crawler_geocode_cache` (cache tọa độ HIT 90 ngày / MISS 14 ngày) |
| 9 | `20261203040000_add_crawler_google_place_and_overrides` | `ADR-72` | Thêm `googlePlaceId`, `googleMapsUrl` vào `crawler_geocode_cache` + tạo bảng `crawler_item_override` |

---

## 4. Lưu ý đồng bộ Git & Checklist khi đưa lên Production

1. **Trạng thái Git cục bộ tại thời điểm tổng hợp (`03/12/2026 05:00`):**
   - Nhánh cục bộ `master` đang đứng tại `fccf2855` (Merge `ADR-67`), trong khi working tree đang có sẵn toàn bộ thay đổi của `ADR-72` (trùng nội dung với commit `35519f60` đã có trên `origin/master`).
   - Trên `origin/master` (`95756b1d`) hiện đã có `35519f60` (`ADR-72`) kèm các đợt merge cùng ngày của đồng đội (`DuyBinh` và `Thanhnef22`). Trước khi kéo `origin/master` về máy cục bộ, nên stash hoặc đối chiếu sạch working tree hiện tại để tránh xung đột với `35519f60` (giữ nguyên thư mục `tai-lieu-demo/` ngoài git nếu cần dùng cho demo).
2. **Checklist trước/sau khi mở bản mới trên Production:**
   - Chạy `npx prisma migrate deploy` (hoặc đảm bảo bước build Vercel đã chạy `migrate deploy` theo commit `2b1cc950`) để áp dụng đủ **9 migration** nêu trên lên Production DB.
   - Đảm bảo Production đã cấu hình đủ biến môi trường: `CRON_SECRET`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `GOOGLE_MAPS_API_KEY`, `STADIA_MAPS_API_KEY`.
   - Vào `/admin/settings`: kiểm tra thẻ **Giới hạn tin nhắn AI** (`ADR-68`) và chuyển ô **Nhà cung cấp tính tuyến & km** sang **Stadia Maps** (`ADR-70`) nếu muốn cắt hoàn toàn phí Google Routes `TWO_WHEELER`.
   - Vào `/admin/crawler`: kiểm tra snapshot đang kích hoạt của 8 lĩnh vực (hoặc chạy 1 lượt crawl khởi tạo trên Production để nạp snapshot mới nhất vào Production DB).
