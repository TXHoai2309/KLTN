# 23 — Rà 12 lịch mẫu với xe khách từ Hà Nội (DATA-03, 30/11/2026)

Phạm vi: story [DATA-03](../stories/DATA-03.md), spec [system-scheduled-journey-spec.md](../specs/system-scheduled-journey-spec.md) T8, [ADR-64](../decisions.md). Chỉ ghi **DB Development** (`ep-purple-pond-b3xujb8o`); không chạy gì trên Production. Toàn bộ lượt kiểm tra dùng tuyến Google (`--routes=google`, vì Stadia đang trả 429) trên ngày mẫu với giả định `wayToHaGiang = "COACH"`, điểm xuất phát mặc định `Hà Nội`.

## 1. Phát hiện khi đưa cả 12 lịch qua cổng kiểm tra hành trình từ hub TP Hà Giang

Trước đợt 63 (ở DATA-02), `seed-reference-itineraries.mts` gọi `planReferenceItinerary` không truyền `origin`/`journey`, nên `schedulePlannerDays` chạy không kèm chặng xuất phát từ `HA_GIANG_CITY` hub, không kèm khởi hành sáng `07:30` từ thị trấn nghỉ đêm sang ngày mới, và không cộng đầy đủ `scenicBufferMinutes` / nghỉ trưa 60 phút / nghỉ dọc đường `driveWithRest`.

Khi bật chế độ xe khách từ Hà Nội theo T8 (`planSystemScheduledJourney`), lượt chạy thử đầu tiên ghi nhận **chỉ 2/12 lịch đạt** (`san-may-chieu-lau-thi-2-ngay`, `ban-lang-quan-ba-2-ngay`); **10/12 lịch bị tràn khung giờ đóng cửa** (`17:00` hoặc `18:30`) hoặc trần cuối ngày (`17:00` với `RELAXED`, `18:00` với `MODERATE`) ngay trong các ngày tham quan:

- **Không thêm, bớt hay đổi điểm ghé nào** trong tất cả 12 lịch.
- Giữ nguyên mọi điểm dừng và thứ tự ngày; chỉ điều chỉnh `plannedDurationMinutes` của một số điểm đông (luôn `>= minimumDurationMinutes` đã xác minh trong DB) để mọi ngày nằm gọn trước giờ đóng cửa và trần nhịp đi:
  - `cung-duong-hanh-phuc-3-ngay`: N1 rút `Cổng trời Quản Bạ` 45p, `Núi Đôi Cô Tiên` 30p, `Nặm Đăm` 60p, `Lùng Tám` 45p (đạt, tránh tràn `Rừng thông Yên Minh` 18:00); N2 rút `Dinh thự họ Vương` 60p, `Phố cổ Đồng Văn` 90p (trước 17:00 đóng cửa).
  - `san-may-ma-pi-leng-3-ngay`: N2 rút `Sủng Là` 45p, `Dinh thự họ Vương` 60p, `Phố cổ Đồng Văn` 90p (do sáng N2 từ Quản Bạ chạy 93p lên Yên Minh tới nơi lúc 09:50).
  - `cho-phien-dong-van-chu-nhat-3-ngay`: N1 rút `Phố Cáo` 30p, `Sủng Là` 45p, `Phố Bảng` 30p, `Dinh thự họ Vương` 60p, giữ `Phố cổ Đồng Văn` 60p.
  - `cho-phien-meo-vac-pa-vi-2-ngay`: N1 chạy từ hub TP Hà Giang `04:30` mất ~4g40p mới tới `Chợ phiên Mèo Vạc` (`09:10`); rút `Chợ phiên Mèo Vạc` 45p (`min=30`), `Pả Vi Hạ` 60p (`min=60`), `Pả Vi Thượng` 20p (`min=20`), `Sông Nho Quế` 120p (`min=120`), `Thị trấn Mèo Vạc` 30p (`min=30`).
  - `nhe-nhang-du-gia-3-ngay`: N1 rút `thôn Tha` 90p, `Hạ Thành` 90p (`Núi Đôi Cô Tiên` xong lúc 16:05, trước 17:00).
  - `diem-noi-tieng-2-ngay` (`CAR`): N1 rút `Dinh thự họ Vương` 60p, `Phố cổ Đồng Văn` 60p.
  - `cuc-bac-lung-cu-2-ngay`: N1 rút `Dinh thự họ Vương` 60p, `Phố cổ Đồng Văn` 75p.
  - `ruong-bac-thang-hoang-su-phi-2-ngay`: N1 rút `thôn Tha` 90p (vì chặng TP Hà Giang – Hoàng Su Phì mất 186p + nghỉ 60p trưa; `Ruộng bậc thang Hoàng Su Phì` 120p xong lúc 16:55, trước 17:00).
  - `mua-tam-giac-mach-4-ngay`: N2 rút `Phố Cáo` 30p, `Sủng Là` 45p, `Phố Bảng` 30p, `Dinh thự họ Vương` 75p; N4 rút `Mã Pì Lèng` 60p, `Sông Nho Quế` 120p, `Pả Vi Thượng` 30p, `Thị trấn Mèo Vạc` 45p.
  - `vong-cung-day-du-6-ngay`: N3 rút `Phố Cáo` 30p, `Sủng Là` 45p, `Phố Bảng` 30p, `Dinh thự họ Vương` 75p; N5 rút `Mã Pì Lèng` 60p, `Sông Nho Quế` 120p, `Pả Vi Thượng` 30p, `Thị trấn Mèo Vạc` 45p.

## 2. Kết quả chạy 12 lịch với xe khách từ Hà Nội (Google routes, ngày mẫu)

Quy tắc chọn xe về theo T2/T8: từ giờ xong điểm cuối của ngày cuối + chặng chạy về hub TP Hà Giang (`arrivalAtHub`) + 60 phút đệm chuyển xe, chọn khung giờ xe khách tối `19:00` / `20:00` / `21:00` / `21:30` / `22:00` (nếu `> 22:00`, tức `arrivalAtHub > 21:00`, lùi sang **`Sáng hôm sau (07:00)`**).

| Slug | Ngày mẫu (phương tiện) | Xuất phát hub | Giờ xong tham quan cuối | Chặng về hub (lái + nghỉ) | Tới hub TP Hà Giang | Chuyến xe về Hà Nội | Cổng |
|---|---|---|---|---|---|---|---|
| `cung-duong-hanh-phuc-3-ngay` | 2026-12-07 (`MOTORCYCLE`) | 07:10 | N3 13:40 | 275p + 45p | **19:00** | **Tối 20:00** | PASS VISIBLE |
| `san-may-ma-pi-leng-3-ngay` | 2026-12-07 (`MOTORCYCLE`) | 07:10 | N3 13:25 | 244p + 30p | **17:59** | **Tối 19:00** | PASS VISIBLE |
| `san-may-chieu-lau-thi-2-ngay` | 2026-12-07 (`MOTORCYCLE`) | 04:45 | N2 09:55 | 188p + 30p | **13:33** | **Tối 19:00** | PASS VISIBLE |
| `ban-lang-quan-ba-2-ngay` | 2026-12-07 (`MOTORCYCLE`) | 07:50 | N2 16:10 | 89p + 0p | **17:40** | **Tối 19:00** | PASS VISIBLE |
| `cho-phien-dong-van-chu-nhat-3-ngay` | 2026-12-05 (`MOTORCYCLE`) | 04:55 | N3 15:45 | 244p + 30p | **20:19** | **Tối 21:30** | PASS VISIBLE |
| `cho-phien-meo-vac-pa-vi-2-ngay` | 2026-12-06 (`MOTORCYCLE`) | 04:30 | N2 16:20 | 264p + 30p | **21:15** | **Sáng hôm sau (07:00)** | PASS VISIBLE |
| `nhe-nhang-du-gia-3-ngay` | 2026-12-07 (`MOTORCYCLE`) | 07:50 | N3 16:05 | 136p + 15p | **18:37** | **Tối 20:00** | PASS VISIBLE |
| `diem-noi-tieng-2-ngay` | 2026-12-07 (`CAR`) | 06:45 | N2 17:55 | 268p + 30p | **22:53** | **Sáng hôm sau (07:00)** | PASS VISIBLE |
| `cuc-bac-lung-cu-2-ngay` | 2026-12-07 (`MOTORCYCLE`) | 04:45 | N2 16:10 | 264p + 30p | **21:05** | **Sáng hôm sau (07:00)** | PASS VISIBLE |
| `ruong-bac-thang-hoang-su-phi-2-ngay` | 2026-12-07 (`MOTORCYCLE`) | 07:50 | N2 08:15 | 216p + 30p | **12:22** | **Tối 19:00** | PASS VISIBLE |
| `mua-tam-giac-mach-4-ngay` | 2026-12-07 (`MOTORCYCLE`) | 07:10 | N4 15:30 | 244p + 30p | **20:04** | **Tối 21:30** | PASS VISIBLE |
| `vong-cung-day-du-6-ngay` | 2026-12-07 (`MOTORCYCLE`) | 07:50 | N6 10:00 | 252p + 30p | **14:43** | **Tối 19:00** | PASS VISIBLE |

Tóm tắt nhóm chuyến về:
- **9/12 lịch** kịp xe khách tối cùng ngày (`19:00` – `21:30`).
- **3/12 lịch** về tới TP Hà Giang sau `21:00` (`cho-phien-meo-vac-pa-vi-2-ngay` 21:15, `diem-noi-tieng-2-ngay` 22:53, `cuc-bac-lung-cu-2-ngay` 21:05) nên hệ thống xếp chuyến **`Sáng hôm sau (07:00)`** và cộng thêm 1 đêm nghỉ tại TP Hà Giang theo T2/T5.

## 3. Cập nhật ghi chú ngày cuối và xuất bản lại trên Dev

- Đã xóa câu chung không còn đúng `"Ngày cuối kết thúc sớm để còn chặng về."` (`LAST_DAY`) khỏi [seed-reference-itineraries.mts](../../apps/web/scripts/seed-reference-itineraries.mts).
- Cập nhật ghi chú ngày cuối của cả 12 lịch khớp với thực tế: 9 lịch về tới TP Hà Giang trưa/chiều/tối kịp xe khách tối (và nhắc cụ thể giờ sáng sớm 05:00 hay chặng ~120 km ở Chiêu Lầu Thi / Hoàng Su Phì); 3 lịch về muộn ghi rõ nghỉ một đêm ở TP Hà Giang để sáng hôm sau lên xe khách `07:00`.
- Đã chạy `npx tsx scripts/seed-reference-itineraries.mts --routes=google --publish --show` trên **DB Development** (`ep-purple-pond-b3xujb8o`): toàn bộ **12/12 lịch `PASS VISIBLE`**.
- Kiểm tra trên Dev server (`http://localhost:3010/trips?tab=suggested`, `ban-lang-quan-ba-2-ngay`, `cuc-bac-lung-cu-2-ngay`, `cho-phien-meo-vac-pa-vi-2-ngay`): HTTP 200, không còn chuỗi `"Ngày cuối kết thúc sớm để còn chặng về"`, các lịch về muộn hiển thị đúng `"Sáng hôm sau (07:00)"`.

## 4. Khi đưa lên Production

Khi chạy trên Production, chạy lại `seed-reference-itineraries.mts --publish --allow-production` (thêm `--routes=google` nếu Production dùng Google Routes).
