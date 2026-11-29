# 13: Mong muốn đặc biệt có khối đáp ứng

**What to build:** Mong muốn khách nói ("săn mây", "chợ phiên", "văn hóa", "nhiều nơi"…) được lưu thành danh sách trải nghiệm mong muốn. Mỗi mong muốn phải có ít nhất một khối trong lịch đáp ứng, ví dụ săn mây thì có khung bình minh ở điểm có nhãn `CLOUD_SUNRISE`, chợ phiên thì sáng đúng ngày họp chợ. Không xếp được thì AI nói vì sao.

Spec: bước 4. Quyết định Q16.

**Blocked by:** 09, 12

**Status:** todo

- [ ] `tripInfo.desiredExperiences` cùng bảng ánh xạ từ mong muốn sang `experienceTags`.
- [ ] Validator hoặc kết quả lập lịch báo mong muốn chưa có khối nào đáp ứng.
- [ ] Gợi ý cho AI: điểm có `visitWindows` khớp (bình minh, sáng) gần nơi ngủ; ngày trong chuyến trúng `OpeningDay` của chợ.
- [ ] Dùng lịch mùa (RAG) và `planner-weather-preference.ts` để ước khả năng săn mây; ghi rõ mức chắc chắn.
- [ ] Test: ca `06a4bbcf…` có ít nhất 2 khung săn mây và có chợ phiên sáng CN 6/12; chuyến không trúng Chủ nhật thì có lời giải thích.
