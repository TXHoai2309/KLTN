# 18: Danh bạ dịch vụ do admin duyệt

**What to build:** Admin quản lý danh bạ dịch vụ: nhà xe, thuê ô tô tự lái, thuê xe có tài xế, thuê xe máy, thuyền, limousine. Mỗi dịch vụ có khu vực, link, giờ chạy, loại xe, giá tham khảo, điểm đón, ngày cập nhật và trạng thái hiển thị. Đây là nguồn chính cho gợi ý dịch vụ.

Spec: bước 7. ADR-61 §3.

**Blocked by:** 01

**Status:** todo

- [ ] Prisma migration bảng danh bạ; link phải là `https` công khai, kiểm ở server.
- [ ] Route Handler mỏng cho admin (tạo, sửa, ẩn), kiểm quyền Admin ở server, theo hợp đồng `SUCCESS` / `FAILED` / `UNKNOWN` và idempotency.
- [ ] Trang admin dùng lại layout và thành phần form điểm đến hiện có.
- [ ] Hàm đọc công khai chỉ trả dịch vụ đang hiển thị, lọc theo loại và khu vực.
- [ ] Người dùng nhập khoảng 10–15 dịch vụ ban đầu.
- [ ] Kiểm trạng thái migration; test quyền (Traveler không sửa được) và kiểm link.
