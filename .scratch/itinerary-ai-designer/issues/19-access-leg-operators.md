# 19: Thẻ chặng xe khách có nhà xe gợi ý

**What to build:** Thẻ chặng tiếp cận có:
- taxi từ nơi xuất phát ra điểm đón gần nhất, cộng vào thời gian và chi phí;
- 2–3 nhà xe hợp đoàn (có trẻ nhỏ thì ưu tiên cabin đôi hoặc limousine), mỗi nhà xe có giờ, loại xe, giá tham khảo, điểm đón, nút Đặt vé, Gọi, Maps, kèm nhãn nguồn;
- 3 dòng "Chọn xe an toàn".

Thông tin từ web chỉ hiện dạng chữ, ghi "tham khảo, chưa kiểm chứng" kèm tên miền. Ứng dụng không đặt vé.

Spec: bước 7. ADR-61 §4–7. Thiết kế: artboard "3 · Ngày đến".

**Blocked by:** 10, 18

**Status:** done (chờ người dùng bật trường Places)

- [x] Chọn nhà xe: danh bạ trước; thiếu thì dùng Google Places, mở rộng field mask (`websiteUri`, `nationalPhoneNumber`, `googleMapsUri`) chỉ cho luồng tìm dịch vụ, gắn nhãn "Từ Google Maps, chưa kiểm chứng".
- [x] Điểm đón gần nơi xuất phát nhất; chặng taxi tính vào `accessLeg` và vào chi phí.
- [x] Thông tin web: chỉ dạng chữ kèm tên miền, không thành nút.
- [x] Link do giao diện dựng từ dữ liệu; AI không viết URL.
- [ ] Mục "Chọn xe an toàn" lấy từ tài liệu đã duyệt (ticket 15).
- [x] Test: có danh bạ thì không gọi Places; không có danh bạ thì Places được gọi và gắn nhãn đúng; chặng taxi được cộng vào tổng.

## Ghi chú hoàn thành

- Không phải bug: thẻ chặng xe khách chỉ có giờ và giá ước tính, không có nhà xe, taxi ra điểm đón hay lời khuyên chọn xe (ADR-61 §6).
- Đã đổi:
  - `tripsage-operators.ts` (mới): `suggestOperators` lấy nhà xe/limousine đang hiển thị trong danh bạ (ticket 18) theo thành phố xuất phát, xếp cabin đôi/limousine lên trước khi có trẻ nhỏ, rồi theo ngày cập nhật; thiếu (dưới 2) mới gọi Google Places, gắn nhãn "Từ Google Maps, chưa kiểm chứng". Chặng taxi: từ trung tâm thành phố tới điểm đón gần nhất có tọa độ trong danh bạ (km × 1,3, 25 km/h, 15.000đ/km + 20.000đ; ghi "ước tính"). `SAFE_BUS_TIPS`: 3 dòng "Chọn xe an toàn" từ tài liệu nháp ở ticket 15.
  - `tripsage-places.ts`: `createGoogleServiceSearch` (field mask thêm `websiteUri`, `nationalPhoneNumber`, `googleMapsUri`, chỉ dùng cho tìm dịch vụ; chỉ giữ website HTTPS; khóa đọc ở server). Runtime `tripsageOperatorsRuntime`, nối qua route chat → service → tool.
  - `tripsage-access-leg.ts`: `operators`, `pickupTaxi` trong `accessLegPartSchema`. `planAccessLeg` gắn chúng khi có đoạn xe khách từ thành phố nhà.
  - `tripsage-cost.ts`: dòng "Taxi ra điểm đón (đi và về)" cộng vào tổng.
  - `tripsage-access-leg-card.tsx` + CSS: khối nhà xe (giờ, loại xe, điểm đón, giá "tham khảo, chưa kiểm chứng" kèm tên miền; nút Đặt vé chỉ cho mục danh bạ đã duyệt, mục Google chỉ hiện tên miền dạng chữ; nút Gọi và Maps dựng từ dữ liệu; nhãn nguồn bằng chữ), taxi, "Chọn xe an toàn", câu "Ứng dụng không đặt vé".
- Chờ người dùng: (1) bật các trường website, SĐT, link Maps cho khóa Google Places phía server và chấp nhận chi phí SKU cao hơn; khi chưa bật, Places trả lỗi và phần dự phòng trả rỗng (không chặn gì); (2) nhập danh bạ (ticket 18) để có nhà xe đã duyệt và tọa độ điểm đón cho chặng taxi; (3) duyệt tài liệu "Chọn xe an toàn" (ticket 15).
- Chọn hẹp: điểm xuất phát của taxi là trung tâm thành phố (chat chưa định vị địa chỉ nhà); thời gian taxi hiện trên thẻ, không cộng vào `outboundMinutes` để không đổi luật ngày đi/về.
- Test `tripsage-operators.vitest.test.ts` (3): có danh bạ thì không gọi Places, trẻ nhỏ ưu tiên cabin, có taxi; không có danh bạ thì gọi Places một lần, nhãn đúng, không có nút Đặt vé cho mục chưa kiểm chứng, có "Chọn xe an toàn"; chặng taxi được cộng đúng vào tổng chi phí. Cập nhật danh sách module client được phép.
- Kiểm tra: `vitest run src/modules/tripsage-chat src/components/tripsage-chat src/modules/trip-save src/app/api`: 794 đạt, 1 lỗi có sẵn (CSS cost card). `tsc --noEmit -p .`: sạch. `git diff --check`: sạch.
