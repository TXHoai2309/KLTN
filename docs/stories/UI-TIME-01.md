# UI-TIME-01: Ô chọn giờ 24 giờ

Status: IMPLEMENTED (2026-11-30). Chưa commit.

Nguồn: [reference-itineraries-spec.md](../specs/reference-itineraries-spec.md) §Vòng 2, R6.

## Vấn đề

Ô `<input type="time">` của trình duyệt hiện theo ngôn ngữ máy, có cột SA/CH, khó đọc và không đồng bộ với giao diện.

## Phạm vi

- Thêm `TimeField` vào `packages/ui`: hai dropdown Giờ (00–23) và Phút (bước 5), giá trị là chuỗi `HH:MM` hoặc `""` (khớp các chỗ dùng sẵn có), có `disabled`, `id`/label, hỗ trợ bàn phím và trình đọc màn hình.
- Thay `type="time"` ở: `trip-journey-editor.tsx`, giờ bắt đầu Ngày 1 trong khung sao chép chuyến đi gợi ý, `add-visit-drawer.tsx`, `edit-trip-client.tsx`.
- Ngoài phạm vi: `opening-hours-editor.tsx` của Admin (cần nhập đúng từng phút).

## Tiêu chí chấp nhận

- Không còn SA/CH ở các form trên; giờ luôn hiển thị dạng 24 giờ.
- Giá trị cũ không chia hết cho 5 phút vẫn hiển thị đúng và không bị làm tròn ngầm khi người dùng không đổi.
- Không thêm dependency mới.
- Test đơn vị cho chuyển đổi giá trị; typecheck và test liên quan đạt.

## Kết quả

- `packages/ui/src/components/time-field.tsx` và `packages/ui/src/lib/time-field.ts`; thay ở 4 chỗ trong phạm vi.
- Test: `time-field.vitest.test.ts` (mới), `trip-journey-review.vitest.test.ts` (cập nhật). `tsc --noEmit` của `apps/web` và `packages/ui` sạch.
- Lưu ý môi trường: chạy vitest từ đường dẫn `/d/...` (chữ thường) làm mọi test báo "failed to find the current suite"; chạy từ `D:\...` thì bình thường. Không phải lỗi của repo.
