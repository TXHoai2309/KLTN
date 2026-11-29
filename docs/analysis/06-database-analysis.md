# 06. Phân Tích Toàn Bộ Cơ Sở Dữ Liệu

- **Hệ quản trị CSDL:** PostgreSQL (Neon Serverless via `@prisma/adapter-neon`), ORM **Prisma v7** (`packages/db/prisma/schema/*.prisma`, 23 file schema, **54 bảng/models**, **21 enums**, **54 migrations**).
- **Extensions đã bật trong migration (`20261001120226_enable_postgis_pgvector`):** `postgis` và `vector` (`pgvector`).
- **Row Level Security (RLS):** **Không có** RLS ở tầng PostgreSQL — toàn bộ phân quyền & kiểm tra ownership được thực thi tại tầng server code.
- **Lưu ý xác minh:** Phân tích dựa hoàn toàn trên schema & migrations trong repository; **chưa kết nối trực tiếp tới database production** để xác minh trạng thái migration thực tế (theo `docs/ai-progress.md` dòng 5944, migration `20261122120000_trip_nearby_suggestion` từng được ghi nhận chưa apply trên một số môi trường).

## 1. Danh Mục Toàn Bộ 54 Bảng Theo Nhóm Nghiệp Vụ

### A. Xác thực, Quản trị Người dùng & Idempotency (6 bảng)
| Model | Bảng (`@@map`) | PK / Unique / Index chính | Nguồn tạo | Vai trò |
|---|---|---|---|---|
| `User` | `user` | PK `id`; UQ `[email]`; IDX `[role, status]` | User / System | Tài khoản (`TRAVELER`/`ADMIN`, `ACTIVE`/`LOCKED`, `lockedAt`, `lockReason`) |
| `Session` | `session` | PK `id`; UQ `[token]`; IDX `[userId]`; FK `userId` (Cascade) | Better Auth | Phiên đăng nhập; được bảo vệ bởi trigger `session_requires_active_user` |
| `Account` | `account` | PK `id`; IDX `[userId]`; FK `userId` (Cascade) | Better Auth | Thông tin đăng nhập email/password |
| `Verification` | `verification` | PK `id`; IDX `[identifier]` | Better Auth | Token xác minh của Better Auth |
| `AdminAuditEvent` | `admin_audit_event` | PK `id`; FKs `actorId`, `targetUserId` (Restrict) | Admin/System | Nhật ký bất biến các thao tác `ROLE_CHANGED`, `USER_LOCKED`, `USER_UNLOCKED`, `SESSION_REVOKED` |
| `IdempotencyRecord` | `idempotency_record` | PK `id`; UQ `[scope, key]` | System | Lưu `requestHash` (SHA-256) và `responseJson` cho hợp đồng ghi `SUCCESS/FAILED/UNKNOWN` |

### B. Điểm đến, Biên tập Tạp chí, Văn hóa & Hồ sơ Nội dung (11 bảng)
| Model | Bảng (`@@map`) | PK / Unique / Quan hệ chính | Nguồn tạo | Vai trò |
|---|---|---|---|---|
| `Destination` | `destination` | PK `id`; IDX `[area]`, `[category]`, `[visibility]`; soft-delete `deletedAt` | Admin | Điểm đến Hà Giang (tọa độ, thời lượng gợi ý/tối thiểu, `isOutdoor`, `visibility`, giá vé, ghi chú) |
| `OpeningDay` | `opening_day` | PK `id`; UQ `[destinationId, dayOfWeek]`; FK `destinationId` (Cascade) | Admin | Trạng thái mở cửa theo thứ (`OPEN`/`CLOSED`/`UNKNOWN`) |
| `OpeningInterval` | `opening_interval` | PK `id`; UQ `[openingDayId, opensAtMinute]`; FK (Cascade) | Admin | Khung giờ mở–đóng trong ngày (theo phút `0..1440`) |
| `DestinationEditorial` | `destination_editorial` | PK/FK `destinationId` (1-1, Restrict) | Admin / AI | Bố cục tạp chí số V1/V2 (`draft`, `published`, `previousPublished`, `contentFingerprint`) |
| `CultureContent` | `culture_content` | PK `id`; IDX `[visibility, title, id]` | Admin | Bài viết văn hóa (rich text Tiptap, liên kết N-N với `Destination`, `Area`, `Community`) |
| `CultureDestination` | `culture_destination` | Composite PK `[cultureId, destinationId]`; FKs Restrict | Admin | Bảng nối N-N tường minh giữa Văn hóa và Điểm đến |
| `Area` | `content_area` | PK `id`; UQ `name` | Admin | Danh mục khu vực/địa bàn (`LOCALITY`/`REGION`) |
| `Community` | `content_community` | PK `id`; UQ `name` | Admin | Danh mục cộng đồng dân tộc/văn hóa |
| `ContentSource` | `content_source` | PK `id`; CHECK `num_nonnulls(destinationId, cultureId) = 1` | Admin | Nguồn trích dẫn & quyền sử dụng (`websiteRights`, `indexingRights`, `openAiRights`) |
| `ContentMedia` | `content_media` | PK `id`; CHECK exclusive owner; partial UQ cover | Admin | Ảnh/media Cloudinary kèm quyền sử dụng và dấu chứng thực `ADMIN_UPLOAD_V1` |
| `RagDomainOrigin` | `rag_domain_origin` | PK `id`; UQ `ragDocumentId`; CHECK exclusive owner | Chưa dùng | **Bảng không được code ứng dụng truy vấn hoặc ghi** (chỉ định nghĩa giao diện liên kết RAG–Domain) |

### C. Yêu thích, Cấu hình Runtime, Tìm nơi Xuất phát & Bộ nhớ Traveler (6 bảng)
| Model | Bảng (`@@map`) | PK / Unique / Quan hệ chính | Nguồn tạo | Vai trò |
|---|---|---|---|---|
| `Favorite` | `favorite` | PK `id`; UQ `[userId, destinationId/cultureContentId/tripId]`; CHECK target | User | Lưu mục yêu thích đa hình (`DESTINATION`, `CULTURE_CONTENT`, `TRIP`) |
| `RuntimeConfig` | `runtime_config` | Composite PK `[scope, service]`; FK `updatedById` | Admin | Cấu hình runtime mã hóa AES-256-GCM (`APPLICATION`, `MAPS`, `QA`, `OPENAI`, `CLOUDINARY`, `STADIA`) |
| `RuntimeConfigAudit` | `runtime_config_audit` | PK `id`; IDX `[scope, createdAt DESC]` | Admin/System | Lịch sử thay đổi cấu hình runtime |
| `OriginSearchCache` | `origin_search_cache` | PK `key`; IDX `[expiresAt]` | System | Cache kết quả tìm nơi xuất phát (không chứa nhu cầu chuyến đi) |
| `OriginSearchAdmission` | `origin_search_admission` | PK `id` | System | Cổng giới hạn tốc độ bền bỉ trước khi gọi API tìm địa điểm |
| `TravelerMemory` | `traveler_memory` | PK `id`; UQ `[userId, normalizedHash]`; `embedding vector(1536)` | User / AI | Bộ nhớ ngữ nghĩa dài hạn của Traveler (`PREFERENCE`, `CONSTRAINT`, `NOTE`, tối đa 100/user) |

### D. Chuyến đi, Lịch trình, Địa điểm Ngoài & Bạn Đồng Hành (12 bảng)
| Model | Bảng (`@@map`) | PK / Unique / Quan hệ chính | Nguồn tạo | Vai trò |
|---|---|---|---|---|
| `Trip` | `trip` | PK `id`; FK `userId` (Cascade); trigger chặn xóa nếu có lịch sử nhóm | User | Chuyến đi đã lưu (`startDate`, `durationDays`, `transport`, `journeySnapshot`, `uncheckedChecks`) |
| `ItineraryDay` | `itinerary_day` | PK `id`; UQ `[tripId, dayIndex]`; FK `tripId` (Cascade) | User/System | Từng ngày trong hành trình (`dayIndex`, `localDate`) |
| `ItineraryVisit` | `itinerary_visit` | PK `id`; UQ `[dayId, order]`; CHECK đúng 1 trong `destinationId`/`externalPlaceId` | User/System | Lượt tham quan cụ thể (`startMinute`, `plannedDurationMinutes`, `order`) |
| `ExternalPlace` | `external_place` | PK `id`; UQ `[provider, providerPlaceId]`; IDX `[fetchedAt]` | System | Địa điểm ngoài danh mục (`GOOGLE_PLACES`), tuân thủ cache 30 ngày của Google ToS |
| `TripChosenLodging` | `trip_chosen_lodging` | PK `id`; UQ `[tripId, nightIndex]`; FK `externalPlaceId` | User | Chỗ nghỉ đã chọn theo từng đêm (không phải đặt phòng) |
| `TripNearbySuggestion` | `trip_nearby_suggestion` | PK `id`; IDX `[tripId, dayIndex, sortOrder]` | System/AI | Gợi ý hoạt động/buổi tối lân cận lưu kèm chuyến đi (ADR-45) |
| `TripPinnedItem` | `trip_pinned_item` | PK `id`; IDX `[tripId, sortOrder]` | User (từ AI) | Mục ghim từ chat lập kế hoạch (chuyến bay, khách sạn, bữa ăn, dự trù chi phí — ADR-47) |
| `TripEditChatMessage` | `trip_edit_chat_message` | PK `id`; IDX `[tripId, createdAt]` | User & AI | Lịch sử hội thoại chỉnh sửa chuyến đi đã lưu |
| `TripCompanionPublication` | `trip_companion_publication` | PK `id`; UQ `tripId` (1-1); trigger `canceledAt` bất biến | Host | Bài mời tìm bạn đồng hành (`visibility`, `recruitmentOpen`, `additionalCapacity`, `messageSequence`, `itineraryRevision`) |
| `TripCompanionMembership` | `trip_companion_membership` | Composite PK `[publicationId, userId]` | User/Host | Trạng thái thành viên (`ACTIVE`, `LEFT`, `BANNED`) |
| `TripCompanionMessage` | `trip_companion_message` | PK `id`; UQ `[publicationId, sequence]` | User/System | Tin nhắn nhóm có số thứ tự tăng dần (`USER` hoặc `SYSTEM` thông báo đổi lịch/hủy) |
| `TripCompanionReadMarker` | `trip_companion_read_marker` | Composite PK `[publicationId, userId]` | User | Con trỏ `lastReadSequence` phục vụ đếm tin chưa đọc |

### E. Trợ lý AI, Q&A, Chống Lạm Dụng & Dọn Dẹp (11 bảng)
| Model | Bảng (`@@map`) | PK / Unique / Quan hệ chính | Nguồn tạo | Vai trò |
|---|---|---|---|---|
| `AssistantConversation` | `assistant_conversation` | PK `id`; FK `userId` (Cascade); IDX `[expiresAt]` | User | Phiên hội thoại TripSage Chat (`/api/ai/chat`, lưu 30 ngày) |
| `AssistantMessage` | `assistant_message` | PK `id`; UQ `[conversationId, role, clientMessageId]` | User & AI | Tin nhắn (`parts` Json, chứa cả `data-tool-trace` cho Admin) |
| `AssistantPlanningWorkspace` | `assistant_planning_workspace` | PK/FK `conversationId` (1-1 `QaConversation`); trigger xóa khi tombstone | User/System | Trạng thái nhu cầu, `proposalHash`, `pendingSaveKey` của lập kế hoạch hội thoại |
| `AssistantPlanningTurn` | `assistant_planning_turn` | PK `id`; UQ `sequence`; FK `conversationId` | User & AI | Các lượt hội thoại văn bản lập kế hoạch |
| `AssistantV2SessionHead` | `assistant_v2_session_head` | PK `id` (UUID); FK `userId`; IDX `[userId, expiresAt]` | System | Metadata CAS & lease (180s) cho Agent V2 — không lưu prompt/GPS |
| `QaGuestIdentity` | `qa_guest_identity` | PK `id` (`Char(64)` SHA-256) | System | Danh tính khách ẩn danh cho Q&A công khai (hạn 7 ngày) |
| `QaConversation` | `qa_conversation` | PK `id`; UQ `[id, principalKind, principalId]` | User/Guest | Hội thoại Q&A (`SOURCE_ONLY`/`EXPANDED`, `context`, `deletedAt`) |
| `QaTurn` | `qa_turn` | PK `id`; UQ `[principalKind, principalId, key]`; partial UQ 1 `PROCESSING`/conv | User/Guest/AI | Lượt hỏi đáp có idempotency và lease (`PROCESSING`/`COMPLETED`/`FAILED`/`TOMBSTONE`) |
| `QaAbuseBucket` | `qa_abuse_bucket` | Composite PK `[scope, windowStart, windowSeconds]` | System | Bộ đếm rate-limit trượt bền bỉ (10p, 1h, 24h) |
| `QaAbuseLease` | `qa_abuse_lease` | PK `turnId`; IDX `[leaseUntil]` | System | Lease đồng thời theo mạng HMAC (`networkId`) |
| `QaCleanupState` | `qa_cleanup_state` | PK `id` (SmallInt, CHECK `id = 1`) | System (cron) | Trạng thái điều phối dọn dẹp dữ liệu Q&A hết hạn |

### F. Kho Tài Liệu RAG, Đánh Chỉ Mục, Embeddings & Trích Dẫn (8 bảng)
| Model | Bảng (`@@map`) | PK / Unique / Quan hệ chính | Nguồn tạo | Vai trò |
|---|---|---|---|---|
| `RagDocument` | `rag_document` | PK `id`; UQ `storagePath`; IDX `[status, publicQaApproved]` | Admin | Metadata file PDF/DOCX/TXT trên Vercel Blob, trạng thái duyệt & `publicQaApproved` |
| `RagContentVersion` | `rag_content_version` | PK `id`; UQ `[ragDocumentId, identityHash]` | System | Snapshot nội dung đã trích xuất/chuẩn hóa bất biến |
| `RagIndexGeneration` | `rag_index_generation` | PK `id`; UQ `[ragDocumentId, generationKey]` | System | Thế hệ chỉ mục (`BUILDING` → `READY`, `embeddingDimensions = 1536`) |
| `RagChunk` | `rag_chunk` | PK `id`; UQ `[generationId, index]`, `[generationId, chunkHash]` | System | Đoạn văn bản đã cắt kèm `refs` và `locators` |
| `RagChunkEmbedding` | `rag_chunk_embedding` | PK `id`; UQ `chunkId`; `embedding vector(1536)` | System | Vector 1536 chiều `pgvector` + `vectorHash` + `tokenCount` |
| `RagIndexPublication` | `rag_index_publication` | PK `id`; UQ `ragDocumentId`, `generationId` | System | Con trỏ nguyên tử chỉ định generation đang phát hành cho truy xuất |
| `RagIndexJob` | `rag_index_job` | PK `id`; UQ `[idempotencyScope, idempotencyKey]`, `leaseToken` | Admin/System | Máy trạng thái job đánh chỉ mục có lease & `pendingBatchIndexes` |
| `RagCitationBundle` | `rag_citation_bundle` | PK `id`; UQ `[generationId, parserVersion]` | System | Danh mục trích dẫn nguồn gốc đã phân tích từ tài liệu |

## 2. 4 PostgreSQL Triggers Đang Hoạt Động
1. `session_requires_active_user` (`BEFORE INSERT OR UPDATE ON session`): khóa `user FOR SHARE`, chặn tạo/cập nhật phiên nếu `status <> 'ACTIVE'`.
2. `erase_assistant_planning_on_tombstone` (`AFTER UPDATE OF deletedAt ON qa_conversation`): tự động xóa `assistant_planning_workspace` và gỡ `needs` trong `idempotency_record` khi hội thoại bị xóa.
3. `trip_companion_history_delete_guard` (`BEFORE DELETE ON trip`): chặn xóa `Trip` nếu `trip_companion_publication` từng có thành viên (`everHadMembers = true`) hoặc đã có tin nhắn (`messageSequence > 0`).
4. `trip_companion_terminal_cancellation` (`BEFORE UPDATE ON trip_companion_publication`): khóa bất biến `canceledAt` một khi đã hủy.

## 3. Lưu Ý Về Index & Độ Khớp Schema
- **Không có HNSW/IVFFlat vector index** trong 54 migration hiện tại: truy vấn `pgvector` trên `rag_chunk_embedding` và `traveler_memory` hiện chạy quét chính xác (exact scan) — phù hợp quy mô KLTN vừa/nhỏ nhưng cần bổ sung HNSW khi dữ liệu lớn.
- **Bảng chưa được code sử dụng:** Duy nhất `RagDomainOrigin` (`rag_domain_origin`) chưa có nơi đọc/ghi trong `apps/web/src`. Toàn bộ 53 bảng còn lại đều đang được sử dụng.
- **Không phát hiện lỗi lệch tên cột/bảng** giữa Prisma schema và câu lệnh truy vấn trong mã nguồn.

## 4. Sơ Đồ ERD (Mermaid — Cốt Lõi Theo Schema Thực Tế)

```mermaid
erDiagram
    User ||--o{ Session : has
    User ||--o{ Account : has
    User ||--o{ Favorite : creates
    User ||--o{ Trip : owns
    User ||--o{ TravelerMemory : owns
    User ||--o{ AssistantConversation : owns
    User ||--o{ AssistantV2SessionHead : owns
    User ||--o{ TripCompanionMembership : joins
    User ||--o{ TripCompanionMessage : authors
    User ||--o{ AdminAuditEvent : targets

    Destination ||--o{ OpeningDay : has
    OpeningDay ||--o{ OpeningInterval : contains
    Destination ||--o| DestinationEditorial : has_layout
    Destination ||--o{ ContentSource : cites
    Destination ||--o{ ContentMedia : displays
    Destination ||--o{ CultureDestination : linked
    CultureContent ||--o{ CultureDestination : linked
    Destination ||--o{ Favorite : favorited
    CultureContent ||--o{ Favorite : favorited
    Trip ||--o{ Favorite : favorited

    Trip ||--o{ ItineraryDay : contains
    ItineraryDay ||--o{ ItineraryVisit : schedules
    Destination |o--o{ ItineraryVisit : visited_at
    ExternalPlace |o--o{ ItineraryVisit : external_stop
    Trip ||--o{ TripChosenLodging : selects
    ExternalPlace ||--o{ TripChosenLodging : lodging_ref
    Trip ||--o{ TripNearbySuggestion : suggests
    Trip ||--o{ TripPinnedItem : pins
    Trip ||--o{ TripEditChatMessage : logs_edit_chat

    Trip ||--o| TripCompanionPublication : publishes
    TripCompanionPublication ||--o{ TripCompanionMembership : has_members
    TripCompanionPublication ||--o{ TripCompanionMessage : has_chat
    TripCompanionPublication ||--o{ TripCompanionReadMarker : tracks_read

    AssistantConversation ||--o{ AssistantMessage : contains
    QaConversation ||--o{ QaTurn : contains
    QaConversation ||--o| AssistantPlanningWorkspace : owns_workspace
    AssistantPlanningWorkspace ||--o{ AssistantPlanningTurn : logs_turns

    RagDocument ||--o{ RagContentVersion : extracts
    RagDocument ||--o{ RagIndexGeneration : builds
    RagDocument ||--o| RagIndexPublication : publishes
    RagDocument ||--o{ RagIndexJob : queues
    RagIndexGeneration ||--o{ RagChunk : splits
    RagChunk ||--o| RagChunkEmbedding : embeds
    RagIndexGeneration ||--o{ RagCitationBundle : parses
```
