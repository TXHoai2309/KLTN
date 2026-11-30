# JOURNEY-63C: Màn sửa chuyến: bỏ ô giờ trong modal nơi xuất phát

Status: DONE (2026-11-30).

Nguồn: [system-scheduled-journey-spec.md](../specs/system-scheduled-journey-spec.md); [ADR-64](../decisions.md).

## Phạm vi

- Modal sửa nơi xuất phát chỉ còn nơi xuất phát và cách lên Hà Giang; giờ do hệ thống xếp lại khi đổi.
- Người dùng vẫn chỉnh được giờ của từng điểm trong màn sửa như hiện nay.

## Tiêu chí chấp nhận

- Đổi nơi xuất phát không đòi nhập giờ; lịch tính lại và qua Validator.
- Typecheck và test liên quan đạt.

## Kết quả

- **Đã làm:**
  - `apps/web/src/components/trip-origin/trip-journey-edit-modal.tsx`: bỏ ô nhập giờ khởi hành và giờ bắt đầu về, dùng `<TripJourneyEditor systemScheduled>` chỉ còn `Cách lên Hà Giang` (`COACH` mặc định / `OWN_VEHICLE`) và `OriginLocationPicker`; nút `"Xem trước phương án"` bật ngay khi đã xác nhận nơi xuất phát (không đòi nhập giờ, kể cả khi `returnOnly: true`); khung xem trước hiển thị các mốc giờ do hệ thống xếp (giờ xe khách dự kiến đi/về hoặc giờ tự lái xuất phát, giờ tới điểm đầu, giờ về tới nơi) và hiện thông báo cụ thể từ Validator nếu chưa đạt; giữ nguyên hợp đồng `SUCCESS/FAILED/UNKNOWN` với `Idempotency-Key`.
  - `apps/web/src/modules/trip-origin/trip-origin-service.ts` (`assertOriginReady`) & `apps/web/src/modules/trip-origin/journey-edit-service.ts` (`resolvePreviewJourney`, `previewJourneyEdit`): khi modal gửi hành trình chưa có giờ (`departureMinute == null`), server kiểm tra nơi xuất phát rồi tự tính giờ khởi hành theo `wayToHaGiang` (`computeCoachHubDepartMinute` từ hub `TP Hà Giang (bến xe phía Nam)` cho `COACH`, hoặc `computeOwnVehicleOutboundPlan` từ nơi xuất phát cho `OWN_VEHICLE`), xếp lại giờ các lượt tham quan qua `planJourney` và chạy `revalidateJourneySnapshot`; các yêu cầu cũ truyền sẵn `departureMinute != null` (gồm dữ liệu cũ và test tích hợp) vẫn đi đúng nhánh cũ.
  - `apps/web/src/app/trips/trips-view.tsx`: đổi nhãn nút mở modal từ `"Đổi giờ xuất phát"` sang `"Đổi nơi xuất phát"` và hiển thị thêm `"Cách lên Hà Giang"` trong thẻ tổng quan chuyến khi có trường này; giữ nguyên màn sửa từng điểm `/trips/[id]/edit`.
  - Bổ sung & cập nhật test: `apps/web/src/modules/trip-origin/journey-edit.vitest.test.ts` (3 test 63C cho `previewJourneyEdit` + `applyJourneyEdit` + idempotency với `COACH`, `OWN_VEHICLE`, dữ liệu cũ, thiếu nơi xuất phát), `apps/web/src/components/trip-origin/trip-journey-review.vitest.test.ts` (2 test render `TripJourneyEditModal` 63C), `apps/web/src/components/trip-origin/saved-journey-view.vitest.test.ts` và `apps/web/src/app/trips/trips-detail-header.vitest.test.ts`.
- **Đã kiểm tra:**
  - `npx tsc --noEmit` (`apps/web`): exit `0`.
  - `npx vitest run --config vitest.config.mts src/modules/trip-origin/ src/components/trip-origin/ src/app/trips/ src/lib/trip-journey-edit-client.vitest.test.ts src/modules/trip-edit/`: `76` file đạt (`498` test đạt), `4` file integration/live bỏ qua (`17` test skip), `0` thất bại.
  - `git diff --check`: exit `0`.
- **Chưa thử / Tồn đọng:** chưa thử trực tiếp modal trên trình duyệt ở `/trips/[id]` do chưa có tài khoản đăng nhập trên Dev (đã kiểm qua test render modal và service preview/apply).
