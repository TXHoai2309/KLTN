# 12. Danh Mục Toàn Bộ API Endpoints (105 Files / 139 HTTP Handlers)

Toàn bộ `route.ts` trong `apps/web/src/app/api/**` đã được kiểm kê và đối chiếu với nơi gọi từ Frontend (`apps/web/src`).

## 1. Tài khoản, Xác thực & Hệ thống (5 routes)
| Method | Endpoint | Chức năng | Auth / Role | Service | DB / External | Trạng thái gọi |
|---|---|---|---|---|---|---|
| GET, POST | `/api/auth/[...all]` | Better Auth (đăng nhập/ký/session) | Public / Session | `toNextJsHandler(auth)` | `User`, `Session`, `Account`, `Verification` | FE (`authClient`) |
| POST | `/api/session/logout` | Đăng xuất xác minh xóa DB | Session (**thiếu Origin CSRF**) | `strictLogout` | Better Auth + `Session` | FE (`UserMenu`, `AccountProfile`) |
| GET, PATCH | `/api/account` | Đọc / đổi tên hiển thị tài khoản | Auth (self), PATCH có `Idempotency-Key` | `getAccount`, `updateAccount` | `User`, `IdempotencyRecord` | FE (`account-client.ts`) |
| GET | `/api/health` | Kiểm tra sức khỏe ứng dụng | Public | `getHealthStatus` | Không | Infra / Healthcheck |
| GET | `/api/internal/qa-cleanup` | Dọn dẹp Q&A & Assistant hết hạn (`maxDuration=60`) | Bearer `CRON_SECRET` + DB host pin | `createQaCleanupHandler` | `Qa*`, `AssistantConversation` | Nội bộ (GitHub Actions Cron) |

## 2. Khám phá Công khai, Bản đồ, Thời tiết & Yêu thích (12 routes)
| Method | Endpoint | Chức năng | Auth / Role | Service | DB / External | Trạng thái gọi |
|---|---|---|---|---|---|---|
| GET | `/api/destinations` | Tìm/lọc danh sách điểm đến công khai | Public | `publicLocationResponse` | `Destination`, `Area`, `ContentMedia` | FE (`destination-search-client.ts`) |
| GET | `/api/destinations/[id]` | Chi tiết điểm đến công khai (410 nếu ẩn) | Public | `publicDestinationResponse` | `Destination`, `OpeningDay`, `Culture*` | FE (`add-visit-drawer.tsx`) |
| GET | `/api/destinations/[id]/weather` | Dự báo 16 ngày + giờ mặt trời | Public | `destinationWeatherResponse` | `Destination`, Open-Meteo, SunCalc | FE (`destination-weather-card.tsx`) |
| GET | `/api/culture` | Danh sách bài văn hóa công khai | Public | `publicCultureResponse` | `CultureContent` | Chưa gọi từ FE (SSR gọi trực tiếp) |
| GET | `/api/culture/[idOrSlug]` | Chi tiết bài văn hóa công khai | Public | `publicCultureDetailResponse` | `CultureContent`, `Destination` | Chưa gọi từ FE (SSR gọi trực tiếp) |
| GET | `/api/maps/config` | Lấy provider bản đồ (`STADIA`/`GOOGLE`) & Map ID | Public | `mapSettings` | `RuntimeConfig` / env | FE (`map-renderer.ts`) |
| GET | `/api/favorites` | Danh sách yêu thích của tôi | Traveler/Admin | `favoritesResponse` | `Favorite`, `Destination`, `Culture`, `Trip` | FE (`favorite-client.ts`) |
| DELETE | `/api/favorites/[targetType]` | Xóa yêu thích theo `favoriteId` (US-16) | Traveler/Admin, Origin, Idempotency | `removeFavoriteResponse` (`favorite`) | `Favorite`, `IdempotencyRecord` | FE (`favorite-client.ts`) |
| PUT, DELETE | `/api/favorites/[targetType]/[targetId]` | Thêm / xóa yêu thích theo target (US-15) | Traveler/Admin, Idempotency (**thiếu Origin**) | `add/removeFavoriteResponse` (`favorites`) | `Favorite`, target tables | FE (`favorite-mutation-logic.ts`) |
| GET | `/api/favorites/status` | Kiểm tra trạng thái yêu thích 1 mục | Traveler/Admin | `favoriteStatusResponse` | `Favorite` | FE (`favorite-status-client.ts`) |
| GET | `/api/favorites/status/batch` | Kiểm tra trạng thái yêu thích tối đa 50 mục | Traveler/Admin | `favoriteStatusesResponse` | `Favorite` | FE (`favorite-status-client.ts`) |

## 3. AI, RAG Q&A, TripSage Chat, Agent V2 & Memory (11 routes)
| Method | Endpoint | Chức năng | Auth / Role | Service | DB / External | Trạng thái gọi |
|---|---|---|---|---|---|---|
| POST | `/api/ai/session` | Cấp cookie danh tính Guest Q&A | Public, Origin | `qaRuntime.principal.bootstrap` | `QaGuestIdentity` | FE (`use-assistant-session.ts`) |
| DELETE | `/api/ai/session` | Thu hồi phiên Guest Q&A | Guest cookie, Origin | `resolver.revoke` | `QaGuestIdentity` | **Unused / Orphaned** |
| POST | `/api/ai/ask` | Hỏi đáp RAG / Thời tiết (`maxDuration=60`) | Guest/User, Origin, Idempotency | `qaHttp.ask` | `Qa*`, `Rag*`, OpenAI, Open-Meteo | FE (`assistant-http-transport.ts`) |
| GET | `/api/ai/conversations` | Danh sách hội thoại Q&A | Guest/User | `qaHttp.listConversations` | `QaConversation` | FE (`assistant-conversation-client.ts`) |
| GET, PATCH, DELETE | `/api/ai/conversations/[id]` | Đọc / đổi tên / đổi `knowledgeMode` / xóa Q&A | Guest/User (owner) | `qaHttp.conversation` / `rename` | `QaConversation`, `QaTurn`, `AssistantPlanning*` | FE (`assistant-conversation-client.ts`) |
| GET | `/api/ai/conversations/[id]/turns` | Chỉ đọc danh sách lượt Q&A | Guest/User (owner) | `qaHttp.conversationTurns` | `QaTurn` | **Unused / Orphaned** |
| POST | `/api/ai/planning` | Lập kế hoạch Agent V2 (JSON/SSE, `maxDuration=120`) | Traveler/Admin, Origin, Idempotency | `planningResponse` | `AssistantPlanning*`, `AssistantV2SessionHead`, OpenAI, Routes | FE (`assistant-v2-client.ts`) |
| POST | `/api/ai/chat` | TripSage Chat streaming (`maxDuration=300`) | Traveler/Admin, Origin | `tripsageChatResponse` | `Assistant*`, `TravelerMemory`, `Rag*`, OpenAI, Places, SerpApi, Firecrawl | FE (`tripsage-chat-client.tsx`) |
| GET, DELETE | `/api/ai/assistant-conversations` | Danh sách / xóa toàn bộ hội thoại TripSage | Traveler/Admin | `assistantConversationsResponse` | `AssistantConversation`, `AssistantMessage` | FE (`assistant-unified-history.ts`) |
| GET, PATCH, DELETE | `/api/ai/assistant-conversations/[id]` | Đọc / đổi tên / xóa 1 hội thoại TripSage | Traveler/Admin (owner) | `assistantConversationsResponse` | `AssistantConversation`, `AssistantMessage` | FE (`assistant-unified-history.ts`) |
| GET, DELETE | `/api/ai/memories` & `/api/ai/memories/[id]` | Đọc / xóa toàn bộ hoặc 1 bộ nhớ Traveler | Traveler/Admin (owner), Idempotency | `memoriesResponse` | `TravelerMemory`, `IdempotencyRecord` | FE (`tripsage-memory-panel.tsx`) |

## 4. Lập Kế Hoạch, Lưu, Quản Lý, Sửa Chuyến Đi & In-Trip (24 routes)
| Method | Endpoint | Chức năng | Auth / Role | Service | DB / External | Trạng thái gọi |
|---|---|---|---|---|---|---|
| POST | `/api/trip-requirements/analyze` | AI trích xuất 7 trường nhu cầu (`maxDuration=20`) | Traveler/Admin, Origin | `analyzePreferencesResponse` | OpenAI | FE (`preference-extraction-client.ts`) |
| POST | `/api/trip-requirements/check` | Kiểm tra đầy đủ & sẵn sàng nhu cầu | Traveler/Admin, Origin | `checkTripRequirementResponse` | `Destination` | FE (`trip-requirement-check-client.ts`) |
| POST | `/api/trip-requirements/evaluate` | Đánh giá nhu cầu (hợp đồng cũ) | Traveler/Admin, Origin | `evaluateTripRequirementResponse` | `Destination` | **Unused / Orphaned** |
| POST | `/api/trip-origins/search` | Tìm địa chỉ/POI điểm xuất phát | Traveler/Admin, Origin | `originSearchResponse` | `OriginSearch*`, Google Places / Nominatim | FE (`trip-origin-search-client.ts`) |
| POST | `/api/trip-origins/validate` | Xác thực tọa độ điểm xuất phát trong VN | Traveler/Admin, Origin | `validateOriginResponse` | Vietnam GeoJSON | FE (`trip-origin-client.ts`) |
| POST | `/api/trip-proposals` | Sinh đề xuất & kiểm tra ràng buộc (`maxDuration=90`) | Traveler/Admin, Origin | `plannerResponse` | `Destination`, Routes API, Open-Meteo | FE (`trip-planner-client.ts`) |
| POST | `/api/trip-weather` | Thời tiết theo ngày, điểm dừng & dọc chặng | Traveler/Admin, Origin | `tripWeatherResponse` | `Destination`, Open-Meteo, SunCalc | FE (`trip-weather-state.tsx`) |
| POST | `/api/trips/validate` | Xem trước kết quả Constraint Validator | Traveler/Admin, Origin | `previewTripValidationResponse` | `Destination`, Routes API | FE (`trip-save-client.ts`) |
| GET, POST | `/api/trips` | Danh sách chuyến / Lưu chuyến mới (Idempotent) | Traveler/Admin, Origin, Idempotency | `listTripsResponse`, `saveTripResponse` | `Trip*`, `ExternalPlace`, Routes API | POST: FE; GET: SSR trực tiếp |
| GET, DELETE | `/api/trips/[id]` | Chi tiết / Xóa chuyến (chặn nếu có lịch sử nhóm) | Owner, Origin, Idempotency | `tripDetailResponse`, `tripManagementResponse` | `Trip`, `TripCompanionPublication` | DELETE: FE; GET: SSR trực tiếp |
| GET | `/api/trips/[id]/calendar` | Xuất file lịch `.ics` | Owner | `tripCalendarResponse` | `Trip`, `RuntimeConfig` | FE (`trips-view.tsx`) |
| PATCH | `/api/trips/[id]/completion` | Đánh dấu hoàn thành chuyến đi | Owner, Origin, Idempotency | `tripManagementResponse` | `Trip`, `IdempotencyRecord` | FE (`trip-management-client.ts`) |
| POST | `/api/trips/[id]/pins` | Ghim mục vào chuyến đi | Owner, Origin, Idempotency | `tripPinResponse` | `TripPinnedItem`, `IdempotencyRecord` | FE (`trip-management-client.ts`) |
| GET | `/api/trips/[id]/edits/snapshot` | Đọc snapshot & `baseRevision` hiện tại | Owner | `getEditSnapshotResponse` | `Trip`, `Itinerary*`, `ExternalPlace` | FE (`trip-edit-client.ts`) |
| POST | `/api/trips/[id]/edits/preview` | Chạy thử Validator cho bản sửa | Owner, Origin | `previewEditResponse` | `Trip`, `Destination`, Routes API | FE (`trip-edit-client.ts`) |
| POST | `/api/trips/[id]/edits/apply` | Áp dụng chỉnh sửa (CAS + Idempotency + notice) | Owner, Origin, Idempotency | `applyEditResponse` | `Trip*`, `TripCompanionMessage`, Routes | FE (`trip-edit-client.ts`, `in-trip-client.ts`) |
| POST | `/api/trips/[id]/edits/ai` | AI Agent 6 tools chỉnh sửa (`maxDuration=300`) | Owner, Origin | `aiEditResponse` | `Trip`, `Destination`, `Rag*`, OpenAI, Routes | FE (`trip-edit-client.ts`) |
| GET, POST, DELETE | `/api/trips/[id]/edits/ai/messages` | Đọc / ghi / xóa lịch sử chat sửa chuyến | Owner, Origin | `*TripEditChatMessagesResponse` | `TripEditChatMessage` | POST/DELETE: FE; GET: SSR trực tiếp |
| POST | `/api/trips/[id]/in-trip/preview` | Kiểm tra ràng buộc In-Trip (+ chặng vị trí hiện tại) | Owner, Origin | `previewInTripResponse` | `Trip`, `Destination`, Routes API | FE (`in-trip-client.ts`) |
| POST | `/api/trips/[id]/in-trip/replan` | AI tái lập kế hoạch In-Trip (**thiếu `maxDuration`**) | Owner, Origin | `replanResponse` | `Trip`, `Destination`, OpenAI | FE (`in-trip-client.ts`) |
| POST | `/api/trips/[id]/journey/preview` & `/apply` | Xem trước / lưu chỉnh sửa điểm xuất phát & giờ đi/về | Owner, Origin, Idempotency | `journeyEditResponse` | `Trip`, `Itinerary*`, Routes API | FE (`trip-journey-edit-client.ts`) |
| GET, POST | `/api/trips/[id]/publication` & `/preview` | Đọc / xem trước / công khai bài Bạn đồng hành | Owner, Origin, Idempotency | `companionPublication/PreviewResponse` | `Trip`, `TripCompanionPublication` | FE (`companion-client.ts`) |

## 5. Bạn Đồng Hành & Trò Chuyện Nhóm (17 routes)
| Method | Endpoint | Chức năng | Auth / Role | Service | Trạng thái gọi |
|---|---|---|---|---|---|
| GET | `/api/trip-companions` | Khám phá bài mời công khai | Public | `companionCollectionResponse("public")` | FE (`companion-client.ts`) |
| GET | `/api/trip-companions/mine`, `/joined`, `/unread` | Bài tôi đăng / đã tham gia / số tin chưa đọc | Traveler/Admin | `companionCollectionResponse`, `getCompanionUnread` | FE (`companion-client.ts`) |
| GET | `/api/trip-companions/[id]`, `/viewer` | Chi tiết bài công khai / vai trò người xem | Public / Optional Auth | `publicCompanionResponse`, `companionViewerResponse` | FE (`companion-client.ts`) |
| POST | `/api/trip-companions/[id]/join`, `/leave` | Tham gia / rời nhóm (Idempotent) | Traveler/Member, Origin, Idempotency | `companionJoinResponse`, `leaveCompanion` | FE (`companion-client.ts`) |
| GET | `/api/trip-companions/[id]/group`, `/members` | Lịch trình sống & danh sách thành viên nhóm | Host / Active Member | `companionGroupResponse`, `getCompanionMembers` | FE (`companion-client.ts`) |
| GET, PATCH | `/api/trip-companions/[id]/management` | Đọc / cập nhật tuyển, sức chứa, ẩn bài (CAS) | Host only, Origin, Idempotency | `get/updateCompanionManagement` | FE (`companion-client.ts`) |
| POST | `/api/trip-companions/[id]/cancel` | Hủy nhóm (bất biến, phát tin `SYSTEM`) | Host only, Origin, Idempotency | `cancelCompanion` | FE (`companion-client.ts`) |
| POST | `/api/trip-companions/[id]/members/[userId]/ban` | Chặn thành viên khỏi nhóm | Host only, Origin, Idempotency | `banCompanionMember` | FE (`companion-client.ts`) |
| GET, POST | `/api/trip-companions/[id]/messages` | Lịch sử chat / gửi tin nhắn (Idempotent) | Host / Active Member | `companionHistory/SendResponse` | FE (`companion-client.ts`) |
| GET | `/api/trip-companions/[id]/messages/delta` | Polling tin nhắn mới theo cursor `after` | Host / Active Member | `getCompanionDelta` | FE (`companion-client.ts`) |
| POST | `/api/trip-companions/[id]/messages/reconcile` | Đối soát tin nhắn khi gặp lỗi `UNKNOWN` | Host / Active Member | `reconcileCompanionMessage` | FE (`companion-client.ts`) |
| POST | `/api/trip-companions/[id]/read` | Cập nhật mốc đã đọc (`lastReadSequence`) | Host / Active Member | `markCompanionRead` | FE (`companion-client.ts`) |

## 6. Quản Trị Hệ Thống — Admin CMS (36 routes, 100% yêu cầu `ADMIN`)
- **Điểm đến & Ảnh & Editorial (13 routes):** `GET/POST /api/admin/destinations`, `GET/PATCH/DELETE /api/admin/destinations/[id]`, `POST .../restore`, `PATCH .../visibility`, `GET/PATCH .../editorial`, `POST .../editorial/propose` (`maxDuration=270`), `GET /api/admin/destination-images/configuration`, `POST .../images/intents`, `POST .../images/upload` (`maxDuration=60`), `GET /api/admin/destinations/address`, `POST /api/admin/destinations/resolve-maps`, cộng **2 route chưa dùng**: `GET .../destinations/[id]/images`, `POST .../destinations/[id]/images/review`.
- **Văn hóa & Taxonomy (5 routes):** `GET/POST /api/admin/content-taxonomy`, `GET/POST /api/admin/culture`, `GET/PATCH /api/admin/culture/[id]`, `PATCH .../visibility`, `GET /api/admin/culture/destination-lookup`.
- **Tài liệu RAG & Đánh chỉ mục (8 routes):** `GET/POST /api/admin/rag-documents`, `POST .../upload-url`, `GET/DELETE .../[id]`, `POST .../[id]/actions`, `GET .../[id]/file`, `GET/POST .../[id]/index` (`maxDuration=300`), `POST .../[id]/restore`, cộng **1 route chưa dùng**: `POST /api/admin/rag-documents/bulk-public-qa`.
- **Người dùng & Kiểm toán (8 routes):** `GET /api/admin/users`, `GET .../statistics`, `GET .../[id]`, `GET .../[id]/audit-logs`, `POST .../[id]/lock`, `POST .../[id]/unlock`, `POST .../[id]/revoke-sessions`, `PATCH .../[id]/role`.
- **Cấu hình Runtime & AI Trace (3 routes):** `GET/PATCH/POST /api/admin/settings` (PATCH/POST kiểm tra lỏng `if (origin)`), `GET /api/admin/settings/models`, `GET /api/admin/assistant-traces/[id]`.
