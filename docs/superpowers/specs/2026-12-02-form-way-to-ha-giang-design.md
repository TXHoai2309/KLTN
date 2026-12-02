# Form tạo chuyến: giờ khởi hành ra ngoài, cách đi vào trong — đợt A

Ngày: 2026-12-02. Nhánh: `feat/deterministic-planner-cost`. Chủ dự án đã duyệt (Q1–Q5).

## Mục đích
Người ở xa không nên phải chọn "ô tô hay xe máy" từ đầu. Form hỏi **giờ khởi hành** (mặc định hệ thống tự xếp) ở ngoài, và **cách
đến Hà Giang** trong hộp "Nơi xuất phát & cách đi". Tất cả xếp lịch tất định, không AI.

## Quyết định
1. Form chính: hàng "PHƯƠNG TIỆN" thành "GIỜ KHỞI HÀNH" — "Để hệ thống tự xếp" (mặc định) hoặc giờ cụ thể (ghi `travelerClocks: ["DEPARTURE"]`,
   giờ tự chọn chỉ cảnh báo, ADR-65). Hàng nơi xuất phát đổi nhãn "NƠI XUẤT PHÁT & CÁCH ĐI" và tóm tắt cách đi.
2. Hộp nơi xuất phát dùng chế độ "Cách lên Hà Giang" có sẵn (`TripJourneyEditor systemScheduled`), thêm chọn xe:
   - Tự đi xe từ nhà → Xe máy / Ô tô (`OWN_VEHICLE`, `transport` theo lựa chọn).
   - Xe khách tới TP Hà Giang, Máy bay ra Hà Nội + xe khách, Tàu ra Hà Nội + xe khách → thuê xe máy ở TP Hà Giang (`transport: MOTORCYCLE`).
   - Máy bay/tàu chỉ hiện khi nơi xuất phát xa Hà Nội (logic sẵn có).
3. Khi đã có `wayToHaGiang`, giờ khởi hành không bắt buộc (`missingJourneyFields`), đúng ADR-64.
4. Planner (`planner-access.ts`): với cách đi qua bến TP Hà Giang, lịch được xếp và kiểm tra từ bến (`haGiangCityHubOrigin`, giờ rời bến
   `computeCoachHubDepartMinute`), giống lịch mẫu đã lưu được; chặng xe khách/máy bay/tàu là **ước tính** (`buildCoachReturnAndAccessLeg`),
   không vào Validator, trả trong `PlannerResult.accessLeg` và hiện bằng `TripsageAccessLegCard` có sẵn. Tự đi xe mà chưa chọn giờ: giờ đi
   ước tính tất định từ khoảng cách nơi xuất phát → TP Hà Giang.
5. Lưu: `journey` lưu điểm xuất phát là bến TP Hà Giang kèm `wayToHaGiang` (cùng cách lịch mẫu, không migration). Địa chỉ nhà không lưu.

## Không làm (đợt B)
Thuê ô tô/xe máy ở Hà Nội tự lái lên; xe khách + thuê ô tô; giờ xe khách theo giờ người đi chọn.

## Test
- `missingJourneyFields` không đòi giờ khi có `wayToHaGiang`, vẫn đòi khi không có.
- `planningRequirement`: xe khách → điểm xuất phát là bến TP Hà Giang, có giờ rời bến; tự đi xe không giờ → có giờ ước tính; có giờ người đi
  chọn → giữ nguyên; không có `wayToHaGiang` → không đổi.
- Planner trả `accessLeg` cho xe khách, không có cho tự đi xe; lịch xe khách từ Hà Nội không còn lưu ý giờ lái của chặng 8 giờ.
- Form: không còn hàng "PHƯƠNG TIỆN"; có "GIỜ KHỞI HÀNH"; hộp nơi xuất phát có chọn xe khi tự đi.
