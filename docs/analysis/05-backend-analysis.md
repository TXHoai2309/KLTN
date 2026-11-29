# 05. Phân Tích Kiến Trúc Backend

## 1. Cấu Trúc Phân Tầng Backend

Backend của KLTN nằm trong cùng Next.js app (`apps/web/src/`) và 2 workspace package (`packages/auth`, `packages/db`), tổ chức theo chuẩn **Thin Route Handler → Domain Module Service → Database / External Adapter**:

1. **Route Handlers (`apps/web/src/app/api/**/route.ts`, 105 files):**
   - Nhiệm vụ: đọc request, chuyển tiếp sang hàm `*-http.ts` của domain module, cấu hình `export const maxDuration` cho các route AI/RAG nặng (`60s` đến `300s`).
   - Đa số tuân thủ mỏng (5–25 dòng); chỉ có 3 ngoại lệ hơi dày: `api/session/logout/route.ts` (65 dòng), `api/admin/settings/route.ts` (51 dòng), `api/admin/destinations/resolve-maps/route.ts` (40 dòng).

2. **Hạ Tầng Server Dùng Chung (`apps/web/src/server/*`):**
   - `authorization/guard.ts` & `policy.ts` & `server.ts`: `requireActor(headers, deps, permission)`, `requireOwnership` (trả `404` cho cả không tồn tại lẫn không sở hữu để chống lộ ID), `readOwnedTravelerResource`.
   - `auth/require-traveler.ts`: wrapper nhanh cho quyền `"traveler"` (cho phép cả `TRAVELER` và `ADMIN`).
   - `http/idempotency.ts`: `requireIdempotencyKey`, `preflightIdempotentReplay`, `executeIdempotentWrite` (bảo đảm atomicity với `IdempotencyRecord`, SHA-256 canonical JSON hash, trả `409 IDEMPOTENCY_KEY_REUSED` khi đổi payload, trả `503 UNKNOWN` khi lỗi DB bất ngờ).
   - `http/read-json-body.ts`: `readBoundedJsonBody` giới hạn kích thước byte luồng đọc (4 KB – 512 KB tùy route) để chống OOM/DoS trước khi `JSON.parse`.
   - `http/app-error.ts`, `api-response.ts`, `error-handler.ts`: chuẩn hóa envelope `{ success, data }` / `{ success: false, error }` và mutation envelope `{ operationStatus: "SUCCESS" | "FAILED" | "UNKNOWN", retryWithSameKey?, replayed? }`.
   - `assistant-turn-metrics.ts`: `AsyncLocalStorage` ghi log cấu trúc `ASSISTANT_V2_TURN_METRICS` (chỉ đếm số & ID registry, không log prompt/GPS/userId).

3. **31 Domain Modules (`apps/web/src/modules/*`):**
   - Mỗi module lớn được chia nhỏ rõ ràng theo quy ước: `*-contract.ts` (Zod schemas & types dùng chung FE/BE), `*-service.ts` (business rules), `*-http.ts` (HTTP adapter, kiểm tra Origin CSRF, parse query/body), `*-server.ts` (dependency injection gắn `db`/`auth`).

## 2. Cơ Chế Bảo Mật, Chống Lạm Dụng & Đồng Thời Phía Backend

| Cơ chế | Triển khai thực tế trong code |
|---|---|
| **Chống CSRF (Same-Origin)** | Phần lớn mutation kiểm tra `request.headers.get("origin") === new URL(request.url).origin` (và `sec-fetch-site !== "cross-site"` ở `admin-users`). *(Ngoại lệ: xem mục 14 — `POST /api/session/logout`, `PUT/DELETE /api/favorites/[targetType]/[targetId]`, `PATCH/POST /api/admin/settings` chưa đồng nhất.)* |
| **Chống SSRF** | `destination/maps-url-resolver.ts` (allowlist Google Maps host, `dns.lookup` chặn IP private/loopback/link-local/CGNAT, ghim IP khi gọi `https.request`, tối đa 4 redirect); `tripsage-chat` Firecrawl (`fetchPage` chỉ mở URL trả về từ `webSearch`); `content-profile-contract.ts` (`publicHttpsUrl`). |
| **Chống TOCTOU / Race Condition** | Kiểm tra lại `requireActor` / `requireTraveler` bên trong `prisma.$transaction` sau khi lấy khóa `SELECT "id" FROM "user" WHERE "id" = ... FOR SHARE`; khóa hàng theo thứ tự cố định (`user` → `trip` → `trip_companion_publication`; `rag_document` → `rag_index_job`); `pg_advisory_xact_lock` ở `admin-users`, `destination-image-service`, `editorial-service`, `runtime-config-service`, `qa-abuse`. |
| **Optimistic Concurrency (CAS)** | `destination-v3-service.ts` (`expectedUpdatedAt`), `editorial-service.ts` (`expectedRevision`), `trip-edit/apply-edit.ts` (`baseRevision` + `updateMany where updatedAt`), `companion-management-service.ts` (`managementRevision`), `assistant-agent-v2` (`AssistantV2SessionHead.version`). |
| **Rate Limiting & Quotas** | **Bền bỉ trong DB:** `QaAbuseBucket` + `QaAbuseLease` (hiện đặt trần `100_000_000` theo yêu cầu chủ đề tài), `OriginSearchAdmission`, ngân sách upload ảnh Cloudinary (30/phút, 100/giờ trong `idempotency_record`). **Trong bộ nhớ tiến trình:** `planning-admission.ts` (8 req/60s/user, 3 concurrent), `planner-service.ts` (4 req/60s/user, 3 concurrent), `editorial-concurrency.ts` (4 concurrent toàn tiến trình, 1/actor), `maps-url-resolver.ts` (12/phút/actor). |
| **External I/O Ngoài Transaction** | Mọi lời gọi OpenAI, Stadia/Google Routes, Google Places, Open-Meteo, Cloudinary, Vercel Blob đều chạy **bên ngoài** Prisma `$transaction`, sau đó xác minh lại trạng thái DB (tọa độ, visibility, eligibility) bên trong transaction trước khi commit. |

## 3. Tác Vụ Chạy Nền & Cơ Chế Bền Bỉ (Background / Cron / Worker)

Dự án **không dùng Redis hay BullMQ**; mọi trạng thái bất đồng bộ đều được lưu bền bỉ trên PostgreSQL:
- **Scheduled Cleanup (`GET /api/internal/qa-cleanup`):** Được kích hoạt bởi GitHub Actions cron (`us21-qa-retention-cleanup.yml`), dùng lease 90s trên bảng đơn `QaCleanupState (id = 1)` để dọn dẹp các phiên Q&A và `AssistantConversation` hết hạn (7 ngày cho Guest, 30 ngày cho User).
- **RAG Indexing Worker (`rag-index-worker.ts`):** Chạy theo mô hình leased job (`RagIndexJob`, lease 120s, gia hạn heartbeat mỗi 40s), theo dõi `pendingBatchIndexes` trước khi gọi OpenAI Embeddings để tránh thất thoát chi phí hoặc mất dấu khi tiến trình sập giữa chừng (`EMBEDDING_OUTCOME_UNKNOWN`).
- **Tài liệu & Cache trong bộ nhớ:** Forecast Open-Meteo (TTL 1h), AddressKit (TTL 6h), Petrolimex fuel price (TTL 6h, stale max 48h), Nearby Google Places (TTL 30 phút, tối đa 200 mục), Origin Search cache lưu trong bảng PostgreSQL `OriginSearchCache`.
