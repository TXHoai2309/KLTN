# 01. Tổng Quan Dự Án KLTN

## 1. Đề Tài Thực Chất Xây Dựng Hệ Thống Gì?

Dựa trên toàn bộ mã nguồn thực tế trên nhánh `master` (`bcfe3b76`), dự án **KLTN** là một **nền tảng web full-stack hỗ trợ du lịch thông minh chuyên biệt cho khu vực Hà Giang**, kết hợp 5 trụ cột nghiệp vụ chính:

1. **Khám phá điểm đến & nội dung biên tập (Destination Discovery & Editorial Magazine):**
   - Duyệt, tìm kiếm, lọc điểm đến Hà Giang theo khu vực, danh mục, chế độ danh sách hoặc bản đồ tương tác (MapLibre GL / Google Maps).
   - Trang chi tiết điểm đến hiển thị bố cục tạp chí số (Destination Editorial V1/V2/V4 generative DSL), dự báo thời tiết & giờ mặt trời mọc/lặn (Open-Meteo + SunCalc), bản đồ vị trí, danh sách yêu thích và trợ lý AI theo ngữ cảnh điểm đến.
   - *(Lưu ý: tính năng Văn hóa công khai `/culture` đã có đầy đủ backend + frontend nhưng hiện đang bị tắt bởi feature flag `mvpFeatures.culture = false`.)*

2. **Trợ lý AI Hỏi đáp Tri thức Địa phương (RAG Q&A) & Hội thoại Lập kế hoạch (Assistant V2 / TripSage Chat):**
   - **Public/Authenticated RAG Q&A (`/api/ai/ask`):** Truy xuất hỗn hợp (`pgvector` cosine similarity + PostgreSQL Full-Text Search) trên kho tài liệu PDF/DOCX/TXT do Admin phê duyệt và đánh chỉ mục; hỗ trợ 2 chế độ `SOURCE_ONLY` (chỉ trả lời theo nguồn có trích dẫn gốc) và `EXPANDED`, kèm kiểm tra quyền sống (live eligibility recheck) và lọc rò rỉ dữ liệu.
   - **TripSage Unified Streaming Chat (`/api/ai/chat`):** Trợ lý hội thoại dùng Vercel AI SDK (`streamText` trên OpenAI Responses API) với 13 công cụ nền + 4 công cụ theo cờ tính năng (ghi nhận nhu cầu, tìm/xác nhận nơi xuất phát, đề xuất lịch trình, tìm địa điểm Google Places, tra cứu RAG, ước tính chi phí xăng/di chuyển, tìm chặng tiếp cận, tìm web Firecrawl, ngân sách, chuyến bay/khách sạn SerpApi, và bộ nhớ dài hạn `TravelerMemory` bằng `pgvector`).
   - **Assistant Agent V2 (`/api/ai/planning`):** Runtime 4 skill đóng băng (`travel-planning`, `itinerary-replanning`, `ha-giang-qa`, `in-trip-assistance`) dùng session capsule mã hóa AES-256-GCM.

3. **Lập Kế Hoạch Hành Trình Cá Nhân Hóa & Bộ Kiểm Tra Ràng Buộc Tất Định (Trip Planner + Deterministic Constraint Validator):**
   - Hỗ trợ nhập nhu cầu bằng biểu mẫu cấu trúc (`/trips/new`) hoặc trích xuất từ ngôn ngữ tự nhiên bằng AI (`preference-extraction`).
   - Tách biệt hoàn toàn giữa **đề xuất/ngôn ngữ của AI** và **quyết định xác thực tất định của Constraint Validator** (`trip-validation` + `trip-planner/planner-validator.ts`): kiểm tra 4 nhóm ràng buộc cứng (Giờ mở cửa, Thời lượng tối thiểu, Thời gian di chuyển thực tế qua Stadia/Google Routes, Xung đột lịch), tính hành trình khứ hồi từ nơi xuất phát (`trip-origin`), chính sách nghỉ dọc đường (`roadside-rest-v1` / `compact`), tối ưu mềm theo thời tiết & hoàng hôn (`planner-weather-preference.ts`).
   - **Nguyên tắc bất biến cốt lõi:** Thiếu dữ liệu bắt buộc không bao giờ được coi là đạt (`INSUFFICIENT_DATA` != `PASS`). Chỉ lưu được chuyến đi sau khi xác nhận rõ ràng (hoặc xác nhận minh bạch danh sách `UNCHECKED` đối với địa điểm ngoài danh mục Google Maps).

4. **Quản Lý Chuyến Đi Đã Lưu, Chỉnh Sửa Thủ Công/AI & Trợ Lý Trong Chuyến Đi (Saved Trips, Edit & In-Trip):**
   - Lưu chuyến đi bằng hợp đồng idempotency `SUCCESS / FAILED / UNKNOWN`, xuất file lịch `.ics`, ghim mục chi phí/lưu trú/chuyến bay (`TripPinnedItem`), chọn nơi nghỉ theo đêm (`TripChosenLodging`), lưu gợi ý lân cận (`TripNearbySuggestion`).
   - Không gian chỉnh sửa thống nhất (`/trips/[id]/edit` và `/trips/[id]/in-trip`) tích hợp sửa thủ công, sửa bằng AI Agent 6 tool (`trip-assistant-agent.ts` streaming), bảo vệ các lượt tham quan đã qua giờ, và tái lập kế hoạch trong chuyến đi với vị trí GPS/thủ công + điểm kết thúc bắt buộc.

5. **Tìm Bạn Đồng Hành & Trò Chuyện Nhóm (Trip Companions):**
   - Chủ chuyến công khai bài mời tìm bạn đồng hành cho chuyến đi sắp tới; người dùng khác khám phá, tham gia tức thì theo giới hạn chỗ, rời nhóm, xem lịch trình sống của nhóm, nhắn tin theo thời gian thực bằng cursor delta polling + đối soát `UNKNOWN`, đếm tin chưa đọc, nhận thông báo hệ thống khi chủ chuyến sửa lịch trình, quản lý tuyển/chặn thành viên, và hủy nhóm (bảo toàn lịch sử, chặn xóa trip đã có lịch sử nhóm bằng DB trigger).

6. **Hệ Thống Quản Trị (Admin CMS):**
   - Quản lý điểm đến (form V3, giải mã link Google Maps chống SSRF, upload ảnh 2 pha lên Cloudinary, xóa mềm/khôi phục, trình soạn thảo Editorial + AI đề xuất bố cục), quản lý nội dung văn hóa (Tiptap rich text), quản lý kho tài liệu RAG (upload private Vercel Blob, duyệt, đánh chỉ mục bất đồng bộ có lease), quản lý người dùng & audit log (RBAC-V2, khóa/mở khóa, thu hồi phiên), cấu hình runtime mã hóa AES-256-GCM (`/admin/settings`), và xem trace công cụ AI (`/admin/assistant-traces`).

---

## 2. Công Nghệ Cốt Lõi (Thực Tế Từ `package.json`)

| Tầng | Công nghệ & Phiên bản |
|---|---|
| **Monorepo & Build** | npm workspaces (`npm@11.16.0`), Turborepo `^2.10.12`, TypeScript `^6.0.3`, Varlock `1.18.0` (`@varlock/nextjs-integration@1.2.2`) |
| **Frontend / Full-stack** | Next.js `^16.4.6` (App Router, `reactCompiler: true`, `typedRoutes: true`), React `^19.2.8` |
| **UI & Styling** | Tailwind CSS `^4.3.3`, shadcn v4 trên `@base-ui/react` (`^1.8.0`), `lucide-react`, `sonner`, `next-themes`, `@tanstack/react-form`, Tiptap v3 (`^3.31.4`) |
| **Bản đồ & 3D** | `maplibre-gl@^6.12.0`, Google Maps JS SDK, `three@^0.186.1` (3D terrain - hiện chưa gắn trên trang chủ) |
| **Database & ORM** | Neon PostgreSQL (`@neondatabase/serverless@^1.1.0`) + `postgis` + `pgvector`, Prisma `^7.10.0` (`@prisma/adapter-neon`, multi-file schema) |
| **Authentication** | Better Auth `1.7.5` (`prismaAdapter`, `nextCookies`, email/password) |
| **AI & Document Processing** | OpenAI API (`gpt-6-luna`, `gpt-6.1-terra`, `gpt-6-sol`, `gpt-6.1-sol`, `text-embedding-3-small`), Vercel AI SDK (`ai@7.0.28`, `@ai-sdk/openai@4.0.14`, `@ai-sdk/react@4.0.30`), `js-tiktoken`, `pdfjs-dist@4.10.38`, `fflate`, `fast-xml-parser` |
| **Media & Storage** | Cloudinary `^2.11.0` + `sharp@^0.35.5` (ảnh điểm đến), `@vercel/blob@2.8.1` (file RAG private) |
| **Weather & Astronomy** | Open-Meteo REST API, `suncalc@1.9.0` |
| **Validation & Testing** | Zod `^4.5.4`, Vitest `^5.0.3` + `tsx --test` |
| **Deployment** | Vercel (`sin1` Singapore, `vercel.json` Services config) |
