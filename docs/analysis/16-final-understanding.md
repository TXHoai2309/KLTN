# 16. Tổng Kết Hiểu Biết Toàn Diện & Cẩm Nang Bảo Vệ Khóa Luận

Tài liệu này tóm lược toàn bộ bức tranh kiến trúc và trả lời trực diện **16 câu hỏi trọng tâm** từ mã nguồn thực tế (`master` @ `bcfe3b76`).

---

## Phần A. Trả Lời Chính Xác 16 Câu Hỏi Trọng Tâm

1. **Đề tài KLTN này thực chất xây dựng hệ thống gì?**
   - Hệ thống web full-stack hỗ trợ du lịch thông minh chuyên biệt cho **Hà Giang**, kết hợp: (1) Khám phá điểm đến & tạp chí số Editorial, (2) Hỏi đáp tri thức địa phương bằng RAG thực thụ (`pgvector` + FTS) & Trợ lý hội thoại đa bước TripSage Chat, (3) Lập hành trình cá nhân hóa có kiểm tra ràng buộc tất định (Constraint Validator + Stadia/Google Routes + Open-Meteo/SunCalc), (4) Quản lý/chỉnh sửa chuyến đi đã lưu & tái lập kế hoạch trong chuyến đi (In-Trip), (5) Tìm bạn đồng hành & trò chuyện nhóm, và (6) Hệ thống quản trị CMS toàn diện.

2. **Hệ thống hiện có tổng cộng bao nhiêu chức năng?**
   - **32 chức năng nghiệp vụ thực tế** đã có code đầy đủ (trong đó 1 chức năng Văn hóa công khai đang tắt bằng cờ `mvpFeatures.culture = false`), cùng **3 chức năng nội bộ/hệ thống** (`health`, `qa-cleanup` cron, `bootstrap-admin` CLI).

3. **Từng chức năng phục vụ ai và hoạt động thế nào?**
   - **Khách (Guest):** Khám phá/tìm kiếm điểm đến, xem chi tiết Editorial & thời tiết, hỏi đáp RAG Q&A (qua cookie ẩn danh 7 ngày), xem danh sách bài mời Bạn đồng hành.
   - **Du khách (Traveler):** Toàn bộ quyền của Khách + quản lý hồ sơ, yêu thích, lập/lưu/quản lý/xuất `.ics` chuyến đi, dùng TripSage Chat & Bộ nhớ dài hạn, chỉnh sửa thủ công/AI & In-Trip replan, tạo/tham gia/chat nhóm Bạn đồng hành.
   - **Quản trị viên (Admin):** Kế thừa toàn bộ quyền Traveler (RBAC-V2, vẫn không được xem tài nguyên riêng tư của người khác) + 14 trang CMS quản lý điểm đến/ảnh/Editorial, văn hóa, tài liệu RAG & indexing, người dùng & audit log, cấu hình runtime mã hóa, và xem AI tool traces.

4. **Người dùng tương tác với hệ thống theo những luồng nào?**
   - 5 luồng chính: (1) Khám phá & Hỏi đáp RAG, (2) Nhập nhu cầu/Hội thoại → Đề xuất → Validator → Lưu chuyến đi, (3) Chỉnh sửa chuyến đi & In-Trip Replan với GPS/thủ công, (4) Công khai/Tham gia/Chat nhóm Bạn đồng hành, (5) Admin quản trị điểm đến, Editorial và pipeline RAG.

5. **Frontend được tổ chức và vận hành ra sao?**
   - Next.js 16 App Router (`reactCompiler: true`, `typedRoutes: true`), 36 `page.tsx` đều là Server Components chịu trách nhiệm tải dữ liệu & kiểm tra quyền server-side; 141 components + 19 files `@KLTN/ui` (Tailwind v4 + shadcn trên `@base-ui/react`); không dùng Redux/Zustand mà dùng local state + pure state machines + 3 contexts + 4 luồng SSE/streaming + `mutation-client.ts` xử lý trạng thái `UNKNOWN`.

6. **Backend xử lý từng yêu cầu như thế nào?**
   - 105 file `route.ts` mỏng ủy quyền cho 31 domain modules trong `apps/web/src/modules/`. Mọi yêu cầu bảo vệ đều tra cứu trực tiếp `User.{id, role, status}` từ DB (không tin cookie cache), kiểm tra ownership theo `userId`, chạy external I/O ngoài transaction, rồi commit nguyên tử cùng `IdempotencyRecord` và khóa `FOR UPDATE`/`pg_advisory_xact_lock`.

7. **Database gồm những bảng nào và liên kết ra sao?**
   - **54 bảng và 21 enums** trên Neon PostgreSQL (`postgis` + `pgvector`), trải qua 54 migrations với **4 PostgreSQL triggers** (`session_requires_active_user`, `erase_assistant_planning_on_tombstone`, `trip_companion_history_delete_guard`, `trip_companion_terminal_cancellation`). 53/54 bảng đang được dùng tích cực; chỉ riêng `RagDomainOrigin` chưa được code truy vấn.

8. **Dữ liệu đi từ frontend đến database và quay về như thế nào?**
   - Đọc trang: `Browser → Next.js Server Component → Domain Service → Prisma → PostgreSQL → HTML/RSC`.
   - Ghi dữ liệu: `Component → mutation-client.ts (Idempotency-Key) → API Route → Origin & Auth Guard → Preflight Idempotency → External I/O (nếu có) → Prisma $transaction (recheck auth/ownership + domain write + IdempotencyRecord) → apiMutationResult (SUCCESS/FAILED/UNKNOWN) → UI Update`.

9. **AI được sử dụng ở đâu và hoạt động theo cơ chế nào?**
   - 100% dùng **OpenAI** phía server ở 7 điểm: (1) RAG Embeddings (`text-embedding-3-small`), (2) RAG Q&A (`/api/ai/ask`), (3) TripSage Chat 17 tools (`streamText` Responses API), (4) Agent V2 (`/api/ai/planning`), (5) Saved-Trip Edit Agent 6 tools (`streamText`), (6) Preference Extraction (US-25), (7) Destination Editorial AI Proposal & In-Trip Replan. Mọi đầu ra LLM đều bị chặn bởi tầng xác minh/tất định trước khi hiển thị hoặc lưu.

10. **Các thuật toán quan trọng được triển khai như thế nào?**
    - **Hybrid RAG Retrieval:** `pgvector` cosine + PostgreSQL FTS xếp hạng xen kẽ (rank interleaving) + live eligibility recheck 1s + `FOR UPDATE` lock.
    - **Chọn & tối ưu tuyến sơ bộ:** Multi-start Nearest Neighbor + **2-opt** khử giao cắt vòng khứ hồi (`planner-order.ts`).
    - **Phân bổ ngày khứ hồi:** Quy hoạch động có nhớ (**Memoized DP**) `balanceJourneyDays` kết hợp chính sách nghỉ dọc đường (`driveWithRest`: 15p/120p ô tô, 15p/90p xe máy, chế độ `COMPACT` 10p).
    - **Constraint Validator:** Kiểm tra tất định 4 nhóm (`openingHours`, `minimumDuration`, `travelTime` qua Stadia/Google Routes, `scheduleConflict`); thiếu dữ liệu = `INSUFFICIENT_DATA`, không bao giờ là `PASS`.
    - **Tối ưu thời tiết mềm:** Tìm kiếm cục bộ hoán vị trong ngày/đổi ngày theo điểm phạt hoàng hôn (`SunCalc`) & Open-Meteo trong biên độ đi vòng ≤ 20% / 30 phút/ngày mà không tạo thêm vi phạm Validator.

11. **Hệ thống quản lý người dùng và phân quyền ra sao?**
    - Better Auth (email/password, tắt cookie cache) + **RBAC-V2** (`ADMIN` kế thừa quyền `TRAVELER`, vẫn cách ly tài nguyên cá nhân qua `userId`) + kiểm tra lại quyền bên trong DB transaction + khóa tài khoản tức thì (xóa toàn bộ session + DB trigger chặn tạo session mới) + `AdminAuditEvent` bất biến.

12. **Những dịch vụ ngoài nào đang được sử dụng?**
    - 12 tích hợp: **OpenAI**, **Stadia Maps**, **Google Maps Platform (JS/Routes/Places/Embed)**, **Open-Meteo**, **Cloudinary**, **Vercel Blob**, **Nominatim**, **SerpApi** *(chưa xác minh live)*, **Firecrawl**, **AddressKit**, **Petrolimex** *(chưa xác minh live)*, và giải mã redirect **Google Maps Short URLs**.

13. **Các chức năng nào đã hoàn thiện và chức năng nào chưa?**
    - **Đã hoàn thiện trong code:** 31/32 chức năng đang chạy (từ Auth, Khám phá, Editorial, RAG, TripSage Chat, Planner, Validator, Weather, Saved Trips, Edit/In-Trip, Companions đến toàn bộ Admin CMS).
    - **Đang tắt / chưa hoàn thiện / chưa xác minh:** Văn hóa công khai `/culture` bị tắt cờ `mvpFeatures.culture = false`; `/dashboard` là trang khung rỗng; chưa có OAuth/Email verify/Quên mật khẩu; SerpApi & Petrolimex chưa xác minh live; 2 hạng mục nhỏ ADR-48 (tap-to-attach lunch, progress bar) chưa xong.

14. **Có những luồng xử lý nào chưa được kết nối đầy đủ?**
    - `tripsage-price-reference.ts` đọc `docs/fixtures/price-reference-ha-giang.md` nhưng thiếu khai báo `outputFileTracingIncludes` trong `next.config.ts` (sẽ trả `null` trên Vercel).
    - 6 API routes và 5 FE components (như bản đồ 3D `home-terrain-map.tsx`) không còn được gọi; bảng `RagDomainOrigin` chưa được code dùng; `/api/trips/[id]/in-trip/replan` thiếu `maxDuration`; 3 route mutation thiếu/lỏng kiểm tra `Origin` CSRF.

15. **Những phần kỹ thuật nào quan trọng nhất khi thuyết trình và bảo vệ khóa luận?**
    1. **Kiến trúc tách biệt AI đề xuất và Constraint Validator tất định:** Chứng minh hệ thống không "tin mù quáng" LLM; thiếu dữ liệu không bao giờ là đạt (`INSUFFICIENT_DATA` ≠ `PASS`).
    2. **Hệ thống RAG chống ảo giác & kiểm soát nguồn chặt chẽ:** Chunking nhận diện grapheme tiếng Việt (`Intl.Segmenter`), tìm kiếm hỗn hợp `pgvector` + FTS rank interleaving, live eligibility recheck 1s + khóa `FOR UPDATE`, và trích dẫn ngược về tài liệu gốc (`RagCitationBundle`).
    3. **Độ tin cậy dữ liệu chuẩn production:** Hợp đồng `SUCCESS / FAILED / UNKNOWN` + `IdempotencyRecord` xuyên suốt FE/BE, chống TOCTOU bằng khóa DB có thứ tự cố định + 4 PostgreSQL triggers.
    4. **Bài toán thực tế đặc thù Hà Giang:** Giới hạn tốc độ đường núi, chính sách nghỉ dọc đường (`roadside-rest-v1`), tối ưu lịch theo sương mù/mưa/hoàng hôn (Open-Meteo + SunCalc), và bảo vệ lượt đã qua giờ trong chế độ In-Trip.

16. **Nếu hội đồng hỏi sâu về bất kỳ chức năng nào, cần giải thích kiến trúc và code như thế nào?**
    - **Hỏi "AI có bịa lịch trình hoặc giờ mở cửa không?"** → Dẫn chứng `trip-validation/trip-validation.ts` và `trip-planner/planner-validator.ts`: LLM chỉ chọn danh sách ID điểm đến; toàn bộ giờ mở cửa lấy từ bảng `OpeningDay`/`OpeningInterval`, thời gian di chuyển gọi trực tiếp Stadia/Google Routes (timeout 40s), và `canConfirm` chỉ bằng `true` khi 4 nhóm kiểm tra đạt `SATISFIED`.
    - **Hỏi "RAG của em khác gì đưa tài liệu thẳng vào prompt?"** → Dẫn chứng `rag-processing/chunk-document.ts` (1600/200 UTF-16, `Intl.Segmenter("vi")`), `rag-index-worker.ts` (generation/publication swap + lease 120s), `ai/qa-retrieval.ts` (`pgvector` cosine + PostgreSQL FTS rank interleaving), và `qa-answer-grounding.ts`.
    - **Hỏi "Mạng chập chờn khi bấm Lưu chuyến đi hoặc gửi tin nhắn nhóm thì có bị lưu trùng không?"** → Dẫn chứng `server/http/idempotency.ts` (`SHA-256` request hash + `IdempotencyRecord` trong cùng `$transaction`) và `lib/mutation-client.ts` (giữ nguyên `Idempotency-Key` khi gặp `503 UNKNOWN`).
    - **Hỏi "Nếu Admin khóa tài khoản hoặc tắt tài liệu RAG đúng lúc người dùng đang thao tác thì sao?"** → Dẫn chứng tắt `cookieCache` + DB trigger `session_requires_active_user` + `requireActor` tra DB trực tiếp bên trong transaction; với RAG có `recheck()` mỗi 1 giây và `SELECT ... FOR UPDATE` trước khi lưu `QaTurn`.

---

## Phần B. Bảng Kiểm Kê Mức Độ Khảo Sát Toàn Bộ Repository

| Module / Phạm vi | Số file Prod liên quan | Đã đọc / Khảo sát | Chưa đọc | Độ tin cậy phân tích |
|---|---:|---:|---:|---|
| Root & Web Configs + `@KLTN/config` | 13 | 13 | 0 | **100% (Rất cao)** |
| `@KLTN/db` (23 schemas, 55 migration files, 3 src) | 81 | 81 | 0 | **100% (Rất cao)** |
| `@KLTN/auth` + `server/*` + `services.ts` + `env*.ts` | 15 | 15 | 0 | **100% (Rất cao)** |
| Auth, Account, Admin-Users, Content-Profile, Culture, Destination, Editorial, Favorite(s), Map, Runtime-Config, System (12 modules) | 115 | 115 | 0 | **100% (Rất cao)** |
| AI, RAG-Document, RAG-Processing, RAG-Index, Agent-V2, Assistant-Planning, Preference-Extraction, TripSage-Chat, TripSage-Memory (9 modules) | 171 | 171 | 0 | **100% (Rất cao)** |
| Trip-Requirement, Trip-Planner, Trip-Origin, Trip-Validation, Trip-Weather, Trip-Save, Trip-Read, Trip-Edit, In-Trip, Trip-Companions (10 modules — 206 prod files) | 206 | 25 lõi cốt lõi + toàn bộ 42 route API gọi vào | 181 file contract/helper/UI phụ | **Cao (đã đọc trực tiếp toàn bộ thuật toán, service, validator & API handlers; chưa đọc từng dòng toàn bộ file contract/helper/fixture phụ trong 10 module này)** |
| API Routes (`apps/web/src/app/api/**`) | 105 | 105 | 0 | **100% (Rất cao)** |
| Frontend (`packages/ui`, `lib`, `app` ngoài `api`, `components`) | 354 | 354 | 0 | **100% (Rất cao)** |
| **Tổng phạm vi production** | **1.060** | **879** | **181** | **Rất cao trên toàn hệ thống; đã ghi rõ 181 file helper/contract phụ của nhóm Trip chưa đọc hết từng dòng** |

> **Ghi chú trung thực theo Quy tắc 12 & Phần 13:** Do subagent phân tích nhóm 10 module Trip gặp lỗi hạn mức (HTTP 429), phần phân tích nhóm này đã được thực hiện trực tiếp bằng việc đọc toàn bộ các file thuật toán, service, validator và toàn bộ API route liên quan (25 file lõi + 42 API route handlers), còn 181 file helper/contract/fixture phụ chưa đọc hết từng dòng. Vì vậy tài liệu giữ nguyên sự minh bạch về số liệu kiểm kê và không tuyên bố sai sự thật rằng đã đọc 100% từng dòng của 181 file phụ đó.
