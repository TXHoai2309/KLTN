# 03. Kiến Trúc Tổng Thể Hệ Thống

## 1. Mô Hình Kiến Trúc

KLTN được xây dựng theo kiến trúc **Modular Monolith Full-Stack trên Next.js App Router (Monorepo Turborepo)**, tách biệt rạch ròi theo chiều dọc thành **31 domain modules** trong `apps/web/src/modules/` và theo chiều ngang thành 5 tầng trách nhiệm:

```mermaid
flowchart TB
    subgraph Client["Trình duyệt (React 19 + Next.js App Router)"]
        UI["Pages / Components / @KLTN/ui"]
        MapUI["MapLibre GL / Google Maps JS SDK"]
        ChatUI["useChat (@ai-sdk/react) & SSE Readers"]
    end

    subgraph NextServer["Next.js 16 Server (Vercel sin1 - Singapore)"]
        SSR["Server Components (SSR + Auth Guards)"]
        API["105 API Route Handlers (Thin Layer)"]
        Infra["Server Infra (RBAC-V2, Idempotency, Bounded JSON, Error Handler)"]
        Modules["31 Domain Modules"]
        AuthPkg["@KLTN/auth (Better Auth)"]
    end

    subgraph Data["Cơ sở dữ liệu & Lưu trữ"]
        PG["Neon PostgreSQL + PostGIS + pgvector (54 bảng, 4 triggers)"]
        Blob["Vercel Blob (Private RAG Files)"]
        Cloud["Cloudinary (Destination Images)"]
    end

    subgraph External["Dịch vụ bên ngoài (Server-only)"]
        OpenAI["OpenAI API (Chat, Responses, Embeddings)"]
        Routing["Stadia Maps / Google Routes & Places"]
        Weather["Open-Meteo + SunCalc (local)"]
        Search["SerpApi / Firecrawl / Nominatim / AddressKit / Petrolimex"]
    end

    UI --> SSR
    UI --> API
    ChatUI --> API
    MapUI -.->|"Tile / JS SDK"| Routing
    SSR --> Modules
    API --> Infra --> Modules
    Modules --> AuthPkg
    Modules --> PG
    Modules --> Blob
    Modules --> Cloud
    Modules --> OpenAI
    Modules --> Routing
    Modules --> Weather
    Modules --> Search
```

## 2. Đặc Điểm Kiến Trúc Nổi Bật Trong Code

1. **Không sử dụng `middleware.ts` / `proxy.ts`:**
   - Kiểm tra trực tiếp xác nhận không có `middleware.ts` hay `proxy.ts` ở `apps/web`.
   - Thay vào đó, **mọi Server Component trang cần bảo vệ và mọi API Route/Service** đều gọi trực tiếp `requireActor` / `requireTraveler` (`apps/web/src/server/authorization/guard.ts`), thực hiện tra cứu trực tiếp `User.{id, role, status}` từ PostgreSQL (tắt `cookieCache` của Better Auth) để đảm bảo việc khóa tài khoản hoặc hạ quyền có hiệu lực tức thì.

2. **Tách biệt AI và Bộ Kiểm Tra Tất Định (Deterministic Boundary):**
   - Mọi tác vụ sinh ngôn ngữ, tóm tắt, trích xuất ý định, gợi ý địa điểm của LLM đều chỉ tạo ra **đề xuất chưa chính thức (proposal / draft)**.
   - Mọi quyết định cho phép xác nhận lưu hay không (`canConfirm`, `PASS / VIOLATION / INSUFFICIENT_DATA`) đều thuộc quyền của **Constraint Validator thuần mã nguồn** (`trip-validation/trip-validation.ts`, `trip-planner/planner-validator.ts`).

3. **Hợp đồng Ghi Đáng Tin Cậy `SUCCESS / FAILED / UNKNOWN` & Idempotency:**
   - Tập trung tại `apps/web/src/server/http/idempotency.ts` và `apps/web/src/lib/mutation-client.ts`.
   - Mọi thao tác ghi quan trọng đều yêu cầu header `Idempotency-Key`, tính `SHA-256` canonical JSON của payload, lưu bản ghi `IdempotencyRecord` cùng giao dịch Prisma (`$transaction`).
   - Nếu gặp lỗi kết nối/lỗi không xác định, server trả HTTP `503` với `operationStatus: "UNKNOWN"` và `retryWithSameKey: true`; client giữ nguyên key và payload để gửi lại an toàn mà không tạo trùng dữ liệu.

4. **Kiểm soát Đồng thời & Toàn vẹn ở Tầng Database:**
   - Sử dụng khóa bi quan `SELECT ... FOR UPDATE / FOR SHARE` theo thứ tự khóa cố định (ví dụ `user FOR SHARE → trip FOR UPDATE → trip_companion_publication FOR UPDATE`, hay `rag_document FOR UPDATE → rag_index_job FOR UPDATE`) để tránh deadlock.
   - Sử dụng khóa cố vấn theo giao dịch PostgreSQL (`pg_advisory_xact_lock`) cho quản trị user, upload ảnh, cấu hình runtime, editorial và chống lạm dụng Q&A.
   - Kết hợp 4 PostgreSQL Trigger (`session_requires_active_user`, `erase_assistant_planning_on_tombstone`, `trip_companion_history_delete_guard`, `trip_companion_terminal_cancellation`) để bảo vệ bất biến nghiệp vụ ngay cả khi có race condition.

5. **Quản lý Biến Môi Trường & Triển khai:**
   - Dùng **Varlock** (`apps/web/.env.schema`, `packages/db/.env.schema`) kiểm soát chặt kiểu dữ liệu và độ nhạy của từng biến môi trường lúc build và runtime (`@varlock/nextjs-integration`).
   - Kết hợp **Runtime Config CMS** (`runtime_config` mã hóa AES-256-GCM trong PostgreSQL) cho phép Admin bật/tắt cờ tính năng và chuyển đổi nhà cung cấp bản đồ (`STADIA`/`GOOGLE`) hoặc model OpenAI theo từng môi trường (`LOCAL`, `PREVIEW`, `PRODUCTION`) mà không cần redeploy.
   - Triển khai lên **Vercel** khu vực `sin1` (Singapore) theo `vercel.json`; tác vụ dọn dẹp Q&A/Assistant chạy định kỳ thông qua endpoint nội bộ `GET /api/internal/qa-cleanup` (xác thực `CRON_SECRET` + ghim chính xác host/tên DB).
