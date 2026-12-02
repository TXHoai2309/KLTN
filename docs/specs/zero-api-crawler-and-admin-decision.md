# Quyết định kiến trúc & Đặc tả chốt: Hệ thống Zero-API Polite Crawler & Admin `/admin/crawler`

- **Ngày chốt:** 02/12/2026 (đã chốt toàn bộ `Q1–Q11` qua `/grill-with-docs`, ghi nhận tại `ADR-69` trong `docs/decisions.md` và `GLOSSARY.md`).
- **Trạng thái:** Đã khóa thiết kế; chờ chủ dự án xác nhận bắt đầu code (riêng `transit-crawler` & `transit-catalog` cho 6 địa phương demo đã có sẵn trong repo).

---

## 1. Bức tranh tổng thể: Rút gọn từ 12 tích hợp ngoài xuống 5 hạ tầng lõi

### 1.1. Các API bên ngoài được thay thế / gom về Zero-API Crawler (nguồn mặc định chính — `Q1`)

| # | Tích hợp cũ | Thay thế mới (Zero-API — mặc định chính) | Cơ chế vận hành |
|---|---|---|---|
| 1 | **SerpApi `google_hotels`** (`tripsage-serpapi-hotels.ts`) | **Crawler Homestay & Giá phòng Hà Giang (`LODGING`)** — 10 cụm phủ 34/34 điểm DB | Đọc DB Snapshot (fallback `.generated.json`), lọc Haversine 10 km (nới dự phòng 15 km cho đỉnh núi/điểm hẻo lánh); giữ nút Booking/Agoda/Google Hotels |
| 2 | **SerpApi `google_flights`** (`tripsage-serpapi-flights.ts`) | **Crawler Vé máy bay về Nội Bài (`FLIGHTS`)** — 8 sân bay nội địa (`SGN`, `DAD`, `VII`, `HUI`, `CXR`, `DLI`, `VCA`, `PQC`) | Cron **1 lần/ngày**; bảng giá theo hãng + lịch giá ngày (ghi *"chưa gồm thuế phí"*); giữ nút Google Flights / Skyscanner / Traveloka / trang hãng |
| 3 | **Firecrawl v2** (`tripsage-web.ts`) | `fetchPage` dùng **`PoliteFetcher` + `html-parser`** tự xây; `webSearch` tìm trong **Snapshot đã crawl + kho RAG nội bộ** (`Q8`) | Chạy 100% không cần `FIRECRAWL_API_KEY` (adapter cũ giữ tùy chọn) |
| 4 | **Google Places API — gợi ý ăn uống / cà phê / chơi tối quanh lịch trình** (`tripsage-activities.ts`) | **Crawler Quán ăn đặc sản / Quán cà phê / Chợ đêm Hà Giang (`DINING`)** — 10 cụm phủ 34/34 điểm DB | Cắt tới **16 call Google Places / lịch trình**, đọc DB < 5ms; giữ Google Places làm fallback dự phòng **chỉ** cho địa danh lạ ngoài catalog & tìm bệnh viện cấp cứu 115 |
| 5 | **AddressKit (`production.cas.so`)** (`addresskit.ts`) | **Snapshot tĩnh xã/phường tỉnh Tuyên Quang / Hà Giang (mã `08`, 23 KB)** (`Q10`) | 0 request mạng ngoài lúc Admin nhập địa chỉ + 1 nút tùy chọn *"Đồng bộ xã/phường"* trên `/admin/crawler` |
| 6 | **Petrolimex ẩn lúc user chat** (`tripsage-fuel-price.ts`) | **Crawler Giá xăng RON 95 vùng 2 (`FUEL`)** — Petrolimex JSON + `webgia.com` backup | Cron **1 lần/ngày**, lưu DB Snapshot; lúc chat đọc DB < 5ms |

*(Đã hoàn thành trước đó: **Crawler Xe khách & Tàu hỏa 6 địa phương demo (`TRANSIT`)** — `18/18 nguồn OK`, xem `docs/analysis/transit-crawl-review.md`.)*

### 1.2. 5 hạ tầng lõi giữ nguyên
1. **OpenAI API** — Lõi LLM & Embedding cho Trợ lý AI / RAG (có fallback thuật toán tất định `selectPlannerDays`).
2. **Routing & Bản đồ (Google Maps *hoặc* Stadia Maps — 1 provider thống nhất)** — Bản đồ trực quan & ma trận km/thời gian đường đèo thực tế cho `Constraint Validator` (cache DB `destination_travel_time` + trần tốc độ 40/50 km/h).
3. **Open-Meteo** — Dự báo thời tiết khí tượng 16 ngày (miễn phí, không cần API key).
4. **Cloudinary & Vercel Blob** — Lưu trữ ảnh điểm đến & tài liệu PDF/DOCX RAG.
5. **Nominatim (OSM)** — Geocoding mở miễn phí có cache DB `OriginSearchCache`.

---

## 2. Các quyết định nghiệp vụ đã chốt (`Q1–Q11`, `ADR-69`)

1. **Ưu tiên nguồn & cờ tính năng (`Q1`, `Q9`):**
   - Zero-API Catalog là nguồn mặc định chính; không yêu cầu `SERPAPI_API_KEYS` hay `FIRECRAWL_API_KEY`.
   - `hotels` và `flights` mặc định **bật (`true`)** trong cấu hình runtime (vẫn tôn trọng Admin Settings / env nếu chủ động tắt `false`).
2. **Ranh giới `Crawled reference item` trên giao diện người dùng (`Q2`):**
   - Homestay & quán ăn tự thu thập được hiển thị trong khối gợi ý bên lề trên timeline (*Nghỉ đêm*, *Ăn trưa gần đây*, *Tối nay*) và cho phép bấm **"Ghim vào chuyến đi"** (`Pinned item`).
   - **Không gắn nhãn nguồn rườm rà lên từng thẻ gợi ý của người dùng** (giữ giao diện sạch, giữ 1 dòng lưu ý chung của timeline & *"Giá tham khảo, ứng dụng không đặt chỗ"*); link nguồn gốc (`sourceUrl`) vẫn hiển thị đầy đủ trong `/admin/crawler` để Admin kiểm chứng.
   - **Tuyệt đối không dùng làm `Scheduled visit`** trong `proposeItinerary` và không thay đổi kết quả `Constraint Validator`.
3. **Công bố tự động an toàn & Carry-Forward (`Q3`):**
   - **Auto-Publish** khi pass kiểm định Zod và đạt ngưỡng tối thiểu **`≥ 60%`** số mục so với bản Active trước; ngược lại đánh dấu Job `FAILED` và giữ nguyên bản Active cũ.
   - **Source carry-forward:** Nếu 1 nguồn đơn lẻ tạm lỗi / `BLOCKED_BY_POLICY`, tự động giữ lại bản ghi hợp lệ gần nhất của nguồn đó từ bản Active trước (gắn dấu cảnh báo cũ) để không làm trống cả một khu vực.
4. **Chính sách dữ liệu cũ (`Staleness` — `Q4`):**
   - Luôn giữ bản sạch mới nhất (không xóa trắng giao diện), hiển thị rõ ngày cập nhật `DD/MM/YYYY`, và tự gắn cảnh báo nhẹ (*"Dữ liệu đã cũ, bấm link bên dưới để kiểm tra giá hiện tại"*) khi vượt quá **3 ngày** (`FLIGHTS`, `FUEL`) hoặc **30 ngày** (`TRANSIT`, `LODGING`, `DINING`).
5. **Vé máy bay 8 sân bay & Bảng chi phí trung thực (`Q5`, `Q11`):**
   - Crawl **8 chặng bay lớn về `HAN`**: `SGN`, `DAD`, `VII`, `HUI`, `CXR`, `DLI`, `VCA`, `PQC` từ `bestprice.vn` (`robots.txt` cho phép `Allow: /`).
   - Hiển thị **bảng giá tham khảo 1 chiều & khứ hồi theo từng hãng** + **lịch giá đáy từng ngày trong tháng** (ghi rõ *"chưa gồm thuế phí"*) + giữ nguyên nút mở nhanh Google Flights / Skyscanner / Traveloka / trang hãng; **tuyệt đối không bịa mã chuyến bay giả**.
   - Tự nạp **mức giá thấp nhất từ bảng hãng** (không lấy giá lịch tháng chưa thuế phí) vào `estimateCosts` / `planAccessLeg`.
6. **Quản trị trên `/admin/crawler` (`Q6`):**
   - **Khu vực 1:** Nút chạy từng nhóm / Hằng ngày / Toàn bộ + nút *"Đồng bộ xã/phường"* + **Console Log SSE realtime** (chạy trực tiếp trên Vercel Fluid Compute, không ghi từng dòng log vào DB).
   - **Khu vực 2 (Data Inspector 5 tab):** Lọc/tìm kiếm từng bản ghi của bản Active hoặc phiên bản cũ, kèm link mở trang nguồn (`sourceUrl ↗`), nút xem **JSON thô**, và nút **Ẩn (`Crawler exclusion`)** bản ghi lỗi (bền vững qua các lần crawl sau).
   - **Khu vực 3 (Quản lý nguồn & Lịch sử):** Bật/tắt từng URL nguồn, bảng lịch sử `crawl_job` (xem chi tiết trạng thái từng URL, SHA-256, `summaryLog`, diff so với bản trước) và nút **Rollback 1 bấm**.
7. **Khóa đồng thời, Lưu trữ & Cron (`Q7`):**
   - Khóa độc quyền `RUNNING` theo nhóm (trả `409 Conflict` khi bấm trùng, lease timeout **6 phút**).
   - Tự dọn giữ tối đa **10 snapshot gần nhất mỗi loại** (luôn giữ `isActive`) và **100 dòng `crawl_job` gần nhất**.
   - **1 Vercel Cron duy nhất** trong `vercel.json` lúc **`06:00 sáng` giờ VN** (`"0 23 * * *"` UTC, bảo vệ bởi `CRON_SECRET`): hằng ngày chạy `FLIGHTS + FUEL`; riêng sáng Chủ Nhật chạy thêm `TRANSIT + LODGING + DINING`.
8. **10 cụm Hà Giang cho `LODGING` & `DINING` (phủ 34/34 điểm `VISIBLE` thật trong DB):**
   1. TP Hà Giang *(trung tâm, Thôn Tha, Hạ Thành, Cao Bồ / Phương Tiến — phủ Đỉnh Tây Côn Lĩnh)*
   2. Quản Bạ *(Tam Sơn, Nặm Đăm, Tráng Kìm)*
   3. Yên Minh *(TT Yên Minh, Rừng thông Yên Minh)*
   4. Sủng Là · Phố Bảng · Sà Phìn *(phủ Sủng Là, Phố cổ Phố Bảng, Phố Cáo, Dốc Chín Khoanh, Dinh họ Vương)*
   5. Đồng Văn *(Phố cổ Đồng Văn, TT Đồng Văn)*
   6. Lũng Cú *(Bản Lô Lô Chải, Cột cờ Lũng Cú)*
   7. Mèo Vạc *(TT Mèo Vạc, Pả Vi Hạ/Thượng, nhánh Khâu Vai)*
   8. Du Già *(Bản Du Già, Thác Du Già)*
   9. Hoàng Su Phì *(TT Vinh Quang, Bản Phùng, Thông Nguyên / Hồ Thầu — phủ Chiêu Lầu Thi)*
   10. Bắc Mê *(TT Yên Phú — phủ Di tích Căng Bắc Mê)*
   - Kèm cơ chế bảo hiểm bán kính: mặc định tìm trong `10 km`, nếu điểm đỉnh núi/hẻo lánh chưa đủ kết quả thì tự nới dự phòng lên `15 km` (hiển thị đúng km thực tế).

---

## 3. Lộ trình triển khai 4 chặng (sau khi có lệnh bắt đầu code)

1. **Chặng 1 — Nền tảng DB + Lõi Crawler dùng chung + Giá xăng & AddressKit tĩnh:**
   - Thêm `packages/db/prisma/schema/crawler.prisma` (`CrawlJob`, `CrawledCatalogSnapshot`, `CrawlerSourceRule`, `CrawlerItemExclusion`) + Prisma migration (chạy lên DB dev).
   - Nâng cấp `PoliteFetcher` chạy song song theo domain + emit sự kiện log SSE + `createPoliteWebScrape` thay Firecrawl `fetchPage`.
   - Crawler `FUEL` (Petrolimex JSON + `webgia.com` backup) + nối `tripsageFuelPriceRuntime()`.
   - Snapshot tĩnh `tuyen-quang-communes.generated.json` (23 KB) thay gọi runtime `production.cas.so`.
2. **Chặng 2 — Crawler Homestay Hà Giang (`LODGING`) & Vé máy bay 8 sân bay (`FLIGHTS`):**
   - Xây adapter + parser Homestay 10 cụm Hà Giang (phủ 34/34 điểm DB, bảo hiểm bán kính `10 km → 15 km`) + nối `tripsageHotelRuntime()` (Zero-API primary).
   - Xây adapter + parser Vé máy bay `bestprice.vn` (8 chặng về `HAN`) + mở rộng `FlightsCard` / `searchFlights` / `planAccessLeg` / `estimateCosts` (dùng giá bảng hãng, không bịa mã chuyến bay, giữ link mở nhanh).
   - Bật mặc định `hotels` & `flights` trong `ApplicationSettings` runtime defaults.
3. **Chặng 3 — Crawler Ẩm thực/Cà phê Hà Giang (`DINING`) & Thay thế `Firecrawl` `webSearch`:**
   - Probe & xây adapter `DINING` cho 10 cụm Hà Giang + `createCrawledPlacesSearch()` cho `tripsage-activities.ts` (giữ Google Places fallback cho điểm lạ / cấp cứu 115) + hỗ trợ gắn gợi ý & `Pinned item` không rườm rà nhãn nguồn.
   - Nối `webSearch` tìm trên active crawled snapshots + RAG nội bộ khi không có Firecrawl key.
4. **Chặng 4 — Admin `/admin/crawler` (Data Inspector 5 tab + SSE Log + History/Rollback/Exclude) & Vercel Cron:**
   - Route handlers mỏng `/api/admin/crawler/*` (auth `ADMIN`, `Idempotency-Key`, khóa `409`, SSE stream) và `/api/cron/crawler` (`CRON_SECRET`) + cấu hình `"0 23 * * *"` trong `vercel.json`.
   - Trang `/admin/crawler` + mục menu trong `apps/web/src/components/user-menu.tsx`.
   - Kiểm thử đầy đủ: Vitest cho parser/service/route + `tsc --noEmit` + `git diff --check`.
