# 08: "Dùng làm chuyến của tôi"

**What to build:** Trên trang chi tiết lịch tham khảo, người dùng đã đăng nhập bấm **Dùng làm chuyến của tôi**, chọn ngày đi, phương tiện và giờ bắt đầu. Hệ thống dựng bản đề xuất chuyến từ lịch tham khảo **mà không gọi AI**, chạy kiểm tra ràng buộc, rồi hiện bản xem trước có giờ cụ thể cùng lỗi và lưu ý. Người dùng xác nhận thì lưu thành chuyến riêng qua luồng lưu chuyến hiện có, kèm nguồn gốc lịch tham khảo. Sau đó họ có thể chỉnh tiếp bằng Trợ lý. Guest bấm nút thì được dẫn đi đăng nhập rồi quay lại đúng trang.

**Blocked by:** 06, 07

**Status:** ready-for-agent

- [ ] Bản đề xuất giữ đúng thứ tự điểm, nơi ngủ và khung giờ từng ngày của lịch tham khảo. Giờ được tính theo ngày đi và giờ bắt đầu người dùng chọn.
- [ ] Còn lỗi kiểm tra thì không lưu được. Màn hình nói rõ lỗi nằm ở ngày nào, điểm nào.
- [ ] Chuyến được lưu thuộc đúng người dùng (kiểm ở server). Chuyến lưu cả nguồn gốc lịch tham khảo và kết quả kiểm tra lúc tạo.
- [ ] Lịch tham khảo bị ẩn trong lúc người dùng đang xem trước thì việc lưu bị từ chối.
- [ ] Lưu dùng khóa idempotency. Thử lại khi `UNKNOWN` không tạo ra hai chuyến.
- [ ] Integration test với Postgres thật (lưu đạt, bị chặn vì lỗi, Guest, lịch ẩn, thử lại) và kiểm tra trên trình duyệt.
