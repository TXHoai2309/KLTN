# Đo planner trước/sau — 2026-12-02 (Bước 2)

Bộ đo: `apps/web/src/modules/trip-planner/benchmark/`. 20 tình huống cố định, 33 điểm đến công khai chụp từ catalogue development
(`__fixtures__/benchmark-candidates.json`), bộ định tuyến giả tất định có đếm lượt gọi (thay Google Routes; không gọi mạng).
Chạy lại: `PLANNER_BENCH_OUT=<file> npx vitest run src/modules/trip-planner/benchmark`. Cùng đầu vào cho cùng kết quả (có test).

**Giả định của bộ định tuyến giả:** quãng đường = đường chim bay × 1,5; tốc độ ô tô 45 km/h, xe máy 38 km/h (Hà Nội → TP Hà Giang
≈ 300 km, ≈ 6,5 giờ ô tô, ≈ 8 giờ xe máy). Số km/giờ là ước lượng của bộ đo, không phải số Google thật.

**Cách đếm vi phạm (giống nhau trước và sau):** vi phạm giờ lái tính lại từ các chặng bằng `drivingLimitChecks`, cộng các issue khác
của check đang VIOLATION (bỏ qua issue thiếu dữ liệu).

## Thay đổi thuật toán
1. Giới hạn giờ lái nằm trong kết quả kiểm tra hành trình của planner (`scheduleJourneyEvidence`), nên bước chọn điểm và so sánh cách
   chia ngày tự tránh ngày lái quá dài và chặng về kéo vào ban đêm.
2. Phân biệt vi phạm không thể tránh bằng cách chọn/sắp điểm (`DRIVING_LEG_TOO_LONG`: riêng một chặng đã vượt giới hạn;
   `NIGHT_DEPARTURE`: người đi tự chọn khởi hành trước 05:00). Planner vẫn báo và vẫn chặn lưu, nhưng không bớt điểm vô ích vì chúng.

## Tổng
| Chỉ số | Trước | Sau |
|---|---|---|
| Tổng km | 11659 | 11665 |
| Tổng giờ lái | 285 | 285.1 |
| Số vi phạm | 15 | 11 |
| Phương án "lưu được" nhưng có vi phạm | 6 | 0 |
| Số điểm | 256 | 257 |
| Điểm đúng sở thích | 42 | 42 |
| Lượt gọi định tuyến | 492 | 498 |
| Thời gian chạy (ms, cộng 20 tình huống) | 18370 | 18321 |

**Xấu đi:** tổng km +6, lượt gọi định tuyến +6 (S16 +3, S01/S07/S18 +1: thêm lần thử khi bỏ điểm để về trước 22:00), số điểm +1.
Thời gian chạy dao động mạnh giữa các lần đo trên máy dev (cùng mã có lần chênh gấp đôi), nên không kết luận nhanh hay chậm hơn.

**Còn lại:** 11 vi phạm đều không thể tránh bằng thuật toán chọn/sắp điểm — chặng Hà Nội ↔ Hà Giang bằng xe máy ≈ 8,1 giờ (vượt 8 giờ) và
khởi hành 03:00 do người đi chọn. Cần thay đổi sản phẩm (nghỉ lại dọc đường, gợi ý xe khách) nếu muốn các chuyến này lưu được.
Lượt gọi định tuyến không có cặp trùng trong một lần lập lịch, nên cache trong-yêu-cầu không giảm thêm được.

## Từng tình huống (trước → sau)
| ID | km | giờ lái | vi phạm | điểm | đúng sở thích | lượt gọi | lưu được | mã vi phạm |
|---|---|---|---|---|---|---|---|---|
| S01 | 839 → 841 | 22.1 → 22.1 | 3 → 2 | 9 → 9 | 0 → 0 | 28 → 29 | có → không | DRIVING_LEG_TOO_LONG,NIGHT_DRIVING → DRIVING_LEG_TOO_LONG |
| S02 | 847 → 847 | 18.8 → 18.8 | 0 → 0 | 11 → 11 | 0 → 0 | 25 → 25 | có → có | — → — |
| S03 | 863 → 863 | 22.7 → 22.7 | 2 → 2 | 15 → 15 | 9 → 9 | 34 → 34 | có → không | DRIVING_LEG_TOO_LONG → DRIVING_LEG_TOO_LONG |
| S04 | 859 → 859 | 19.1 → 19.1 | 0 → 0 | 13 → 13 | 4 → 4 | 35 → 35 | có → có | — → — |
| S05 | 874 → 874 | 23 → 23 | 2 → 2 | 16 → 16 | 0 → 0 | 40 → 40 | có → không | DRIVING_LEG_TOO_LONG → DRIVING_LEG_TOO_LONG |
| S06 | 793 → 793 | 17.6 → 17.6 | 0 → 0 | 4 → 4 | 0 → 0 | 24 → 24 | có → có | — → — |
| S07 | 841 → 843 | 22.1 → 22.2 | 4 → 3 | 10 → 10 | 0 → 0 | 27 → 28 | có → không | DRIVING_LEG_TOO_LONG,NIGHT_DEPARTURE,NIGHT_DRIVING → DRIVING_LEG_TOO_LONG,NIGHT_DEPARTURE |
| S08 | 250 → 250 | 6.6 → 6.6 | 0 → 0 | 12 → 12 | 0 → 0 | 24 → 24 | có → có | — → — |
| S09 | 239 → 239 | 5.3 → 5.3 | 0 → 0 | 8 → 8 | 1 → 1 | 11 → 11 | có → có | — → — |
| S10 | 266 → 266 | 7 → 7 | 0 → 0 | 16 → 16 | 6 → 6 | 28 → 28 | có → có | — → — |
| S11 | 236 → 236 | 6.2 → 6.2 | 0 → 0 | 4 → 4 | 0 → 0 | 5 → 5 | có → có | — → — |
| S12 | 304 → 304 | 6.8 → 6.8 | 0 → 0 | 24 → 24 | 0 → 0 | 27 → 27 | có → có | — → — |
| S13 | 567 → 567 | 14.9 → 14.9 | 0 → 0 | 13 → 13 | 0 → 0 | 17 → 17 | có → có | — → — |
| S14 | 618 → 618 | 13.7 → 13.7 | 0 → 0 | 15 → 15 | 9 → 9 | 31 → 31 | có → có | — → — |
| S15 | 564 → 564 | 12.5 → 12.5 | 0 → 0 | 12 → 12 | 0 → 0 | 21 → 21 | có → có | — → — |
| S16 | 572 → 573 | 15.1 → 15.1 | 1 → 0 | 16 → 17 | 0 → 0 | 27 → 30 | có → có | NIGHT_DRIVING → — |
| S17 | 847 → 847 | 18.8 → 18.8 | 0 → 0 | 11 → 11 | 0 → 0 | 25 → 25 | có → có | — → — |
| S18 | 859 → 860 | 22.6 → 22.6 | 3 → 2 | 8 → 8 | 6 → 6 | 26 → 27 | có → không | DRIVING_LEG_TOO_LONG,NIGHT_DRIVING → DRIVING_LEG_TOO_LONG |
| S19 | 184 → 184 | 4.8 → 4.8 | 0 → 0 | 17 → 17 | 0 → 0 | 16 → 16 | không → không | — → — |
| S20 | 237 → 237 | 5.3 → 5.3 | 0 → 0 | 22 → 22 | 7 → 7 | 21 → 21 | không → không | — → — |


## Cập nhật cùng ngày — chủ dự án đổi giờ lái thành cảnh báo vàng

Chủ dự án quyết định lái quá giờ và lái đêm chỉ là **lưu ý, không chặn lưu** (người ở xa phải lái lâu). Vì vậy hai thay đổi thuật toán
ở trên (planner tránh vi phạm giờ lái, tách vi phạm không tránh được) đã được gỡ; thuật toán chọn/sắp điểm trở lại như trước, chỉ ngưỡng
lưu ý xe máy nâng từ 6 lên 8 giờ. Số liệu hiện tại (cùng 20 tình huống): vi phạm 0, lưu ý giờ lái 23,
18/20 phương án lưu được, tổng km 11659, lượt gọi định tuyến 492.
Các chuyến xe máy từ Hà Nội giờ lưu được kèm lưu ý; hướng xử lý tận gốc là lựa chọn "xe khách + thuê xe máy" (đợt A).
