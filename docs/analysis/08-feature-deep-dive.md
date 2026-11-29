# 08. Phân Tích Chuyên Sâu Các Chức Năng End-to-End

Tài liệu này truy vết sâu các chức năng cốt lõi nhất của hệ thống từ Giao diện (FE) → API → Service → Database/External → Kết quả & Trường hợp đặc biệt.

---

## 1. Xác Thực, RBAC-V2 & Đăng Xuất Nghiêm Ngặt (F01, F02, F31)
- **A. Mục đích:** Đảm bảo định danh an toàn cho Traveler và Admin, ngăn leo thang đặc quyền, vô hiệu hóa tức thì tài khoản bị khóa.
- **B. Frontend:** `/login` (`AuthModeSwitcher` → `SignInForm` / `SignUpForm` dùng `@tanstack/react-form` + Zod + `claimSubmission` + `fetchAuthWithTimeout` 15s, `retry: 0`). Đăng xuất từ `UserMenu` / `AccountProfile`.
- **C. Backend:** Better Auth tại `/api/auth/[...all]` (`packages/auth/src/index.ts`, tắt `cookieCache`, chặn `LOCKED` tại `databaseHooks.session.create.before`). Đăng xuất tại `POST /api/session/logout` → `strictLogout` (`modules/auth/strict-logout.ts`). Mọi API/page bảo vệ gọi `requireActor` (`server/authorization/guard.ts`).
- **D. Database:** `user`, `session` (trigger `session_requires_active_user`), `account`, `admin_audit_event`, `idempotency_record`.
- **E. Luồng E2E:** `User submit SignIn → authClient.signIn.email → POST /api/auth/sign-in/email → Better Auth verify password & DB hook check ACTIVE → Insert session + Set-Cookie → Redirect returnTo`. Khi đăng xuất: `POST /api/session/logout → Better Auth signOut → DB re-verify session gone (hoặc xóa trực tiếp) → chỉ trả SUCCESS khi DB sạch + Set-Cookie tồn tại`.
- **F. Edge cases:** Lỗi mạng lúc đăng nhập → `recoverSignInAfterTransportFailure` gọi `getSession()`; Admin tự khóa/hạ quyền chính mình hoặc Admin cuối cùng → `409 SELF_ADMIN_ACTION_DENIED` / `409 LAST_ACTIVE_ADMIN`.
- **H. Trạng thái:** Đã triển khai đầy đủ (chưa có OAuth, email verification, quên mật khẩu).

---

## 2. Khám Phá, Bản Đồ & Chi Tiết Điểm Đến Editorial (F04, F05)
- **A. Mục đích:** Cho phép mọi người tìm kiếm, lọc điểm đến Hà Giang trên danh sách/bản đồ và xem trang tạp chí số đầy đủ thông tin đã xác minh.
- **B. Frontend:** `/explore` (`ExploreResults`, `DestinationSearchForm`, `DestinationMap`) và `/destinations/[id]` (`DestinationDetail`, `EditorialRenderer`/`EditorialGenerativeRenderer`, `DestinationWeatherCard`, `DestinationDetailIframeMap`, `DestinationAiFab`, `FavoriteButton`).
- **C. Backend:** SSR gọi trực tiếp `listPublicDestinations` / `getPublicDestination` / `readPublicEditorial`; client gọi `GET /api/destinations`, `GET /api/destinations/[id]/weather`, `GET /api/maps/config`.
- **D. Database:** `destination` (lọc `visibleDestinationWhere`: `visibility = VISIBLE && deletedAt = null`), `destination_editorial` (chỉ đọc `published`), `opening_day`, `opening_interval`, `content_media` (chỉ media `APPROVED` hoặc `ADMIN_UPLOAD_V1`), `content_source` (`websiteRights = APPROVED`), `culture_destination`.
- **E. Luồng E2E:** `User mở /destinations/[id] → SSR load Destination + Published Editorial + Related Culture → Hydration → Client fetch /api/destinations/[id]/weather (Open-Meteo + SunCalc) & /api/favorites/status → Render đầy đủ`.
- **F. Edge cases:** Điểm đến bị ẩn hoặc xóa mềm → trả `410 DESTINATION_UNAVAILABLE` (API) / `notFound()` (Page); ảnh lỗi/chưa duyệt bị lọc bỏ; Open-Meteo lỗi → thẻ thời tiết báo không khả dụng mà không làm hỏng trang.
- **H. Trạng thái:** Đã triển khai đầy đủ.

---

## 3. Hỏi Đáp Tri Thức Địa Phương Bằng RAG (F08, F09, F10)
- **A. Mục đích:** Trả lời câu hỏi về văn hóa, lịch sử, điểm đến, thời tiết Hà Giang dựa trên tài liệu đã duyệt, kèm trích dẫn nguồn gốc có thể kiểm chứng.
- **B. Frontend:** `/assistant` (`AssistantRuntimeChat` → `AssistantV2GuestChat`/`AssistantV2Chat`) hoặc hộp thoại nổi toàn cục `DestinationAssistantPanel`. Gọi `assistant-http-transport.ts` (giới hạn 128 KB, timeout 70s).
- **C. Backend:** `POST /api/ai/ask` → `qaHttp.ask` → `qa-service.ts`: xác thực `USER` hoặc `GUEST` (`kltn_qa_guest`), kiểm tra `qa-abuse.ts`, gọi `qa-retrieval.ts` (pgvector cosine + PostgreSQL FTS rank interleaving, `topK: 4`, `maxEvidenceTokens: 3000`), gọi `qa-generation.ts` (OpenAI strict JSON `grounded_qa`), poll `recheck()` mỗi 1s và khóa `SELECT ... FOR UPDATE` trên `rag_document` trước khi commit `QaTurn`.
- **D. Database:** `qa_guest_identity`, `qa_conversation`, `qa_turn`, `qa_abuse_bucket`, `qa_abuse_lease`, `rag_document`, `rag_index_publication`, `rag_chunk`, `rag_chunk_embedding`, `rag_citation_bundle`.
- **E. Luồng E2E:** `User gửi câu hỏi + Idempotency-Key → POST /api/ai/ask → Kiểm tra rate-limit/lease → Tạo QaTurn(PROCESSING) → Embed query (text-embedding-3-small) → Hybrid search pgvector+FTS → Lọc injection → OpenAI tạo câu trả lời JSON → Kiểm tra grounding + an toàn công khai → Lock rag_document FOR UPDATE → Lưu QaTurn(COMPLETED) → Trả answerParts + citations`.
- **F. Edge cases:** Tài liệu bị Admin tắt giữa lúc AI đang sinh → `QA_ELIGIBILITY_ABORT`; câu hỏi thời tiết → rẽ nhánh sang `qa-weather-answer.ts` (Open-Meteo + SunCalc, bỏ qua RAG); quá thời gian 40s provider budget → ngắt sạch và đánh dấu `FAILED`.
- **H. Trạng thái:** Đã triển khai đầy đủ.

---

## 4. Lập Hành Trình Cá Nhân Hóa, Kiểm Tra Ràng Buộc & Lưu Chuyến Đi (F14–F19)
- **A. Mục đích:** Biến nhu cầu tự do hoặc form cấu trúc của Traveler thành hành trình Hà Giang khả thi (tính cả chặng đi/về từ nơi xuất phát) đã qua kiểm tra ràng buộc tất định trước khi lưu.
- **B. Frontend:** `/trips/new` (`TripRequirementForm` → `NaturalLanguageInput`, `TripSentenceBuilder`, `TripOriginSearch`, `TripPlannerScreen`, `ItineraryMap`, `TripConfirmationSection`).
- **C. Backend:**
  1. `POST /api/trip-requirements/analyze` → `preference-extraction` (OpenAI JSON + `verify-extraction.ts`).
  2. `POST /api/trip-requirements/check` → `checkTripRequirement` (kiểm tra ngày, phương tiện, xung đột nhóm/vận động).
  3. `POST /api/trip-origins/search` & `/validate` → `origin-search-service` (cache DB + Google Places/Nominatim + `vietnam-coverage.ts`).
  4. `POST /api/trip-proposals` → `planner-service.ts`: `selectPlannerDays` (featured + interest + 2-opt untangle) → `planJourneyFittingStops` (Stadia/Google Routes + `roadside-rest-v1` + DP `balanceJourneyDays`) → `validatePlannerDays` → `optimizeJourneyForWeather` / `optimizeScheduleForWeather`.
  5. `POST /api/trips` → `trip-save-service.ts`: xác minh lại toàn bộ điểm đến, địa điểm ngoài Google Places, tính lại định tuyến ngoài transaction, khóa và đối chiếu tọa độ trong transaction, ghi `Trip`, `ItineraryDay`, `ItineraryVisit`, `ExternalPlace`, `TripChosenLodging`, `TripNearbySuggestion`, `TripPinnedItem`, `IdempotencyRecord`.
- **D. Database:** `destination`, `opening_day`, `opening_interval`, `origin_search_cache`, `origin_search_admission`, `trip`, `itinerary_day`, `itinerary_visit`, `external_place`, `trip_chosen_lodging`, `trip_nearby_suggestion`, `trip_pinned_item`, `idempotency_record`.
- **F. Edge cases:** Thiếu giờ mở cửa/thời lượng tối thiểu/dữ liệu định tuyến → `INSUFFICIENT_DATA`, `canConfirm = false`, chặn lưu; địa điểm ngoài Google Maps → yêu cầu `acknowledgedUnchecked` khớp chính xác danh sách server tính; tọa độ điểm đến bị Admin sửa giữa preview và save → `409 TRIP_DATA_CHANGED`; lỗi mạng lúc lưu → `503 UNKNOWN`, client giữ nguyên `Idempotency-Key` để gửi lại.
- **H. Trạng thái:** Đã triển khai đầy đủ.

---

## 5. Trợ Lý Hội Thoại TripSage Chat & Bộ Nhớ Traveler (F11, F12)
- **A. Mục đích:** Cung cấp trải nghiệm hội thoại đa bước thống nhất cho người dùng đã đăng nhập: vừa hỏi đáp địa phương, vừa tìm đường/chi phí/lưu trú/chuyến bay, vừa dựng bản nháp lịch trình và lưu trực tiếp thành chuyến đi.
- **B. Frontend:** `/assistant` → `TripsageChatClient` dùng `useChat` (`@ai-sdk/react`) + `TripsageMemoryPanel` + `TripsageSaveSection` + lịch sử hợp nhất (`assistant-unified-history.ts`).
- **C. Backend:** `POST /api/ai/chat` (`maxDuration = 300`) → `tripsage-chat-service.ts` gọi `streamText()` (OpenAI Responses API, tối đa 16 bước, keepalive 8s) với 13 base tools + 4 optional tools (`budget`, `flights`, `hotels`, `memory`). Lưu hội thoại vào `AssistantConversation`/`AssistantMessage`, ghi `data-tool-trace` cho Admin (che đỏ phần memory).
- **D. Database:** `assistant_conversation`, `assistant_message`, `traveler_memory` (`pgvector`), `destination`, `rag_*`.
- **F. Edge cases:** Model tạo kế hoạch sai quá 2 lần (`INVALID_AI_PLAN`) → tự động fallback sang thuật toán tất định `selectPlannerDays`; thông tin nhạy cảm (CCCD, thẻ, sức khỏe, tôn giáo) bị `isSensitiveMemory()` chặn lưu vào `TravelerMemory`; `flights`/`hotels` SerpApi và Petrolimex chưa được xác minh live.
- **H. Trạng thái:** Đã triển khai đầy đủ trong code (phụ thuộc feature flags; SerpApi/Petrolimex chưa xác minh live).

---

## 6. Chỉnh Sửa Chuyến Đi Đã Lưu & Trợ Lý Trong Chuyến Đi (F21, F22, F23)
- **A. Mục đích:** Cho phép chủ chuyến chỉnh sửa lịch trình thủ công, nhờ AI Agent mô phỏng/đề xuất sửa đổi, hoặc tái lập kế hoạch giữa chuyến đi theo vị trí thực tế mà không bao giờ làm sai lệch các lượt đã đi qua.
- **B. Frontend:** Cả `/trips/[id]/edit` và `/trips/[id]/in-trip` đều render `EditTripClient` (3.134 dòng) với undo/redo, `ItineraryMap`, `AddVisitDrawer`, `AiEditBar`, `ManualLocationPicker` + `requestBrowserLocation`.
- **C. Backend:**
  - Xem trước & Áp dụng: `POST /api/trips/[id]/edits/preview`, `POST /api/trips/[id]/edits/apply` (`apply-edit.ts`, kiểm tra `baseRevision` CAS, chạy lại `validateEditCandidateFull` hoặc `previewInTrip` + `recheckInTripTime`, gọi `recordCompanionItineraryChange` trong cùng transaction).
  - AI chỉnh sửa: `POST /api/trips/[id]/edits/ai` → `trip-assistant-agent.ts` (`streamText`, 6 tools: `simulate_changes`, `search_destinations`, `get_weather`, `lookup_local_knowledge`, `apply_to_draft`, `show_options`, tối đa 12 vòng / 24 lần gọi tool).
  - Tái lập kế hoạch In-trip: `POST /api/trips/[id]/in-trip/replan` (`replan-service.ts` + `splitCompletedRemaining` + `preserveCompleted` + `applyMandatoryEndpoint`) và `POST /api/trips/[id]/in-trip/preview` (`in-trip-validation.ts` + `validateInTripContext`).
- **D. Database:** `trip`, `itinerary_day`, `itinerary_visit`, `trip_edit_chat_message`, `trip_companion_publication`, `trip_companion_message`, `idempotency_record`.
- **F. Edge cases:** Chuyến `COMPLETED` → khóa chỉ đọc (`409 TRIP_COMPLETED_READONLY`); cố sửa lượt đã qua giờ → `422 COMPLETED_VISIT_CHANGED`; phiên bản cũ → `409 TRIP_REVISION_CONFLICT`; từ chối GPS → chuyển sang chọn vị trí thủ công (`ManualLocationPicker`).
- **H. Trạng thái:** Đã triển khai đầy đủ (lưu ý `/api/trips/[id]/in-trip/replan` chưa export `maxDuration`).

---

## 7. Tìm Bạn Đồng Hành & Trò Chuyện Nhóm (F24, F25, F26)
- **A. Mục đích:** Kết nối chủ chuyến đi sắp khởi hành với những Traveler muốn ghép đoàn, chia sẻ lịch trình sống và trò chuyện nhóm an toàn.
- **B. Frontend:** `/trips/[id]/publication`, `/trips?tab=companions` (`CompanionDiscoveryView`), `/trip-companions/[id]` (`CompanionIntroductionView`), `/trip-companions/[id]/group` (`CompanionGroupView` với `setInterval` delta polling), `/trip-companions/[id]/manage` (`CompanionManagementView`).
- **C. Backend:** `modules/trip-companions/*`: khóa thứ tự cố định `user FOR SHARE → trip FOR UPDATE → trip_companion_publication FOR UPDATE`, idempotent toàn bộ write (`publish`, `join`, `leave`, `manage`, `ban`, `send`, `read`, `cancel`), chiếu dữ liệu công khai an toàn (không lộ điểm xuất phát riêng tư của chủ chuyến trừ khi là hub công khai `sharedMeetingPoint`).
- **D. Database:** `trip_companion_publication`, `trip_companion_membership`, `trip_companion_message`, `trip_companion_read_marker`, `idempotency_record`.
- **F. Edge cases:** Hết chỗ (`409 COMPANION_FULL`), bị chặn (`403 COMPANION_BANNED`), chủ chuyến cố rời nhóm (`409 COMPANION_HOST_CANNOT_LEAVE`), gửi tin bị lỗi mạng `UNKNOWN` → gọi `POST .../messages/reconcile` với cùng key; chủ chuyến sửa lịch → tự động chèn tin `SYSTEM` tăng `itineraryRevision`; hủy nhóm → `canceledAt` bất biến, nhóm chuyển sang chỉ đọc, chặn xóa `Trip` gốc.
- **H. Trạng thái:** Đã triển khai đầy đủ.

---

## 8. Quản Trị CMS: Điểm Đến, Editorial, RAG & Runtime Config (F27–F32)
- **A. Mục đích:** Cung cấp công cụ vận hành dữ liệu tin cậy cho Admin: quản lý điểm đến/ảnh/tạp chí, duyệt & đánh chỉ mục tài liệu RAG, quản trị người dùng, và tinh chỉnh cấu hình động.
- **B. Frontend:** 14 trang dưới `/admin/*` (`DestinationForm`, `EditorialEditor`, `CultureForm` với Tiptap, `RagUploadForm`, `RagReviewUi`, `RagIndexPanel`, `UserManagementClient`, `SettingsClient`, `TraceClient`).
- **C. Backend:**
  - Ảnh điểm đến: 2 pha (`POST .../images/intents` → `POST .../images/upload` dùng `sharp` + Cloudinary + ngân sách DB).
  - Editorial AI: `POST .../editorial/propose` (`maxDuration = 270`, OpenAI strict JSON + `repairEditorialProposal` + `evaluateLayoutQuality` bắt buộc bảo toàn 100% nội dung gốc).
  - RAG Indexing: `POST /api/admin/rag-documents/[id]/index` (`maxDuration = 300`, tải từ Vercel Blob → trích xuất PDF/DOCX/TXT → chunking 1600/200 → OpenAI Embeddings → `RagChunkEmbedding` pgvector → atomic `RagIndexPublication` swap).
  - Runtime Config: mã hóa AES-256-GCM + `RuntimeConfigAudit` + hỗ trợ xoay khóa (`POST /api/admin/settings` rewrap).
- **H. Trạng thái:** Đã triển khai đầy đủ (còn 3 route admin phụ chưa có UI gọi: `GET .../destinations/[id]/images`, `POST .../images/review`, `POST .../bulk-public-qa`).
