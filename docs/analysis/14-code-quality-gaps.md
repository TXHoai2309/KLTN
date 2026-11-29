# 14. Kiểm Tra Tính Liên Kết, Chất Lượng Code & Các Khoảng Trống (Gaps)

Tất cả các phát hiện dưới đây đều được kiểm chứng trực tiếp trên mã nguồn (không chỉnh sửa code trong giai đoạn phân tích).

---

## 1. Lỗi & Thiếu Sót Đã Xác Nhận Bằng Code

1. **File dữ liệu runtime không nằm trong `outputFileTracingIncludes` của Vercel:**
   - `apps/web/src/modules/tripsage-chat/tripsage-price-reference.ts` đọc `docs/fixtures/price-reference-ha-giang.md` bằng `readFileSync` lúc runtime.
   - Tuy nhiên `apps/web/next.config.ts` chỉ khai báo `outputFileTracingIncludes` cho `pdf.worker.mjs`, **không bao gồm** file markdown này. Trên Vercel serverless, `existsSync` sẽ âm thầm trả `false` và tắt bảng tham chiếu giá xe khách/tàu hỏa.
2. **6 API Endpoints mồ côi (không có bất kỳ nơi gọi nào từ FE hoặc script):**
   - `GET /api/admin/destinations/[id]/images`
   - `POST /api/admin/destinations/[id]/images/review`
   - `POST /api/admin/rag-documents/bulk-public-qa`
   - `GET /api/ai/conversations/[id]/turns`
   - `DELETE /api/ai/session`
   - `POST /api/trip-requirements/evaluate`
   *(Ngoài ra có 5 GET endpoint — `/api/culture`, `/api/culture/[idOrSlug]`, `/api/trips`, `/api/trips/[id]`, `/api/trips/[id]/edits/ai/messages` — không được FE gọi vì trang SSR gọi trực tiếp service.)*
3. **1 bảng Prisma không được code ứng dụng sử dụng:**
   - `RagDomainOrigin` (`packages/db/prisma/schema/content-profile.prisma`) không có bất kỳ câu truy vấn đọc/ghi nào trong `apps/web/src` hoặc `packages/`.
4. **5 Component FE & 6 UI Primitives không được import ở production:**
   - `apps/web/src/components/`: `home-terrain-map.tsx` (bản đồ 3D Three.js), `in-trip/in-trip-assistant.tsx`, `home-planner-story.tsx`, `home-steps-scroll.tsx`, `assistant/assistant-runtime-chat-key.ts`.
   - `packages/ui/src/components/`: `bubble.tsx`, `checkbox.tsx`, `input-group.tsx`, `marker.tsx`, `message.tsx`, `message-scroller.tsx`.
5. **Trang `/dashboard` là trang khung rỗng & `/culture` đang bị tắt bằng cờ:**
   - `/dashboard` chỉ render `<h1>Dashboard</h1>` + `<></>` nhưng vẫn được dùng làm đích `returnTo` mặc định sau đăng nhập.
   - `/culture` và `/culture/[slug]` đã có đủ code nhưng bị ẩn qua `mvpFeatures.culture = false`.
6. **Trường `lastLoginAt` và `ipAddress` trong Admin Users:**
   - `admin-user-schema.ts` cố định `lastLoginAt: z.null()` (không theo dõi thời điểm đăng nhập gần nhất); `ipAddress` có trong interface nhưng bị lược bỏ khi truy vấn DB.

---

## 2. Rủi Ro Tiềm Ẩn (Bảo Mật, Vận Hành, Bảo Trì)

1. **Kiểm tra Same-Origin CSRF chưa đồng nhất trên 3 endpoint mutation:**
   - `POST /api/session/logout`: không kiểm tra header `Origin` và không yêu cầu header tùy chỉnh.
   - `PUT / DELETE /api/favorites/[targetType]/[targetId]`: thiếu kiểm tra `Origin` (chỉ được giảm nhẹ nhờ yêu cầu header `Idempotency-Key` kích hoạt CORS preflight).
   - `PATCH / POST /api/admin/settings`: chỉ kiểm tra `if (origin && origin !== ...)` (bỏ qua nếu request không gửi `Origin`).
2. **Thiếu `export const maxDuration` trên route gọi LLM:**
   - `POST /api/trips/[id]/in-trip/replan` gọi OpenAI nhưng không khai báo `maxDuration` (trong khi các route AI khác đều đặt 60s–300s), dễ gặp lỗi 504 timeout trên Vercel.
3. **Trùng lặp cấu trúc module (Code Duplication):**
   - `modules/favorite/` (5 file) và `modules/favorites/` (4 file) cùng quản lý bảng `Favorite`, cùng có hàm `removeFavorite` và dùng chung chuỗi idempotency `"favorite:remove"`.
   - `modules/culture/` có 3 file đọc công khai chồng chéo (`culture.service.ts`, `public-culture-list.ts`, `public-culture-detail.ts`), trong đó `culture.service.ts` gán cứng `coverImageUrl: null` dù profile hỗ trợ `media`; `culture-http.ts` chưa dùng `readBoundedJsonBody`.
4. **Bảng `idempotency_record` tăng trưởng vô hạn & Ảnh Cloudinary mồ côi:**
   - Chưa có TTL hoặc cron job dọn `idempotency_record`.
   - Ảnh Cloudinary bị gỡ liên kết chỉ được ghi nhận là `UNLINKED_CLEANUP_CANDIDATE` (`physicalDeletion: "NOT_AUTHORIZED"`), chưa có cơ chế xóa vật lý.
5. **Chưa có HNSW/IVFFlat Index cho cột `pgvector`:**
   - `rag_chunk_embedding` và `traveler_memory` chưa có index ANN; khi dữ liệu tăng lên hàng chục nghìn chunk, truy vấn cosine sẽ chậm dần.
6. **Hardcode Endpoint Neon trong `destination-routing-registry.ts`:**
   - `apps/web/src/modules/destination/destination-routing-registry.ts` ghi cứng tên 2 endpoint Neon (`ep-purple-pond-b3xujb8o/neondb`, `ep-blue-art-b3v3vr4h/neondb`) để lọc ứng viên định tuyến.
7. **Rate-limit / Semaphore nằm trong RAM tiến trình:**
   - `planning-admission.ts`, `planner-service.ts`, `editorial-concurrency.ts`, `maps-url-resolver.ts`, `trip-weather/forecast.ts` dùng `Map` trong bộ nhớ — trên môi trường serverless nhiều instance của Vercel, giới hạn không được chia sẻ toàn cục.
8. **Không có `TODO`/`FIXME`/`HACK` trong mã nguồn production** (chỉ có 1 `it.todo` trong file test `us36-test.vitest.test.ts`).

---

## 3. Các Điểm Chưa Thể Xác Minh Runtime (Cần Ghi Rõ Khi Báo Cáo)

- **SerpApi (`google_flights`, `google_hotels`)** và **Petrolimex live fuel fetch**: chưa được xác minh live với khóa thật.
- **Deep-link đặt chỗ Traveloka / Agoda** trong TripSage Chat: chưa được xác minh định dạng URL live.
- **Database Production:** chưa kết nối kiểm tra trạng thái thực tế của 54 migrations (đặc biệt `20261122120000_trip_nearby_suggestion`).
- **Nguyên nhân gốc lỗi đứt stream Vercel ở `/api/ai/chat`:** đã giảm nhẹ bằng `data-keepalive` 8s nhưng nguyên nhân gốc được ghi nhận là `NOT PROVEN`.

---

## 4. Điểm Lệch Giữa Tài Liệu Dự Án & Mã Nguồn Thực Tế

1. **`docs/architecture/technical-architecture.md` đã lỗi thời nặng ở phần thân:**
   - Ghi *"Favorite, Trip, RAG and Validator remain future stories"*, *"no geometry/embedding column has been added"*, *"No browser routing key or Google Maps JS dependency exists"*, *"No Culture detail endpoint/page or US-11 search/filter implementation was added"* — **tất cả các phần này đều đã được triển khai đầy đủ trong code thực tế**.
2. **`docs/product/product-spec.md` có 3 điểm lệch:**
   - Ghi timeout định tuyến tối đa `10 giây` → thực tế trong `stadia-route.ts` và `google-route.ts` là **`40 giây`**.
   - Ghi chỉ `account`, `Destination`, `Culture` dùng `idempotency_record` → thực tế hầu hết mọi module ghi (`Trip`, `Favorite`, `Admin Users`, `RAG`, `Runtime Config`, `Companions`) đều đã dùng.
   - Ghi tối ưu mềm theo thời tiết (ADR-36) chưa triển khai → thực tế **`optimizeScheduleForWeather` và `optimizeJourneyForWeather` đã triển khai và chạy trong `planner-service.ts`**.
3. **Yêu cầu được ghi trong tài liệu nhưng chưa làm xong hoàn toàn:**
   - `ADR-38`: hội tụ hoàn toàn API của `/trips/[id]/edit` và `/trips/[id]/in-trip` (UI đã hợp nhất vào `EditTripClient`, nhưng namespace API `/edits/*` và `/in-trip/*` vẫn tách đôi).
   - `ADR-48` mục 4 (tap-to-attach lunch picks) và mục 8 (draft progress bar) được ghi nhận chưa hoàn tất trong `docs/ai-progress.md`.
   - Các module xác minh RAG cũ (`qa-assessment.ts`, `qa-source-sufficiency.ts`, `qa-synthesis-verification.ts`) vẫn còn file trong repo nhưng không còn nằm trên luồng thực thi chính.
