# DATA-02: Dàn đều ngày cho 12 chuyến đi gợi ý

Status: DONE (2026-11-30). Chưa commit. Dữ liệu chỉ ghi trên Dev.

Nguồn: [reference-itineraries-spec.md](../specs/reference-itineraries-spec.md) §Vòng 3, S2–S4.

## Phạm vi

- Rà từng ngày của 12 lịch theo ngày mẫu; thêm điểm để ngày tham quan kéo tới cuối buổi chiều. Ngày ngắn có chủ ý ghi lý do trong ghi chú ngày.
- Thêm điểm đến có nguồn ở vùng còn thiếu (Hoàng Su Phì, Chiêu Lầu Thi…), theo cách của file xác minh 19; không đủ thì rút ngắn lịch.
- Màn Kiểm tra/Xuất bản của Admin hiện bảng tóm tắt từng ngày (số điểm, giờ bắt đầu, giờ kết thúc, thời gian trống trước 17:00). Không chặn, không ngưỡng.
- Chạy lại `seed-reference-itineraries.mts --publish` trên Dev.

## Tiêu chí chấp nhận

- Mọi lịch vẫn qua cổng kiểm tra trên ngày mẫu.
- Không còn ngày tham quan kết thúc trước giữa buổi chiều mà không có ghi chú lý do.
- Điểm đến mới có nguồn và tọa độ có nguồn; ghi vào tài liệu phân tích dữ liệu.

## Kết quả

- **Điểm đến mới (Dev, hiện ngay theo Q21):** Ruộng bậc thang Bản Phùng (Hoàng Su Phì) và Làng du lịch cộng đồng thôn Tha (TP Hà Giang), tọa độ từ node OSM, nội dung theo VnExpress 09/08/2024, Nhân Dân 18/01/2025, Báo Văn hóa 02/08/2026. Bằng chứng và các điểm đã tìm nhưng không thêm (thiếu tọa độ có nguồn): [analysis/22-destination-data-2026-11-30.md](../analysis/22-destination-data-2026-11-30.md); SQL: [22-destination-data-2026-11-30.sql](../analysis/22-destination-data-2026-11-30.sql).
- **Dàn đều 12 lịch** (`scripts/seed-reference-itineraries.mts`): thêm điểm cho các ngày ngắn; ngày nào còn kết thúc trước khoảng 15:00 đều có lý do trong ghi chú ngày (bắt đầu 5–6 giờ, chặng dài, ngày nghỉ, ngày cuối còn chặng về). "Ruộng bậc thang Hoàng Su Phì" rút từ 3 xuống 2 ngày (S3), slug mới `ruong-bac-thang-hoang-su-phi-2-ngay`, slug cũ xóa mềm (`RETIRED_SLUGS`). Bảng từng lịch ở file phân tích 22 §5.
- **Script seed:** thêm `--routes=google` (chỉ Google, không dùng thời gian Stadia đã lưu, khớp trang web khi Google là nhà cung cấp đang bật), `--only=<slug>`, và `--show` in thêm dòng tóm tắt từng ngày. `publishedValidation` ghi thêm `daySummary`.
- **Admin (S4):** `daySummaries()` trong `reference-itinerary-plan.ts`; kết quả Kiểm tra/Xuất bản có `daySummary`; màn sửa lịch hiện bảng "Ngày · Số điểm · Bắt đầu · Kết thúc · Trống trước 17:00" sau khi bấm Kiểm tra, hoặc bảng đã ghi lúc xuất bản khi lịch đang hiện. Không chặn, không ngưỡng.
- **Kiểm tra:** cổng kiểm tra trên ngày mẫu: 12/12 PASS và đã xuất bản lại trên Dev. `tsc --noEmit` sạch; vitest `reference-itinerary` 24 test (2 test mới cho `daySummaries`), `suggested-trips` 8, admin 5: đạt. Trên `localhost:3010`: tab "Chuyến đi gợi ý" đủ 12 lịch; trang chi tiết Hoàng Su Phì 2 ngày và Du Già hiện timeline mới; slug cũ trả trang không tìm thấy.
- **Chưa làm được / tồn đọng:** Stadia hết hạn mức (HTTP 429) nên chưa nạp thời gian di chuyển Stadia cho 2 điểm mới và 148 cặp Phố Bảng; bảng tóm tắt Admin chưa xem trên trình duyệt (không có tài khoản Admin trên Dev). Không có điểm có nguồn cho Cổng trời Thượng Sơn, Bản Luốc, Nậm Hồng; Bắc Mê vẫn chưa có lịch. Đường dẫn slug cũ không chuyển hướng.
