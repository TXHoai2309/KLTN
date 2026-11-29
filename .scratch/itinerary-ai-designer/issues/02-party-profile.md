# 02: Hồ sơ đoàn trong tripInfo

**What to build:** Hệ thống nhớ đoàn gồm những ai. Khách nói "2 vợ chồng và bé 4 tuổi, 1 phòng, tối đa 10 triệu, tiết kiệm" thì các thông tin này được lưu và truyền xuống planner. Khách chỉ nói "bé" thì tạm hiểu là trẻ dưới 6 tuổi, nói rõ giả định và có nút "Bé mấy tuổi?". "Người lớn tuổi" thì đánh dấu đoàn có người cao tuổi.

Spec: bước 1. ADR-60 §1–2.

**Blocked by:** 01

**Status:** done

- [x] `tripInfoSchema` (`tripsage-chat-context.ts`) thêm `party { adults, children[{ age? }], seniors }`, `mobilityConstraints`, `roomPlan { rooms?, familyRoom? }`, `budget { capVnd?, style }`. Các trường đều không bắt buộc và parse strict.
- [x] `recordTripInfo` nhận các trường mới, có mô tả cho mô hình.
- [x] Lớp trích tất định (mở rộng `tripsage-relax-signals.ts`): tuổi trẻ em, người già, "1 phòng", "tiết kiệm", "tối đa X triệu". Có xử lý phủ định ("không có bé").
- [x] Trường suy từ giả định được đánh dấu (`assumedFields` hoặc tương đương) và sinh chip sửa.
- [x] Truyền `companions` và `mobilityConstraints` vào requirement ở `tripsage-chat-tools.ts:1529`.
- [x] Bỏ `ADVENTURE` khỏi `TRIP_INFO_DEFAULTS.interests`.
- [x] Kiểm adapter lưu chuyến: hồ sơ được ánh xạ sang các trường requirement đã có, không cần migration.
- [x] Test: trích "bé 4 tuổi", "con nhỏ", "bố mẹ già", "không có trẻ em", "1 phòng", "tối đa 10tr". Requirement của ca `06a4bbcf…` có `YOUNG_CHILDREN`.

## Ghi chú hoàn thành

- Nguyên nhân gốc: `tripInfoSchema` không có chỗ lưu thành phần đoàn, phòng, ngân sách; `proposeItinerary` dựng requirement không có `companions`, `mobilityConstraints` nên `MOBILITY` mặc nhiên đạt.
- Đã đổi:
  - `tripsage-chat-context.ts`: thêm `party { adults, children[{ age?, ageAssumed? }], seniors }`, `mobilityConstraints`, `roomPlan { rooms?, familyRoom? }`, `budget { capVnd?, style }` (strict, không bắt buộc); bỏ `ADVENTURE` khỏi mặc định.
  - `tripsage-relax-signals.ts`: `extractPartyProfileSignals` (tuổi trẻ, "N tháng" chỉ khi đứng sau "bé/con", người già, "không có trẻ em", say xe, "N phòng", phòng gia đình, "tối đa/ngân sách X triệu", "tiết kiệm").
  - `tripsage-party-profile.ts` (mới): `mergeProfileSignals` (chỉ điền trường mô hình chưa ghi), `requirementProfileFields` (FAMILY/SOLO + cờ YOUNG_CHILDREN/SENIORS), ghi chú giả định và chip "Bé mấy tuổi?".
  - `tripsage-chat-tools.ts`: mô tả trường mới cho `recordTripInfo`; đồng bộ hồ sơ ở `recordTripInfo` và `proposeItinerary`; truyền `companions`, `mobilityConstraints` vào requirement; chip và ghi chú khi tuổi bé là giả định.
  - `tripsage-chat-save.ts`: `withoutMobilityDataGap`. Chuyến lưu không chứa kết quả MOBILITY và kiểm tra lại ở server không có nhóm MOBILITY, nên MOBILITY chỉ thiếu dữ liệu không làm mất quyền lưu; lịch hiển thị vẫn giữ `INSUFFICIENT_DATA`, MOBILITY `VIOLATION` vẫn chặn.
- Adapter lưu chuyến: `TripProposal` không có trường hồ sơ, nên hồ sơ không được lưu và không cần migration (giữ đúng ADR-60 Consequences). Requirement khi lập lịch nhận `companions` và `mobilityConstraints`.
- Kiểm tra:
  - `vitest run src/modules/tripsage-chat src/modules/trip-planner src/modules/trip-save src/components/tripsage-chat`: 888 đạt. 4 lỗi lúc đầu: 2 test ghim `ADVENTURE` mặc định (đã cập nhật, có comment ADR-60); 1 lỗi thật của bộ trích ("Đi ngày 1 tháng sau" bị hiểu là bé 0 tuổi; đã sửa, có test); `tripsage-cost-card.vitest.test.ts` Bug 3 (CSS `.tripsage-cost-basis-mobile`) là lỗi có sẵn, không liên quan.
  - `tripsage-party-profile.vitest.test.ts`: 8 đạt (gồm requirement ca 06a4bbcf có `YOUNG_CHILDREN`).
  - `tsc --noEmit -p .`: sạch. `git diff --check`: sạch.
- Còn lại: hồ sơ chưa hiện trên giao diện (chip hồ sơ ở ticket 16).
