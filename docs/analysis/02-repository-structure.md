# 02. Cấu Trúc Toàn Bộ Repository & Kiểm Kê Module

## 1. Cây Thư Mục Có Chú Thích

```text
KLTN/
├── apps/
│   └── web/                          # Ứng dụng Next.js 16 full-stack (App Router FE + API Routes + Domain Modules)
│       ├── development/              # 3 file fixture/demo cục bộ (cô lập, không import vào production)
│       ├── public/                   # Tài nguyên tĩnh (images, maplibre workers, terrain DEM/texture, videos)
│       ├── scripts/                  # ~65 script kiểm thử E2E/Postgres, seed, audit, bootstrap admin, build
│       └── src/
│           ├── app/                  # 36 pages, 6 layouts, 10 loading, 8 error, 4 not-found + 105 API route.ts
│           │   ├── api/              # 105 file route.ts (139 HTTP handlers), lớp giao tiếp mỏng (thin handlers)
│           │   ├── admin/            # Khu vực quản trị (destinations, culture, rag, users, settings, traces)
│           │   ├── assistant/        # Trang Trợ lý AI (/assistant, /assistant/plan redirect)
│           │   ├── trips/            # Quản lý chuyến đi (/trips, /new, /[id], /edit, /in-trip, /publication)
│           │   ├── trip-companions/  # Khám phá & phòng nhóm bạn đồng hành (/[id], /group, /manage)
│           │   ├── destinations/     # Trang chi tiết điểm đến công khai (/[id])
│           │   ├── explore/          # Trang khám phá tìm kiếm/lọc + bản đồ
│           │   ├── culture/          # Trang văn hóa công khai (hiện bị tắt bởi feature flag)
│           │   ├── favorites/        # Danh sách mục yêu thích của Traveler
│           │   ├── account/          # Hồ sơ tài khoản cá nhân
│           │   ├── login/            # Đăng nhập / Đăng ký
│           │   ├── dashboard/        # Trang khung tối giản (placeholder)
│           │   └── auth-context-demo/# Route demo chỉ chạy ở môi trường dev
│           ├── components/           # 141 production components (admin, assistant, editorial, in-trip, map, tripsage-chat...)
│           ├── lib/                  # 32 client helpers (auth-client, mutation-client, API clients, date/visual utils)
│           ├── modules/              # 31 domain modules chứa toàn bộ business logic, contracts, services, adapters
│           ├── server/               # 10 file hạ tầng server dùng chung (auth guard, RBAC policy, idempotency, HTTP errors)
│           ├── env.ts / env.server.ts# Typed env generated bởi Varlock
│           └── services.ts           # Khởi tạo singleton Prisma `db` & Better Auth `auth`
├── packages/
│   ├── auth/                         # Better Auth factory (`createAuth`) & script bootstrap Initial Admin
│   ├── config/                       # TypeScript base config (`tsconfig.base.json`)
│   ├── db/                           # Prisma v7 multi-file schema (23 file, 54 models, 21 enums), 54 migrations, Neon adapter
│   └── ui/                           # Thư viện UI dùng chung (17 shadcn/@base-ui components, OKLCH Tailwind v4 tokens)
├── scripts/                          # 34 script vận hành/đồng bộ env/kiểm tra hiệu năng (`scripts/performance/`)
├── docs/                             # Tài liệu sản phẩm, kiến trúc, user flow, stories, implementation reports & analysis
├── package.json / turbo.json / vercel.json / bts.jsonc / DESIGN.md / GLOSSARY.md / AGENTS.md
```

## 2. Bảng Phân Loại Toàn Bộ Module & Trạng Thái Khảo Sát

| Module | Đường dẫn | Vai trò | Thành phần phụ thuộc chính | Số file Prod | Trạng thái khảo sát |
|---|---|---|---|:---:|---|
| **Root & Web Config** | `/`, `apps/web/*.{json,ts,mts}` | Cấu hình monorepo, build, deploy Vercel, Varlock env, Vitest | Turborepo, Next.js, Varlock | 11 | Đã khảo sát 100% |
| **@KLTN/config** | `packages/config` | Cấu hình TypeScript chuẩn (`strict`, `noUncheckedIndexedAccess`) | TypeScript 6 | 2 | Đã khảo sát 100% |
| **@KLTN/db** | `packages/db` | Schema 54 bảng, 21 enum, 54 migrations, 4 triggers, Neon Prisma client | Prisma 7, Neon, pgvector, PostGIS | 80* | Đã khảo sát 100% |
| **@KLTN/auth** | `packages/auth/src` | Cấu hình Better Auth + bootstrap admin đầu tiên | `better-auth`, `@KLTN/db` | 2 | Đã khảo sát 100% |
| **@KLTN/ui** | `packages/ui/src` | 17 UI primitives + CSS tokens OKLCH + `cn()` | Tailwind v4, `@base-ui/react` | 19 | Đã khảo sát 100% |
| **Server Infra** | `apps/web/src/server`, `services.ts` | RBAC guard, ownership check, idempotency engine, HTTP response/error, telemetry | `@KLTN/db`, `@KLTN/auth` | 13 | Đã khảo sát 100% |
| **auth** | `apps/web/src/modules/auth` | Strict logout xác minh xóa phiên trong DB | Better Auth, `Session` | 1 | Đã khảo sát 100% |
| **account** | `apps/web/src/modules/account` | Đọc & cập nhật tên hiển thị tài khoản cá nhân | `server/authorization`, `idempotency` | 3 | Đã khảo sát 100% |
| **admin-users** | `apps/web/src/modules/admin-users` | Quản trị người dùng, đổi role, khóa/mở, thu hồi phiên, audit log | `User`, `Session`, `AdminAuditEvent` | 8 | Đã khảo sát 100% |
| **content-profile** | `apps/web/src/modules/content-profile` | Hồ sơ nguồn, media, bản quyền, taxonomy Area/Community dùng chung | `Area`, `Community`, `ContentSource`, `ContentMedia` | 4 | Đã khảo sát 100% |
| **culture** | `apps/web/src/modules/culture` | Quản trị & đọc nội dung văn hóa (Tiptap rich text, liên kết điểm đến) | `content-profile`, `CultureContent` | 12 | Đã khảo sát 100% |
| **destination** | `apps/web/src/modules/destination` | CRUD điểm đến V1/V3, giờ mở cửa, xóa mềm, Cloudinary upload, giải mã Maps URL, AddressKit | `content-profile`, Cloudinary, `sharp`, AddressKit | 34 | Đã khảo sát 100% |
| **destination-editorial** | `apps/web/src/modules/destination-editorial` | Engine bố cục tạp chí V1/V2/V4, AST, Quality Gate, AI đề xuất bố cục OpenAI | `destination`, OpenAI Chat Completions | 24 | Đã khảo sát 100% |
| **favorite** | `apps/web/src/modules/favorite` | Đọc danh sách mục yêu thích & xóa theo `favoriteId` (US-16) | `Favorite`, `Destination`, `CultureContent`, `Trip` | 5 | Đã khảo sát 100% |
| **favorites** | `apps/web/src/modules/favorites` | Thêm/xóa yêu thích theo target & kiểm tra trạng thái đơn/batch (US-15) | `Favorite`, `requireTraveler` | 4 | Đã khảo sát 100% |
| **map** | `apps/web/src/modules/map` | Abstraction bản đồ Stadia/MapLibre GL vs Google Maps + 3D Three.js terrain | `maplibre-gl`, Google Maps SDK, `three`, `runtime-config` | 14 | Đã khảo sát 100% |
| **runtime-config** | `apps/web/src/modules/runtime-config` | Cấu hình động CMS mã hóa AES-256-GCM, xoay khóa, danh mục model OpenAI | `RuntimeConfig`, `RuntimeConfigAudit`, OpenAI Models | 4 | Đã khảo sát 100% |
| **system** | `apps/web/src/modules/system` | Health check `/api/health` | Không | 1 | Đã khảo sát 100% |
| **rag-document** | `apps/web/src/modules/rag-document` | Upload private Vercel Blob, kiểm tra PDF/DOCX/TXT, duyệt/vô hiệu hóa/xóa mềm | `@vercel/blob`, `fflate`, `fast-xml-parser` | 7 | Đã khảo sát 100% |
| **rag-processing** | `apps/web/src/modules/rag-processing` | Trích xuất văn bản, chuẩn hóa NFC, chunking tiếng Việt, trích dẫn nguồn gốc, OpenAI embedding | `pdfjs-dist`, `js-tiktoken`, OpenAI Embeddings | 19 | Đã khảo sát 100% |
| **rag-index** | `apps/web/src/modules/rag-index` | Pipeline đánh chỉ mục bền bỉ có lease, bảng `pgvector`, atomic publication swap | `rag-processing`, `RagIndex*`, `RagChunk*` | 12 | Đã khảo sát 100% |
| **ai** | `apps/web/src/modules/ai` | Public/Auth RAG Q&A, hybrid retrieval, grounding, trích dẫn gốc, thời tiết, abuse guard & cleanup | `rag-index`, OpenAI, Open-Meteo, `Qa*` tables | 38 | Đã khảo sát 100% |
| **assistant-agent-v2** | `apps/web/src/modules/assistant-agent-v2` | Skill Runtime V2 (4 skills, 11 actions), AES-256-GCM session capsule, CAS session head | `assistant-planning`, `ai`, `in-trip`, OpenAI | 29 | Đã khảo sát 100% |
| **assistant-planning** | `apps/web/src/modules/assistant-planning` | Lõi lập kế hoạch hội thoại, workspace persistence, chọn điểm AI + validator | `trip-planner`, `trip-origin`, `AssistantPlanning*` | 16 | Đã khảo sát 100% |
| **preference-extraction** | `apps/web/src/modules/preference-extraction` | Trích xuất 7 trường nhu cầu chuyến đi từ văn bản tự nhiên (US-25) | OpenAI Structured JSON, `trip-requirement` | 11 | Đã khảo sát 100% |
| **tripsage-chat** | `apps/web/src/modules/tripsage-chat` | Trợ lý hội thoại streaming đa bước (Vercel AI SDK, 17 tools, admin trace, chi phí) | `ai`, `@ai-sdk/openai`, Google Places, SerpApi, Firecrawl, Petrolimex, `ai` (RAG) | 32 | Đã khảo sát 100% |
| **tripsage-memory** | `apps/web/src/modules/tripsage-memory` | Bộ nhớ ngữ nghĩa dài hạn cho Traveler (`pgvector`, tối đa 100 mục, lọc nhạy cảm) | `TravelerMemory`, OpenAI Embeddings | 7 | Đã khảo sát 100% |
| **trip-requirement** | `apps/web/src/modules/trip-requirement` | Hợp đồng nhu cầu chuyến đi, kiểm tra tính sẵn sàng & làm rõ thông tin (US-24/26/27) | `Destination` | 15 | Đã khảo sát 100% |
| **trip-planner** | `apps/web/src/modules/trip-planner` | Thuật toán chọn/sắp xếp điểm (2-opt), lập lịch ngày, cân bằng ngày, tối ưu thời tiết | `trip-validation`, `trip-origin`, `trip-weather` | 17 | Đã khảo sát 100% |
| **trip-origin** | `apps/web/src/modules/trip-origin` | Tìm/xác thực điểm xuất phát (VN GeoJSON), lập lịch khứ hồi, nghỉ dọc đường, sửa hành trình đi/về | Google Places, Nominatim, `OriginSearch*` | 25 | Đã khảo sát 100% |
| **trip-validation** | `apps/web/src/modules/trip-validation` | **Constraint Validator tất định** (giờ mở cửa, thời lượng tối thiểu, Stadia/Google Routes, xung đột) | Stadia Maps API, Google Routes API | 7 | Đã khảo sát 100% |
| **trip-weather** | `apps/web/src/modules/trip-weather` | Dự báo Open-Meteo 16 ngày, lấy mẫu dọc tuyến đường, giờ mặt trời SunCalc, cảnh báo thời tiết | Open-Meteo API, `suncalc` | 12 | Đã khảo sát 100% |
| **trip-save** | `apps/web/src/modules/trip-save` | Kiểm tra lại & lưu chuyến đi (idempotency, external places, lodging, pins, nearby, unchecked ack) | `trip-validation`, `trip-origin`, `Trip*` | 12 | Đã khảo sát 100% |
| **trip-read** | `apps/web/src/modules/trip-read` | Đọc danh sách/chi tiết chuyến đi, xóa/hoàn thành/ghim mục, xuất lịch `.ics` | `Trip*`, `TripCompanionPublication` | 11 | Đã khảo sát 100% |
| **trip-edit** | `apps/web/src/modules/trip-edit` | Chỉnh sửa hành trình thủ công & AI Agent 6 tools (`streamText`), bảo vệ lượt đã qua giờ | `trip-validation`, `in-trip`, `trip-companions`, OpenAI | 37 | Đã khảo sát 100% |
| **in-trip** | `apps/web/src/modules/in-trip` | Vị trí GPS/thủ công, tách lượt đã qua/còn lại, tái lập kế hoạch AI & điểm kết thúc bắt buộc | `trip-edit`, `trip-validation`, OpenAI | 19 | Đã khảo sát 100% |
| **trip-companions** | `apps/web/src/modules/trip-companions` | Đăng bài tìm bạn đồng hành, khám phá, tham gia/rời/chặn, nhóm, chat delta polling, unread, hủy | `TripCompanion*`, `idempotency` | 21 | Đã khảo sát 100% |
| **API Routes** | `apps/web/src/app/api/**` | 105 file `route.ts` (139 HTTP handlers) | Toàn bộ 31 modules & `server/*` | 105 | Đã khảo sát 100% |
| **Frontend App & UI** | `apps/web/src/app` (ngoài `api`), `components`, `lib` | 36 pages, 6 layouts, 141 components, 32 client helpers | `@KLTN/ui`, `better-auth/react`, `@ai-sdk/react`, `maplibre-gl` | 335 | Đã khảo sát 100% |

*\*`packages/db` gồm 23 schema files + 54 migration SQL + `migration_lock.toml` + 2 config/src files.*

## 3. Phạm Vi Đã Loại Trừ Khỏi Việc Đọc Logic Nghiệp Vụ
- Dependency tải về (`node_modules/`), output build (`.next/`, `.turbo/`, `dist/`, `build/`, `coverage/`), Prisma client sinh tự động (`packages/db/prisma/generated/`).
- File bí mật môi trường (`.env`, `.env.local`) — tuyệt đối không đọc theo quy tắc bảo mật.
- File log kiểm thử cục bộ (`.cache/`, `*.log`, `*.tsbuildinfo`), tài nguyên nhị phân tĩnh (`apps/web/public/{images,videos,terrain}`), và 509 file test (`*.test.*`, `*.spec.*`) / `__fixtures__/` (chỉ đối chiếu để xác nhận không bị import vào production runtime).
