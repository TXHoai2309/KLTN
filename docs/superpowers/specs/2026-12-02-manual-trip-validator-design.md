# Tạo chuyến thủ công có Constraint Validator — thiết kế

Ngày: 2026-12-02. Nhánh: `feat/manual-trip-validator`. Trạng thái: chủ dự án đã duyệt trong hội thoại.

## Mục đích

Người đi muốn tự tạo lịch trình ở `/trips/new` mà không qua Trợ lý AI, và thấy kết quả Constraint Validator trước khi lưu.
Hiện tại, khi chat khả dụng, nút duy nhất "Tạo bằng AI" chuyển sang `/assistant` (ADR-59). Nhánh planner theo quy tắc vẫn
còn trong code nhưng chỉ chạy khi chat tắt, và bảng kết quả 4 nhóm đã bị gỡ khỏi màn hình ở commit `b5aa9543`.

## Mục tiêu

- Thêm lựa chọn "Tự xếp lịch" trong hộp xác nhận, luôn dùng planner theo quy tắc (`/api/trip-proposals`) và không gọi AI.
- Hiện lại bảng 4 nhóm (`TripValidationPanel`) trên màn hình planner, trước thanh lưu.
- Kiểm tra chưa đạt thì không lưu được. `INSUFFICIENT_DATA` không được tính là đạt.
- Lịch chỉ thiếu dữ liệu của địa điểm ngoài danh mục: lưu được sau khi người đi tick xác nhận tường minh.
- Giữ `Idempotency-Key`: cùng phương án (và cùng danh sách xác nhận) thì dùng lại cùng key.

## Không làm

- Không sửa Trợ lý AI, chat, máy chủ lưu (`trip-save-service`) hay ADR-59. Nút "Tạo bằng AI" giữ nguyên hành vi.
- Không viết lại Validator hay UI kết quả. Không revert `b5aa9543`.
- Không đổi luồng "Kể cho AI" để điền form (tùy chọn, không bắt buộc).

## Các cách đã cân nhắc

1. **Thêm nút "Tự xếp lịch" chạy nhánh planner có sẵn** — được chọn. Ít thay đổi, không đụng ADR-59.
2. Bỏ hẳn việc chuyển sang Trợ lý — loại: đi ngược ADR-59 đã được duyệt.
3. Viết luồng tạo thủ công mới — loại: trùng planner và Validator có sẵn.

## Thiết kế

- `trip-requirement-form.tsx`: `startPlanning` nhận chế độ `"assistant" | "manual"`. Quyết định đi đâu nằm trong hàm thuần
  `planningRoute({ assistantPlanning, userId, mode })` trả về `"assistant"` hoặc `"planner"`; `"manual"` luôn là `"planner"`.
  Chế độ được giữ qua bước review (`TripReviewDialog`) để không bị rẽ sang Trợ lý sau khi xác nhận lại.
- `trip-confirmation-dialog.tsx`: thêm `onConfirmManual` và `assistantAvailable`. Khi Trợ lý khả dụng thì hiện cả hai nút
  ("Tự xếp lịch" phụ, "Tạo bằng AI" chính). Khi không khả dụng chỉ hiện "Tự xếp lịch" (quyết định của người làm: tránh nhãn AI
  sai sự thật vì nhánh đó vốn chạy planner).
- `trip-confirmation-section.tsx`: trả về panel `TripValidationPanel` (ẩn nút của panel, dùng nút lưu ở thanh dưới) đặt
  trước `<footer>` khi kết quả kiểm tra sẵn sàng. Thêm prop `hideAction` vào `TripValidationPanel`, mặc định giữ hành vi cũ.
- Địa điểm ngoài danh mục: nếu `toSaveProposal` trả về null mà `toUncheckedSavePlan` có kế hoạch, dùng proposal đó, liệt kê
  từng mục chưa kiểm (`uncheckedItemLabel`) cùng ô tick; nút lưu chỉ bật khi đã tick và không nhóm nào `VIOLATION`; gửi
  `acknowledgedUnchecked`. Máy chủ vẫn tự tính lại và so khớp danh sách.

## Test (viết trước, phải đỏ trước khi sửa)

1. `planningRoute`: chat bật + `"manual"` → `"planner"`; chat bật + `"assistant"` → `"assistant"`; chat tắt → `"planner"`.
2. Hộp xác nhận: Trợ lý khả dụng → có cả "Tự xếp lịch" và "Tạo bằng AI"; không khả dụng → chỉ "Tự xếp lịch".
3. `TripValidationPanel` với `hideAction` không render nút; không truyền thì giữ nguyên như cũ.
4. Hàm thuần quyết định có được lưu: `INSUFFICIENT_DATA` → không; có mục ngoài danh mục chưa tick → không; đã tick → có.

## Để lại cho người làm

Tên CSS và vị trí chính xác của panel trên mobile; câu chữ phụ dưới nút.
