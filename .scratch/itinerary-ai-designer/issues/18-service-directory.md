# 18: Danh bạ dịch vụ do admin duyệt

**What to build:** Admin quản lý danh bạ dịch vụ: nhà xe, thuê ô tô tự lái, thuê xe có tài xế, thuê xe máy, thuyền, limousine. Mỗi dịch vụ có khu vực, link, giờ chạy, loại xe, giá tham khảo, điểm đón, ngày cập nhật và trạng thái hiển thị. Đây là nguồn chính cho gợi ý dịch vụ.

Spec: bước 7. ADR-61 §3.

**Blocked by:** 01

**Status:** done (chờ người dùng nhập danh bạ)

- [x] Prisma migration bảng danh bạ; link phải là `https` công khai, kiểm ở server.
- [x] Route Handler mỏng cho admin (tạo, sửa, ẩn), kiểm quyền Admin ở server, theo hợp đồng `SUCCESS` / `FAILED` / `UNKNOWN` và idempotency.
- [x] Trang admin dùng lại layout và thành phần form điểm đến hiện có.
- [x] Hàm đọc công khai chỉ trả dịch vụ đang hiển thị, lọc theo loại và khu vực.
- [ ] Người dùng nhập khoảng 10–15 dịch vụ ban đầu.
- [x] Kiểm trạng thái migration; test quyền (Traveler không sửa được) và kiểm link.

## Ghi chú hoàn thành

- Không phải bug: chưa có nơi lưu dịch vụ do admin kiểm tra (ADR-61 §3).
- Đã đổi:
  - Prisma: `service-directory.prisma`, migration `*_service_directory` (enum `ServiceKind` 6 loại, `ServiceVisibility`; bảng `service_directory_entry`: tên, khu vực, link, SĐT, giờ chạy, loại xe, giá tham khảo, điểm đón + tọa độ cho ticket 19, `verifiedOn` là ngày cập nhật, mặc định `HIDDEN`).
  - `modules/service-directory/`: contract (link `publicHttpsUrl`: chỉ HTTPS công khai, không thông tin đăng nhập, không IP/localhost; kiểm lại ở server), service (`createServiceEntry`, `updateServiceEntry` theo `executeIdempotentWrite` và `requireActor(..., "admin")` cả trong transaction; ẩn = `visibility: HIDDEN`, không xóa cứng; `listVisibleServices` chỉ trả mục đang hiển thị, lọc theo loại và khu vực), server deps.
  - Route Handler mỏng: `GET/POST /api/admin/service-directory`, `PATCH /api/admin/service-directory/[id]`.
  - Trang `/admin/service-directory` dùng lại kiểm quyền, `SectionHeading`, CSS của trang điểm đến; giữ cùng Idempotency-Key khi kết quả `UNKNOWN`; trạng thái hiển thị có chữ và biểu tượng. Thêm mục "Danh bạ dịch vụ" trong menu admin.
- Test `service-directory.vitest.test.ts` (4): link HTTP, localhost, có user:pass, IP, `javascript:` bị từ chối; Admin tạo rồi ẩn (`SUCCESS`); Traveler bị 403 và không ghi gì; server từ chối link xấu; đọc công khai chỉ trả mục hiển thị đúng loại.
- Kiểm tra: `prisma migrate dev` trên DEV, `prisma migrate status`: 58 migration, up to date. `vitest run src/server src/app/api`: 38 đạt. `npm run test:authorization`: 21 đạt. `tsc --noEmit -p .`: sạch. `git diff --check`: sạch.
- Chờ người dùng: nhập khoảng 10–15 dịch vụ ban đầu tại `/admin/service-directory` (DEV và PROD sau khi `prisma migrate deploy`). Chưa có dữ liệu thì ticket 19 dùng Google Places làm nguồn dự phòng.
