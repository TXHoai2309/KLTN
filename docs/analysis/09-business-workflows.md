# 09. Phân Tích Toàn Bộ Luồng Nghiệp Vụ (Business Workflows)

## 1. Hành Trình 1: Khách / Traveler Khám Phá Điểm Đến & Hỏi Đáp RAG

- **Điểm bắt đầu:** `/` hoặc `/explore` → `/destinations/[id]` hoặc `/assistant`.
- **Các bước:** Tìm/lọc điểm đến → Mở chi tiết điểm đến (xem bài Editorial, thời tiết, bản đồ) → Mở Trợ lý nổi hoặc `/assistant` → Nếu là Guest, hệ thống cấp cookie `kltn_qa_guest` (`POST /api/ai/session`) → Gửi câu hỏi (`POST /api/ai/ask`) → Nhận câu trả lời kèm trích dẫn nguồn gốc hoặc thời tiết → (Nếu muốn Yêu thích) hiện `AuthRequiredDialog` → chuyển `/login?returnTo=...` → quay lại hoàn tất.

```mermaid
flowchart TD
    A["Khách truy cập / hoặc /explore"] --> B["Tìm kiếm / lọc điểm đến (GET /api/destinations)"]
    B --> C["Mở /destinations/[id] (SSR Editorial + GET /weather)"]
    C --> D{"Mở Trợ lý AI?"}
    D -- "Có" --> E{"Đã đăng nhập?"}
    E -- "Chưa (Guest)" --> F["POST /api/ai/session (cấp cookie kltn_qa_guest)"]
    E -- "Rồi (User)" --> G["Dùng phiên Better Auth"]
    F --> H["POST /api/ai/ask (Idempotency-Key)"]
    G --> H
    H --> I{"Câu hỏi thời tiết?"}
    I -- "Có" --> J["Open-Meteo + SunCalc -> Trả lời thời tiết"]
    I -- "Không" --> K["Hybrid Search (pgvector + FTS) -> OpenAI JSON -> Grounding + Citations"]
    C --> L{"Bấm Yêu thích?"}
    L -- "Chưa đăng nhập" --> M["AuthRequiredDialog -> /login?returnTo=..."]
    L -- "Đã đăng nhập" --> N["PUT /api/favorites/destinations/[id]"]
```

---

## 2. Hành Trình 2: Lập Kế Hoạch Chuyến Đi, Kiểm Tra Ràng Buộc & Lưu Chính Thức

- **Điểm bắt đầu:** `/trips/new` (hoặc hội thoại `/assistant` với `TripsageChatClient`).
- **Các bước:** Nhập yêu cầu bằng form hoặc văn bản tự nhiên (`POST /api/trip-requirements/analyze`) → Kiểm tra tính sẵn sàng (`POST /api/trip-requirements/check`) → Tìm & xác nhận nơi xuất phát (`POST /api/trip-origins/search`, `/validate`) → Sinh đề xuất (`POST /api/trip-proposals`) → Xem bản đồ tuyến đường, kết quả 4 nhóm Validator, thời tiết (`POST /api/trip-weather`) → Xác nhận lưu (`POST /api/trips` với `Idempotency-Key`) → Xem tại `/trips/[id]`.

```mermaid
sequenceDiagram
    actor User as Traveler
    participant FE as /trips/new (React)
    participant API as Next.js API Routes
    participant AI as OpenAI / Places / Routes
    participant Val as Constraint Validator
    participant DB as Neon PostgreSQL

    User->>FE: Nhập mô tả chuyến đi bằng ngôn ngữ tự nhiên
    FE->>API: POST /api/trip-requirements/analyze
    API->>AI: Structured JSON extraction
    AI-->>API: 7 trường + sourceText
    API-->>FE: Kết quả đã xác minh (không ghi đè ô đã nhập)
    User->>FE: Chọn nơi xuất phát & bấm Tạo đề xuất
    FE->>API: POST /api/trip-proposals
    API->>DB: Đọc Destination công khai + OpeningDays
    API->>AI: Stadia / Google Routes (outbound, transfer, return) + Open-Meteo
    API->>Val: validatePlannerDays + optimizeJourneyForWeather
    Val-->>API: PASS / VIOLATION / INSUFFICIENT_DATA
    API-->>FE: Đề xuất sơ bộ + bản đồ + cảnh báo
    User->>FE: Bấm Xác nhận & Lưu chuyến đi
    FE->>API: POST /api/trips (Idempotency-Key)
    API->>API: Preflight replay -> Re-fetch DB & Routes (ngoài tx) -> Revalidate
    API->>DB: $transaction: recheck coords & user -> Insert Trip/Days/Visits/IdempotencyRecord
    alt Commit thành công
        DB-->>API: tripId
        API-->>FE: 200 SUCCESS -> Chuyển /trips/[id]
    else Lỗi mạng / DB không rõ
        API-->>FE: 503 UNKNOWN (retryWithSameKey: true)
        FE->>User: Giữ nguyên payload + key để thử lại an toàn
    end
```

---

## 3. Hành Trình 3: Chỉnh Sửa Chuyến Đi & Trợ Lý Trong Chuyến Đi (In-Trip)

- **Điểm bắt đầu:** `/trips/[id]` → `/trips/[id]/edit` hoặc `/trips/[id]/in-trip`.
- **Các bước:** Tải snapshot & `baseRevision` → Chỉnh sửa thủ công hoặc gửi yêu cầu cho AI Agent (`POST /api/trips/[id]/edits/ai` SSE 6 tools) hoặc Replan In-Trip với GPS/vị trí thủ công (`POST /api/trips/[id]/in-trip/replan`) → Xem trước Validator (`POST .../edits/preview` hoặc `.../in-trip/preview`) → Bấm Lưu (`POST /api/trips/[id]/edits/apply` với `Idempotency-Key` + `baseRevision`) → Nếu chuyến có nhóm bạn đồng hành, tự động phát tin nhắn hệ thống `ITINERARY_CHANGED`.

```mermaid
flowchart TD
    A["Chủ chuyến mở /trips/[id]/edit hoặc /in-trip"] --> B{"Trạng thái chuyến?"}
    B -- "COMPLETED" --> C["Chế độ chỉ đọc (409 nếu gửi ghi)"]
    B -- "UPCOMING / ONGOING" --> D["Tải EditTripClient + baseRevision + completedVisitIds"]
    D --> E{"Cách chỉnh sửa"}
    E -- "Thủ công" --> F["Thêm/Xóa/Đổi giờ -> POST .../edits/preview"]
    E -- "AI Agent" --> G["POST .../edits/ai (SSE, 6 tools, simulate_changes)"]
    E -- "In-Trip Replan" --> H["Lấy GPS hoặc ManualLocationPicker -> POST .../in-trip/replan & /preview"]
    F --> I{"Validator đạt & giữ nguyên lượt đã qua giờ?"}
    G --> I
    H --> I
    I -- "Không" --> J["Hiển thị vi phạm / yêu cầu xác nhận UNCHECKED"]
    I -- "Có" --> K["User bấm Lưu -> POST .../edits/apply (Idempotency-Key + baseRevision)"]
    K --> L["DB Transaction: CAS updatedAt -> Replace Days/Visits -> Phát SYSTEM notice nhóm đồng hành"]
```

---

## 4. Hành Trình 4: Tìm Bạn Đồng Hành & Trò Chuyện Nhóm

- **Điểm bắt đầu:** Host tại `/trips/[id]/publication` → Công khai bài mời → Member khám phá tại `/trips?tab=companions` → Tham gia → Vào `/trip-companions/[id]/group`.
- **Nhánh đặc biệt:** Nhóm đầy (`409`), bị chặn (`403`), Host đóng tuyển/rút bài/hủy nhóm (nhóm thành chỉ đọc, giữ lịch sử, chặn xóa Trip), tin nhắn lỗi `UNKNOWN` → đối soát qua `/messages/reconcile`.

---

## 5. Hành Trình 5: Quản Trị Viên Vận Hành Kho Tri Thức RAG & Điểm Đến

- **Điểm bắt đầu:** `/admin/rag/upload` hoặc `/admin/destinations/new`.
- **Luồng RAG:** Upload file PDF/DOCX/TXT lên Vercel Blob qua presigned URL → Finalize `RagDocument (UPLOADED)` → Admin duyệt `REVIEWING → APPROVED` → Bấm Đánh chỉ mục (`POST .../index`) → Worker trích xuất, cắt chunk, gọi OpenAI Embeddings, ghi `pgvector`, hoán đổi `RagIndexPublication` → `INDEXED` → Admin xác nhận nguồn & bật `publicQaApproved = true` → Tài liệu lập tức xuất hiện trong tìm kiếm RAG.
- **Luồng Điểm đến + Editorial:** Tạo/sửa điểm đến V3 (giải mã Maps URL, upload ảnh Cloudinary 2 pha) → Mở `/admin/destinations/[id]/editorial` → Gọi AI đề xuất bố cục (`POST .../editorial/propose`) → Quality Gate xác minh bảo toàn 100% nội dung → Admin kiểm duyệt & Publish → Hiển thị công khai tại `/destinations/[id]`.
