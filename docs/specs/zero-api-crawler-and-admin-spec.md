# Spec: Hệ thống Zero-API Polite Crawler, Lưu trữ Snapshot & Quản trị `/admin/crawler` (`ADR-69`)

- **Ngày ban hành đặc tả:** 02/12/2026
- **Quyết định kiến trúc liên quan:** `ADR-69` (bổ sung/điều chỉnh `ADR-36`, `ADR-42`; giữ nguyên `ADR-52` và toàn bộ bất biến của `Constraint Validator`)
- **Thuật ngữ miền sử dụng (theo `GLOSSARY.md`):** `Crawled reference item`, `Catalog snapshot`, `Source carry-forward`, `Crawler exclusion`, `Pinned item`, `Scheduled visit`, `Itinerary validation`, `Itinerary proposal`, `Trip origin`, `Whole-trip dates`, `Suggested trip`

---

## Problem Statement

Ứng dụng lập kế hoạch du lịch Hà Giang hiện đang tích hợp tới 12 dịch vụ bên ngoài, trong đó nhiều dịch vụ là API trung gian trả phí hoặc chỉ đóng vai trò thu thập lại dữ liệu công khai (SerpApi cho tìm phòng và giá vé máy bay, Firecrawl cho đọc trang web và tìm kiếm, Google Places bắn tới 16 lượt mỗi lần lập lịch chỉ để gợi ý quán ăn/cà phê quanh 10 khu vực quen thuộc ở Hà Giang, AddressKit cho danh sách xã/phường gần như cố định, và endpoint Petrolimex ẩn gọi trực tiếp lúc người dùng đang trò chuyện).

Sự phụ thuộc lớn vào API ngoài gây ra 4 vấn đề trực tiếp cho cả người đi du lịch lẫn Quản trị viên:
1. **Rủi ro gián đoạn và chi phí vận hành cao:** Hết hạn mức hoặc thiếu khóa SerpApi/Firecrawl khiến người đi không tra được giá phòng, vé máy bay hay thông tin tham khảo; mỗi lần lập lịch lại tiêu tốn nhiều lượt gọi Google Places Pro SKU.
2. **Độ trễ và dữ liệu thiếu bản địa:** Kết quả gợi ý quán ăn, homestay hay giá xe khách từ API tổng quát thường thiếu SĐT nhà xe/chủ homestay, thiếu giá đặc trưng vùng cao hoặc trả về trống ở các cụm xa thị trấn trung tâm Hà Giang.
3. **Không có công cụ quản trị minh bạch:** Quản trị viên không thể chủ động kích hoạt làm mới dữ liệu từ web đã triển khai trên Vercel, không xem được lịch sử thu thập, không kiểm tra hay ẩn bớt mục lỗi, và không thể khôi phục phiên bản dữ liệu cũ khi một nguồn web thay đổi cấu trúc.
4. **Hạn chế về tính tự chủ dữ liệu khi đánh giá hệ thống:** Hệ thống bị đánh giá phụ thuộc quá nhiều vào API bên thứ 3 cho phần dữ liệu miền du lịch, dù thực tế các nguồn công khai hợp lệ hoàn toàn có thể thu thập lịch sự, kiểm định và lưu trữ chủ động.

---

## Solution

Xây dựng một **Hệ thống Zero-API Polite Crawler thống nhất** vận hành thuần trên **Vercel Fluid Compute + Neon PostgreSQL** (không cần máy chủ VPS riêng), kết hợp trang quản trị **`/admin/crawler`** và lịch tự động hằng ngày, nhằm thay thế phần lớn các API dữ liệu trung gian bằng dữ liệu tự thu thập có kiểm định:

- **Thu thập dữ liệu có kỷ luật trên 7 miền dữ liệu du lịch** (từ các nguồn HTML/JSON công khai hợp lệ, tuân thủ nghiêm `robots.txt`, giới hạn tốc độ lịch sự theo từng tên miền, không vượt tường lửa chống bot hay CAPTCHA, không dùng LLM hay API thu thập hộ):
  1. **Xe khách & Tàu hỏa (`TRANSIT`)** cho 6 địa phương demo (Hà Nội, Hải Phòng, Thái Bình, Nghệ An, Đà Nẵng, TP. Hồ Chí Minh — lưu trữ DB Snapshot, kèm thời lượng chạy, giờ chiều đi/chiều về, loại xe, và nối thẳng vào `planAccessLeg`).
  2. **Homestay & Giá phòng Hà Giang (`LODGING`)** phủ đủ **10 cụm** (bao trọn 34/34 điểm đến `VISIBLE` thật trong cơ sở dữ liệu, kèm giờ nhận/trả phòng khi nguồn có ghi và cơ chế nới bán kính dự phòng từ `10 km` lên `15 km` cho các đỉnh núi/điểm hẻo lánh).
  3. **Vé máy bay về Nội Bài (`FLIGHTS`)** phủ **8 sân bay nội địa lớn** (`SGN`, `DAD`, `VII`, `HUI`, `CXR`, `DLI`, `VCA`, `PQC`), hiển thị thời gian bay, tần suất, khung giờ chuyến sớm nhất–muộn nhất, bảng giá 1 chiều và khứ hồi theo từng hãng kèm cơ chế **Hybrid theo ngày**: Cron `06:00` cào sẵn cửa sổ **>= 60 ngày tới** (tháng hiện tại + tháng kế tiếp) trong bản chụp `FLIGHTS`; khi người dùng chọn ngày xa hơn 60 ngày (tới 11 tháng tới) hoặc chiều về, hệ thống tự cào On-Demand theo `(chặng, tháng YYYY-MM)` kèm khóa singleflight + timeout `4.5s` và lưu vào bảng cache DB `flight_month_fare_cache` (TTL `24 giờ`, tự dọn trong Cron `06:00`). Giá đáy theo ngày luôn ghi rõ *"chưa gồm thuế phí"* và không cộng vào ngân sách tổng; giữ nguyên toàn bộ liên kết mở nhanh sang Google Flights, Skyscanner, Traveloka và trang chính hãng.
  4. **Quán ăn đặc sản, Cà phê & Chợ đêm Hà Giang (`DINING`)** phủ cùng **10 cụm Hà Giang**, có giờ mở cửa, món nổi bật, giá tham khảo, SĐT, thay thế tới 16 lượt gọi Google Places mỗi lịch trình.
  5. **Điểm tham quan & Check-in phụ (`ACTIVITIES`)** gồm các điểm check-in nhỏ, hang động/thác và chợ phiên vùng cao **đã lọc trùng hoàn toàn với danh mục Khám phá (`Destination` DB)**, kèm lịch họp chợ phiên, giờ mở cửa và giá vé tham khảo.
  6. **Thuê xe máy & Ô tô Hà Giang (`RENTALS`)** tổng hợp các cơ sở thuê xe tại TP Hà Giang & Đồng Văn (loại xe, giá/ngày, giờ mở cửa, SĐT, đánh dấu rõ chỗ nghỉ/tắm miễn phí sáng sớm sau xe đêm và giao xe gần bến).
  7. **Giá xăng vùng 2 (`FUEL`)** cập nhật hằng ngày từ nguồn công khai vào cơ sở dữ liệu thay vì gọi mạng trực tiếp trong lúc trò chuyện.
- **Loại bỏ thêm 2 phụ thuộc API lẻ:** Đóng gói tĩnh danh mục xã/phường tỉnh Tuyên Quang / Hà Giang (mã `08`, 23 KB) thay cho lời gọi mạng ngoài lúc Quản trị viên mở biểu mẫu địa điểm (kèm nút đồng bộ lại khi cần); thay chức năng đọc trang (`fetchPage`) của Firecrawl bằng bộ tải lịch sự tự xây và định tuyến tìm kiếm (`webSearch`) sang dữ liệu `Catalog snapshot` đang hoạt động kết hợp kho tài liệu RAG nội bộ khi không có khóa Firecrawl.
- **Giữ nguyên 5 hạ tầng lõi hợp lý:** OpenAI (LLM/Embedding), định tuyến & bản đồ (Google Maps *hoặc* Stadia Maps kèm cache ma trận đường bộ `destination_travel_time` và trần vận tốc đường đèo 40/50 km/h), Open-Meteo (thời tiết miễn phí không cần khóa), Cloudinary & Vercel Blob (lưu trữ tệp), và Nominatim (mã nguồn mở có cache DB).
- **Quản trị toàn diện trên `/admin/crawler`:** Cho phép Quản trị viên kích hoạt thu thập theo từng nhóm hoặc toàn bộ (header gọn 1 hàng, lưới trạng thái 4×2 cho 8 lĩnh vực), theo dõi nhật ký chạy từng dòng theo thời gian thực qua Server-Sent Events (SSE) trong khung đồng bộ sáng/tối có nút thu gọn, ẩn và xóa (giờ Việt Nam), kiểm tra trực quan toàn bộ dữ liệu đã thu thập qua **bảng 8 tab với bộ cột tách riêng theo từng lĩnh vực** (gồm cả `Xã/Phường 08` 124 đơn vị hành chính; tách riêng bảng Xe khách và Tàu hỏa; tách phẳng từng hãng bay; tách rõ Loại xe/Phòng, Giờ đi/Giờ về/Giờ mở cửa, Tiện ích sáng sớm, SĐT; kèm liên kết `Maps ↗`, `Nguồn ↗` và hộp `JSON gốc` đồng bộ sáng/tối có nút Sao chép / Tải `.json`), xem lịch sử các lượt chạy, bật/tắt từng nguồn, ẩn bền vững các bản ghi lỗi (`Crawler exclusion`), và khôi phục (`Rollback`) về phiên bản `Catalog snapshot` cũ chỉ bằng 1 thao tác.

---

## User Stories

### A. Người đi du lịch — Lưu trú, Vé máy bay, Xe/Tàu, Ẩm thực & Chi phí

1. As a signed-in traveler planning a Hà Giang trip in the Assistant, I want room reference prices and homestay suggestions near each overnight stop to load automatically without requiring any paid SerpApi key, so that I always receive real local lodging options with phone numbers and prices.
2. As a traveler staying near any of the 34 real `VISIBLE` catalog destinations (including mid-loop clusters like Sủng Là – Phố Bảng – Sà Phìn, Bắc Mê, Bản Phùng, Khâu Vai, Chiêu Lầu Thi, or Tây Côn Lĩnh), I want the lodging lookup to find relevant stays within `10 km` and automatically widen to `15 km` for remote mountain peaks while showing actual distance, so that no destination in the catalog returns empty lodging results.
3. As a traveler viewing a homestay suggestion card, I want to see the property name, room tiers and reference nightly price range, estimated total for my group size and stay nights, direct phone contact (`tel:`), address, and pre-filled quick-check links to Google Hotels, Booking.com, and Agoda, so that I can verify live room availability or call the host directly.
4. As a traveler starting from a southern or central city (TP. Hồ Chí Minh, Đà Nẵng, Nghệ An, Huế, Nha Trang, Đà Lạt, Cần Thơ, Phú Quốc), I want to see daily-updated reference one-way and round-trip airfares to Hà Nội (`HAN`) broken down by airline along with flight duration and daily frequency, so that I can compare flying against train or sleeper bus without needing SerpApi.
5. As a traveler checking flight prices for a specific departure date, I want the flight card to show the monthly daily-floor reference price when available with an explicit *"chưa gồm thuế phí"* disclaimer and NEVER fabricate specific flight numbers or exact departure timestamps, so that I am never misled by invented schedules.
6. As a traveler reviewing a flight card or access leg, I want one-click pre-filled links to Google Flights, Skyscanner, Traveloka, and official airline websites carrying my departure airport, dates, and passenger count, so that I can jump straight to live flight times and booking.
7. As a traveler reviewing my automated trip cost estimate after choosing to fly to Hà Nội, I want the server to inject the lowest all-in per-airline reference fare (never the tax-excluded daily calendar floor) into the cost breakdown, so that my estimated budget stays realistic and does not under-budget taxes and fees.
8. As a traveler with an itinerary proposal, I want lunch, dinner, cafe, and evening suggestions around my stops and overnight areas to load rapidly from Hà Giang's curated local dining catalog (featuring local dishes, cafes, and night markets), so that my timeline feels rich and authentic without waiting for 16 external Google Places calls.
9. As a traveler reading timeline side suggestions (`Nghỉ đêm`, `Ăn trưa gần đây`, `Tối nay`), I want each `Crawled reference item` card to stay clean without repetitive per-item source-origin badges cluttering every row, while keeping the single timeline-level unchecked disclaimer and *"Giá tham khảo, ứng dụng không đặt chỗ"* notice.
10. As a traveler who likes a crawled homestay or restaurant suggested by the Assistant, I want to pin it as a `Pinned item` onto my saved trip, so that I and my companions can keep track of our chosen lodging and eateries.
11. As a traveler editing or saving an itinerary, I want every `Crawled reference item` to remain strictly outside `Scheduled visit` slots and never affect `Itinerary validation`, so that the deterministic `Constraint Validator` continues to guarantee realistic opening hours and mountain driving times.
12. As a traveler asking the Assistant about an obscure landmark outside the crawled catalog or experiencing a medical emergency (`115`), I want the Assistant to fall back cleanly to Google Places (when configured) for unknown places and nearby hospitals/clinics, so that critical safety lookups remain reliable.
13. As a traveler reviewing estimated fuel costs for self-driving in Hà Giang, I want the cost calculator to read the daily-synced Zone 2 petrol price directly from the database snapshot without waiting on an external network request during chat, so that cost calculation is fast and stable.
14. As a traveler asking a question that triggers web lookup in the Assistant when Firecrawl is not configured, I want `webSearch` to search across active crawled travel snapshots and reviewed local RAG documents and `fetchPage` to safely read public HTTPS URLs via the built-in polite fetcher, so that research answers keep working with zero Firecrawl dependency.
15. As a traveler viewing reference prices (flights, fuel, coaches, homestays, dining), I want to see the exact update date (`DD/MM/YYYY`) and receive a gentle staleness notice whenever flight or fuel data is older than `3` days or transit, lodging, or dining data is older than `30` days, so that I know when to double-check live prices via the quick links without ever seeing a blank broken screen.
16. As a traveler opening the Assistant right after deployment, I want lodging (`hotels`) and flight (`flights`) reference lookups to be enabled by default using the Zero-API catalog, so that I can use them immediately without manual flag toggling.
17. As a traveler viewing a `Suggested trip` from TP. Hồ Chí Minh, Đà Nẵng, or Nghệ An, I want both the crawled coach/rail options and the daily-updated flight reference fares to align consistently with the quick booking links, so that comparing access legs is seamless across the entire app.

### B. Quản trị viên — Vận hành `/admin/crawler`, Kiểm định, Kiểm soát & Khôi phục

18. As an Admin, I want a dedicated navigation item (`Thu thập dữ liệu (Crawler)`) inside the Admin system menu leading to `/admin/crawler` protected by server-side `ADMIN` authorization, so that only authorized administrators can view or operate the crawler.
19. As an Admin on `/admin/crawler`, I want separate action buttons to run crawling for `Xe & Tàu` (`TRANSIT`), `Homestay` (`LODGING`), `Vé máy bay` (`FLIGHTS`), `Ẩm thực & Cà phê` (`DINING`), `Giá xăng` (`FUEL`), `Chạy hằng ngày` (`FLIGHTS + FUEL`), `Chạy toàn bộ` (`ALL`), and an on-demand `Đồng bộ xã/phường` action for province `08`, so that I can refresh exactly the dataset I need.
20. As an Admin triggering a crawl, I want to watch a live terminal-like console streaming each step via Server-Sent Events (`robots.txt` check, HTTP status `200`/`304`/`BLOCKED_BY_POLICY`, parsed record count, and progress `k/N`) directly from Vercel without persisting individual log lines to Neon, so that I have instant visibility while keeping Vercel and Neon compute usage minimal.
21. As an Admin inspecting crawled results, I want a 5-tab Data Inspector (`Xe & Tàu`, `Homestay`, `Vé máy bay`, `Ẩm thực & Cà phê`, `Giá xăng`) with search, cluster/province/type filters, direct source verification links (`sourceUrl ↗`), a raw JSON viewer, and a snapshot version selector, so that I can audit data accuracy against original websites in one click.
22. As an Admin discovering that a specific public source site broke its layout or became spam, I want to toggle individual source URLs on or off right inside `/admin/crawler`, so that problematic sources stop being crawled without code changes or redeploys.
23. As an Admin discovering that a single crawled homestay, restaurant, or operator closed down or parsed inaccurately, I want to hide that specific record via a persistent `Crawler exclusion` right from the Data Inspector (and unhide it later if needed), so that it stays hidden across future crawl runs without building manual field-level CRUD that conflicts with re-crawling.
24. As an Admin auditing past runs, I want a Crawl History table showing timestamp, target group, trigger source (`Admin` / `Cron` / `CLI`), operator identity, final status (`COMPLETED` / `FAILED`), source breakdown (`OK / Blocked / Error`), extracted item count, and duration, with a detail drawer showing per-URL status, SHA-256 content hashes, summary logs, and item-count diff against the prior snapshot.
25. As an Admin discovering a regression in the latest active snapshot, I want a one-click `Rollback` action on any retained prior `Catalog snapshot` to atomically reactivate it and invalidate runtime caches, so that I can restore clean data immediately.
26. As an Admin creating or editing a Hà Giang destination address, I want the commune autocomplete to load instantaneously from the bundled local province `08` snapshot with zero external network call to AddressKit, so that destination management never stalls when third-party address services are slow or offline.
27. As an Admin managing `/admin/settings`, I want to retain the ability to explicitly disable `hotels` or `flights` tools if needed, even though they default to enabled with the Zero-API catalog.

### C. Hệ thống tự động, Độ tin cậy, An toàn & Tuân thủ

28. As the automated daily Vercel Cron scheduler running at `06:00` Vietnam time (`23:00` UTC), I want to authenticate strictly via `CRON_SECRET`, run `FLIGHTS + FUEL` every day, and additionally run `TRANSIT + LODGING + DINING` every Sunday morning within one single Hobby-compatible cron entry, so that volatile fares and petrol prices refresh daily while stable catalogs refresh weekly.
29. As the crawler pipeline encountering a partial failure where one source times out or is blocked by `robots.txt`/WAF, I want `Source carry-forward` to preserve that source's last valid records from the previous active `Catalog snapshot` (flagged as carried forward/stale when past threshold), so that an entire Hà Giang cluster never disappears due to one flaky source.
30. As the snapshot publisher guarding production data quality, I want to validate every candidate payload with Zod and require its total item count to reach at least `60%` of the previous active snapshot before atomically promoting it to active, marking the job `FAILED` and retaining the prior active snapshot otherwise, so that broken parses never overwrite clean live data.
31. As the crawler admission gate preventing duplicate or overlapping runs, I want an exclusive running lock per target group (with a 6-minute stale lease timeout) and idempotency-key protection returning `409 Conflict` when a matching job is already running, so that concurrent Admin clicks or Cron overlaps never hammer external domains or corrupt snapshots.
32. As the storage hygiene routine preserving Neon free-tier disk limits, I want each completed run to automatically prune old history beyond the latest `10` `Catalog snapshot` versions per domain (always preserving the currently active snapshot) and the latest `100` `CrawlJob` rows.
33. As the application runtime serving travelers on a newly deployed environment or during a transient database hiccup, I want every catalog reader to serve from a short-lived in-memory cache backed by the active Neon `Catalog snapshot` (invalidated immediately on publish or rollback) and fall back seamlessly to bundled static JSON snapshots, so that the public site never renders empty catalogs during a demo.
34. As the polite web fetcher operating under academic and ethical crawling rules, I want to honor RFC 9309 `robots.txt` directives, enforce at least `1.2s` delay between sequential requests to the same domain while running distinct domains in parallel, detect anti-bot/CAPTCHA challenges and stop with `BLOCKED_BY_POLICY` without bypassing them, and enforce strict public-HTTPS + private-IP SSRF guards when used by `fetchPage`.

---

## Implementation Decisions

### 1. Phân ranh giới kiến trúc 2 tầng (Zero-API Crawler vs. 5 Hạ tầng lõi)
- **Tầng thu thập tự chủ (Zero-API):** Toàn bộ 5 nhóm dữ liệu (`TRANSIT`, `LODGING`, `FLIGHTS`, `DINING`, `FUEL`) và đồng bộ địa giới hành chính tỉnh `08` dùng chung một nền tảng crawler lịch sự, phân tích tất định tiếng Việt và lưu trữ `Catalog snapshot` trong PostgreSQL (kèm bản chụp JSON tĩnh dự phòng đóng gói trong ứng dụng).
- **Tầng hạ tầng lõi giữ nguyên:** OpenAI, Routing & Bản đồ (Google Maps *hoặc* Stadia Maps với cache `destination_travel_time` + trần tốc độ đường đèo 40/50 km/h), Open-Meteo, Cloudinary + Vercel Blob, và Nominatim (có cache). Không tự dựng OSRM và không thay khoảng cách đường bộ giữa các điểm tham quan bằng đường chim bay.
- **Bất biến được bảo toàn tuyệt đối:** `Constraint Validator`, `APPROVED_ACCESS_ROUTE_PRICES` (`ADR-52`), quyền sở hữu phía server, quy tắc Route Handler mỏng, không đặt phòng/thanh toán trực tiếp, và không để lộ khóa bí mật sang client.

### 2. Nâng cấp lõi Polite Fetcher & Bộ thay thế Firecrawl (`WebLookup`)
- Mở rộng bộ tải lịch sự để hỗ trợ **chạy song song theo từng tên miền** (trong khi vẫn giữ tuần tự cách nhau tối thiểu `1,2 giây` giữa các yêu cầu tới cùng một tên miền) và nhận **callback phát sự kiện tiến trình/nhật ký** phục vụ luồng SSE.
- Cung cấp adapter đọc trang web tự xây thay thế Firecrawl `/v2/scrape` cho `fetchPage`: kết hợp kiểm tra URL HTTPS công khai, phân giải DNS chống SSRF (chặn IP nội bộ/loopback/link-local), kiểm tra `robots.txt`, đọc giới hạn dung lượng, lọc thẻ HTML/script/style và làm sạch văn bản.
- Khi không có khóa Firecrawl, adapter tìm kiếm (`webSearch`) thực hiện tìm kiếm có xếp hạng trên toàn bộ các `Catalog snapshot` đang hoạt động (nhà xe, tàu hỏa, chặng bay, homestay, quán ăn, giá xăng) và kho tài liệu RAG đã duyệt (trả về tiêu đề, trích đoạn và URL nguồn công khai hợp lệ để `fetchPage` đọc sâu nếu cần; tuyệt đối không cào trang kết quả Google Search). Adapter Firecrawl cũ vẫn giữ nguyên ở trạng thái tùy chọn nếu có khóa.

### 3. Phạm vi, nguồn & bộ phân tích cho từng miền dữ liệu
- **`TRANSIT` (đã có lõi):** Giữ nguyên 6 địa phương demo (Hà Nội, Hải Phòng, Thái Bình, Nghệ An, Đà Nẵng, TP. Hồ Chí Minh) và tích hợp đọc/ghi qua lớp `Catalog snapshot` của DB (fallback bản JSON tĩnh hiện có).
- **`LODGING` (10 cụm Hà Giang — phủ 34/34 điểm `VISIBLE` thật trong DB):**
  - 10 cụm: (1) TP Hà Giang *(trung tâm, Thôn Tha, Hạ Thành, Cao Bồ/Phương Tiến)*, (2) Quản Bạ *(Tam Sơn, Nặm Đăm, Tráng Kìm)*, (3) Yên Minh, (4) Sủng Là · Phố Bảng · Sà Phìn, (5) Đồng Văn *(Phố cổ, TT Đồng Văn)*, (6) Lũng Cú *(Lô Lô Chải)*, (7) Mèo Vạc *(TT Mèo Vạc, Pả Vi, Khâu Vai)*, (8) Du Già, (9) Hoàng Su Phì *(TT Vinh Quang, Bản Phùng, Thông Nguyên/Hồ Thầu)*, (10) Bắc Mê *(TT Yên Phú)*.
  - Chuẩn hóa: mã định danh ổn định (`crawledId`), tên cơ sở, loại hình (`HOMESTAY` | `HOTEL` | `GUESTHOUSE`), mã cụm, địa chỉ, SĐT `tel:`, hạng phòng tiêu biểu, khoảng giá tham khảo VNĐ/đêm (min/max), tọa độ (từ trang chính chủ hoặc tiểu khu đã chuẩn hóa), URL nguồn gốc và thời điểm thu thập.
  - Cơ chế tra cứu (`HotelLookup`): lọc trong bán kính `10 km` bằng Haversine theo tọa độ điểm nghỉ đêm trong DB; nếu số kết quả bằng `0` (các đỉnh núi/điểm hẻo lánh), tự mở rộng bán kính dự phòng lên `15 km` và luôn trả đúng khoảng cách thực tế. Tính tổng theo số đêm và quy tắc chia phòng 2 khách/phòng hiện có. Giữ nguyên liên kết Google Hotels, Booking.com, Agoda.
- **`FLIGHTS` (8 sân bay về `HAN`):**
  - 8 chặng bay: `SGN`, `DAD`, `VII`, `HUI`, `CXR`, `DLI`, `VCA`, `PQC` → `HAN` từ các trang bảng giá công khai hợp lệ (`robots.txt` cho phép).
  - Chuẩn hóa mỗi chặng: mã sân bay đi/đến, thời gian bay trung bình, tần suất chuyến/ngày, khung giờ sớm nhất – muộn nhất, **bảng giá 1 chiều và khứ hồi theo từng hãng bay** (đã phản ánh giá thực tế phổ thông), và **bảng giá đáy theo từng ngày trong tháng** (đánh dấu rõ cờ `excludesTaxesAndFees = true`), URL nguồn gốc và ngày cập nhật.
  - Mở rộng hợp đồng kết quả chuyến bay & thẻ hiển thị (`FlightsCard`): hỗ trợ chế độ **bảng giá tham khảo theo hãng** song song với chế độ chuyến bay chi tiết cũ (không phá vỡ schema/test cũ và **tuyệt đối không tạo mã chuyến bay giả**). Giữ nguyên toàn bộ nút mở nhanh Google Flights, Skyscanner, Traveloka và trang chính hãng.
  - Tích hợp bảng chi phí (`planAccessLeg` / `estimateCosts`): tự động lấy **mức giá thấp nhất từ bảng theo hãng** (không lấy giá lịch tháng chưa gồm thuế phí) và ghi rõ ngày cập nhật.
- **`DINING` (10 cụm Hà Giang):**
  - Thu thập quán ăn đặc sản, nhà hàng, quán cà phê và chợ đêm trên cùng 10 cụm Hà Giang (tên, loại `RESTAURANT` | `CAFE` | `NIGHT_MARKET`, cụm, địa chỉ, món nổi bật, khoảng giá tham khảo, tọa độ, URL nguồn).
  - Cung cấp adapter tương thích giao diện `PlacesSearch` để phục vụ gợi ý hoạt động, ăn trưa và buổi tối quanh lịch trình (bán kính `3–8 km`, ưu tiên đọc từ `Catalog snapshot` trong DB < 5ms). Chỉ fallback sang Google Places (khi có khóa) đối với yêu cầu tìm địa danh lạ không khớp catalog hoặc tra cứu cơ sở y tế cấp cứu `115`.
- **`FUEL` (Giá xăng vùng 2):**
  - Thu thập giá xăng RON 95 / E5 RON 92 vùng 2 từ cổng Petrolimex JSON (kèm nguồn dự phòng HTML công khai hợp lệ) vào `Catalog snapshot`. Lớp đọc giá xăng của Trợ lý AI ưu tiên đọc từ DB snapshot (fallback giá tham khảo cứng khi DB trống).
- **Địa giới hành chính tỉnh `08` (`AddressKit`):**
  - Đóng gói bản chụp tĩnh danh mục xã/phường tỉnh Tuyên Quang / Hà Giang (mã `08`, 23 KB) làm nguồn đọc mặc định cho adapter địa chỉ Admin (0 yêu cầu mạng ngoài khi mở biểu mẫu), kèm tác vụ đồng bộ lại theo yêu cầu trong `/admin/crawler` (lưu vào snapshot khi có thay đổi).

### 4. Thiết kế cơ sở dữ liệu (Prisma Multi-file Schema độc lập)
Thêm một tệp schema chuyên biệt trong hệ thống Prisma multi-file và một migration bổ sung độc lập (không chạm vào các bảng/migration hiện có):
- **`CrawlJob` (`crawl_job`):** `id`, `target` (`TRANSIT` | `LODGING` | `FLIGHTS` | `DINING` | `FUEL` | `ADMIN_UNITS` | `DAILY` | `ALL`), `trigger` (`ADMIN` | `CRON` | `CLI`), `requestedById`, `idempotencyKey` (unique), `status` (`RUNNING` | `COMPLETED` | `FAILED`), `leaseExpiresAt` (6 phút), `sourcesTotal`, `sourcesOk`, `sourcesBlocked`, `sourcesError`, `carriedForwardCount`, `itemCount`, `diffSummary` (Json), `sourceAudit` (Json — trạng thái từng URL + SHA-256), `summaryLog` (Text), `startedAt`, `completedAt`.
- **`CrawledCatalogSnapshot` (`crawled_catalog_snapshot`):** `id`, `kind` (`TRANSIT` | `LODGING` | `FLIGHTS` | `DINING` | `FUEL` | `ADMIN_UNITS`), `version` (Int, tăng dần theo từng `kind`), `isActive` (Boolean), `payload` (JsonB đã vượt kiểm định Zod), `contentHash` (Char 64 — SHA-256), `sourceCount`, `itemCount`, `jobId` (FK tới `CrawlJob`), `crawledAt`, `createdAt`. Đảm bảo mỗi `kind` chỉ có tối đa một bản `isActive = true` khi cập nhật trong transaction.
- **`CrawlerSourceRule` (`crawler_source_rule`):** `sourceKey` (PK), `kind`, `url`, `label`, `enabled` (Boolean, mặc định `true`), `updatedById`, `updatedAt`.
- **`CrawlerItemExclusion` (`crawler_item_exclusion`):** `id`, `kind`, `itemKey` (unique theo `(kind, itemKey)`), `itemLabel`, `reason`, `excludedById`, `createdAt`.

### 5. Quy tắc công bố, Carry-Forward, Staleness, Khóa đồng thời & Dọn dẹp
- **Kiểm định & Công bố tự động:** Trước khi kích hoạt snapshot mới, payload phải pass Zod và có tổng `itemCount >= Math.ceil(previousActive.itemCount * 0.6)` (nếu đã có bản Active trước đó). Nếu không đạt → đánh dấu `CrawlJob` là `FAILED`, giữ nguyên bản Active cũ.
- **`Source carry-forward`:** Trong một lượt chạy, với mọi nguồn bật (`enabled = true`) trả về lỗi mạng/timeout/`BLOCKED_BY_POLICY`, pipeline sao chép lại các mục hợp lệ thuộc đúng nguồn đó từ bản Active trước (gắn cờ `carriedForward = true` và giữ nguyên `fetchedAt` cũ của mục đó) trước khi tổng hợp snapshot mới. Nguồn bị Admin tắt (`enabled = false`) không được carry-forward.
- **Lọc `Crawler exclusion`:** Áp dụng tại lớp đọc catalog (không phá vỡ dữ liệu gốc trong snapshot) để Admin có thể bật/ẩn lại ngay lập tức mà không cần chạy crawl lại.
- **Chính sách dữ liệu cũ (`Staleness`):** Mọi response đọc catalog trả kèm `crawledAt` và cờ `isStale`: `true` khi tuổi dữ liệu `> 3 ngày` (`FLIGHTS`, `FUEL`) hoặc `> 30 ngày` (`TRANSIT`, `LODGING`, `DINING`). Giao diện luôn hiển thị dữ liệu + ngày cập nhật `DD/MM/YYYY` và chỉ gắn câu lưu ý nhẹ khi `isStale = true`.
- **Khóa đồng thời:** Khi bắt đầu job, kiểm tra trong transaction có `CrawlJob` nào đang `RUNNING` với `leaseExpiresAt > now` trùng `target` (hoặc trùng với `ALL`/`DAILY` giao nhau) không; nếu có → trả `409 Conflict` kèm thời điểm bắt đầu job đang chạy. Hỗ trợ `Idempotency-Key` chống bấm trùng.
- **Dọn dẹp tự động (Retention):** Sau mỗi job kết thúc, dọn các `CrawledCatalogSnapshot` không `isActive` vượt quá `10` phiên bản gần nhất mỗi `kind`, và dọn các `CrawlJob` vượt quá `100` bản ghi gần nhất (không xóa job đang được snapshot còn giữ tham chiếu).

### 6. Hợp đồng API, Cron & Giao diện Người dùng / Admin
- **Các Route Handler mỏng (kiểm tra phiên + vai trò `ADMIN` phía server):**
  - `GET /api/admin/crawler/overview`: trả trạng thái các snapshot đang active (5 nhóm + `ADMIN_UNITS`), danh sách các phiên bản snapshot còn lưu, danh sách nguồn `CrawlerSourceRule`, danh sách `CrawlerItemExclusion`, và lịch sử `CrawlJob` gần nhất.
  - `GET /api/admin/crawler/snapshot`: đọc chi tiết dữ liệu của 1 `kind` theo `version` (mặc định bản `isActive`) để hiển thị trên Data Inspector (bao gồm cả mục đang bị ẩn kèm cờ `excluded` để Admin quản lý).
  - `POST /api/admin/crawler/run`: nhận `{ target, idempotencyKey }`, kiểm tra khóa `409`, chạy trực tiếp trên Vercel Fluid Compute (`maxDuration = 300`, Node.js runtime) và trả luồng `text/event-stream` (SSE) phát từng sự kiện `log`, `progress`, `done`, `error`.
  - `POST /api/admin/crawler/rollback`: kích hoạt lại nguyên tử một `snapshotId` cũ cho đúng `kind` và xóa cache bộ nhớ.
  - `PATCH /api/admin/crawler/sources`: bật/tắt `enabled` cho một `sourceKey`.
  - `POST /api/admin/crawler/exclusions` & `DELETE /api/admin/crawler/exclusions`: thêm/gỡ một `Crawler exclusion` theo `(kind, itemKey)` và xóa cache bộ nhớ.
- **Endpoint Cron tự động:**
  - `GET /api/cron/crawler`: kiểm tra nghiêm `Authorization: Bearer ${CRON_SECRET}` (trả `401` nếu thiếu/sai); tính thứ trong tuần theo múi giờ `Asia/Ho_Chi_Minh`: ngày thường chạy `DAILY` (`FLIGHTS` + `FUEL`), riêng Chủ Nhật chạy `ALL` (`TRANSIT` + `LODGING` + `FLIGHTS` + `DINING` + `FUEL`).
  - Cấu hình 1 cron duy nhất trong cấu hình triển khai Vercel: lịch `"0 23 * * *"` (tương ứng `06:00` sáng giờ Việt Nam hằng ngày).
- **Cài đặt mặc định & Giao diện người dùng:**
  - Trong lớp cấu hình ứng dụng runtime, `hotels` và `flights` mặc định bật (`true`) khi dùng Zero-API catalog (chỉ tắt khi Admin Settings hoặc biến môi trường chủ động đặt `false`).
  - Giao diện gợi ý timeline (`LODGING`, `MEAL`, `EVENING`) và `Pinned item` hỗ trợ `Crawled reference item` (dùng mã định danh ổn định không phụ thuộc Google `placeId`), giữ giao diện gọn **không gắn nhãn nguồn rườm rà lên từng thẻ** (nhưng giữ dòng lưu ý chung về dữ liệu tham khảo và hiển thị đầy đủ `sourceUrl` trên `/admin/crawler`).
  - Bổ sung mục điều hướng `Thu thập dữ liệu (Crawler)` trong menu Quản trị hệ thống dẫn tới `/admin/crawler` gồm 3 khu vực: Điều khiển + Console SSE realtime, Data Inspector 5 tab (lọc/tìm, mở nguồn gốc, JSON thô, ẩn mục), và Quản lý nguồn + Lịch sử chạy + Rollback 1 bấm.

---

## Testing Decisions

### Nguyên tắc viết kiểm thử
- Chỉ kiểm thử **hành vi đầu ra bên ngoài (external behavior)** qua các đường nối (seams) bậc cao nhất; không kiểm thử chi tiết nội bộ (không assert tên hàm helper nội bộ hay thứ tự lệnh SQL riêng lẻ).
- Dùng HTML/JSON fixture mô phỏng nguồn thật đi qua transport giả (không gọi mạng Internet thật trong bộ test tự động CI) và đồng hồ tiêm được (`now`) để kiểm thử tất định ngưỡng staleness, lease timeout và lịch Chủ Nhật vs. ngày thường.
- Bảo toàn 100% các bộ unit test hiện có của SerpApi, Firecrawl, Google Places, AddressKit, Petrolimex, Feature Matrix và Constraint Validator.

### 4 đường nối kiểm thử (Testing Seams — ưu tiên đường nối sẵn có)

1. **Đường nối Pipeline Crawler & Snapshot Store (tái sử dụng seam `PoliteFetcher` với `fetch` tiêm vào + kho lưu trữ/DB test):**
   - Kiểm thử end-to-end 5 miền (`TRANSIT`, `LODGING`, `FLIGHTS`, `DINING`, `FUEL`) + `ADMIN_UNITS`: chặn đúng `robots.txt` và trang thử thách anti-bot (`BLOCKED_BY_POLICY`), chạy song song khác domain nhưng giữ delay `>= 1,2s` cùng domain, parse chuẩn giá VNĐ/SĐT/lịch ngày chưa gồm thuế phí, `Source carry-forward` khi 1 nguồn lỗi, từ chối công bố khi tổng bản ghi `< 60%` bản cũ, áp dụng `Crawler exclusion`, khóa đồng thời `409 Conflict` + tự nhả sau lease 6 phút, Rollback nguyên tử, và tự dọn quá 10 snapshot / 100 job.
   - *Prior art trong codebase:* bộ test `transit-crawler` và `transit-catalog`.
2. **Đường nối Runtime Provider & Công cụ Trợ lý AI (tái sử dụng trực tiếp các seam `HotelLookup`, `FlightLookup`, `PlacesSearch`, `WebLookup`, `FuelPriceLookup` và luồng công cụ chat):**
   - Kiểm thử: lọc homestay 10 cụm theo bán kính `10 km` và tự nới `15 km` cho điểm hẻo lánh; `FlightsCard` hiển thị bảng giá hãng + ghi chú lịch ngày *"chưa gồm thuế phí"* + không bịa mã chuyến bay + nạp đúng giá bảng hãng vào `estimateCosts`; gợi ý `DINING` quanh điểm dừng/nghỉ đêm không gọi Google Places, vẫn fallback Google Places cho địa danh lạ & cấp cứu `115`; gắn gợi ý và `Pinned item` bằng `Crawled reference item` mà không lọt vào `Scheduled visit` / `Constraint Validator`; `fetchPage` qua `PoliteFetcher` (chống SSRF) & `webSearch` tìm trên Snapshot + RAG khi thiếu Firecrawl; gắn cờ staleness `> 3 ngày` / `> 30 ngày`; tự fallback sang JSON tĩnh khi DB trống hoặc lỗi.
   - *Prior art trong codebase:* các bộ test `tripsage-extra-tools`, `tripsage-activities`, `tripsage-web`, `tripsage-fuel-price`, `tripsage-feature-matrix`, `tripsage-d12-d13-display`.
3. **Đường nối HTTP Route Handler cho Admin & Cron (tái sử dụng mẫu test route handler tiêm dependencies):**
   - Kiểm thử: chặn `401`/`403` với tài khoản không phải `ADMIN` trên mọi route `/api/admin/crawler/*`; chặn `401` khi sai/thiếu `CRON_SECRET` trên `/api/cron/crawler`; kiểm tra phân nhánh ngày thường (`FLIGHTS + FUEL`) vs. Chủ Nhật (`ALL`) theo giờ `Asia/Ho_Chi_Minh`; kiểm tra `Idempotency-Key` và `409 Conflict`; kiểm tra luồng SSE phát đủ các sự kiện tiến trình và kết thúc sạch; kiểm tra Rollback, bật/tắt nguồn và thêm/gỡ `Crawler exclusion`.
   - *Prior art trong codebase:* các bộ test route `admin/settings` và `admin/rag-documents`.
4. **Đường nối Tra cứu Xã/Phường Admin (tái sử dụng seam `createAddressKitAdapter`):**
   - Kiểm thử tìm kiếm xã/phường tỉnh `08` hoạt động hoàn toàn từ bản chụp cục bộ với `0` lượt gọi mạng ngoài và giữ nguyên định dạng tìm kiếm không dấu/có dấu.
   - *Prior art trong codebase:* bộ test `addresskit`.

---

## Out of Scope

- **Không đặt vé, đặt phòng hay xử lý thanh toán** bên trong ứng dụng (chỉ hiển thị thông tin tham khảo, SĐT liên hệ và liên kết mở nhanh sang đối tác ngoài).
- **Không vượt tường lửa chống bot, Cloudflare Turnstile, CAPTCHA hoặc đăng nhập kín**; không scrape các nền tảng OTA đóng (`Booking.com`, `Agoda`, `Traveloka`, `Airbnb`), trang kết quả Google Search hay trang hãng hàng không có bảo vệ WAF.
- **Không tự dựng hạ tầng VPS riêng hay routing engine OSRM/Valhalla**; khoảng cách đường bộ giữa các điểm tham quan tiếp tục dùng Routing API có cache DB `destination_travel_time`.
- **Không xây dựng biểu mẫu CRUD chỉnh sửa tay từng trường giá/SĐT/giờ chạy** của các bản ghi đã crawl trên Admin (chỉ bật/tắt nguồn, ẩn bản ghi lỗi `Crawler exclusion` và Rollback snapshot để tránh xung đột khi crawl lại).
- **Không đưa `Crawled reference item` vào danh sách `Destination` chính thức hay `Scheduled visit`** và không thay đổi quy tắc đánh giá tất định của `Constraint Validator`.
- **Không lưu lịch sử log từng dòng vào bảng DB riêng** (log từng dòng chỉ stream realtime qua SSE; DB chỉ lưu `summaryLog` và `sourceAudit` tóm tắt một lần khi kết thúc lượt chạy).
- **Không chỉnh sửa hay merge các tệp uncommitted thuộc nhánh khác** (`in-trip-safety-notifications-and-live-group`).

---

## Further Notes

- **Biến môi trường triển khai mới duy nhất trên Vercel:** Cần cấu hình thêm `CRON_SECRET` trên Vercel Dashboard (Preview/Production) để xác thực các lượt gọi tự động từ Vercel Cron lúc `06:00` sáng giờ Việt Nam. Migration Prisma được thực thi tự động trong lệnh build hiện hành của Vercel.
- **Rủi ro IP cloud tại vùng `sin1`:** Một số trang web nội địa nhỏ có thể lọc IP máy chủ cloud ở Singapore; cơ chế `BLOCKED_BY_POLICY` + `Source carry-forward` + bản chụp JSON tĩnh dự phòng đảm bảo dịch vụ không bao giờ bị gián đoạn hay mất dữ liệu khi trình diễn.
- **Lộ trình triển khai đề xuất gồm 4 chặng độc lập** (kiểm thử unit test + typecheck sạch sau mỗi chặng):
  1. **Chặng 1:** Schema DB + Migration (`crawler.prisma`), nâng cấp lõi `PoliteFetcher` song song theo domain + SSE + thay `fetchPage`, Crawler `FUEL`, và snapshot tĩnh `AddressKit` tỉnh `08`.
  2. **Chặng 2:** Crawler `LODGING` (10 cụm Hà Giang, nới bán kính `10 km → 15 km`) + Crawler `FLIGHTS` (8 sân bay về `HAN`, bảng giá theo hãng + lịch ngày chưa thuế phí + nạp chi phí) + bật mặc định `hotels`/`flights`.
  3. **Chặng 3:** Crawler `DINING` (10 cụm Hà Giang) + tích hợp `PlacesSearch` ưu tiên DB (fallback Google Places cho điểm lạ / cấp cứu `115`) + hỗ trợ `Crawled reference item` trên timeline/`Pinned item` + `webSearch` cục bộ thay Firecrawl.
  4. **Chặng 4:** Route handlers `/api/admin/crawler/*` & `/api/cron/crawler`, cấu hình Vercel Cron, giao diện `/admin/crawler` (Console SSE realtime, Data Inspector 5 tab, Lịch sử, Nguồn, `Crawler exclusion`, Rollback) + gắn menu quản trị.

---

## Phụ lục cập nhật `ADR-71` (03/12/2026) — OpenStreetMap Overpass, Auto-Geocode Tất định & `Persisted map URL`

### 1. Mục tiêu mở rộng
Khắc phục 3 hạn chế của bản `ADR-69` ban đầu trên 4 miền địa điểm (`LODGING`, `DINING`, `ACTIVITIES`, `RENTALS`):
1. Bản chụp chỉ lưu tọa độ tâm cụm (khiến khoảng cách Haversine trong cùng cụm bị bằng nhau) và chưa lưu `googleMapsUrl` trong DB (trước đây dựng tạm ở FE `/admin/crawler`).
2. Dữ liệu chỉ cào từ bài blog *"Top 10–15"* nên nhiều cụm ngoài TP Hà Giang và Đồng Văn bị thưa (vd Bắc Mê `0` quán ăn, Yên Minh `2` homestay).
3. `PlacePreviewModal` bị rớt về khung lỗi khi tắt `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` để chuyển sang Stadia Maps, và `HotelsCard` / `TimelineSuggestion` chưa mang theo tọa độ & liên kết Google Maps đã lưu.

### 2. Kiến trúc & Logic Auto-Geocode 4 lớp (phục vụ tài liệu kỹ thuật & slide logic)
- **Nguồn dữ liệu mở OpenStreetMap Overpass (`0` API key, ODbL 1.0, xoay vòng mirror dự phòng, bật/tắt được trên `/admin/crawler` + `Source carry-forward`):**
  - Truy vấn 1 lần toàn vùng Hà Giang (`22.15..23.40`, `104.30..105.58`) cho 4 miền; lọc bỏ tên chữ Hán sát biên giới, tên rác chung chung (`< 3` ký tự, `"Market"`, `"Bia Hoi"`), trừ trùng 34 điểm Explore DB, và gán về cụm gần nhất (`<= 25 km`).
  - Gộp thông minh **Blog ↔ OSM**: khi trùng tên cùng cụm, giữ nguyên giá/món đặc sản/hạng phòng/SĐT của Blog và thừa hưởng tọa độ GPS thật từ OSM (`coordinateSource = "OSM_OVERPASS"`). Khi tra cứu cho khách, luôn ưu tiên xếp mục có giá từ Blog lên trước.
- **Phễu Auto-Geocode tất định (`crawler-geocoder.ts`, không dùng Google Maps API key, không dùng AI đoán tọa độ):**
  1. **Tầng 0 — Kế thừa snapshot cũ:** cùng `itemKey` và `address` không đổi → tái dùng tọa độ cũ (`0` request).
  2. **Tầng 1 — Cache DB `crawler_geocode_cache`:** tra theo `queryHash` (`SHA-256` chuẩn hóa từ `name + address + clusterId`), TTL **90 ngày** cho kết quả khớp (`HIT`) và **14 ngày** cho không khớp (`MISS`), tự dọn bản ghi hết hạn trong Cron `06:00`.
  3. **Tầng 2 — Bóc trực tiếp từ HTML bài viết (`HTML_LINK`):** trích link/iframe Google Maps có sẵn (`@lat,lng`, `?q=lat,lng`, `!3dLAT!4dLNG`).
  4. **Tầng 3 — API định vị địa lý theo thác truy vấn (Query Cascade):** làm sạch địa chỉ blog (cắt ghi chú trong ngoặc, `"cách bến xe..."`, SĐT dính cuối), gọi **Stadia Geocoding v2** (`boundary.rect` Hà Giang) → nếu trượt fallback **Nominatim/OSM** (`>= 1,1s/lượt`, khóa `viewbox` Hà Giang). Với mục thiếu `address`, vẫn thử theo `<name>, <clusterName>, Hà Giang`.
  5. **Tầng 4 — Bộ lọc kiểm định 4 lớp (Sanity Gate):** chỉ nhận tọa độ khi thỏa đồng thời:
     - Nằm trong khung Hà Giang (`22.0..23.5`, `104.2..105.7`);
     - Là tọa độ điểm/địa chỉ/đường cụ thể (**loại bỏ** `precision = "centroid"` và `layer` cấp `locality`/`county`/`region`);
     - Khoảng cách Haversine tới tâm cụm đã gán **`<= 25 km`**;
     - Khớp định danh thực tế (tên `poi`/`venue` trả về phải trùng từ khóa đặc trưng với tên mục crawl; kết quả `address`/`street` phải khớp tên đường trong địa chỉ gốc).
     - Nếu trượt → lưu `MISS` (14 ngày) và giữ an toàn `Cluster fallback coordinate` (`coordinateSource = "CLUSTER_FALLBACK"`).
  - **Bảo vệ giới hạn `300s` Vercel:** tối đa **60 mục chưa có cache / lượt crawl web hoặc Cron**; nạp đầy toàn bộ catalog ban đầu bằng script backfill 1 lần.
- **Tách vai trò `latitude/longitude` vs `googleMapsUrl` lưu sẵn trong DB:**
  - `latitude`/`longitude`: tính khoảng cách Haversine, lọc bán kính gần điểm dừng và nhúng iframe xem nhanh.
  - `googleMapsUrl`: lưu trực tiếp trong JSON snapshot (giữ link Google Maps gốc trong bài nếu hợp lệ, hoặc chuẩn hóa `https://www.google.com/maps/search/?api=1&query=<Tên>, <Địa chỉ/Cụm>, Hà Giang`) để mở đúng thẻ quán/homestay có ảnh & đánh giá.
- **Tích hợp Hành trình & `/admin/crawler`:**
  - Truyền `latitude`, `longitude`, `address`, `googleMapsUrl`, `coordinateSource` qua `ExternalPlaceSuggestion` → `TimelineSuggestion["place"]` & `HotelsPart["hotels"][]`; gắn link **`Google Maps ↗`** trên `HotelsCard`.
  - `PlacePreviewModal` tự fallback sang iframe không cần API key khi không có `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`: nhúng theo `lat,lng` đối với `Geocoded coordinate` và theo `Tên, Địa chỉ/Cụm, Hà Giang` đối với `Cluster fallback coordinate`.
  - `/admin/crawler` dùng trực tiếp `googleMapsUrl` từ DB, hiển thị tọa độ + huy hiệu `Đã định vị` / `Tâm cụm` và bộ lọc nhanh *"Chưa định vị"*.
  - Bảo toàn tuyệt đối ranh giới `ADR-69`: không biến `Crawled reference item` thành `Scheduled visit`, không đi qua `Constraint Validator` và không vẽ thêm marker chưa kiểm định lên `ItineraryMap`.

---

## Phụ lục 3: Khóa ghim tuyệt đối bằng Google Places Text Search Pro, lọc rác & Ghim đè tay cho Admin (`ADR-72`)

- **Mục tiêu:** Loại bỏ hiện tượng lệch 100–550m giữa ghim OSM và Google Maps, mở thẳng đúng 1 thẻ địa điểm duy nhất thay vì danh sách kết quả, xóa lỗi mở rỗng do xung đột tên tỉnh cũ (`Hà Giang` ↔ `Tuyên Quang`), lọc bản ghi rác blog/OSM và cho phép Quản trị viên ghim đè link Google Maps thủ công bền vững qua các lần cào sau.
- **Thứ tự ưu tiên định vị (`coordinateSource`):**
  1. `ADMIN_PIN`: Bản ghi `crawler_item_override` do Admin dán tay trên `/admin/crawler` (hiệu lực ngay khi đọc `readActiveCatalog` & bảo toàn ở Bước `-1` mọi lần cào sau).
  2. `GOOGLE_PLACES`: Đối chiếu 1 lần bằng **Google Places API (New) Text Search Pro** (`places.id, displayName, formattedAddress, location, googleMapsUri, types`, nằm trong **5.000 lượt miễn phí/tháng = \$0**), khoanh vùng bằng `locationRestriction.rectangle` theo cụm để không bị ảnh hưởng bởi thay đổi tên hành chính `Hà Giang` / `Tuyên Quang`. Lưu `googlePlaceId` và link chính chủ `query_place_id` vĩnh viễn; `lat/lng` từ Google áp TTL 30 ngày trong `crawler_geocode_cache` đúng Google Maps Platform ToS; giới hạn tối đa **40 lượt/lần chạy web/Cron**.
  3. `HTML_LINK` → `OSM_OVERPASS` → `STADIA` → `NOMINATIM` → `CLUSTER_FALLBACK` (giữ nguyên toàn bộ lớp dự phòng `ADR-71`).
- **Chống link mở không ra:** Nếu mục có `googlePlaceId`, dùng `https://www.google.com/maps/search/?api=1&query=<Tên>&query_place_id=<id>`. Nếu Google Places xác nhận không có thẻ quán nhưng đã có tọa độ GPS thật (OSM/Stadia/HTML), mở thẳng tọa độ `query=<lat>,<lng>` thay vì tìm chữ rỗng. Với mục `CLUSTER_FALLBACK`, rút gọn query còn `<Tên sạch>, <Tên cụm>`.
- **API quản trị:** `PUT /api/admin/crawler/overrides` và `DELETE /api/admin/crawler/overrides` (yêu cầu quyền `admin`, kiểm tra same-origin, tự giải mã link rút gọn `maps.app.goo.gl` theo danh sách host Google an toàn chống SSRF, trích tự động tọa độ `!3d...!4d...` / `@lat,lng` trong khung Hà Giang, xóa cache tức thì).
