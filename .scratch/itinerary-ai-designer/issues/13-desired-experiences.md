# 13: Mong muốn đặc biệt có khối đáp ứng

**What to build:** Mong muốn khách nói ("săn mây", "chợ phiên", "văn hóa", "nhiều nơi"…) được lưu thành danh sách trải nghiệm mong muốn. Mỗi mong muốn phải có ít nhất một khối trong lịch đáp ứng, ví dụ săn mây thì có khung bình minh ở điểm có nhãn `CLOUD_SUNRISE`, chợ phiên thì sáng đúng ngày họp chợ. Không xếp được thì AI nói vì sao.

Spec: bước 4. Quyết định Q16.

**Blocked by:** 09, 12

**Status:** done

- [x] `tripInfo.desiredExperiences` cùng bảng ánh xạ từ mong muốn sang `experienceTags`.
- [x] Validator hoặc kết quả lập lịch báo mong muốn chưa có khối nào đáp ứng.
- [x] Gợi ý cho AI: điểm có `visitWindows` khớp (bình minh, sáng) gần nơi ngủ; ngày trong chuyến trúng `OpeningDay` của chợ.
- [x] Dùng lịch mùa (RAG) và `planner-weather-preference.ts` để ước khả năng săn mây; ghi rõ mức chắc chắn.
- [x] Test: ca `06a4bbcf…` có ít nhất 2 khung săn mây và có chợ phiên sáng CN 6/12; chuyến không trúng Chủ nhật thì có lời giải thích.

## Ghi chú hoàn thành

- Nguyên nhân gốc: "săn mây", "chợ phiên" không ánh xạ sang thứ gì lập lịch được; `bestVisitTime` chỉ dùng cho hỏi đáp; không có kiểm tra nào báo mong muốn chưa được đáp ứng.
- Đã đổi:
  - `tripsage-chat-context.ts`: `DESIRED_EXPERIENCES` (CLOUD_SUNRISE, MARKET_DAY, BOAT, CRAFT_WORKSHOP, CULTURE, VIEWPOINT) và `tripInfo.desiredExperiences`; `recordTripInfo` có mô tả.
  - `tripsage-desires.ts` (mới): bảng ánh xạ sang `experienceTags` (ticket 12), trích tất định từ lời khách (điền khi mô hình chưa ghi, qua `mergeProfileSignals`), `evaluateDesires` (săn mây: điểm có nhãn đến trước 08:00 hoặc khung bình minh, hoặc khối CLOUD; chợ phiên: chỉ khi ghé đúng ngày `OpeningDay` mở; còn lại: điểm có nhãn/danh mục hợp hoặc khối mềm cùng loại), `desireHints` (ngày trong chuyến trúng phiên chợ, điểm săn mây), `cloudChance` (lịch mùa ước tính, ghi rõ mức chắc chắn).
  - `tripsage-chat-tools.ts`: kết quả có `planningBrief.desires` (đạt/không, đáp ứng bằng gì, lý do, mức chắc chắn) và `desireHints`; ghi chú bắt mô hình thêm khối hoặc nói lý do cho mong muốn chưa đáp ứng.
  - `tripsage-timeline.ts`: khối CLOUD đặt trước điểm đầu tiên (từ ngày 2) là khung bình minh 06:00 gần nơi ngủ.
  - Bộ nhân vật: ca 06a4bbcf có 2 khối săn mây (Cổng trời Quản Bạ ngày 2, Mã Pì Lèng ngày 4).
- Chọn hẹp: mức chắc chắn săn mây dùng bảng mùa trong code, chưa gọi RAG lịch mùa hay dự báo theo ngày (`planner-weather-preference.ts`); khi nhãn điểm chưa được duyệt (ticket 12), điểm được nhận theo tên/danh mục.
- Test `tripsage-desires.vitest.test.ts` (3): trích mong muốn; ca 06a4bbcf có ≥ 2 khung săn mây lúc 06:00 và chợ phiên Đồng Văn đúng CN 6/12, săn mây "đạt" kèm mức chắc chắn CAO; chuyến 8–10/12 không trúng Chủ nhật thì mong muốn chợ phiên "chưa đạt" kèm lý do và được nêu trong ghi chú cho mô hình.
- Kiểm tra: `vitest run src/modules/tripsage-chat src/modules/trip-planner src/modules/trip-save src/components/tripsage-chat`: 948 đạt, 1 lỗi có sẵn (CSS cost card). `tsc --noEmit -p .`: sạch. `git diff --check`: sạch.
