# 05: Lịch cần cập nhật khi khách đổi ý

**What to build:** Khách đổi giờ xe, số người, hồ sơ đoàn hoặc số phòng mà lịch chưa được lập lại thì panel hiện "Lịch cần cập nhật" kèm nút cập nhật. Khi đó ẩn kết quả kiểm tra và tổng chi phí, khóa nút Lưu. Không còn chuyện báo "5/5 đạt" cho một lịch đã cũ.

Spec: bước 1. ADR-59 §7. Thiết kế: canvas, artboard "6 · Trạng thái đầu panel", trạng thái B.

**Blocked by:** 02

**Status:** done

- [x] Mở rộng `changesItinerary` (`tripsage-chat-context.ts:117`) để xét giờ đi/về, chặng tiếp cận (giờ chạy), `party`, `roomPlan`.
- [x] Phát cờ lịch cũ trong part dữ liệu; client đọc cờ ở `tripsage-conversation-state.ts`.
- [x] Banner trạng thái B: chữ và biểu tượng, `role="status"`; tab Chi phí ghi "chờ cập nhật", tab Kiểm tra ghi "chờ"; nút Lưu bị khóa.
- [x] Lời nhắc: trong lượt có thay đổi gây lịch cũ, AI bắt buộc gọi lại `proposeItinerary`.
- [x] Test: đổi giờ xe 21:00 → 03:30 thì cờ bật; lập lại lịch thì cờ tắt; server từ chối lưu khi lịch cũ.

## Ghi chú hoàn thành

- Nguyên nhân gốc: `changesItinerary` chỉ xét phương tiện, số ngày, ngày đi, điểm bắt buộc, nghỉ đêm và giờ đi/về; đổi chặng xe khách (giờ chạy), hồ sơ đoàn hay số phòng không làm lịch "cũ". `planAccessLeg` chỉ tính lại chi phí, không đòi lập lại lịch; server lưu chuyến không biết lịch đã cũ.
- Đã đổi:
  - `tripsage-chat-context.ts`: `changesItinerary` xét thêm `party`, `mobilityConstraints`, `roomPlan`; thêm `accessLegClocksChanged` (so giờ và thời lượng từng đoạn, bỏ qua giá).
  - `tripsage-conversation-state.ts` chuyển từ `components/` sang `modules/` (file cũ re-export) để server dùng chung luật; chặng tiếp cận đổi giờ ở tin sau tin có lịch thì bật cờ `itineraryStale`.
  - Server: `tripSaveRequestSchema` nhận `conversationId`; `saveTrip` hỏi `conversationItineraryStale` (đọc hội thoại của đúng chủ sở hữu qua `assistant-conversation-store`, chạy `readConversationState`) và trả `ITINERARY_STALE` (409) trước khi ghi. Không tìm thấy hội thoại thì coi là không biết, không chặn (khóa ở client vẫn còn). Nút Lưu của chat gửi `conversationId`.
  - Tool: `recordTripInfo` và `planAccessLeg` trả `replanRequired` khi thay đổi làm lịch đang hiện bị cũ; lời nhắc buộc gọi lại `proposeItinerary` trong lượt đó.
  - Panel: banner trạng thái B (`role="status"`, biểu tượng + chữ "Lịch cần cập nhật", nút "Cập nhật lịch" cao 44px), tab "Chi phí · chờ cập nhật", "Kiểm tra · chờ", ẩn tổng chi phí và kết quả kiểm tra; nút Lưu vẫn khóa như cũ. CSS dùng token `--tv-*`.
- Test `tripsage-stale-plan.vitest.test.ts` (5): 21:00 → 03:30 bật cờ, lập lại lịch tắt cờ, đổi giá không bật; party/roomPlan; server từ chối lưu `ITINERARY_STALE` mà không ghi; panel hiện trạng thái B. Cập nhật 2 test ghim nhãn tab và danh sách module client (có comment ticket 05).
- Kiểm tra: `vitest run src/modules/tripsage-chat src/components/tripsage-chat src/modules/trip-save`: 735 đạt, 1 lỗi có sẵn (CSS cost card). `tsc --noEmit -p .`: sạch. `git diff --check`: sạch.
- Còn lại: kiểm trên trình duyệt để ở ticket 16/20.
