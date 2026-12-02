# Tóm tắt phiên làm việc: chi phí, homestay, planner và tìm kiếm điểm đến

Nhánh: `feat/planner-ui-polish`
Trạng thái lúc viết: đã commit và push đến `2a5eb2a`. Phần còn lại **chưa commit**, nằm trong working tree.

## 1. Đã commit và push

| Commit | Nội dung |
|---|---|
| `f97bf9d` | Trang chọn điểm xuất phát (`trip-journey-editor.tsx`, `trip-origin.css`): điểm đi lên trước, thẻ lựa chọn, nhãn nhóm |
| `e46a425`, `f1e0e3b` | Tìm kiếm điểm đến không dấu: gõ không dấu khớp mọi dạng có dấu; gõ có dấu thì phải khớp đúng. Ưu tiên khớp tên, chỉ khớp mô tả khi không có tên nào khớp |
| `2a5eb2a` | Ô tìm kiếm trang Khám phá: ẩn nút hủy gốc của trình duyệt, nút xóa không còn chiếm 100% chiều rộng trên màn hình hẹp |

## 2. Chưa commit (working tree)

### 2.1 Chi phí chuyến đi dùng giá đã thu thập
- `modules/trip-cost/trip-cost.ts`: nhận nguồn giá xe, nhiên liệu, chỗ nghỉ từ dữ liệu crawler. Không gọi SerpAPI để ước tính.
- Mới: `trip-cost-lodging.ts` (giá homestay trong bán kính 10 km, nới lên 15 km nếu ít hơn 3 nơi), `trip-cost-rentals.ts` (giá thuê xe máy trung vị của các cửa hàng).
- Đã xóa: `trip-cost-hotels.ts` và test kèm theo.
- Quyết định của chủ dự án: ô giá vé để trống nghĩa là miễn phí (0đ). Giá vé nhập dạng chữ không đọc được vẫn coi là thiếu.

### 2.2 Chia chỗ nghỉ thành 3 phân khúc homestay
- Bỏ lựa chọn khách sạn 2–3 sao. Còn: **Tiết kiệm / Tầm trung / Cao cấp** (homestay).
- Mã cũ được ánh xạ: `DORM` → `BUDGET`, `HOMESTAY` → `STANDARD`, `HOTEL` → `PREMIUM`.
- Mức giá tham khảo: 200k / 350k / 600k mỗi phòng.

### 2.3 Ô nhập ngân sách
- `app/trips/new/trip-sentence-builder.tsx` và `.css`: ô có viền, cao 44px, placeholder "Nhập số tiền", gợi ý "Không bắt buộc. Ví dụ: 5.000.000 hoặc 5tr".

### 2.4 Giá vé xe khách
- `tripsage-chat/tripsage-access-leg.ts`: tra giá vé theo tỉnh thực của điểm đi (`resolveTransitProvince`). Nhãn hiển thị giữ nguyên.
- Khi tính lại lộ trình, giữ nguyên ước tính cũ nếu có.

### 2.5 Giờ nghỉ trưa
- `planner-engine.ts`: `skippedLunch(day)` đánh dấu ngày bị bỏ bữa trưa khi không dịch được điểm kế tiếp.
- `planner-day-balance.ts` và `journey-planner.ts`: tính chi phí phạt `LUNCH_SKIP_COST = 50` khi chia ngày, để ưu tiên phương án có giờ trưa.

### 2.6 Chọn homestay trong trang lập lịch
- Mới: `modules/crawler/lodging-nearby.ts`, `lodging-nearby-server.ts`, `app/api/trips/nearby-homestays/route.ts`. Trả về homestay gần điểm cuối mỗi đêm, tối đa 3 nơi, trong 15 km.
- `trip-save-service.ts`: homestay từ crawler được tra trong snapshot, không gửi lên Google. Lưu với nhà cung cấp `KLTN_CRAWLER`.
- `trip-read-service.ts`: giữ tên homestay từ crawler.
- `planner-presentation.tsx` (`ItineraryNightRest`): tiêu đề "Chọn chỗ nghỉ đêm nay". Tên khu hiển thị một lần. Có nút "Bản đồ" mở Google Maps. Ghi chú: giá tham khảo, chưa đặt phòng; vị trí chỉ theo khu.
- Lưu ý dữ liệu: 137 homestay chỉ nằm trên 19 điểm neo theo khu, không phải vị trí thật. Vì vậy UI không hiện khoảng cách "0 km" mà nói theo khu.

### 2.7 Migration
- `packages/db/prisma/schema/trip.prisma`: thêm `KLTN_CRAWLER` vào enum `ExternalPlaceProvider`.
- Migration `20261203090000_add_kltn_crawler_external_place_provider`: **đã áp lên Neon** (bạn đã đồng ý). Prisma client đã generate lại.

### 2.8 Nháp tạo chuyến đi bị hiện lại
- `components/admin/use-unsaved-changes.ts`: thêm tham số `onLeave`, gọi khi bấm "Rời trang".
- `app/trips/new/trip-requirement-form.tsx`: truyền `() => clearTripCreationDraft(userId)` để xóa nháp.

### 2.9 Bỏ dòng "Đã chọn · bấm lần nữa để bỏ" (phiên cuối)
- `planner-presentation.tsx`: bỏ dòng này để thẻ không cao thêm khi bấm, không đẩy nội dung bên dưới.
- Trạng thái đã chọn vẫn hiện bằng dấu tích, viền và nền xanh.

## 3. Kiểm tra đã chạy

| Hạng mục | Kết quả |
|---|---|
| `tsc` (phiên cuối) | Sạch, exit 0 |
| Test liên quan planner, traveler-ui (phiên cuối) | 74 test đạt |
| Toàn bộ test (sau phần lunch và homestay) | 5308 đạt, 4 hỏng, 239 bỏ qua |

4 test hỏng đã có trước khi sửa, không do thay đổi này:
- `tripsage-chat-client-source` (chuỗi SERPAPI)
- `editorial-display-transform` (mục lục: master đã bỏ TOC ở commit `bde98f6`)
- `reference-itinerary` T5
- `adr66-unified-day-and-access` (hỏng cả khi stash thay đổi)

Test không ổn định khi chạy song song: `planning-engine`, `trips-view`, `planner-access`, `planner-boundaries`.

**Chưa kiểm tra:**
- Giao diện trên trang thật: trang `/trips/new` cần đăng nhập, Browser pane chưa đăng nhập được. Chỉ kiểm tra bằng test và kiểu dữ liệu.
- Tích hợp Postgres của `chosen-lodging-save` bị bỏ qua khi chạy local.

## 4. Việc chưa làm / cần lưu ý
- Chưa commit. Chưa push. Chưa merge nhánh nào vào `master`.
- `AGENTS.md` có thay đổi chỉ là ký tự xuống dòng (CRLF). Không commit file này.
- `docs/ai-progress.md` chưa cập nhật.
- Tìm kiếm companion vẫn xếp hạng bài đã đóng tuyển. Đã phát hiện, chưa sửa vì không có yêu cầu.
- Giá ăn uống vẫn là bảng cố định, chưa lấy từ crawler.
- Vị trí homestay từ crawler chưa phải vị trí thật.
- Neon có 4 migration không có trong nhánh này: `20261129133950`, `20261129135520`, `20261129142105`, `20261202175000_add_flight_month_fare_cache`.
- `origin/master` có `4698b82` và `a4eea1c` (ADR-70) chưa merge vào nhánh.
- Tên remote trong HANDOFF.md ghi `TXHoai2909`, nhưng remote thật là `TXHoai2309`. Có thể là lỗi chính tả trong tài liệu.

## 5. Gợi ý bước tiếp theo
1. Xem thử trang lập lịch sau khi đăng nhập, kiểm tra thẻ homestay và dòng "Nghỉ tối … nghỉ tại <tên>" khi tên dài.
2. Sửa test mục lục `editorial-display-transform` cho đúng với master.
3. Khi bạn đồng ý, commit theo cụm (chi phí, homestay, planner, nháp) rồi push.
