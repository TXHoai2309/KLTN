# 22 — Điểm đến mới và dàn đều ngày cho chuyến đi gợi ý (DATA-02, 30/11/2026)

Phạm vi: story [DATA-02](../stories/DATA-02.md), spec §Vòng 3 S2–S4. Chỉ ghi **DB Development** (`ep-purple-pond-b3xujb8o`); không chạy gì trên Production. Cách làm giống file [19](19-destination-data-verification-2026-11-30.md): tọa độ lấy từ node OpenStreetMap, nội dung lấy từ báo chính thống có ngày đăng; giá trị không có nguồn thì ghi **"không có nguồn"** (là ước lượng). Ngày truy cập mọi nguồn: **30/11/2026**.

SQL: [22-destination-data-2026-11-30.sql](22-destination-data-2026-11-30.sql) (đã chạy trên Dev).

## 1. Vì sao cần điểm mới

Đo 12 lịch trên ngày mẫu (định tuyến Google, như trang Dev đang dùng): phần lớn các ngày kết thúc 10:00–13:00. Vùng thiếu điểm nặng nhất là **Hoàng Su Phì / Chiêu Lầu Thi** (chỉ có 2 điểm, nên lịch "Ruộng bậc thang Hoàng Su Phì 3 ngày" có ngày 1 chỉ ở TP Hà Giang tới 10:55 và ngày 3 chỉ có Chiêu Lầu Thi) và **TP Hà Giang** (Núi Cấm, Hạ Thành).

Đã tìm nhưng **không thêm** vì không có tọa độ có nguồn:
- Cổng trời Thượng Sơn (VnExpress 09/08/2024 có nhắc, trên đường TP Hà Giang – Hoàng Su Phì): không có node OSM mang tên; các điểm ngắm OSM gần Thượng Sơn không có tên.
- Bản Luốc, Sán Sả Hồ, Nậm Hồng (Hoàng Su Phì): có trong báo, nhưng OSM chỉ có node hành chính cấp xã, không có điểm ngắm hay làng du lịch.
- Phìn Hồ (chè Shan tuyết, Thông Nguyên): báo ghi cách trung tâm Hoàng Su Phì hơn 35 km; node OSM "Khu Du lịch Dược liệu Tả Phìn Hồ" không chắc là cùng nơi.
- Căng Bắc Mê vẫn thiếu giờ mở cửa nên vẫn chưa có lịch Bắc Mê.

Tây Côn Lĩnh có node OSM (11611745264) nhưng theo Q24 chỉ dùng để demo, không đưa vào lịch.

## 2. Ruộng bậc thang Bản Phùng (`hg-data02-ruong-bac-thang-ban-phung`)

| Trường | Giá trị | Nguồn | Độ tin cậy |
|---|---|---|---|
| Tọa độ | 22.787874, 104.5851111 (OSM node 4739889869, tourism=viewpoint "Điểm chụp ảnh bản Phùng") | https://www.openstreetmap.org/node/4739889869 | cao (OSM) |
| Di tích | Bản Phùng là một trong 11 xã có ruộng bậc thang thuộc di tích quốc gia danh lam thắng cảnh (675 ha) | Nhân Dân, Lữ Mai, 18/01/2025: https://nhandan.vn/hoang-su-phi-mien-ruong-bac-thang-ky-ao-post856598.html | cao |
| Giờ đẹp | Ngắm bình minh từ khoảng 5 giờ | VnExpress, Tâm Anh, 09/08/2024: https://vnexpress.net/48-gio-o-hoang-su-phi-4779015.html | cao |
| Tháng đẹp | Lúa chín khoảng 2/9 – 10/10 → `bestMonths` = 9, 10 | VnExpress như trên | cao |
| Lưu ý | Mỏm đá như sừng trâu trên ruộng là mộ người La Chí, không giẫm lên | VnExpress như trên | cao |
| Giờ mở cửa | 05:00–18:30 mọi ngày: điểm ngắm ven đường công cộng, giờ mở theo nguồn bình minh; giờ đóng **không có nguồn** (như các điểm ven đường ở file 19) | — | ước lượng |
| Thời gian tham quan | 90 / 45 phút: **không có nguồn** | — | ước lượng |
| Giá vé | Không thấy nguồn nào nêu vé | không có nguồn | — |
| Khu vực | Hoàng Su Phì (thị trấn nghỉ đêm gần nhất trong `OVERNIGHT_TOWN_CENTERS`) | — | — |

## 3. Làng du lịch cộng đồng thôn Tha (`hg-data02-thon-tha`)

| Trường | Giá trị | Nguồn | Độ tin cậy |
|---|---|---|---|
| Tọa độ | 22.8341861, 104.947372 (OSM node 14211665901, tourism=information "Community Tourism Thon Tha") | https://www.openstreetmap.org/node/14211665901 | cao (OSM) |
| Địa chỉ | Thôn Tha, phường Hà Giang 1, tỉnh Tuyên Quang | Báo Văn hóa, Bạch Nguyệt, 02/08/2026: https://baovanhoa.vn/du-lich/bai-1-thon-tha-binh-yen-duoi-nhung-tang-may-252850.html | cao |
| Mô tả | Gần như toàn bộ cư dân là người Tày; hơn một trăm nhà sàn; khách ăn cơm cùng gia đình, xem hát Then, đàn Tính | Báo Văn hóa như trên | cao |
| Danh hiệu | Làng du lịch cộng đồng tốt nhất năm 2025 (VITA Awards 2026, Hiệp hội Du lịch Việt Nam) | Báo Văn hóa như trên | cao |
| Khoảng cách | Khoảng 5 km từ trung tâm TP Hà Giang về phía cửa khẩu Thanh Thủy | Vietnam News: https://vietnamnews.vn/life-style/875313/discovering-peaceful-tha-village-in-ha-giang.html | vừa (không ghi ngày) |
| Giờ mở cửa | 07:00–17:00 mọi ngày: **không có nguồn** (như Hạ Thành) | — | ước lượng |
| Thời gian tham quan | 120 / 60 phút: **không có nguồn** | — | ước lượng |
| Khu vực | TP Hà Giang | — | — |

Cả hai điểm hiện ngay (`VISIBLE`) theo Q21. `locationVerified = false` (tọa độ OSM, chưa đối chiếu thực địa), giống seed 17.

## 4. Định tuyến

Stadia báo `429 Over account quota` (30/11/2026), nên `populate-destination-travel-time.mts` không nạp được cặp nào (148 cặp Phố Bảng cũ và các cặp của 2 điểm mới). Cổng kiểm tra trong `seed-reference-itineraries.mts` có thêm cờ `--routes=google`: chỉ dùng Google, không dùng thời gian Stadia đã lưu, đúng như trang web đang làm khi nhà cung cấp định tuyến là Google. Khi có lại hạn mức Stadia: chạy `populate-destination-travel-time.mts`.

## 5. Kết quả dàn đều (ngày mẫu, định tuyến Google)

Quy ước: một ngày tham quan "đủ" khi kết thúc từ khoảng 15:00. Ngày kết thúc sớm hơn phải có lý do trong ghi chú ngày: bắt đầu từ 5–6 giờ (săn mây, chợ phiên), chặng dài, ngày nghỉ ngơi, hoặc ngày cuối còn chặng về. Không có ngưỡng nào trong code (S4).

| Lịch | Thay đổi | Ngày kết thúc trước 15:00 (lý do ghi trong ghi chú) |
|---|---|---|
| Cung đường Hạnh Phúc 3 ngày | +Nặm Đăm, Lùng Tám (N1); +Chín Khoanh, Phố Bảng (N2) | N3 13:51 (ngày cuối) |
| Săn mây Mã Pì Lèng 3 ngày | +Bắc Sum, Nặm Đăm (N1); +Dinh họ Vương (N2); +Pả Vi Hạ (N3) | N3 12:18 (từ 5 giờ, ngày cuối) |
| Săn mây Chiêu Lầu Thi 2 ngày | +Bản Phùng (N1) | N1 14:23 (chặng 120 km lên Hoàng Su Phì); N2 09:48 (từ 5 giờ, ngày cuối) |
| Bản làng Quản Bạ 2 ngày | +thôn Tha, Núi Đôi (N1) | N2 14:44 (ngày cuối) |
| Chợ phiên Đồng Văn | +Phố Cáo, Chín Khoanh, Phố Bảng, phố cổ (N1); +Mã Pì Lèng (N2); N3 thành Nho Quế, Pả Vi Thượng, Mèo Vạc | N2 14:44 (từ 6 giờ); N3 14:31 (ngày cuối) |
| Chợ phiên Mèo Vạc | +Sông Nho Quế, thị trấn Mèo Vạc (N1); bỏ Lô Lô Chải ở N2 (không kịp giờ) | — |
| Nhẹ nhàng về Du Già 3 ngày | Dàn lại: N1 thôn Tha → Núi Đôi; N2 Nặm Đăm, Lùng Khúy (ngày nghỉ); N3 Lùng Tám → Thác Du Già | N2 12:28 (ngày nghỉ ngơi); N3 14:46 (ngày cuối) |
| Những điểm nổi tiếng 2 ngày | +Pả Vi Thượng (N2) | — |
| Cực Bắc Lũng Cú 2 ngày | +Phố Cáo, Chín Khoanh, Phố Bảng (N1); +Mã Pì Lèng (N2) | — |
| **Ruộng bậc thang Hoàng Su Phì** | **Rút từ 3 xuống 2 ngày** (S3: không đủ điểm có nguồn): N1 Núi Cấm, thôn Tha, ruộng bậc thang Hoàng Su Phì; N2 Bản Phùng từ 5 giờ. Slug mới `ruong-bac-thang-hoang-su-phi-2-ngay`; slug cũ bị xóa mềm. | N2 08:53 (từ 5 giờ, chặng về 120 km) |
| Mùa tam giác mạch 4 ngày | +Nặm Đăm (N1); +Chín Khoanh, Phố Bảng, Dinh họ Vương (N2); +Nho Quế (N4) | — |
| Vòng cung đầy đủ 6 ngày | +thôn Tha, Cổng trời (N1); +Phố Bảng (N3); +thị trấn Mèo Vạc (N5) | N6 10:09 (ngày cuối) |

Cả 12 lịch qua cổng kiểm tra trên ngày mẫu và được xuất bản lại trên Dev (`seed-reference-itineraries.mts --routes=google --publish`).

## 6. Khi đưa lên Production

Theo thứ tự: SQL file 22 → `populate-destination-travel-time.mts` (khi Stadia có hạn mức) → `seed-reference-itineraries.mts --publish --allow-production` (thêm `--routes=google` nếu Production đang định tuyến bằng Google).
