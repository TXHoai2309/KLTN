# 11. Phân Tích Xác Thực & Phân Quyền (Authentication & Authorization)

## 1. Kiến Trúc Xác Thực (Better Auth)

- **File cốt lõi:** `packages/auth/src/index.ts`, `apps/web/src/services.ts`, `apps/web/src/app/api/auth/[...all]/route.ts`, `apps/web/src/modules/auth/strict-logout.ts`, `apps/web/src/lib/auth-client.ts`.
- **Luồng đã triển khai trong code:**
  - **Đăng ký (`emailAndPassword`):** Yêu cầu `name.length >= 2`, mặc định `role = "TRAVELER"` với `input: false` (không thể truyền `role: "ADMIN"` từ client để leo thang đặc quyền).
  - **Đăng nhập:** Kiểm tra mật khẩu qua Better Auth; trước khi tạo `Session`, `databaseHooks.session.create.before` truy vấn `User` và từ chối ngay (`403 ACCOUNT_LOCKED`) nếu `status !== "ACTIVE"`. Ở tầng DB, trigger `session_requires_active_user` khóa `user FOR SHARE` để đóng race condition khi Admin khóa tài khoản đúng lúc user đăng nhập.
  - **Quản lý phiên:** `session.cookieCache.enabled = false` — mọi lần kiểm tra phiên đều đi thẳng vào PostgreSQL, đảm bảo thu hồi phiên hoặc khóa tài khoản có hiệu lực tức thì.
  - **Đăng xuất (`POST /api/session/logout`):** Dùng `strictLogout` kiểm tra lại DB sau khi gọi `auth.signOut`, tự xóa `Session` nếu provider lỗi, và chỉ trả `SUCCESS` khi DB xác nhận hết phiên và response có header xóa cookie `Set-Cookie`.
  - **Khởi tạo Admin đầu tiên:** CLI `npm run auth:bootstrap-admin` (`packages/auth/src/bootstrap-admin.ts`), từ chối nâng cấp tài khoản Traveler có sẵn (`ExistingTravelerAccountError`).
- **Luồng KHÔNG có trong mã nguồn:** Đăng nhập OAuth/Mạng xã hội, Xác thực email (`emailVerification`), Quên/Đặt lại mật khẩu (`sendResetPassword`), Xác thực 2 lớp (MFA/2FA), Đổi mật khẩu/email trong `/account`.

## 2. Mô Hình Phân Quyền RBAC-V2 & Kiểm Soát Ownership

- **File cốt lõi:** `apps/web/src/lib/authorization-capabilities.ts`, `apps/web/src/server/authorization/{policy,guard,server}.ts`, `apps/web/src/server/auth/require-traveler.ts`.
- **Kế thừa vai trò (`RBAC-V2`):**
  - `TRAVELER`: `["public", "account:self", "traveler"]`
  - `ADMIN`: `["public", "account:self", "traveler", "admin"]` — **Admin kế thừa toàn bộ quyền sử dụng của Traveler** (có thể tạo chuyến đi, yêu thích, tham gia bạn đồng hành), nhưng **không tự động xem/sửa được tài nguyên riêng tư của người khác** (`Trip`, `Favorite`, `AssistantConversation`, `TravelerMemory`).
- **Bảo vệ Ownership (Chống IDOR & Lộ tồn tại bản ghi):**
  - `requireOwnership(actor, persistedOwnerId)` và `readOwnedTravelerResource` luôn lọc trực tiếp theo `where: { id, userId: actor.userId }` và trả chung `404 NOT_FOUND` cho cả bản ghi không tồn tại lẫn bản ghi thuộc người khác.
  - Với nhóm Bạn đồng hành (`companion-group-service.ts`): `requireGroup` kiểm tra quan hệ `HOST` (`trip.userId === actor.userId`) hoặc thành viên `ACTIVE` trong `TripCompanionMembership`; các thao tác quản trị nhóm (`management`, `ban`, `cancel`) chỉ cho phép `HOST`.
- **Kiểm tra lại trong Transaction:** Mọi thao tác ghi quan trọng (Admin Users, Runtime Config, Trip Save/Edit/Delete, Companions) đều chạy lại `requireActor` / `requireTraveler` bên trong `prisma.$transaction` sau khi lấy khóa `SELECT "id" FROM "user" WHERE "id" = ... FOR SHARE` để chống TOCTOU.

## 3. So Sánh 4 Tầng Bảo Vệ Trong Hệ Thống

| Tầng bảo vệ | Tình trạng triển khai thực tế trong code | Đánh giá |
|---|---|---|
| **1. Ẩn nút / menu trên Frontend** | `Header`, `UserMenu`, `ProtectedLink`, `AuthRequiredProvider` (`authClient.useSession()`) ẩn mục Admin khỏi Traveler và bật `AuthRequiredDialog` cho Khách khi bấm tác vụ cần đăng nhập. | Chỉ phục vụ UX; không phải ranh giới bảo mật. |
| **2. Chặn route Frontend / Middleware** | **Không có `middleware.ts` / `proxy.ts`.** Thay vào đó, **tất cả 24 page cần bảo vệ** (10 trang Traveler + 14 trang Admin) đều là **Server Components** gọi `requireActor` / `culturePageAccess` / `destinationPageAccess` / `userManagementPageAccess` ở phía server trước khi render (`401 → redirect /login`, `403 → <AccessDenied />`). | Bảo vệ tốt ở tầng SSR; an toàn hơn chặn client-side thuần túy. |
| **3. Xác thực & phân quyền Backend API** | **100% API bảo vệ** đều kiểm tra `requireActor` / `requireTraveler` (truy vấn DB trực tiếp, không tin cookie cache) hoặc kiểm tra `CRON_SECRET` (`/api/internal/qa-cleanup`) / Guest cookie HMAC (`/api/ai/ask`). | Rất chặt chẽ. *(Chỉ có điểm nhỏ cần đồng bộ: 3 mutation endpoints thiếu hoặc kiểm tra lỏng header `Origin` CSRF — xem file 14.)* |
| **4. Phân quyền tầng Database (RLS)** | **Không có PostgreSQL Row Level Security (RLS).** Toàn bộ ứng dụng kết nối qua 1 chuỗi `DATABASE_URL` duy nhất. Tuy nhiên có 4 DB triggers bảo vệ bất biến cốt lõi (chặn phiên user bị khóa, chặn xóa trip có lịch sử nhóm, khóa bất biến hủy nhóm, xóa planning workspace khi tombstone). | Chấp nhận được cho kiến trúc Modular Monolith với Prisma; cần lưu ý khi mở rộng đa dịch vụ. |
