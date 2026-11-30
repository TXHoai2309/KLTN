# REF-06: Mang chi phí và gợi ý theo khi lưu chuyến

Status: DONE (2026-11-30). Chưa commit. Chưa thử lưu thật trên trình duyệt.

Nguồn: [reference-itineraries-spec.md](../specs/reference-itineraries-spec.md) §Vòng 3, S8.

## Phạm vi

- "Lưu thành chuyến" ghim bảng chi phí tính theo ngày đi, số người và nơi xuất phát thật (như mục đã ghim của chuyến AI).
- Lưu kèm các gợi ý ăn uống và địa điểm nên ghé vào chuyến; chỗ nghỉ không tự chọn.
- Theo hợp đồng SUCCESS/FAILED/UNKNOWN và khóa idempotency hiện có.

## Tiêu chí chấp nhận

- Mở chuyến vừa lưu thấy bảng chi phí và các gợi ý như chuyến AI.
- Gửi lại cùng khóa không tạo thêm chuyến hay mục ghim.
- Test lưu và đọc lại; typecheck và `git diff --check` đạt.

## Kết quả

- `copyReferenceToTrip` tính chi phí ở server theo ngày đi, số người (`travelers` 1–99 trong body) và nơi xuất phát thật (quãng đường gồm chặng đi/về), cùng hàm với trang chi tiết; giá xăng đọc Petrolimex ở server.
- `referenceSaveExtras()` ghép phần lưu kèm theo đúng dạng của chuyến AI: mục ghim `COST` (ADR-47/58, hiện ở "Chi phí ước tính" của `/trips/[id]`), quán ăn trưa thành mục ghim `MEAL` ở `dN-lunch`, địa điểm nên ghé và quán tối thành `nearbySuggestions` (`dN-visit-K`, `dN-free`, `dN-overnight`). Số ngày được dời khi có ngày đi trước lịch. Gợi ý chỉ lấy từ cache của server, không lấy danh sách trình duyệt gửi. Không tự chọn chỗ nghỉ. Tối đa 24 mục ghim.
- **Idempotency:** `saveTrip` nhận `idempotencyInput`; lịch gợi ý gắn khóa với chính body người dùng gửi (`reference-itinerary:copy`, slug, body). Gửi lại cùng khóa và cùng body thì phát lại đúng chuyến cũ, kể cả khi giá xăng hay cache gợi ý đã đổi; body khác (ví dụ số người) với cùng khóa trả `IDEMPOTENCY_KEY_REUSED`. Hợp đồng SUCCESS/FAILED/UNKNOWN giữ nguyên.
- Khung "Dùng làm chuyến của tôi" gửi số người khi lưu và ghi: "Lưu kèm bảng chi phí ước tính cho N người và các gợi ý ăn uống, địa điểm nên ghé (chưa kiểm tra). Chỗ nghỉ bạn tự chọn sau."
- **Kiểm tra:** `tsc --noEmit` sạch. Vitest `reference-itinerary-ref06` 3 test (ghim chi phí 30 người đi ô tô tính 3 xe, ghim bữa trưa, dời ngày gợi ý, không có khách sạn, đọc lại qua `readPinnedItems`; cùng khóa cùng body có cùng đầu vào idempotency dù giá xăng đổi; giới hạn ghim) và `trip-save` thêm 1 test (phát lại theo `idempotencyInput`, không tạo thêm chuyến). `git diff --check` sạch.
- **Chưa thử:** lưu thật và mở chuyến vừa lưu trên trình duyệt (không có tài khoản đăng nhập trên Dev; dev server cần khởi động lại để có Prisma client mới). Chưa có integration test Postgres.
