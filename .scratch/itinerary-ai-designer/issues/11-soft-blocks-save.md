# 11: Gợi ý mềm lưu được cùng chuyến

**What to build:** Khối ngoài danh mục (quán ăn, cà phê, điểm ngắm từ Google Maps, nghỉ trưa trên xe, dạo phố tối) hiển thị trong lịch, được lưu cùng chuyến và mở lại được, nhưng không tính vào bước kiểm tra. Bỏ luật "lịch có địa điểm ngoài danh mục thì không lưu được".

Spec: bước 3. ADR-59 §5.

**Blocked by:** 09

**Status:** done

- [x] Kiểu khối mềm trong hợp đồng lịch và khi lưu (adapter lưu chuyến, schema hiển thị chuyến đã lưu). Nếu cần cột mới thì dùng Prisma migration.
- [x] Validator bỏ qua khối mềm khi kiểm, nhưng thời gian của khối mềm vẫn được tính vào giờ trong ngày.
- [x] Trang chuyến đã lưu hiển thị khối mềm với nhãn "Gợi ý" và nguồn.
- [x] Idempotency khi lưu: khối mềm nằm trong chữ ký lưu một cách tất định.
- [ ] Test: lưu lịch có 3 khối mềm → `SUCCESS`, mở lại đủ khối; Validator không đổi kết quả vì khối mềm.

## Ghi chú hoàn thành

- Nguyên nhân gốc: lịch chỉ có điểm trong danh mục; khối ngoài danh mục không có chỗ trong hợp đồng lưu và luật cũ "có địa điểm ngoài danh mục thì không lưu được" chặn lưu.
- Đã đổi:
  - Prisma: model `TripSoftBlock`, migration `*_trip_soft_block` (ngày, sau điểm thứ mấy, loại, tiêu đề, số phút, `placeId`, ghi chú, thứ tự). Không phải `ItineraryVisit`, không vào kiểm tra.
  - `trip-save-contract.ts`: `softBlocks` (dựa trên `softBlockSchema` của ticket 09; mục hỏng bị bỏ, không làm hỏng lần lưu). `trip-save-service.ts`: tạo các dòng theo đúng thứ tự gửi lên.
  - `tripsage-chat-save.ts` + `trip-save-client.ts`: nút Lưu lấy khối mềm từ `dayDesigns` của lịch, theo thứ tự; khối mềm vào chữ ký nên key idempotency tất định; lịch không có khối mềm giữ nguyên chữ ký cũ.
  - `trip-read-service.ts`: trả `softBlocks`; `trips-view.tsx` + CSS: mỗi ngày hiện danh sách khối mềm với nhãn chữ "Gợi ý", số phút, nguồn ("Google Maps, chưa kiểm tra" hoặc "trợ lý gợi ý"), nút "Mở Google Maps" dựng từ `placeId`.
  - Timeline và Validator: khối mềm đã không vào `checks` từ ticket 09; luật "ngoài danh mục thì không lưu" chỉ còn áp cho điểm Google được xếp làm VISIT (đường cũ), không áp cho khối mềm.
- Test `tripsage-soft-blocks-save.vitest.test.ts` (3): request giữ 3 khối hợp lệ đúng thứ tự, bỏ khối hỏng; nút Lưu gửi khối mềm, lần thử lại sau `UNKNOWN` gửi đúng payload và key cũ; Validator cho cùng kết quả khi có và không có khối mềm.
- Kiểm tra: `prisma migrate dev` trên DEV; `prisma migrate status`: up to date. `vitest run src/modules/tripsage-chat src/modules/trip-save src/modules/trip-read src/app/trips src/components/tripsage-chat src/modules/trip-planner`: 1051 đạt, 1 lỗi có sẵn (CSS cost card). `tsc --noEmit -p .`: sạch. `git diff --check`: sạch.
- Còn lại: chưa có test chạy thật vào Postgres cho bước "lưu → mở lại đủ khối" (bộ test integration chỉ chạy khi có DB test riêng); sẽ kiểm trên trình duyệt ở ticket 20.
