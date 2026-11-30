# 06: Admin quản lý lịch tham khảo và cổng Xuất bản

**What to build:** Admin tạo, sửa, ẩn/hiện và xóa mềm **lịch tham khảo** trong trang quản trị. Mỗi lịch có tiêu đề, tóm tắt, số ngày, phương tiện phù hợp, tối đa 2 nhãn chủ đề, nhịp độ, tháng nên đi, ghi chú nguồn và ngày cập nhật. Mỗi ngày có các điểm ghé theo thứ tự (bắt buộc là điểm đến trong hệ thống, có thể ghi thời lượng riêng), thị trấn ngủ đêm, ghi chú, và khung giờ riêng (tùy chọn, theo ticket 02). Lịch mới mặc định ẩn. Khi bấm **Xuất bản**, Admin chọn ngày mẫu và phương tiện. Hệ thống dựng chuyến thử rồi chạy Validator. Còn lỗi thì từ chối và liệt kê lỗi. Chỉ có lưu ý thì vẫn xuất bản, kết quả được lưu lại.

**Blocked by:** 02

**Status:** ready-for-agent

- [ ] Migration Prisma cho lịch tham khảo, ngày và điểm ghé. Route handler mỏng, quy tắc nằm trong một module service riêng.
- [ ] Chỉ Admin gọi được các thao tác quản trị. Người dùng thường và Guest nhận 401/403.
- [ ] Từ chối lưu khi: điểm ghé không tồn tại hoặc đã xóa, quá 2 nhãn, thị trấn ngủ đêm không thuộc danh sách thị trấn, số ngày không khớp, khung giờ ngoài 05:00–21:00.
- [ ] Không xuất bản được khi Validator còn lỗi hoặc thiếu dữ liệu bắt buộc, hoặc khi có điểm ghé đang ẩn. Có lưu ý thì vẫn xuất bản được.
- [ ] Các thao tác ghi dùng hợp đồng `SUCCESS`/`FAILED`/`UNKNOWN` và khóa idempotency.
- [ ] Integration test với Postgres thật cho tạo, sửa, xuất bản đạt, xuất bản bị từ chối và phân quyền.
