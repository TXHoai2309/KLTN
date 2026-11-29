# 15. Tổng Hợp Sơ Đồ Kiến Trúc, Luồng Dữ Liệu & Trạng Thái (Mermaid)

## 1. Sơ Đồ Kiến Trúc Phân Tầng & Tích Hợp

```mermaid
flowchart LR
    User["Khách / Traveler / Admin"] --> NextFE["Next.js 16 App Router (36 Pages, 141 Components)"]
    NextFE -->|"SSR Direct Service Call"| Domain["31 Domain Modules"]
    NextFE -->|"HTTP / SSE / useChat"| API["105 API Route Handlers"]
    API --> Guard["RBAC-V2 Guard + Idempotency + Bounded JSON"]
    Guard --> Domain
    Domain --> Prisma["Prisma v7 + Neon Adapter"]
    Prisma --> PG[("Neon PostgreSQL + PostGIS + pgvector (54 bảng)")]
    Domain --> OpenAI["OpenAI (GPT-6* + text-embedding-3-small)"]
    Domain --> Maps["Stadia Maps / Google Routes & Places"]
    Domain --> Weather["Open-Meteo + SunCalc"]
    Domain --> Media["Cloudinary + Vercel Blob"]
```

## 2. Sơ Đồ Sequence: Quy Trình Nạp & Đánh Chỉ Mục Tài Liệu RAG

```mermaid
sequenceDiagram
    actor Admin
    participant UI as /admin/rag
    participant API as /api/admin/rag-documents/*
    participant Blob as Vercel Blob (Private)
    participant Worker as rag-index-worker.ts
    participant OAI as OpenAI Embeddings
    participant DB as PostgreSQL (pgvector)

    Admin->>UI: Chọn file PDF/DOCX/TXT (<= 20 MiB)
    UI->>API: POST /upload-url -> Presigned PUT URL (5m)
    UI->>Blob: PUT file nhị phân
    UI->>API: POST /rag-documents (finalize, Idempotency-Key)
    API->>DB: Kiểm tra cấu trúc file -> Lưu RagDocument (UPLOADED)
    Admin->>API: POST /[id]/actions (REVIEW -> APPROVE)
    Admin->>API: POST /[id]/index (Idempotency-Key)
    API->>Worker: Tạo RagIndexJob (lease 120s, heartbeat 40s)
    Worker->>Blob: Tải file gốc
    Worker->>Worker: Trích xuất (PDF/DOCX/TXT) -> Chuẩn hóa NFC -> Chunking 1600/200 -> Parse Citations
    Worker->>DB: Lưu RagContentVersion, RagIndexGeneration (BUILDING), RagChunk
    loop Từng batch <= 32 chunks / 16k tokens
        Worker->>DB: Ghi pendingBatchIndexes
        Worker->>OAI: POST /v1/embeddings (text-embedding-3-small, 1536d)
        OAI-->>Worker: Vectors
        Worker->>DB: $transaction: Lưu RagChunkEmbedding + xóa pendingBatchIndexes
    end
    Worker->>DB: Chuyển Generation -> READY, swap RagIndexPublication, Job -> COMPLETED
    Admin->>API: POST /[id]/actions (ENABLE_PUBLIC_QA + confirmedSourceReview)
    API->>DB: publicQaApproved = true (mở vào truy xuất Q&A)
```

## 3. Sơ Đồ Trạng Thái: Vòng Đời Bài Mời Bạn Đồng Hành (Trip Companions)

```mermaid
stateDiagram-v2
    [*] --> PUBLIC_OPEN: Host POST /trips/[id]/publication (chuyến UPCOMING)
    PUBLIC_OPEN --> PUBLIC_FULL: Số ACTIVE == additionalCapacity
    PUBLIC_FULL --> PUBLIC_OPEN: Thành viên rời/bị chặn hoặc Host tăng sức chứa
    PUBLIC_OPEN --> PUBLIC_CLOSED: Host tắt recruitmentOpen
    PUBLIC_CLOSED --> PUBLIC_OPEN: Host mở lại (nếu chưa khởi hành)
    PUBLIC_OPEN --> WITHDRAWN: Host rút bài khỏi công khai
    PUBLIC_CLOSED --> WITHDRAWN: Host rút bài
    WITHDRAWN --> PUBLIC_OPEN: Host công khai lại (nếu chưa khởi hành)
    PUBLIC_OPEN --> DEPARTED: Đến/qua ngày startDate (Asia/Ho_Chi_Minh)
    DEPARTED --> COMPLETED: Hết durationDays hoặc Host đánh dấu hoàn thành
    PUBLIC_OPEN --> CANCELED: Host POST /cancel (bất biến qua DB Trigger)
    PUBLIC_CLOSED --> CANCELED: Host POST /cancel
    WITHDRAWN --> CANCELED: Host POST /cancel
    CANCELED --> [*]: Nhóm chỉ đọc, giữ lịch sử chat, chặn xóa Trip gốc
```

## 4. Sơ Đồ Sequence: Hợp Đồng Ghi Idempotency `SUCCESS / FAILED / UNKNOWN`

```mermaid
sequenceDiagram
    participant Client as Client (mutation-client.ts)
    participant API as Route Handler + idempotency.ts
    participant DB as PostgreSQL (IdempotencyRecord + Domain)

    Client->>API: POST/PATCH + Header Idempotency-Key + Payload
    API->>API: Tính requestHash = SHA-256(canonical JSON)
    API->>DB: Preflight tra cứu (scope, key)
    alt Đã có bản ghi cùng requestHash
        DB-->>API: responseJson
        API-->>Client: 200 SUCCESS (Idempotency-Replayed: true)
    else Đã có bản ghi khác requestHash
        API-->>Client: 409 FAILED (IDEMPOTENCY_KEY_REUSED)
    else Chưa có bản ghi
        API->>DB: $transaction: Insert IdempotencyRecord + Domain Write + Update responseJson
        alt Commit thành công
            DB-->>API: Committed
            API-->>Client: 200 SUCCESS
        else Lỗi nghiệp vụ (AppError)
            API-->>Client: 4xx FAILED (rollback)
        else Lỗi mạng / DB bất ngờ
            API-->>Client: 503 UNKNOWN (retryWithSameKey: true)
            Note over Client: Giữ nguyên key + payload, KHÔNG báo thành công giả
            Client->>API: Gửi lại đúng Idempotency-Key + Payload
        end
    end
```
