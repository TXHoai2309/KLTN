# 07. Danh Mục Đầy Đủ Các Chức Năng Trong Mã Nguồn

Tổng cộng hệ thống hiện có **32 chức năng nghiệp vụ thực tế** trong mã nguồn (chia thành 7 nhóm), phân biệt rõ mức độ hoàn thiện dựa trên bằng chứng code.

| Mã | Nhóm / Tên chức năng | Vai trò | Trạng thái hoàn thiện | Đường dẫn cốt lõi |
|---|---|---|---|---|
| **F01** | Đăng ký & Đăng nhập (Email/Password) | Guest | Đã triển khai đầy đủ (không có OAuth/Email verify/Reset password) | `packages/auth/src/index.ts`, `app/login/*`, `api/auth/[...all]` |
| **F02** | Đăng xuất xác minh nghiêm ngặt (Strict Logout) | Traveler, Admin | Đã triển khai đầy đủ (thiếu Origin CSRF check) | `modules/auth/strict-logout.ts`, `api/session/logout` |
| **F03** | Xem & cập nhật hồ sơ cá nhân (Tên hiển thị) | Traveler, Admin | Đã triển khai đầy đủ (chỉ đổi tên, chưa đổi email/mật khẩu) | `modules/account/*`, `app/account/*`, `api/account` |
| **F04** | Trang chủ & Khám phá điểm đến (Tìm kiếm, lọc, danh sách/bản đồ) | Public | Đã triển khai đầy đủ (`HomeTerrainMap` 3D có code nhưng không gắn vào `/`) | `app/page.tsx`, `app/explore/*`, `modules/destination/public-*`, `modules/map/*` |
| **F05** | Xem chi tiết điểm đến (Editorial V1/V2/V4, thời tiết, bản đồ, nguồn) | Public | Đã triển khai đầy đủ | `app/destinations/[id]/*`, `modules/destination-editorial/*`, `modules/trip-weather/*` |
| **F06** | Khám phá & chi tiết nội dung Văn hóa công khai | Public | **Đã có code đầy đủ nhưng đang tắt bằng feature flag (`mvpFeatures.culture = false`)** | `app/culture/*`, `modules/culture/*`, `api/culture/*` |
| **F07** | Yêu thích Điểm đến / Văn hóa / Chuyến đi & Quản lý danh sách | Traveler, Admin | Đã triển khai đầy đủ (trùng lặp 2 module `favorite` và `favorites`) | `modules/favorite/*`, `modules/favorites/*`, `app/favorites/*`, `api/favorites/*` |
| **F08** | Hỏi đáp AI tri thức Hà Giang (RAG Q&A — `SOURCE_ONLY`/`EXPANDED`, Guest & User) | Public, Traveler, Admin | Đã triển khai đầy đủ (phụ thuộc cổng env/CMS `QA_*`) | `modules/ai/*`, `components/assistant/*`, `api/ai/ask`, `api/ai/conversations/*` |
| **F09** | Hỏi đáp thời tiết & giờ mặt trời qua Trợ lý AI | Public, Traveler, Admin | Đã triển khai đầy đủ | `modules/ai/qa-weather-answer.ts`, `modules/trip-weather/*` |
| **F10** | Trợ lý nổi toàn cục theo ngữ cảnh điểm đến (Floating Panel) | Public, Traveler, Admin | Đã triển khai đầy đủ | `components/assistant/global-assistant-provider.tsx`, `destination-assistant-panel.tsx` |
| **F11** | Trợ lý Hội thoại Đa bước TripSage Chat (13 base + 4 flagged tools, streaming) | Traveler, Admin | Đã triển khai đầy đủ (phụ thuộc `TRIPSAGE_CHAT_ENABLED`; SerpApi/Petrolimex chưa xác minh live) | `modules/tripsage-chat/*`, `components/tripsage-chat/*`, `api/ai/chat`, `api/ai/assistant-conversations/*` |
| **F12** | Bộ nhớ dài hạn của Traveler (`TravelerMemory` pgvector) | Traveler, Admin | Đã triển khai đầy đủ (bật bằng cờ `TRIPSAGE_FEATURE_MEMORY`) | `modules/tripsage-memory/*`, `api/ai/memories/*` |
| **F13** | Lập kế hoạch hội thoại Assistant Agent V2 (4 skills, 11 actions, SSE) | Traveler, Admin | Đã triển khai đầy đủ (dùng làm fallback khi `chatEnabled=false` hoặc luồng V2) | `modules/assistant-agent-v2/*`, `modules/assistant-planning/*`, `api/ai/planning` |
| **F14** | Nhập nhu cầu chuyến đi (Form có cấu trúc + Trích xuất AI US-25 + Làm rõ US-27) | Traveler, Admin | Đã triển khai đầy đủ | `app/trips/new/*`, `modules/trip-requirement/*`, `modules/preference-extraction/*` |
| **F15** | Tìm & xác thực điểm xuất phát (VN GeoJSON, Google Places/Nominatim) | Traveler, Admin | Đã triển khai đầy đủ | `modules/trip-origin/origin-search-*`, `vietnam-coverage.ts`, `api/trip-origins/*` |
| **F16** | Sinh đề xuất hành trình cá nhân hóa + Tối ưu tuyến 2-opt + Thời tiết mềm | Traveler, Admin | Đã triển khai đầy đủ | `modules/trip-planner/*`, `modules/trip-origin/journey-planner.ts`, `api/trip-proposals` |
| **F17** | Bộ kiểm tra ràng buộc tất định (Constraint Validator 4 nhóm) | Traveler, Admin | Đã triển khai đầy đủ | `modules/trip-validation/*`, `modules/trip-planner/planner-validator.ts`, `api/trips/validate` |
| **F18** | Dự báo thời tiết chuyến đi (Theo điểm, dọc tuyến đường & giờ mặt trời) | Traveler, Admin | Đã triển khai đầy đủ | `modules/trip-weather/*`, `api/trip-weather` |
| **F19** | Xác nhận & Lưu chuyến đi (Idempotent, External Places, Lodging, Pins, Nearby) | Traveler, Admin | Đã triển khai đầy đủ | `modules/trip-save/*`, `api/trips` (POST) |
| **F20** | Quản lý Chuyến đi của tôi (Xem, Xóa, Đánh dấu hoàn thành, Ghim, Xuất `.ics`) | Traveler, Admin | Đã triển khai đầy đủ | `app/trips/*`, `modules/trip-read/*`, `api/trips/[id]/*` |
| **F21** | Chỉnh sửa hành trình thủ công & Sửa hành trình đi/về trước khởi hành | Traveler, Admin | Đã triển khai đầy đủ | `app/trips/[id]/edit/*`, `modules/trip-edit/*`, `modules/trip-origin/journey-edit-*` |
| **F22** | Trợ lý AI chỉnh sửa chuyến đi đã lưu (Agent 6 tools streaming, Undo, Lưu chat) | Traveler, Admin | Đã triển khai đầy đủ | `modules/trip-edit/trip-assistant-agent.ts`, `ai-edit-service.ts`, `api/trips/[id]/edits/ai*` |
| **F23** | Trợ lý trong chuyến đi (GPS/thủ công, khóa lượt đã qua, tái lập kế hoạch AI, điểm kết thúc bắt buộc) | Traveler, Admin | Đã triển khai đầy đủ (hợp nhất UI vào `EditTripClient`; route `/in-trip/replan` thiếu `maxDuration`) | `app/trips/[id]/in-trip/*`, `modules/in-trip/*`, `api/trips/[id]/in-trip/*` |
| **F24** | Công khai bài tìm Bạn đồng hành & Khám phá/Lọc chuyến mở | Public, Traveler | Đã triển khai đầy đủ | `app/trips/[id]/publication/*`, `modules/trip-companions/companion-service.ts`, `companion-discovery-service.ts` |
| **F25** | Tham gia / Rời nhóm / Xem lịch trình nhóm / Chat nhóm (Delta polling, Unread, Reconcile) | Traveler (Host/Member) | Đã triển khai đầy đủ | `app/trip-companions/[id]/*`, `modules/trip-companions/companion-{group,chat,delta,unread}-service.ts` |
| **F26** | Quản lý nhóm đồng hành (Sửa sức chứa, đóng/mở tuyển, chặn thành viên, hủy nhóm, thông báo đổi lịch) | Traveler (Host) | Đã triển khai đầy đủ | `modules/trip-companions/companion-{management,members,cancel,itinerary-notice}*` |
| **F27** | Admin Quản lý Điểm đến (CRUD V3, Cloudinary 2 pha, Maps URL resolver, AddressKit, Xóa mềm/Khôi phục) | Admin | Đã triển khai đầy đủ | `app/admin/destinations/*`, `modules/destination/*`, `api/admin/destinations/*` |
| **F28** | Admin Biên tập Tạp chí Điểm đến & AI Đề xuất bố cục (Editorial V1/V2/V4) | Admin | Đã triển khai đầy đủ | `app/admin/destinations/[id]/editorial/*`, `modules/destination-editorial/*` |
| **F29** | Admin Quản lý Văn hóa & Taxonomy (Tiptap Rich Text, Area/Community) | Admin | Đã triển khai đầy đủ | `app/admin/culture/*`, `modules/culture/*`, `modules/content-profile/*` |
| **F30** | Admin Quản lý Kho tài liệu RAG & Đánh chỉ mục bất đồng bộ | Admin | Đã triển khai đầy đủ | `app/admin/rag/*`, `modules/rag-{document,processing,index}/*`, `api/admin/rag-documents/*` |
| **F31** | Admin Quản lý Người dùng, Phân quyền & Nhật ký Kiểm toán (RBAC-V2) | Admin | Đã triển khai đầy đủ (`lastLoginAt` luôn `null`) | `app/admin/users/*`, `modules/admin-users/*`, `api/admin/users/*` |
| **F32** | Admin Cấu hình Runtime mã hóa AES-256-GCM & Xem AI Tool Trace | Admin | Đã triển khai đầy đủ | `app/admin/settings/*`, `app/admin/assistant-traces/*`, `modules/runtime-config/*` |

**Chức năng nội bộ / hệ thống:**
- `GET /api/health` (`modules/system/system.service.ts`): Kiểm tra sức khỏe ứng dụng.
- `GET /api/internal/qa-cleanup` (`modules/ai/qa-cleanup.ts`): Cron dọn dẹp dữ liệu Q&A & `AssistantConversation` hết hạn.
- `packages/auth/src/bootstrap-admin.ts`: Script CLI khởi tạo tài khoản Admin đầu tiên.
