# 09: Bản thiết kế ngày: AI thiết kế, server thôi tự sắp

**What to build:** AI gửi **bản thiết kế ngày** thay cho danh sách ID:
- thứ tự các khối trong ngày (tham quan, dừng ngắm, ăn, nghỉ, trải nghiệm, tự do);
- nơi ngủ từng đêm (thị trấn hoặc bản, được ngủ nhiều đêm một chỗ);
- khối gợi ý mềm có `placeId`.

Server tính giờ bằng đường thật và chạy Validator, **không** tự sắp lại thứ tự hay tự lấp điểm. Kết quả: lịch linh hoạt theo từng khách, không còn ngày trống chỉ vì hết "điểm trong danh mục".

Spec: bước 3. ADR-59 §1–3, §6 (thay một phần ADR-55).

**Blocked by:** 08

**Status:** done

- [x] Schema đầu vào mới cho `proposeItinerary` (khối, loại khối, thời lượng mong muốn, nơi ngủ). Giữ tương thích đọc với lịch cũ đã lưu.
- [x] Bộ xếp giờ nhận chuỗi khối theo đúng thứ tự AI đưa; tắt `arrangeTripRoute` sắp lại và `fill` trong luồng này.
- [x] Điểm ưu tiên cao bị bỏ thì được liệt kê trong kết quả kèm lý do; không lấp bằng điểm ưu tiên thấp.
- [x] Sửa lời nhắc ở `tripsage-chat-service.ts:82`: bỏ câu "máy chủ tự sắp… chỉ là gợi ý", mô tả vai trò thiết kế, khối thời gian, ngủ nhiều đêm một chỗ khi có trẻ nhỏ.
- [x] Cập nhật các test đang ghim thứ tự do server sắp hoặc hành vi `fill`, có comment dẫn ADR-59.
- [x] Chạy bộ nhân vật (ticket 01): ca `06a4bbcf…` có Lũng Cú, không có Pả Vi Thượng, có khối ăn trưa và nghỉ.

## Ghi chú hoàn thành

- Nguyên nhân gốc: `proposeItinerary` chỉ nhận danh sách id; server tự sắp lại (`arrangeTripRoute`), tự lấp điểm (`fill`), tự chia lại ngày (`allowBoundaryRepartition`) và còn tự đảo thứ tự trong ngày theo dự báo thời tiết (`optimizeJourneyForWeather`, gọi dự báo thật). Lời nhắc bảo AI "cách bạn chia ngày chỉ là gợi ý".
- Đã đổi:
  - `planner-contract.ts`: `SOFT_BLOCK_KINDS`, `softBlockSchema`, `dayDesignSchema`, `PlannerResult.dayDesigns` (tùy chọn; lịch đã lưu cũ vẫn đọc được).
  - `tripsage-chat-tools.ts`: đầu vào `design` (các ngày gồm chủ đề, câu "vì sao", `overnightTown`, chuỗi khối VISIT/MEAL/REST/VIEWPOINT/CLOUD/EXPERIENCE/FREE/MARKET); `selection` cũ vẫn nhận. `designToSelection` tách điểm theo thứ tự, thời lượng mong muốn (chỉ kéo dài, không rút ngắn dưới mức tối thiểu, ADR-48) và khối mềm. Bỏ hẳn `arrangeTripRoute`/`fill`, luôn `allowBoundaryRepartition: false`, thêm `keepOrder` để bỏ đảo thứ tự theo thời tiết. Thiết kế có lỗi thì không chạy bước server tự bớt điểm; lỗi đi về vòng sửa (ticket 08). `placeId` của khối mềm chỉ giữ khi nằm trong kết quả `searchPlaces` của lượt đó. `planningBrief.dropped` liệt kê điểm nổi bật chưa có trong lịch kèm lý do. Ghi chú cho mô hình đổi thành "máy chủ giữ đúng thứ tự và cách chia ngày bạn thiết kế".
  - `planning-engine.ts`: tùy chọn `keepOrder`.
  - `planner-red-lines.ts`: `OVERNIGHT_FIT` báo `OVERNIGHT_TOWN_MISMATCH` khi nơi ngủ trong thiết kế khác thị trấn neo thật.
  - `tripsage-timeline.ts` + `tripsage-timeline-view.tsx` + CSS: loại mục `SOFT` (nhãn chữ "Gợi ý", viền đứt, giờ chỉ điền khi lọt khoảng trống, không dời giờ các điểm đã kiểm; nút "Mở Google Maps" dựng từ `placeId`).
  - Lời nhắc (`tripsage-chat-service.ts`): bỏ câu "máy chủ tự sắp… chỉ là gợi ý", thay bằng vai trò thiết kế, khối thời gian, ngủ nhiều đêm một chỗ khi có trẻ nhỏ/người già.
  - Bộ nhân vật: ca 06a4bbcf có `design` mẫu.
- Chỗ chọn hẹp: khối mềm chưa chiếm giờ trong bộ xếp lịch (bộ xếp lịch dùng chung với kiểm tra lại khi lưu); nó được đặt vào khoảng trống hoặc ghi "nếu kịp giờ". Điểm bắt buộc do khách ghi mà thiết kế thiếu thì bị từ chối để AI thêm (giữ luật ticket 02), không tự chèn.
- Test `tripsage-day-design.vitest.test.ts` (5): tách thiết kế; ca 06a4bbcf giữ đúng thứ tự, có Lũng Cú, không Pả Vi Thượng, có khối ăn trưa, nghỉ, săn mây, tự do, không `STOPS_ADDED`; đường cũ (id) cũng giữ thứ tự; điểm nổi bật bị bỏ có lý do; lịch cũ không có `dayDesigns` vẫn hợp lệ. Cập nhật 5 test ghim hành vi lấp điểm/chia ngày của server (`tripsage-overnight`, `tripsage-s14-s6`), có comment ADR-59.
- Bộ nhân vật sau ticket: ca 06a4bbcf không còn ngày ăn trưa sai khung, không còn ngày tới nơi sau khi tối; không kiểu khách nào có điểm ưu tiên cao bị bỏ mà không giải thích.
- Kiểm tra: `vitest run src/modules/tripsage-chat src/modules/trip-planner src/modules/trip-save src/modules/trip-origin src/modules/assistant-planning src/components/tripsage-chat`: 1149 đạt, 1 lỗi có sẵn (CSS cost card). `tsc --noEmit -p .`: sạch. `git diff --check`: sạch.
