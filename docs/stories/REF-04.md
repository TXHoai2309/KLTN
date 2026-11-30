# REF-04: Chuyến đi gợi ý trong "Chuyến đi của tôi"

Status: IMPLEMENTED (2026-11-30). Chưa commit. Luồng đã đăng nhập (tự tính lại, lưu) chưa thử trên trình duyệt.

Nguồn: [reference-itineraries-spec.md](../specs/reference-itineraries-spec.md) §Vòng 2, R1–R4 và R7–R10.

## Phạm vi

- Tab thứ ba "Chuyến đi gợi ý" trong `/trips` (`?tab=suggested`), guest xem được. Bỏ "Lịch tham khảo" khỏi header.
- Chi tiết tại `/trips/suggested/[slug]`; `/itineraries` và `/itineraries/[slug]` chuyển hướng vĩnh viễn.
- Bộ lọc: một hàng 3 dropdown và nút "Xóa lọc".
- Thẻ danh sách theo khung "Hành trình của tôi" (R10).
- Trang chi tiết hai cột. Timeline dùng thành phần của chuyến AI, dựng theo ngày mẫu và phương tiện của `publishedValidation`, cache ở server, tính lại khi đổi ngày, phương tiện hoặc nơi xuất phát (R4, R8, R9). Bỏ danh sách xem trước trong khung sao chép.
- Đổi chữ trên giao diện và metadata thành "Chuyến đi gợi ý".

## Tiêu chí chấp nhận

- Guest xem được danh sách và chi tiết; sao chép vẫn bắt đăng nhập, quyền sở hữu kiểm ở server.
- Mở trang chi tiết thấy ngay giờ đến từng điểm, thời gian di chuyển và nơi nghỉ đêm, có ghi rõ là giờ minh họa theo ngày mẫu.
- Lịch thiếu `publishedValidation` hoặc dữ liệu tuyến vẫn hiện thứ tự điểm, ghi "chưa có dữ liệu tuyến", không coi là đạt.
- Link `/itineraries/...` cũ mở đúng trang mới.
- Bố cục không tràn ngang ở 390 px; typecheck, test liên quan, `next build` và `git diff --check` đạt.

## Kết quả

- Tab "Chuyến đi gợi ý" trong `/trips` (`app/trips/suggested/suggested-trips-tab.tsx`): 3 dropdown, "Xóa lọc", thẻ có ảnh bìa (ảnh điểm đầu tiên, không có thì xoay vòng ảnh mặc định). Guest xem được. Bỏ "Lịch tham khảo" khỏi header.
- `/trips/suggested/[slug]`: hai cột; timeline dùng `TripOverviewCard`, `ItineraryStopCard`, thẻ xuất phát/về/ngày di chuyển; ghi chú ngày, nơi nghỉ đêm, lưu ý kiểm tra theo ngày. Bản mẫu do `getReferenceSampleTimeline` dựng (ngày mẫu của `publishedValidation`, không có thì +14 ngày), cache theo phiên bản lịch 6 giờ (lỗi thì 5 phút). Khi đã đăng nhập, đổi ngày, phương tiện, giờ hoặc nơi xuất phát sẽ tự gọi preview sau 0,6 giây; preview trả thêm `timeline`.
- `/itineraries` và `/itineraries/[slug]` chuyển hướng 308 (giữ bộ lọc); bỏ `copy-panel.tsx` và `itineraries.css`.
- Sửa thêm: `planReferenceItinerary` chưa gán kết quả Validator cho từng điểm nên mọi điểm hiện "Chưa đủ dữ liệu"; nay gán như lập lịch AI.
- Kiểm tra: `suggested-trips.vitest.test.ts` (8 test); toàn bộ vitest `src`: 5040 đạt, 1 lỗi có từ trước (`tripsage-cost-card`). `tsc` sạch. Trên dev (guest): 308 đúng địa chỉ, danh sách 12 thẻ (lọc 2–3 ngày còn 10), chi tiết có giờ theo ngày mẫu; ảnh chụp 1440px và 390px (giả lập qua DevTools), không cuộn ngang.

## Thiết kế lại trang chi tiết (2026-11-30, theo góp ý "xấu quá")

- Nguyên nhân chính: các thẻ của chuyến AI đọc màu từ biến `--planner-*`, chỉ được khai báo trong `.planner-page`; trang này thiếu nên thẻ mất nền, bo góc và font. Đã khai báo lại trên `.sg-page`, theo bảng màu xanh của site.
- Phần đầu: h1 28px, hàng thông tin dạng số (thời lượng, điểm ghé, nhịp, phương tiện). Thêm dải lộ trình: mỗi ngày, các điểm đi qua và nơi nghỉ đêm; bấm vào nhảy tới ngày đó.
- Timeline: bỏ ô ảnh trống khi điểm chưa có ảnh, giảm khoảng trống.
- Khung "Dùng làm chuyến của tôi": rộng 400px, không cuộn riêng; nhóm "Ngày và phương tiện", "Điểm xuất phát", "Ngày di chuyển"; trạng thái và nút lưu dính ở đáy màn hình. Màn hẹp có nút nhảy tới khung này ngay dưới dải lộ trình.
- Font của trang là `--tv-font-ui` (Be Vietnam Pro) như trang "Chuyến đi của tôi"; trước đó rơi về Inter không tải được.
- Kiểm tra: lint của skill 0 FAIL; `inspect.mjs --app` ở 1440/768/390 không cuộn ngang. Còn 1 FAIL và 2 WARN thuộc khung chung của site: header cố định che tiêu đề khi cuộn, chữ menu header tương phản 4,4:1, `body` khai báo Inter nhưng không tải.
