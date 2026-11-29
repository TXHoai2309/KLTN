# 02: Hồ sơ đoàn trong tripInfo

**What to build:** Hệ thống nhớ đoàn gồm những ai. Khách nói "2 vợ chồng và bé 4 tuổi, 1 phòng, tối đa 10 triệu, tiết kiệm" thì các thông tin này được lưu và truyền xuống planner. Khách chỉ nói "bé" thì tạm hiểu là trẻ dưới 6 tuổi, nói rõ giả định và có nút "Bé mấy tuổi?". "Người lớn tuổi" thì đánh dấu đoàn có người cao tuổi.

Spec: bước 1. ADR-60 §1–2.

**Blocked by:** 01

**Status:** todo

- [ ] `tripInfoSchema` (`tripsage-chat-context.ts`) thêm `party { adults, children[{ age? }], seniors }`, `mobilityConstraints`, `roomPlan { rooms?, familyRoom? }`, `budget { capVnd?, style }`. Các trường đều không bắt buộc và parse strict.
- [ ] `recordTripInfo` nhận các trường mới, có mô tả cho mô hình.
- [ ] Lớp trích tất định (mở rộng `tripsage-relax-signals.ts`): tuổi trẻ em, người già, "1 phòng", "tiết kiệm", "tối đa X triệu". Có xử lý phủ định ("không có bé").
- [ ] Trường suy từ giả định được đánh dấu (`assumedFields` hoặc tương đương) và sinh chip sửa.
- [ ] Truyền `companions` và `mobilityConstraints` vào requirement ở `tripsage-chat-tools.ts:1529`.
- [ ] Bỏ `ADVENTURE` khỏi `TRIP_INFO_DEFAULTS.interests`.
- [ ] Kiểm adapter lưu chuyến: hồ sơ được ánh xạ sang các trường requirement đã có, không cần migration.
- [ ] Test: trích "bé 4 tuổi", "con nhỏ", "bố mẹ già", "không có trẻ em", "1 phòng", "tối đa 10tr". Requirement của ca `06a4bbcf…` có `YOUNG_CHILDREN`.
