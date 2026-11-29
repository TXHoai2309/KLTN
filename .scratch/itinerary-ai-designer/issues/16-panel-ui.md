# 16: Giao diện panel lịch trình mới

**What to build:** Panel lịch trình theo canvas thiết kế:
- Phần đầu: chip hồ sơ đoàn và dòng mong muốn đã đáp ứng.
- Mỗi ngày: chủ đề, câu "vì sao", ba chỉ số (giờ lái, chặng dài nhất, giờ tới chỗ ngủ so với giờ tối), thanh ánh sáng trong ngày.
- Timeline khối: khối đã kiểm tra viền liền, gợi ý mềm viền đứt kèm nhãn chữ.
- Nút "Mở Google Maps" cho mọi địa điểm có `placeId`.
- Hộp "Nếu mưa, sương dày hoặc bé mệt".
- Bản điện thoại.

Spec: bước 6. ADR-61 §2. Thiết kế: artboard 2, 3, 6, 7.

**Blocked by:** 05, 09, 11

**Status:** done (chưa kiểm trên trình duyệt)

- [x] Dùng token `--tv-*`, Be Vietnam Pro và Lora; không thêm bảng màu hay font mới.
- [x] Nút cao ít nhất 44px; tab dùng `role="tab"`; không dùng màu làm tín hiệu duy nhất; thanh ánh sáng có `aria-label`.
- [x] Link Maps dựng từ `placeId` ở giao diện; AI không tạo URL.
- [x] Bản điện thoại: tab và ngày cuộn ngang, thanh dưới cùng có "Hỏi trợ lý" và "Lưu chuyến", không tràn ngang ở 375px.
- [ ] Kiểm trên trình duyệt ở 1440px và 390px, sáng và tối; chụp ảnh làm bằng chứng.
- [x] Test render cho khối liền và đứt, chỉ số ngày, trạng thái trống.

## Ghi chú hoàn thành

- Không phải bug: panel chưa hiện hồ sơ đoàn, câu vì sao, chỉ số ngày, giờ tối hay khối gợi ý (báo cáo 19 §3.7).
- Canvas https://claude.ai/artifact/9DZwX4odKM3ziujhhfzpFm không đọc được (Artifact tool báo "artifact not found / chưa chia sẻ cho tài khoản này"); làm theo mô tả trong spec bước 6 và ticket.
- Đã đổi:
  - `tripsage-day-header.tsx` (mới): `TripsageProfileChips` (người lớn, từng bé, người cao tuổi, số phòng, trần ngân sách, nhịp; nút "Sửa tuổi bé" khi tuổi là giả định; dòng mong muốn ghi chữ "(đã có trong lịch)" / "(chưa có)"), `TripsageDayHeader` (chủ đề, câu vì sao, 3 chỉ số: giờ lái, chặng dài nhất, giờ tới nơi so với giờ tối; thanh ánh sáng `role="img"` có `aria-label`; hộp "Nếu mưa, sương dày hoặc bé mệt"; khối gợi ý viền đứt có nhãn chữ "Gợi ý · …" và nút "Mở Google Maps" dựng từ `placeId`).
  - `planner-daylight.ts`: bảng giờ mặt trời mọc theo mùa. `tripsage-advice.ts`: `desireCoverage`.
  - Panel: chip hồ sơ ở đầu, phần đầu ngày trên timeline, thanh dưới cùng trên điện thoại có "Hỏi trợ lý" cạnh "Lưu chuyến". CSS dùng token `--tv-*`, nút ≥ 44px, chỉ số xếp 1 cột và chip cuộn ngang dưới 640px.
- Chọn hẹp: khối gợi ý hiện ở phần đầu ngày của panel (và trong timeline chat/trang chuyến), chưa chèn vào giữa `DayTimeline` của panel vì component đó dựng từ điểm và chặng đã kiểm. Link Maps của điểm trong danh mục vẫn dùng `googleMapsUrl` đã có.
- Chưa làm được: kiểm trên trình duyệt 1440px/390px, sáng/tối, chụp ảnh. Công cụ trình duyệt (Claude Browser, Claude in Chrome) không còn kết nối trong phiên này. Ghi lại ở ticket 20.
- Test `tripsage-panel-ui.vitest.test.ts` (4): chip hồ sơ và dòng mong muốn bằng chữ; ngày 1 có chủ đề, 3 chỉ số, thanh ánh sáng có nhãn, phương án B, khối gợi ý, tab `role="tab"`, nút "Hỏi trợ lý"; ngày không có thiết kế vẫn có chỉ số (trạng thái trống); link Maps dựng từ `placeId`.
- Kiểm tra: `vitest run src/modules/tripsage-chat src/components/tripsage-chat src/modules/trip-planner`: 900 đạt, 1 lỗi có sẵn (CSS cost card). `tsc --noEmit -p .`: sạch. `git diff --check`: sạch.
