# 10. Phân Tích Sâu AI, RAG & Các Thuật Toán Cốt Lõi

## 1. Kiến Trúc Tích Hợp AI & Danh Mục Mô Hình

- **Nhà cung cấp duy nhất:** **OpenAI** (100% server-only, đọc key từ `effectiveConfig("OPENAI")`, luôn đặt `store: false` và `redirect: "error"`).
- **Danh mục model cấu hình được (`runtime-config/openai-model-catalog.ts`):**
  - Chat/Reasoning allowlist: `gpt-6-luna`, `gpt-6.1-terra`, `gpt-6-sol`, `gpt-6.1-sol`.
  - Embeddings: `text-embedding-3-small` (`1536` chiều, tokenizer `cl100k_base` qua `js-tiktoken`).
- **2 cơ chế gọi OpenAI:**
  1. **Raw `fetch()` tới OpenAI REST API** (`/v1/embeddings`, `/v1/chat/completions` strict JSON schema, `/v1/responses` với `web_search`): dùng cho RAG, Q&A, Agent V2, Assistant Planning, Preference Extraction, Destination Editorial AI, In-Trip Replan.
  2. **Vercel AI SDK (`ai@7.0.28`, `@ai-sdk/openai@4.0.14`)**: gọi `streamText()` qua **OpenAI Responses API** (do dòng `gpt-6*` yêu cầu Responses API cho function tools + `forceReasoning: true`, `reasoningEffort: "medium"`), dùng cho **TripSage Chat** (`/api/ai/chat`) và **Saved-Trip Edit Agent** (`trip-assistant-agent.ts`).

---

## 2. Hệ Thống RAG Thực Sự (Xác Nhận Bằng Code)

Dự án triển khai một hệ thống **RAG thực thụ, đầy đủ từ đầu đến cuối** (không phải giả lập prompt):

1. **Nạp & Kiểm tra tài liệu (`rag-document/*`):**
   - Giới hạn `20 MiB`, hỗ trợ `PDF`, `DOCX`, `TXT`, lưu tại Vercel Blob private.
   - DOCX được giải nén bằng trình đọc ZIP + `fflate` + `fast-xml-parser` tự xây dựng có chống ZIP bomb, path traversal và XXE (`<!DOCTYPE`/`<!ENTITY`).
2. **Trích xuất & Chuẩn hóa (`rag-processing/extract-document.ts`):**
   - PDF (`pdfjs-dist@4.10.38`, ghép dòng theo tọa độ Y, bỏ `\u0000`), DOCX (headers/body/footers/tables/hyperlinks + kế thừa `outlineLvl` heading), TXT (UTF-8 NFC).
   - Cổng kiểm tra độ phủ (`INCOMPLETE_COVERAGE`): từ chối đánh chỉ mục nếu có vùng DOCX không hỗ trợ hoặc trang PDF không có text.
3. **Chunking theo cấu trúc & tiếng Việt (`rag-processing/chunk-document.ts`):**
   - `CHUNKER_VERSION = "structure-grapheme-v1"`, **`maxChunkUtf16Units = 1600`, `overlapUtf16Units = 200`**.
   - Không cắt ngang section của DOCX; dùng `Intl.Segmenter("vi", { granularity: "grapheme" })` để không bao giờ cắt hỏng ký tự tiếng Việt; ưu tiên cắt theo đoạn → câu → từ → grapheme.
   - Phân tích mục `DANH MỤC NGUỒN` / `TÀI LIỆU THAM KHẢO` (`original-sources.ts`) thành `RagCitationBundle` và tách dòng `Nguồn:` khỏi bằng chứng để không làm nhiễu ngữ nghĩa.
4. **Embedding & Lưu trữ Vector (`rag-processing/embed-chunks.ts`, `rag-index/*`):**
   - Batch tối đa 32 chunk / 16.000 token, trần chi phí `maxEstimatedJobCostUsd = 0.01`, lưu vector vào **PostgreSQL `pgvector`** (`rag_chunk_embedding.embedding vector(1536)`).
   - Quản lý theo `RagIndexGeneration` (`BUILDING` → `READY`) và hoán đổi con trỏ nguyên tử `RagIndexPublication`, chạy trên worker có lease 120s (`pendingBatchIndexes` bảo vệ tránh thất thoát chi phí khi crash).
5. **Truy xuất Hỗn hợp & Xếp hạng (`ai/qa-retrieval.ts`):**
   - **Nhánh Vector:** Cosine similarity `1 - (e.embedding <=> $vector::vector)` lọc chặt `deletedAt IS NULL AND status = 'INDEXED' AND publicQaApproved = true AND g.state = 'READY'`.
   - **Nhánh Từ khóa (Lexical):** PostgreSQL FTS `to_tsvector('simple', unaccented_text) @@ to_tsquery('simple', ...)` xếp theo `ts_rank_cd`.
   - **Gộp kết quả (Rank Interleaving):** Xen kẽ thứ hạng `[v0, k0, v1, k1, ...]` thay vì cộng điểm thô không cùng thang đo; khử trùng theo `chunkId`; lọc `score >= 0.25` hoặc khớp lexical; giới hạn `topK = 4`, `maxEvidenceTokens = 3000`.
6. **Chống Ảo Giác, Grounding & Bảo Mật Công Khai (`ai/qa-service.ts`, `qa-answer-grounding.ts`):**
   - Lọc prompt-injection trong chunk (`containsEvidenceInstruction`), ẩn URL nội bộ.
   - Recheck quyền truy xuất mỗi 1s trong lúc LLM đang sinh và khóa `rag_document FOR UPDATE` trước khi lưu `QaTurn`.
   - Kiểm tra bắt buộc mọi `answerPart` ở chế độ `SOURCE_ONLY` phải có `citationIds` thuộc bằng chứng lượt hiện tại; chiếu sang trích dẫn nguồn gốc; lọc rò rỉ token/đường dẫn (`isQaPublicAnswerSafe`).
   - *(Phát hiện quan trọng: các module `qa-assessment.ts`, `qa-source-sufficiency.ts`, `qa-synthesis-verification.ts` vẫn tồn tại trong repo nhưng **không còn được gọi trên luồng live** sau khi sản phẩm loại bỏ verbatim sentence matching.)*

---

## 3. Ba Hệ Thống Agent / Trợ Lý AI Trong Mã Nguồn

| Hệ thống | File triển khai | Cơ chế & Công cụ | Vai trò |
|---|---|---|---|
| **TripSage Chat** (`/api/ai/chat`) | `modules/tripsage-chat/tripsage-chat-service.ts`, `tripsage-chat-tools.ts`, `tripsage-extra-tools.ts` | Vercel AI SDK `streamText` (max 16 bước), 13 base tools + 4 flagged tools (`budget`, `flights`, `hotels`, `memory`), keepalive 8s, Admin `data-tool-trace` | Trợ lý hợp nhất cho Traveler đã đăng nhập (khi `TRIPSAGE_CHAT_ENABLED=true`) |
| **Assistant Agent V2** (`/api/ai/planning`) | `modules/assistant-agent-v2/agent-runtime.ts`, `skill-registry.ts` | 4 skill đóng băng (`travel-planning`, `itinerary-replanning`, `ha-giang-qa`, `in-trip-assistance`), 11 actions có Zod schema, session capsule AES-256-GCM + DB CAS head, reply guard (`unsupportedQuantity`) | Luồng lập kế hoạch & hỗ trợ có cấu trúc chặt (fallback khi TripSage tắt) |
| **Saved-Trip Edit Agent** (`/api/trips/[id]/edits/ai`) | `modules/trip-edit/trip-assistant-agent.ts` | Vercel AI SDK `streamText` (max 12 vòng / 24 tool calls), 6 tools (`simulate_changes`, `search_destinations`, `get_weather`, `lookup_local_knowledge`, `apply_to_draft`, `show_options`) | Tư vấn và mô phỏng chỉnh sửa chuyến đi đã lưu (mọi phương án đều phải chạy qua Constraint Validator) |

---

## 4. Các Thuật Toán Tất Định Quan Trọng (Chi Tiết Đầu Vào → Xử Lý → Đầu Ra)

### 4.1. Thuật Toán Chọn & Sắp Xếp Điểm Đến (2-opt Round-Trip Untangling)
- **File:** `apps/web/src/modules/trip-planner/planner-order.ts`, `planner-engine.ts`.
- **Đầu vào:** `TripRequirementInput` (`durationDays`, `pace`: `RELAXED=2 / MODERATE=3 / PACKED=4`, `interests`, `journey.origin`), danh sách `PlannerCandidate` công khai có tọa độ & thời lượng hợp lệ.
- **Các bước:**
  1. `pickPlannerStops`: giữ các điểm nổi bật (`isFeaturedDestination`), sau đó sắp theo điểm sở thích (`interestScore`) và khoảng cách gần nhất tới nhóm nổi bật, cắt theo `budget = min(28, durationDays * cap)`.
  2. `orderPlannerCandidates`: chạy multi-start Nearest Neighbor từ từng điểm ứng viên với chi phí cạnh `haversine(u, v) - sameAreaBonus(2km) - interestScore * 5`, chọn lộ trình tổng chi phí nhỏ nhất (tính thêm khoảng cách đi/về nếu có `origin`).
  3. `untangleRoundTrip`: áp dụng **2-opt local search** đảo ngược các đoạn giao cắt để khử đường đi vòng ngược (tối đa 28 điểm, không gọi API định tuyến).
- **Hạn chế:** Dùng khoảng cách Haversine làm heuristic sơ bộ; thời gian đường bộ thực tế chỉ được xác định ở bước gọi Stadia/Google Routes tiếp theo.

### 4.2. Thuật Toán Phân Bổ Ngày Khứ Hồi (Dynamic Programming) & Chính Sách Nghỉ Dọc Đường
- **File:** `apps/web/src/modules/trip-origin/journey-planner.ts`, `rest-policy.ts`.
- **Chính sách nghỉ (`driveWithRest`):** Ô tô nghỉ 15 phút (hoặc 10 phút ở chế độ `COMPACT` theo ADR-48) sau mỗi 120 phút lái tích lũy; xe máy sau mỗi 90 phút; lượt tham quan ≥ 15 phút đặt lại bộ đếm lái tích lũy về 0 (`afterVisitDriving`).
- **Phân bổ ranh giới ngày (`balanceJourneyDays`):** Dùng **Quy hoạch động có nhớ (Memoized DP)** trên trạng thái `(dayIndex, stopOffset)` để chia chuỗi điểm đã sắp thành `durationDays` ngày sao cho tối thiểu hóa số điểm lỗi lịch/lỡ hạn về và tối thiểu hóa bình phương thời gian trống buổi chiều (`idleCost`).
- **Tự động rút gọn điểm (`planJourneyFittingStops`):** Chỉ dùng cho form tự chọn; nếu toàn chuỗi không khớp hạn về, loại dần các điểm không nổi bật rồi thử chèn lại theo thứ tự ngược để tối đa hóa số điểm hợp lệ.

### 4.3. Bộ Kiểm Tra Ràng Buộc Tất Định (Constraint Validator)
- **File:** `apps/web/src/modules/trip-validation/trip-validation.ts`, `visit-constraints.ts`, `travel-time.ts`, `trip-planner/planner-validator.ts`.
- **4 nhóm kiểm tra độc lập:**
  1. `openingHours`: đối chiếu ngày dương lịch (múi giờ `Asia/Ho_Chi_Minh`) với `OpeningDay` & `OpeningInterval`. Thiếu ngày hoặc lịch `UNKNOWN` → `INSUFFICIENT_DATA`; đóng cửa hoặc ngoài khung → `VIOLATION`.
  2. `minimumDuration`: `plannedDurationMinutes >= minimumDurationMinutes`. Thiếu mức tối thiểu → `INSUFFICIENT_DATA`.
  3. `travelTime`: so sánh khoảng trống giữa 2 lượt liên tiếp với `durationSeconds` thực tế từ **Stadia Maps** (`/route/v1`, timeout 40s, polyline6) hoặc **Google Routes** (`directions/v2:computeRoutes`, timeout 40s, polyline5). Trong chế độ In-Trip (`validateInTripContext`), kiểm tra thêm chặng từ vị trí hiện tại + hạn điểm kết thúc bắt buộc (`ENDPOINT_DEADLINE_MISSED`).
  4. `scheduleConflict`: phát hiện chồng lấn thời gian, vượt khung ngày `08:00–18:00`, điểm lặp/không công khai, hoặc địa điểm ngoài Google Maps (`EXTERNAL_PLACE_UNVERIFIED` → `INSUFFICIENT_DATA`).
- **Quyết định cuối:** `canConfirm = true` **chỉ khi cả 4 nhóm đều `SATISFIED`** (hoặc có xác nhận minh bạch `acknowledgedUnchecked` cho phần `UNCHECKED` ngoài danh mục).

### 4.4. Tối Ưu Mềm Theo Thời Tiết & Giờ Mặt Trời
- **File:** `apps/web/src/modules/trip-planner/planner-weather-preference.ts`, `modules/trip-weather/trip-weather-service.ts`, `sun-times.ts`.
- **Ngưỡng cảnh báo (`ADR-36`):** Mưa ≥ `70%` hoặc ≥ `5 mm/h`, sương mù tầm nhìn `< 1000 m`, gió giật ≥ `40 km/h`, và điểm ngoài trời (`isOutdoor`) kết thúc sau hoàng hôn (`SunCalc`).
- **Thuật toán (`optimizeScheduleForWeather`):** Tính điểm phạt cho lịch gốc (sau hoàng hôn `+100`, mỗi cảnh báo thời tiết `+120` ngoài trời / `+80` trong nhà). Thử tối đa 6 hoán vị trong ngày và 6 phép hoán đổi giữa 2 ngày không bị khóa; chỉ chấp nhận phương án mới nếu giảm điểm phạt, **không phát sinh thêm bất kỳ vi phạm Validator nào**, và không đi vòng quá `min(20%, 30 phút/ngày)`.

### 4.5. Trình Biên Dịch & Cổng Chất Lượng Bố Cục Editorial (V2/V4)
- **File:** `modules/destination-editorial/{editorial-ast,editorial-compiler,editorial-proposal-repair,editorial-quality-gate}.ts`.
- Phân rã mô tả gốc thành `CanonicalContentAst` có SHA-256 → LLM chỉ được sắp xếp cấu trúc node tham chiếu `contentRef` → `repairEditorialProposal` khôi phục khối bị khóa, bỏ chữ bịa, bù đơn vị bị thiếu → `evaluateLayoutQuality` bắt buộc `contentPreservationRatio === 1` (bảo toàn 100% nội dung gốc).
