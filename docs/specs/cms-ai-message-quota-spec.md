# Spec: CMS-Managed Role-Based AI Message Quota (`ADR-68`)

- **Date:** 2026-12-02 (simplified `Q1–Q8` follow-up 2026-12-02)
- **Branch:** `feat/cms-ai-message-quota`
- **Decision record:** [ADR-68](../decisions.md#adr-68--cms-managed-role-based-ai-message-quota-across-user-facing-ai-routes-2026-12-02)
- **Glossary terms:** [GLOSSARY.md](../../GLOSSARY.md) (`AI message quota`, `AI quota window`, `Guest network cap`)

## 1. Goal

Keep per-user AI usage fair and immediately controllable by Admins in `/admin/settings` (Cấu hình hệ thống) with a clean 4-field card, without code edits or redeploys.

## 2. CMS Configuration (`AI_LIMITS` in `/admin/settings`)

Stored in existing encrypted `runtime_config` (`scope`, `service = "AI_LIMITS"`) and audited in `runtime_config_audit`.

| Field | Type | Bounds | Default | Semantics |
|---|---|---|---:|---|
| `enabled` | `boolean` | `true \| false` | `true` | Master toggle. `false` immediately disables all per-user AI message quotas (for demos/testing). |
| `windowHours` | `int` | `1..168` | `5` | Shared rolling sliding window in hours for both `GUEST` (including Guest network cap) and `TRAVELER`. |
| `guestMaxMessages` | `int` | `0..100000` | `100` | Max AI turns per Guest session (`guestId`) within `windowHours`. `0` = unlimited. Guest network cap is derived automatically as `2 × guestMaxMessages` (disabled when `0`). |
| `travelerMaxMessages` | `int` | `0..100000` | `300` | Max AI turns per signed-in `TRAVELER` (`userId`) within `windowHours` across all 6 covered AI routes. `0` = unlimited. |

Rules intentionally simplified out of CMS & backend:
- **`ADMIN`:** Always exempt (unlimited, not counted against any cap, no input in CMS).
- **Guest network cap (`2×`):** Computed automatically from `guestMaxMessages * 2` (`0` when `guestMaxMessages === 0`) — stops cookie clearing / Incognito evasion while tolerating shared Wi-Fi without requiring a separate CMS field.
- **No global daily ceiling / no per-minute burst cap:** Per owner decision (`Q4`, `Q6`, `Q8`), quotas apply strictly per user over `windowHours`. Legacy keys (`guestWindowHours`, `travelerWindowHours`, `guestNetworkMaxMessages`, `adminMaxMessages`, `adminWindowHours`, `globalDailyMaxMessages`, `burstPerMinute`) in any previously saved encrypted row are read with safe backward compatibility (`guestWindowHours ?? travelerWindowHours → windowHours`, other removed keys ignored).

Read-only Admin overview metric returned by `GET /api/admin/settings` and shown inside the `AI_LIMITS` card:
- `aiQuotaUsage24h`: `{ total: number; guest: number; traveler: number; enabled: boolean; unavailable?: boolean }` — count of active (`RESERVED` + `COMMITTED`) Guest + Traveler events in the last 24 hours, displayed as `"24 giờ qua đã dùng X lượt (Khách vãng lai: A · Khách đã đăng ký: B)."`

## 3. Covered vs Excluded Endpoints

| Endpoint | Role(s) | Counted in Quota? |
|---|---|---|
| `POST /api/ai/chat` | `TRAVELER`, `ADMIN` (exempt) | Yes (unified Assistant chat + itinerary planning) |
| `POST /api/ai/ask` | `GUEST`, `TRAVELER`, `ADMIN` (exempt) | Yes (Guest Q&A + destination panel + legacy Q&A) |
| `POST /api/ai/planning` | `TRAVELER`, `ADMIN` (exempt) | Yes (legacy V2 conversational planner) |
| `POST /api/trips/[id]/edits/ai` | `TRAVELER`, `ADMIN` (exempt) | Yes (saved-trip AI edit assistant) |
| `POST /api/trips/[id]/in-trip/replan` | `TRAVELER`, `ADMIN` (exempt) | Yes (in-trip AI replanning) |
| `POST /api/trip-requirements/analyze` | `TRAVELER`, `ADMIN` (exempt) | Yes (AI preference extraction on `/trips/new`) |
| `POST /api/trip-proposals` | `TRAVELER`, `ADMIN` | No (deterministic scheduler, no OpenAI) |
| `POST /api/trip-companions/[id]/messages` | `TRAVELER`, `ADMIN` | No (group chat, no AI) |
| `POST /api/admin/destinations/[id]/editorial/propose` | `ADMIN` | No (Admin CMS Editorial AI) |

## 4. Database Schema (`ai_message_quota_event`)

Additive table in `packages/db/prisma/schema/ai-quota.prisma`:
- `id`: `String @id` (UUID)
- `principalKind`: `String @db.VarChar(16)` (`"GUEST" | "USER"`)
- `principalId`: `String @db.VarChar(128)` (`guestId` or `userId`)
- `networkId`: `String? @db.Char(64)` (HMAC-SHA256 network hash for Guests; `null` for signed-in users)
- `role`: `String @db.VarChar(16)` (`"GUEST" | "TRAVELER" | "ADMIN"`)
- `endpoint`: `String @db.VarChar(48)` (`"ai_chat" | "ai_ask" | "ai_planning" | "trip_edit_ai" | "in_trip_replan" | "trip_req_analyze"`)
- `requestKey`: `String? @db.VarChar(200)` (idempotency key / `clientMessageId` so retries never double-charge)
- `status`: `String @db.VarChar(16)` (`"RESERVED" | "COMMITTED" | "RELEASED"`)
- `createdAt`: `DateTime @default(now()) @db.Timestamptz(3)`
- `expiresAt`: `DateTime @db.Timestamptz(3)` (retention horizon for pruning; `max(7 days, windowHours + 24h)`)

## 5. Admission, Fairness & Edge-Case Rules

1. **Atomic admission:** Under a PostgreSQL transaction advisory lock (keyed on principal, plus Guest `networkId` when active), prune stale `RESERVED` leases older than 6 minutes (crashed serverless processes) to `RELEASED` and delete a bounded batch (`LIMIT 200`) of rows with `expiresAt <= now`.
2. **Idempotent replay:** If `(principalKind, principalId, endpoint, requestKey)` already has a non-`RELEASED` event, return the current quota snapshot without inserting a new row.
3. **Evaluation order when `enabled === true`:**
   - If `role === "ADMIN"`: skip all checks (always exempt, do not charge, return unlimited snapshot).
   - If the effective role limit (`guestMaxMessages` for `GUEST`, `travelerMaxMessages` for `TRAVELER`) is `0`: skip checks (unlimited, do not charge).
   - Check identity window (`createdAt > now - windowHours * 3600s`): `guestMaxMessages` / `travelerMaxMessages`.
   - If `role === "GUEST"`: check `networkId` count across all `GUEST` events in `windowHours` against `2 × guestMaxMessages`.
4. **Reset time calculation:** For whichever ceiling blocked the request, `resetAt = oldestCountedEvent.createdAt + windowDurationMs` (exact moment 1 slot frees up; `retryAfterSeconds = ceil((resetAt - now) / 1000)`).
5. **Commit vs Refund:**
   - Insert `status = "RESERVED"` before invoking OpenAI.
   - Mark `COMMITTED` once the AI completes normally (or streams assistant output).
   - Mark `RELEASED` if the AI call throws a server/provider `5xx`, timeout, or fails before producing a valid response (never double-count; user keeps their turn).
6. **Guest `LOCAL` network fallback:** On Vercel (`VERCEL === "1"`), `networkId` strictly uses `x-vercel-forwarded-for` (IPv6 `/64` normalized). On `LOCAL`, if `localNetworkId` is unset, fall back to `"local-dev"` (hashed with `QA_NETWORK_HMAC_SECRET` or fallback local salt) so local Guest testing never fails with `503`.
7. **Failure mode:** DB error during admission fails closed (`503 AI_QUOTA_UNAVAILABLE`). Missing `AI_LIMITS` config row falls back safely to defaults.

## 6. Response Contract & UI Behavior

- Successful responses from covered endpoints include non-sensitive quota headers when limited:
  - `X-AI-Quota-Limit`, `X-AI-Quota-Remaining`, `X-AI-Quota-Reset-At` (ISO), `X-AI-Quota-Window-Hours`
- Blocked responses return HTTP `429` with `Retry-After` header and `error.code = "RATE_LIMITED"`, `error.details = { quota: { reason, limit, remaining: 0, windowHours, resetAt, retryAfterSeconds, isGuest } }`, and a clear Vietnamese message naming the exact Vietnam clock (`HH:MM`, `Asia/Ho_Chi_Minh`).
- UI on `/admin/settings` (`AI_LIMITS` card):
  - Clean 2×2 layout with 4 controls (`Bật kiểm soát hạn mức AI`, `Khung thời gian (giờ)`, `Khách vãng lai (số lượt, 0 = không giới hạn)`, `Khách đã đăng ký (số lượt, 0 = không giới hạn)`).
  - Concise 1-line Vietnamese description (no technical jargon, notes Admin is always exempt), 1-line 24h usage summary, no repeated per-field `"Triển khai hoặc mặc định"` subtitle, and a single `"Lưu thay đổi"` button (no `"Lưu cấu hình đang dùng"`).
- UI on `/assistant` (`TripsageChatClient` and `AssistantV2GuestChat`):
  - Hidden when `remaining > 2` (or unlimited).
  - Subtle note under composer when `remaining <= 2`.
  - When `429` quota hit: display the exact Vietnamese message with unlock clock (`HH:MM`) and, for `GUEST`, a direct **Đăng nhập để tiếp tục** link preserving return URL `/assistant`.
- UI on Saved-Trip AI Edit (`/trips/[id]/edit`), In-Trip Replan (`/trips/[id]/in-trip`), and Preference Analyze (`/trips/new`): surface the server's exact `429` Vietnamese message cleanly instead of a generic error.

## 7. Verification Plan

- Unit & mock-DB tests covering:
  - 4-field `AI_LIMITS` runtime config defaults, bounds (`0..100000`, `1..168`), CMS update & audit, and backward-compatible decryption of legacy 10-field rows.
  - Sliding window exact expiry, Guest `guestId` + automatic `2×` `networkId` anti-evasion, `TRAVELER` shared across all 6 endpoints, `ADMIN` always exempt, `0` = unlimited, idempotent replay non-double-charge, `5xx` refund (`RELEASED`), Guest→Traveler fresh quota transition, instant Admin config update effect, fail-closed `503` on DB failure, `LOCAL` fallback.
  - HTTP integration tests on all 6 endpoints + frontend UX & `/admin/settings` 4-field card tests.
- `npx tsc --noEmit` in `apps/web` + targeted Vitest suites + `git diff --check`.
