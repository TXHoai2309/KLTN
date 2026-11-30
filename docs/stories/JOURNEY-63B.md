# JOURNEY-63B: Trợ lý AI thôi hỏi giờ khởi hành

Status: DONE (2026-11-30).

Nguồn: [system-scheduled-journey-spec.md](../specs/system-scheduled-journey-spec.md); [ADR-64](../decisions.md).

## Phạm vi

- Trợ lý không hỏi giờ khởi hành hay giờ về; dùng cùng cách xếp của JOURNEY-63A (xe khách tới điểm tập kết hoặc tự đi xe).
- Chuyến đã lưu và cuộc trò chuyện cũ có giờ do người dùng nhập vẫn đọc được.

## Tiêu chí chấp nhận

- Một cuộc trò chuyện lập và lưu được chuyến mà không có câu hỏi về giờ.
- Test hồi quy ADR-55/57/60 cập nhật; typecheck đạt.

## Kết quả

- **Đã làm:**
  - `apps/web/src/modules/trip-origin/trip-origin-contract.ts` & `apps/web/src/modules/trip-origin/system-scheduled-journey.ts`: tách helper kiểm tra gần hub TP Hà Giang (`isNearHaGiangHub`, ngưỡng 15 km an toàn cho client) và dùng chung các hàm xếp giờ hệ thống (`computeCoachHubDepartMinute`, `buildCoachReturnAndAccessLeg`, `computeOwnVehicleOutboundPlan`).
  - `apps/web/src/modules/tripsage-chat/tripsage-chat-context.ts`: bỏ `departureMinute` khỏi `TRIP_INFO_DEFAULTS`, thêm `wayToHaGiang` (`COACH` | `OWN_VEHICLE`) và `resolveEffectiveJourney` (giữ nguyên giờ cũ khi `wayToHaGiang` chưa đặt); `changesItinerary` vô hiệu hóa lịch khi đổi `wayToHaGiang`.
  - `apps/web/src/modules/tripsage-chat/tripsage-chat-service.ts`: bỏ hướng dẫn hỏi giờ đi/về và nhãn mặc định giờ trong system prompt; bổ sung ngữ cảnh `wayToHaGiang` và hiển thị `giờ khởi hành (dữ liệu cũ)` cho hội thoại cũ.
  - `apps/web/src/modules/tripsage-chat/tripsage-chat-tools.ts`: `missingTripInfo` dùng `missingOriginFields` (không bao giờ thiếu giờ); `recordTripInfo` nhận `wayToHaGiang` (bỏ `departureMinute`/`firstDayStartMinute` khỏi input model), tự xóa `accessLeg` xe khách tự động khi chuyển sang `OWN_VEHICLE`; `proposeItinerary` tính giờ khởi hành theo `wayToHaGiang`, tự tách ngày cuối `RETURN_ONLY (07:00)` nếu tự đi xe vượt nửa đêm (`>= 1440`), tự sinh `accessLeg` xe khách giường nằm + `tripStartDate`/`tripEndDate` cho luồng `COACH`, đồng thời vẫn giữ luồng giờ cũ cho hội thoại lưu từ trước.
  - `apps/web/src/components/tripsage-chat/tripsage-conversation-state.ts`: giữ điểm xuất phát tại nhà qua `mergeEmbeddedItineraryJourney` khi đề xuất `COACH` dùng hub TP Hà Giang, xóa `accessLeg` xe khách tự động khi đổi sang `OWN_VEHICLE`, và cập nhật `isProposalOutdated` để không khóa nút lưu sai khi nơi ở khớp với hub xe khách TP Hà Giang.
  - `apps/web/src/components/trip-origin/trip-journey-editor.tsx`, `apps/web/src/components/assistant/assistant-origin-modal.tsx`, `apps/web/src/components/assistant/assistant-v2-chat.tsx`, `apps/web/src/modules/assistant-agent-v2/travel-planning-session.ts`: cập nhật modal & phiên trợ lý v2 sang chọn `Cách lên Hà Giang` (`systemScheduled`), ẩn ô nhập giờ và để hệ thống tự xếp giờ khởi hành.
  - Cập nhật các bộ test hồi quy ADR-55/57/60 (`assistant-origin`, `tripsage-chat-context`, `tripsage-chat-agent`, `tripsage-chat-context-http`, `tripsage-chat-hub-confirmation`, `tripsage-chat-origin`, `tripsage-overnight`) và thêm `apps/web/src/modules/tripsage-chat/tripsage-journey-63b.vitest.test.ts` (5 test).
- **Đã kiểm tra:**
  - `npx tsc --noEmit` (`apps/web`): exit `0`.
  - `npx vitest run --config vitest.config.mts src/modules/trip-origin/ src/modules/tripsage-chat/ src/components/assistant/ src/modules/assistant-agent-v2/ src/components/tripsage-chat/`: `154` file đạt (`1329` test đạt, gồm `5/5` test mới trong `tripsage-journey-63b.vitest.test.ts`), `2` file integration Postgres bỏ qua (`15` test skip), `1` file thất bại có sẵn từ trước (`tripsage-cost-card.vitest.test.ts` Bug 3 `--tv-ink-3` vs `--tv-ink-2`, 0 hồi quy mới).
  - `git diff --check`: exit `0`.
- **Chưa thử / Tồn đọng:** chưa thử trực tiếp trên trình duyệt tại `/assistant` sau lần server khởi động lại (lúc kiểm tra HTTP cổng `3010` đang chưa chạy).
