# JOURNEY-63A: Chuyến đi gợi ý: hệ thống tự xếp giờ đi và về

Status: DONE (2026-11-30). Đạt trên dev server (chưa thử luồng bấm lưu khi đăng nhập vì không có tài khoản test trên Dev; giữ nguyên test chạy qua Vitest).

Nguồn: [system-scheduled-journey-spec.md](../specs/system-scheduled-journey-spec.md); [ADR-64](../decisions.md).

## Phạm vi

- Khung "Dùng làm chuyến của tôi": thêm "Cách lên Hà Giang" (xe khách / tự đi xe); bỏ ô giờ khởi hành, giờ bắt đầu về, "Bắt đầu tham quan ngày 1" và hai ô tích ngày đi/ngày về.
- Xe khách (T2): chặng xe khách là chặng tiếp cận ước tính; phần được kiểm tra bắt đầu ở điểm tập kết TP Hà Giang; ngày cuối có chặng lái về TP Hà Giang; hệ thống chọn giờ xe dự kiến.
- Tự đi xe (T3): hệ thống tính giờ khởi hành và ngày đi/ngày về theo quãng đường.
- Chi phí (T5) và phần lưu kèm của REF-06 dùng đúng cách đi đã chọn.
- Lịch theo ngày mẫu hiện sẵn giả định xe khách từ Hà Nội (T7); bảng tóm tắt Admin có dòng "Chuyến về" (T9).

## Tiêu chí chấp nhận

- Không còn ô nhập giờ nào trên khung; chọn ngày đi và nơi xuất phát là xem được lịch đầy đủ, có giờ.
- Từ Hà Nội bằng xe khách: Ngày 1 tham quan từ sáng; ngày cuối về kịp chuyến tối hoặc có ghi chú chuyến sáng hôm sau.
- Lưu chuyến qua Validator; không có chặng tự lái qua nửa đêm.
- Khách chưa nhập gì vẫn thấy chuyến đêm, chặng về TP Hà Giang và giờ xe về theo giả định ghi rõ.
- Màn Admin hiện dòng "Chuyến về" sau khi Kiểm tra, không chặn xuất bản.
- Test cho cả hai cách đi; typecheck, `git diff --check` đạt.

## Kết quả (2026-11-30)

- **Đã làm:**
  - Hợp đồng & hằng số nội bộ ([trip-origin-contract.ts](../../apps/web/src/modules/trip-origin/trip-origin-contract.ts), [system-scheduled-contract.ts](../../apps/web/src/modules/trip-origin/system-scheduled-contract.ts)): thêm `WAY_TO_HA_GIANG` (`COACH` mặc định / `OWN_VEHICLE`), `SYSTEM_SCHEDULED_DEFAULTS`, `missingOriginFields`, vẫn đọc dữ liệu cũ bình thường.
  - Bộ tự xếp giờ & chặng tiếp cận ([system-scheduled-journey.ts](../../apps/web/src/modules/trip-origin/system-scheduled-journey.ts)):
    - `COACH`: xe đêm ~21:00 → 04:30 TP Hà Giang (chỉ ước tính, không qua Validator); kiểm tra từ `HA_GIANG_CITY`; chặng lái cuối ngày về bến TP Hà Giang rồi chọn chuyến tối 19:00–22:00 (đệm 60 phút) hoặc 07:00 sáng hôm sau (+1 đêm nghỉ TP Hà Giang).
    - `OWN_VEHICLE`: dưới/bằng 4 giờ (kể cả nghỉ dọc đường) đi thẳng từ sáng; trên 4 giờ tự thêm ngày đi trước ngày 1 lúc 06:00; tự thêm ngày về sau ngày cuối lúc 07:00 nếu về cùng ngày vượt nửa đêm; giữ cảnh báo khởi hành trước bình minh (`preSunriseDepartures`).
  - Lịch trình tham khảo, chi phí & REF-06 ([reference-itinerary-contract.ts](../../apps/web/src/modules/reference-itinerary/reference-itinerary-contract.ts), [reference-itinerary-plan.ts](../../apps/web/src/modules/reference-itinerary/reference-itinerary-plan.ts), [reference-itinerary-extras.ts](../../apps/web/src/modules/reference-itinerary/reference-itinerary-extras.ts), [reference-itinerary-cost.ts](../../apps/web/src/modules/reference-itinerary/reference-itinerary-cost.ts), [reference-itinerary-service.ts](../../apps/web/src/modules/reference-itinerary/reference-itinerary-service.ts)): bỏ `firstDayStartMinute`/`travelDayBefore`/`travelDayAfter` khỏi `referenceCopyInputSchema`; mẫu công khai & Admin mặc định xe khách từ Hà Nội; chi phí cộng `Vé xe khách (đi và về)` (`325.000đ × 2 × số người`) hoặc báo `"chưa tính"` ngoài Hà Nội, tiền xăng `COACH` chỉ tính quãng đường trong Hà Giang, không có dòng thuê xe; lưu chuyến (`copyReferenceToTrip`) lưu kèm pin `COST`, `ACCESS` (chỉ chủ sở hữu) và `MEAL`/`nearbySuggestions` cùng `idempotencyInput`.
  - Bảng tóm tắt Admin ([reference-editor.tsx](../../apps/web/src/app/admin/reference-itineraries/reference-editor.tsx)): thêm cột và dòng tổng hợp `"Chuyến về (xe khách từ Hà Nội)"`, không chặn xuất bản.
  - Thiết kế lại `/trips/suggested/[slug]` ([page.tsx](../../apps/web/src/app/trips/suggested/[slug]/page.tsx), [suggested-workspace.tsx](../../apps/web/src/app/trips/suggested/[slug]/suggested-workspace.tsx), [suggested-timeline.tsx](../../apps/web/src/app/trips/suggested/[slug]/suggested-timeline.tsx), [suggested-cost.tsx](../../apps/web/src/app/trips/suggested/[slug]/suggested-cost.tsx), [suggested.css](../../apps/web/src/app/trips/suggested/suggested.css)): dùng token `--tv-*` (`editorial-greeting`), thêm bộ ảnh hero, `DayTimeline` + `TravelerDayTabs` + `PlacePreviewModal`, thẻ xe khách đi/về rõ giả định, chọn `"Cách lên Hà Giang"` & bản đồ nơi xuất phát thu gọn (không còn ô nhập giờ hay hai ô ngày đi/về).
- **Kiểm tra:** `npx tsc --noEmit` (`apps/web`) sạch; Vitest `reference-itinerary` + `trip-origin` + `suggested-trips` đạt `167` test ở `21` file (`15` test integration Postgres bỏ qua theo môi trường); `lint.mjs --app` đạt `0 FAIL`; kiểm trên `http://localhost:3010/trips/suggested/ban-lang-quan-ba-2-ngay` (`HTTP 200`, đo `inspect.mjs` tại 1440px, 768px, 390px: hết tràn ngang, hết `[edge-text]`, font Lora + ảnh hiển thị đủ); `git diff --check` sạch.
- **Chưa thử được / ghi chú:** chưa thử lưu chuyến thật khi đăng nhập trên trình duyệt Dev; `next build` không chạy khi dev server đang mở (tránh tràn RAM); trên trình duyệt, lỗi `emoji` (🛵) nằm trong component `DayTimeline` dùng chung và `covered-text` trên chữ lớn là do thanh header dính của toàn site khi cuộn trong `inspect.mjs`.
