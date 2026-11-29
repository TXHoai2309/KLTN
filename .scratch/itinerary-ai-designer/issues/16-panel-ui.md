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

**Status:** todo

- [ ] Dùng token `--tv-*`, Be Vietnam Pro và Lora; không thêm bảng màu hay font mới.
- [ ] Nút cao ít nhất 44px; tab dùng `role="tab"`; không dùng màu làm tín hiệu duy nhất; thanh ánh sáng có `aria-label`.
- [ ] Link Maps dựng từ `placeId` ở giao diện; AI không tạo URL.
- [ ] Bản điện thoại: tab và ngày cuộn ngang, thanh dưới cùng có "Hỏi trợ lý" và "Lưu chuyến", không tràn ngang ở 375px.
- [ ] Kiểm trên trình duyệt ở 1440px và 390px, sáng và tối; chụp ảnh làm bằng chứng.
- [ ] Test render cho khối liền và đứt, chỉ số ngày, trạng thái trống.
