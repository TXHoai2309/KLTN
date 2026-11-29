# 04. Phân Tích Kiến Trúc Frontend

- **Phạm vi đã đọc:** 354 file production (`packages/ui/src`: 19, `apps/web/src/lib`: 32, `apps/web/src/app` ngoài `api`: 162, `apps/web/src/components`: 141).
- **Cấu trúc đặc biệt của App Router:** 36 `page.tsx`, 6 `layout.tsx`, 10 `loading.tsx`, 8 `error.tsx`, 4 `not-found.tsx`.

## 1. Hệ Thống Routing & Layout

### Root Layout (`apps/web/src/app/layout.tsx`)
- Tải font `Geist`, `Geist_Mono`, `Be_Vietnam_Pro`, `Lora` và các stylesheet toàn cục (`index.css`, `editorial*.css`, `map.css`, `assistant*.css`, `maplibre-gl/dist/maplibre-gl.css`).
- Cây Provider: `<ThemeProvider>` (`next-themes`) → `<AuthRequiredProvider>` → `<GlobalAssistantProvider>` + `<Toaster>` (`sonner`).
- Bố cục trang chính: `<div className="grid grid-rows-[auto_1fr] min-h-svh"><Header />{children}</div>`.

### 5 Nested Layouts
- `/destinations/[id]/layout.tsx` (`detail.css`)
- `/explore/layout.tsx` (`Be_Vietnam_Pro` + `Noto_Serif`, `.explore-shell`)
- `/favorites/layout.tsx` (`Be_Vietnam_Pro` + `Noto_Serif`, `.favorites-shell`)
- `/trips/layout.tsx` (`trip-planner.css`, `trips.css`, `companion.css`)
- `/trips/new/layout.tsx` (`trip-form.css`, `trip-planning-layout.css`, `trip-sentence-builder.css`)

### Bản Đồ 36 Page Routes (Mọi `page.tsx` đều là Server Component)
- **Công khai (Public):** `/`, `/login`, `/explore`, `/destinations/[id]`, `/assistant` (có cổng `isConfiguredQaRuntimeEnabled`), `/trip-companions/[id]`.
- **Redirect / Feature-flagged / Demo:**
  - `/assistant/plan` → redirect `/assistant` (ADR-43).
  - `/trip-companions` → redirect `/trips?tab=companions`.
  - `/culture`, `/culture/[slug]` → bị tắt bởi `mvpFeatures.culture = false` (tự động redirect).
  - `/dashboard` → trang khung rỗng tối giản (`<h1>Dashboard</h1>`), vẫn được dùng làm đích mặc định `returnTo`.
  - `/auth-context-demo` → chỉ mở ở dev (`NODE_ENV === "production"` trả `notFound()`).
- **Yêu cầu đăng nhập Traveler/Admin:** `/account`, `/favorites`, `/trips`, `/trips/new`, `/trips/[id]`, `/trips/[id]/edit`, `/trips/[id]/in-trip`, `/trips/[id]/publication`, `/trip-companions/[id]/group`, `/trip-companions/[id]/manage`.
- **Yêu cầu Admin (14 trang):** `/admin/destinations` (`new`, `[id]/edit`, `[id]/editorial`), `/admin/culture` (`new`, `[id]/edit`), `/admin/rag` (`[id]`, `upload`), `/admin/users` (`[id]`), `/admin/settings`, `/admin/assistant-traces`.

## 2. Sơ Đồ Quan Hệ `Page → Component → Hook/State → Client/Lib → API`

```mermaid
flowchart LR
    subgraph Explore["Khám phá & Điểm đến"]
        P1["/explore & /destinations/[id]"] --> C1["ExploreResults / DestinationDetail / DestinationMap / FavoriteButton"]
        C1 --> L1["destination-search-client.ts / favorite-mutation-logic.ts / map-renderer.ts"]
        L1 --> A1["GET /api/destinations, /weather, /maps/config; PUT/DELETE /api/favorites/*"]
    end

    subgraph Assistant["Trợ lý AI"]
        P2["/assistant & GlobalAssistantProvider"] --> C2["AssistantRuntimeChat -> TripsageChatClient / AssistantV2Chat / DestinationAssistantPanel"]
        C2 --> H2["useChat (@ai-sdk/react) / assistantV2Stream (SSE) / assistant-unified-history.ts"]
        H2 --> A2["POST /api/ai/chat, /api/ai/planning, /api/ai/ask, /api/ai/session; /api/ai/assistant-conversations, /memories"]
    end

    subgraph Planning["Lập & Sửa Hành Trình"]
        P3["/trips/new, /trips/[id]/edit, /in-trip"] --> C3["TripRequirementForm -> TripPlannerScreen / EditTripClient (3134 lines)"]
        C3 --> L3["preference-extraction-client, trip-planner-client, trip-save-client, trip-edit-client (SSE), in-trip-client"]
        L3 --> A3["/api/trip-requirements/*, /api/trip-origins/*, /api/trip-proposals, /api/trips/*"]
    end

    subgraph Companions["Bạn Đồng Hành"]
        P4["/trips?tab=companions & /trip-companions/[id]/*"] --> C4["CompanionDiscoveryView / IntroductionView / GroupView / ManagementView"]
        C4 --> L4["companion-client.ts + setInterval delta/unread polling"]
        L4 --> A4["/api/trip-companions/* & /api/trips/[id]/publication"]
    end

    subgraph Admin["Quản Trị CMS"]
        P5["/admin/*"] --> C5["DestinationForm, EditorialEditor, CultureForm (Tiptap), RagReviewUi, UserManagementClient, SettingsClient, TraceClient"]
        C5 --> L5["destination-client, destination-image-client, culture-client, admin-user-http-source"]
        L5 --> A5["/api/admin/*"]
    end
```

## 3. Quản Lý State, Streaming, Polling & Client Idempotency

- **Không dùng Redux/Zustand:** Toàn bộ trạng thái dùng React `useState` / `useRef` + các state machine thuần (như `edit-apply-state.ts`, `ai-edit-session.ts`, `favorite-mutation-logic.ts`, `location-flow.ts`) và 3 root contexts (`ThemeProvider`, `AuthRequiredProvider`, `GlobalAssistantProvider`).
- **Lưu trữ phía trình duyệt:**
  - `localStorage`: tùy chọn nền bản đồ (`map-config.ts`), trạng thái nháp `AssistantV2Chat`, bản nháp tạo chuyến (`trip-creation-draft.ts`).
  - `sessionStorage`: lưu phiên trang trợ lý (`assistant-page-session-store.ts`), bàn giao đăng nhập (`planning-auth-handoff.ts`), thông báo sau khi lưu Admin.
- **4 cơ chế Streaming / SSE:**
  1. `TripsageChatClient`: `useChat` (`@ai-sdk/react`) + `DefaultChatTransport` gọi `POST /api/ai/chat`.
  2. `assistant-v2-client.ts`: đọc `text/event-stream` (`step`, `delta`, `result`, `error`) từ `POST /api/ai/planning`, tự rơi về JSON nếu server trả JSON.
  3. `trip-edit-client.ts`: `streamAiTripEdit` đọc SSE từ `POST /api/trips/[id]/edits/ai`.
  4. `assistant-http-transport.ts`: `ReadableStreamDefaultReader` giới hạn 128 KB / timeout 70s cho `POST /api/ai/ask`.
- **Polling (`setInterval`):** `CompanionGroupView` (delta chat & tin chưa đọc), `CompanionDiscoveryView`, `EditorialEditor` (kiểm tra tiến độ tạo bố cục AI).
- **Idempotency & Phục hồi trạng thái `UNKNOWN` phía Client:**
  - Tập trung tại `apps/web/src/lib/mutation-client.ts` (`createIdempotencyKey()` bằng `crypto.randomUUID()`, `sendIdempotentMutation()`).
  - Mọi form/tác vụ ghi (`AccountProfile`, `FavoriteButton`, `EditTripClient`, `DestinationForm`, `CultureForm`, `RagIndexPanel`, `SettingsClient`, `UserModals`, `CompanionGroupView`) đều lưu giữ `Idempotency-Key` trong ref/state khi gặp `UNKNOWN`, **không giả vờ thành công (no fake optimistic success)**, và buộc gửi lại đúng key + payload (riêng `AccountProfile` đọc lại `/api/account` trước khi retry; `SignInForm` gọi `recoverSignInAfterTransportFailure`).

## 4. Form Handling, UI System & Bản Đồ

- **Form:** `@tanstack/react-form` + Zod chỉ dùng ở `SignInForm` và `SignUpForm`. Các form còn lại dùng controlled React state + khóa chống bấm đúp (`claimSubmission`) + cảnh báo rời trang (`useUnsavedChanges`) + tái sử dụng Zod schema từ `src/modules/*`.
- **UI System (`packages/ui`):** Tailwind CSS v4 + **shadcn v4 trên `@base-ui/react`** (không phải Radix UI). Bảng màu chủ đạo xanh rừng (`#35765c` / OKLCH `0.51 0.08 158`), hỗ trợ dark mode và `prefers-reduced-motion`.
- **Tích hợp bản đồ:** `map-renderer.ts` gọi `/api/maps/config` (cache 60s) để chuyển động giữa **MapLibre GL** (Stadia tiles, tự động Việt hóa nhãn `name:vi`) và **Google Maps JS SDK** (`AdvancedMarkerElement`, `Polyline`). `ItineraryMap` tô màu tuyến theo từng ngày và tuân thủ điều khoản Google (không vẽ hình học tuyến của Google lên nền Stadia).

## 5. Thành Phần Không Sử Dụng (Unused UI)

- **5 component trong `apps/web/src/components/` không có nơi import ở production:** `home-terrain-map.tsx` (bản đồ 3D Three.js đã bị thay bằng `HomeExploreMap` iframe trên trang chủ), `in-trip/in-trip-assistant.tsx` (đã hợp nhất vào `EditTripClient`), `home-planner-story.tsx`, `home-steps-scroll.tsx`, `assistant/assistant-runtime-chat-key.ts`.
- **6 primitives trong `packages/ui/src/components/` chưa được sử dụng:** `bubble.tsx`, `checkbox.tsx`, `input-group.tsx`, `marker.tsx`, `message.tsx`, `message-scroller.tsx`.
