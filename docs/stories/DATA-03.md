# DATA-03: Rà 12 lịch mẫu với xe khách từ Hà Nội

Status: DONE (2026-11-30).

Nguồn: [system-scheduled-journey-spec.md](../specs/system-scheduled-journey-spec.md) T8; [ADR-63](../decisions.md).

## Phạm vi

- Chạy 12 lịch trên ngày mẫu với giả định xe khách từ Hà Nội; ghi giờ về tới TP Hà Giang và chuyến về (tối hay sáng hôm sau).
- Sửa ghi chú ngày cuối cho khớp lịch hiển thị; bỏ câu không còn đúng ("Ngày cuối kết thúc sớm để còn chặng về").
- Không đổi điểm ghé chỉ để kịp xe; muốn đổi thì hỏi chủ dự án.
- Chạy lại `seed-reference-itineraries.mts --publish` trên Dev; không đụng production.

## Tiêu chí chấp nhận

- Kết quả từng lịch ghi trong tài liệu phân tích dữ liệu (như đợt 22).
- Mọi lịch vẫn qua cổng kiểm tra trên ngày mẫu; ghi chú ngày cuối khớp với lịch.

## Kết quả

- **Đã làm:**
  - Chạy kiểm tra cả 12 lịch trên ngày mẫu với `wayToHaGiang = "COACH"`, điểm xuất phát `Hà Nội`, định tuyến Google (`--routes=google`) trên DB Dev (`ep-purple-pond-b3xujb8o`).
  - Phát hiện 10/12 lịch trước đây qua được là do chưa tính chặng từ hub TP Hà Giang, khởi hành `07:30` từ thị trấn nghỉ đêm, buffer cảnh đẹp, nghỉ trưa 60p và nghỉ dọc đường (`driveWithRest`). Đã tinh chỉnh `plannedDurationMinutes` (luôn `>= minimumDurationMinutes` trong DB) trong [seed-reference-itineraries.mts](../../apps/web/scripts/seed-reference-itineraries.mts) mà **không thêm, bớt hay đổi bất kỳ điểm ghé nào**.
  - Xóa câu `"Ngày cuối kết thúc sớm để còn chặng về."` và viết lại ghi chú ngày cuối khớp từng lịch (9 lịch kịp xe khách tối `19:00`–`21:30`, 3 lịch về muộn sau `21:00` nghỉ TP Hà Giang để sáng hôm sau `07:00`).
  - Chạy `npx tsx scripts/seed-reference-itineraries.mts --routes=google --publish --show` trên DB Dev: **12/12 `PASS VISIBLE`**.
  - Ghi báo cáo phân tích đầy đủ tại [23-reference-itineraries-coach-2026-11-30.md](../analysis/23-reference-itineraries-coach-2026-11-30.md).
- **Đã kiểm tra:**
  - `seed-reference-itineraries.mts --routes=google --publish --show`: 12/12 `PASS VISIBLE`.
  - Trang trực tiếp trên Dev (`http://localhost:3010/trips?tab=suggested`, `ban-lang-quan-ba-2-ngay`, `cuc-bac-lung-cu-2-ngay`, `cho-phien-meo-vac-pa-vi-2-ngay`): HTTP 200, hiển thị đúng chuyến về tối / sáng hôm sau và ghi chú ngày cuối mới.
  - `npx tsc --noEmit` (tại `apps/web`): đạt (exit 0).
  - `npx vitest run --config vitest.config.mts src/modules/reference-itinerary/`: 3 file, 34 test đạt.
  - `git diff --check`: đạt (exit 0).
- **Chưa thử được / Tồn đọng:**
  - Chưa chạy với `--routes=stadia` (Stadia hết hạn mức 429) và chưa chạy trên Production (ngoài phạm vi Dev).
