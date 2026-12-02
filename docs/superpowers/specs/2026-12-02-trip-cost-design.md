# Bước 3: Chi phí dự kiến dùng chung (form, planner, chuyến đã lưu)

Ngày: 2026-12-02. Nhánh: `feat/deterministic-planner-cost`. Kế hoạch Bước 3 đã duyệt ở Bước 0; tài liệu này ghi các quyết định chi tiết.
Tất định, không AI/LLM. Trợ lý chat giữ module chi phí riêng của nó (`tripsage-cost.ts`), không đổi.

## Module `apps/web/src/modules/trip-cost/`
- `trip-cost-contract.ts` (client-safe): schema yêu cầu và kết quả.
- `trip-cost.ts` (server): `estimateTripCost(request, deps)`. Nguồn giá được tiêm vào (`fuel`, `hotels`, `tickets`, `now`) để test dùng dữ liệu giả.
- `trip-cost-server.ts`: nối nguồn thật (Petrolimex, SerpAPI `google_hotels`, `Destination.ticketPrice`), cache, timeout.
- Route `POST /api/trips/cost` (mỏng, cần đăng nhập để giữ quota SerpAPI).

## Hai chế độ
1. **Form** (`plan` vắng): khoảng giá thấp–cao cho cả nhóm. Thấp = tập thể + ăn tiết kiệm; cao = khách sạn + ăn thoải mái.
   Không gọi SerpAPI (form đổi liên tục, quota ~250 lượt/tháng): lưu trú, ăn, thuê xe theo bảng giá tham khảo đã duyệt (ghi nguồn).
   Xăng đường tới Hà Giang ước tính từ khoảng cách đường chim bay × 1,5. Xăng trong Hà Giang và vé: "chưa có dữ liệu" tới khi có lịch.
2. **Lịch** (`plan` có ngày): chi tiết theo ngày và theo khoản, tổng, thiếu khoản nào.

## Từng khoản và nguồn
| Khoản | Nguồn chính | Lỗi/thiếu |
|---|---|---|
| Xăng theo ngày | km của ngày × L/100 km × giá Petrolimex (thời điểm niêm yết) | API lỗi hoặc ngày chưa có km → chưa có dữ liệu |
| Lưu trú mỗi đêm | Homestay/khách sạn: Google Hotels (SerpAPI) gần điểm cuối ngày, trung vị giá/đêm × số phòng. Tập thể: bảng tham khảo (Google Hotels không có loại này) | Không có key, lỗi, hết giờ, không có kết quả → chưa có dữ liệu (kèm giá tham khảo để biết, không cộng vào tổng) |
| Ăn uống theo ngày | Bảng giá tham khảo 21/11/2026 | — |
| Thuê xe | Bảng giá tham khảo | — |
| Gửi xe máy qua đêm | Bảng giá tham khảo | — |
| Vé theo ngày | `Destination.ticketPrice` do quản trị nhập | Điểm chưa có giá → chưa có dữ liệu, nêu tên |
| Chặng tới Hà Giang | `accessLeg` của planner (bảng giá đã duyệt / Google Flights) | Đoạn chưa có giá → chưa có dữ liệu |

Mọi khoản ghi `source`, `fetchedAt` (lúc lấy, hoặc ngày của bảng giá) và là ước tính. Tổng = cộng các khoản đã có giá;
`missing` liệt kê khoản thiếu; không bao giờ tính thiếu là 0.

## Xe dùng ở Hà Giang (thuê hay xe nhà)
- Cách đi qua bến TP Hà Giang → thuê ở TP Hà Giang (xe máy số / ô tô tự lái).
- Form có `rentInHaNoi`, hoặc lịch/chuyến đã lưu xuất phát tại một bến cố định (`TRIP_HUBS`) → thuê tại bến đó.
- Còn lại: xe nhà, không tính tiền thuê.

## Ngân sách, phương án rẻ hơn
- Ngân sách: người dùng nhập ở bảng chi phí (form chưa có trường ngân sách). Tổng thiếu khoản và chưa vượt → "chưa kết luận".
- Phương án rẻ hơn (máy chủ tính): hạ một bậc lưu trú, hạ một bậc ăn uống; mỗi phương án nói tiết kiệm bao nhiêu và đánh đổi gì.
  Chỉ đề xuất khi tính được số tiết kiệm. Người dùng bấm mới áp dụng (gửi lại với lựa chọn mới).

## Cache, debounce, timeout
- Giá phòng: cache trong bộ nhớ theo (điểm, ngày, số khách, loại) 6 giờ; mỗi lượt gọi 6 giây; cả yêu cầu tối đa 10 giây.
- Giá xăng: cache sẵn có 6 giờ.
- Client: debounce 400 ms (planner, trang sửa) và 600 ms (form); hủy yêu cầu cũ.

## Không làm
Đổi phương tiện để tiết kiệm (cần xếp lại lịch); lưu chi phí vào DB; tra giá chặng tiếp cận cho chuyến đã lưu (không lưu nơi ở).

## Cập nhật 2026-12-02 (sau khi chủ dự án xem giao diện)
- Bỏ khung khoảng giá trên form (và chế độ "form" ở máy chủ). Form có ô **Ngân sách dự kiến (cả nhóm)**, không bắt buộc; nhận "5.000.000", "5tr", "5,5 triệu";
  từ 100.000đ đến 1.000.000.000đ; sai thì chặn bấm tạo lịch và báo lỗi. Hợp lệ thì chuyển sang bảng chi phí của planner để so sánh.
- Số người mặc định 1 khi chưa chọn người đồng hành (khớp thẻ chặng tiếp cận).
