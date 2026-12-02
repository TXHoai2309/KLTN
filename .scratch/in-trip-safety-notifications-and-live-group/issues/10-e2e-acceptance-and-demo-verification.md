# 10: Nghiệm thu đầu-cuối 2 Tab (Desktop + Mobile `360px+`, Light/Dark) & Bàn giao

**Phase:** Kiểm thử & Hoàn thiện · **User Stories:** 1–45  
**Blocked by:** 04, 07, 09  
**Status:** ready-for-agent

**What to build:** Kiểm chứng toàn bộ chuỗi tính năng Phase 1 + Phase 2 đầu-cuối theo đúng kịch bản demo 2 tab trong [tài liệu thiết kế](../../../docs/design/in-trip-safety-notifications-and-live-group-design.md#7-kịch-bản-demo-2-tab-cho-buổi-bảo-vệ-kltn-5-phút), rà tương phản Light/Dark & Mobile `360px+`, kiểm tra an toàn dữ liệu/secret, dọn sạch dữ liệu test trên dev DB và ghi bàn giao vào `docs/ai-progress.md`.

- [ ] Áp toàn bộ migration mới lên Neon **Development** (`prisma migrate status` sạch, chưa đụng Production).
- [ ] Kiểm thử kỹ thuật tự động:
  - `npx tsc --noEmit` trên `apps/web` và các workspace liên quan đạt 0 lỗi.
  - Chạy toàn bộ test suite mới (`notifications`, `safety-alerts`, `trip-companions` live-location/beacons/media, UI tests) + xác nhận `us35-location-source-audit.vitest.test.ts` vẫn xanh 100%.
  - `npm run build --workspace web` (hoặc `--webpack` nếu thiếu RAM cục bộ) thành công, không lộ secret/key phía client.
  - `git diff --check` sạch.
- [ ] Kiểm thử trình duyệt 2 tab thực tế (Tab A: Host, Tab B: Thành viên, dùng tọa độ Hà Giang giả lập hoặc chọn tay):
  1. Tạo cảnh báo đường đèo (có ảnh) → kiểm tra tìm cứu hộ → Tab A nhận chuông thông báo + banner trên `/trips/[id]` & `/in-trip` → tích *"Đã giải quyết"* đóng cảnh báo.
  2. Bật chia sẻ GPS 2 tab ở 2 điểm cách nhau `> 5 km` → hiện 2 avatar + banner tụt đoàn + chuông thông báo → kiểm DB xác nhận chỉ có đúng 1 dòng vị trí mới nhất/người (0 lịch sử).
  3. Ghim Điểm hẹn → tạo SOS → kiểm banner đỏ toàn trang, thẻ SOS trong chat, chuông `HIGH`, tìm sửa xe → bấm *"Đã an toàn"*.
  4. Gửi lưới ảnh & ghi âm voice trong Chat nhóm (trước và sau khi bấm Hoàn thành chuyến `COMPLETED`: xác nhận GPS/Điểm hẹn/SOS tự khóa & xóa vị trí, trong khi Chat ảnh + voice vẫn gửi/phát bình thường).
- [ ] Kiểm tra giao diện Light & Dark ở `1440×900` và `375×812` (`overflowX === 0`, tương phản AA, không vỡ nút).
- [ ] Xóa sạch tài khoản/chuyến đi/cảnh báo/media test tạm trên Dev DB + ghi đầy đủ bằng chứng kiểm thử và hướng dẫn deploy Production vào `docs/ai-progress.md`.
