# 03: Tháng đẹp và cờ đường đèo cho điểm đến

**What to build:** Điểm đến có thêm hai trường **tháng đẹp** (danh sách tháng 1–12, tùy chọn) và **là đường đèo/đoạn nguy hiểm** (mặc định không). Admin nhập được trong form điểm đến. Trang điểm đến công khai hiện "Đẹp nhất: tháng …" khi có dữ liệu. Trường văn bản `bestVisitTime` vẫn giữ.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Có migration Prisma thêm hai trường, không làm hỏng dữ liệu hiện có.
- [ ] Form Admin tạo và sửa điểm đến nhập được cả hai trường. Server từ chối tháng ngoài 1–12 hoặc tháng bị trùng.
- [ ] API và trang điểm đến công khai trả về và hiển thị tháng đẹp. Không có dữ liệu thì không hiện gì.
- [ ] Đồng bộ Dev → Prod (luồng sync điểm đến) mang theo hai trường mới.
- [ ] Test cho phần kiểm tra dữ liệu đầu vào và cho đường đọc công khai.
