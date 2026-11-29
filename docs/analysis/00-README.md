# Bộ Tài Liệu Phân Tích Toàn Diện Source Code Dự Án KLTN

- **Repository:** `https://github.com/TXHoai2309/KLTN`
- **Nhánh & Commit khảo sát:** `master` @ `bcfe3b76128190e9c37d854f898b11261bfd6a28`
- **Ngày khảo sát:** 2026-11-22
- **Nguyên tắc:** 100% dựa trên mã nguồn thực tế trong repository hiện tại; không sửa đổi source code ứng dụng, không chạy migration, không ghi database, không gọi API thay đổi dữ liệu và không đọc/sử dụng secret thật.

## Mục Lục Tài Liệu

| STT | File | Nội dung chính |
|---:|---|---|
| 00 | [00-README.md](./00-README.md) | Chỉ mục bộ tài liệu phân tích và phạm vi khảo sát |
| 01 | [01-project-overview.md](./01-project-overview.md) | Tổng quan đề tài, bài toán thực tế, stack công nghệ, kiến trúc & ranh giới MVP |
| 02 | [02-repository-structure.md](./02-repository-structure.md) | Cây thư mục chú thích, bảng phân loại module, phạm vi đã loại trừ |
| 03 | [03-system-architecture.md](./03-system-architecture.md) | Kiến trúc tổng thể, monorepo, runtime, deploy Vercel, hạ tầng server dùng chung |
| 04 | [04-frontend-analysis.md](./04-frontend-analysis.md) | Kiến trúc Frontend Next.js App Router, 36 routes, 141 components, state, streaming, `UNKNOWN` recovery |
| 05 | [05-backend-analysis.md](./05-backend-analysis.md) | Kiến trúc Backend modular, 31 domain modules, idempotency contract, concurrency & error handling |
| 06 | [06-database-analysis.md](./06-database-analysis.md) | Phân tích 54 bảng, 21 enum, 54 migrations, 4 PostgreSQL triggers, pgvector & Mermaid ERD |
| 07 | [07-feature-inventory.md](./07-feature-inventory.md) | Danh mục đầy đủ toàn bộ chức năng thực tế trong code kèm vai trò & trạng thái hoàn thiện |
| 08 | [08-feature-deep-dive.md](./08-feature-deep-dive.md) | Truy vết chuyên sâu từng chức năng End-to-End (FE → API → Service → DB → Edge cases) |
| 09 | [09-business-workflows.md](./09-business-workflows.md) | Toàn bộ hành trình nghiệp vụ Traveler, Guest, Host/Member và Admin kèm Flowchart & Sequence Diagram |
| 10 | [10-ai-rag-algorithms.md](./10-ai-rag-algorithms.md) | Phân tích sâu AI, RAG (pgvector + FTS hybrid), Agent V2, TripSage Chat, Constraint Validator & các thuật toán |
| 11 | [11-authentication-authorization.md](./11-authentication-authorization.md) | Better Auth, RBAC-V2, strict logout, kiểm soát ownership, so sánh 4 tầng bảo vệ |
| 12 | [12-api-reference.md](./12-api-reference.md) | Danh mục đầy đủ 105 file route API (139 HTTP handlers) kèm nơi gọi & trạng thái sử dụng |
| 13 | [13-external-integrations.md](./13-external-integrations.md) | Toàn bộ dịch vụ bên ngoài (OpenAI, Stadia, Google Maps/Routes/Places, Open-Meteo, Cloudinary, Vercel Blob, SerpApi, Firecrawl, AddressKit, Petrolimex, Nominatim) |
| 14 | [14-code-quality-gaps.md](./14-code-quality-gaps.md) | Lỗi xác nhận, rủi ro tiềm ẩn, điểm chưa xác minh runtime, route/component/bảng thừa, lệch giữa tài liệu & code |
| 15 | [15-uml-diagrams.md](./15-uml-diagrams.md) | Tổng hợp sơ đồ kiến trúc, luồng dữ liệu, ERD, sequence diagram bằng Mermaid |
| 16 | [16-final-understanding.md](./16-final-understanding.md) | Tóm lược toàn diện trả lời 16 câu hỏi trọng tâm & cẩm nang bảo vệ khóa luận |

## Phạm Vi Đã Khảo Sát & Loại Trừ

- **Đã khảo sát:** Toàn bộ mã nguồn production trong `apps/web/src` (31 domain modules, 105 API route files, 36 pages, 141 components, 32 `lib` files, 10 `server` files), `packages/db` (23 Prisma schema files, 54 migrations, 3 src files), `packages/auth` (2 src files), `packages/ui` (19 files), `packages/config`, cùng các file cấu hình gốc (`package.json`, `turbo.json`, `vercel.json`, `next.config.ts`, `.env.schema`, `.env.example`).
- **Đã loại trừ (không chứa logic nghiệp vụ sản phẩm hoặc chứa secret):** `node_modules/`, `.next/`, `.turbo/`, `.cache/`, `packages/db/prisma/generated/`, `.env`, `.env.local`, các file log `.log`, tài nguyên nhị phân tĩnh (`public/images`, `public/videos`, `public/terrain`), và các file test/fixture (509 file `*.test.*`/`*.spec.*` và `apps/web/development/*` chỉ kiểm tra để xác nhận cô lập).
