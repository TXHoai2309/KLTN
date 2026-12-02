# Spec: CMS-Managed Role-Based AI Message Quota (`ADR-68`)

- **Date:** 2026-12-02
- **Branch:** `feat/cms-ai-message-quota`
- **Decision record:** [ADR-68](../decisions.md#adr-68--cms-managed-role-based-ai-message-quota-across-user-facing-ai-routes-2026-12-02)
- **Glossary terms:** [GLOSSARY.md](../../GLOSSARY.md) (`AI message quota`, `AI quota window`, `Guest network cap`, `Global AI daily ceiling`)

## 1. Goal

Prevent runaway OpenAI costs ("AI inflation") while keeping user experience generous and immediately controllable by Admins in `/admin/settings` (Cấu hình hệ thống) without code edits or redeploys.

## 2. CMS Configuration (`AI_LIMITS` in `/admin/settings`)

Stored in existing encrypted `runtime_config` (`scope`, `service = "AI_LIMITS"`) and audited in `runtime_config_audit`.

| Field | Type | Bounds | Default | Semantics |
|---|---|---|---:|---|
| `enabled` | `boolean` | `true \| false` | `true` | Master toggle. `false` immediately disables all sliding-window & burst quotas (for demos/testing). |
| `guestMaxMessages` | `int` | `0..100000` | `100` | Max AI turns per Guest session (`guestId`) within `guestWindowHours`. `0` = unlimited. |
| `guestWindowHours` | `int` | `1..168` | `5` | Rolling sliding window in hours for Guest identity & Guest network cap. |
| `guestNetworkMaxMessages` | `int` | `0..100000` | `200` | Max AI turns per hashed network (`networkId`) for Guests within `guestWindowHours` (stops cookie clearing / Incognito evasion while tolerating shared Wi-Fi). `0` = unlimited. |
| `travelerMaxMessages` | `int` | `0..100000` | `300` | Max AI turns per signed-in `TRAVELER` (`userId`) within `travelerWindowHours` across all 6 covered AI routes. `0` = unlimited. |
| `travelerWindowHours` | `int` | `1..168` | `5` | Rolling sliding window in hours for `TRAVELER`. |
| `adminMaxMessages` | `int` | `0..100000` | `0` | Max AI turns per `ADMIN` (`userId`) within `adminWindowHours`. Default `0` = exempt/unlimited. |
| `adminWindowHours` | `int` | `1..168` | `5` | Rolling sliding window in hours for `ADMIN` when `adminMaxMessages > 0`. |
| `globalDailyMaxMessages` | `int` | `0..100000` | `10000` | Rolling 24-hour ceiling across all `GUEST` + `TRAVELER` turns (excludes exempt `ADMIN`). `0` = disabled. |
| `burstPerMinute` | `int` | `0..100000` | `8` | Rolling 60-second anti-spam cap per identity (`GUEST` & `TRAVELER`; exempt `ADMIN` bypasses). `0` = disabled. |

Read-only Admin overview metric returned by `GET /api/admin/settings` and shown inside the `AI_LIMITS` card:
- `aiQuotaUsage24h`: `{ total: number; guest: number; traveler: number; admin: number; globalDailyLimit: number; enabled: boolean }` — count of active (`RESERVED` + `COMMITTED`) events in the last 24 hours.

## 3. Covered vs Excluded Endpoints

| Endpoint | Role(s) | Counted in Quota? |
|---|---|---|
| `POST /api/ai/chat` | `TRAVELER`, `ADMIN` | Yes (unified Assistant chat + itinerary planning) |
| `POST /api/ai/ask` | `GUEST`, `TRAVELER`, `ADMIN` | Yes (Guest Q&A + destination panel + legacy Q&A) |
| `POST /api/ai/planning` | `TRAVELER`, `ADMIN` | Yes (legacy V2 conversational planner) |
| `POST /api/trips/[id]/edits/ai` | `TRAVELER`, `ADMIN` | Yes (saved-trip AI edit assistant) |
| `POST /api/trips/[id]/in-trip/replan` | `TRAVELER`, `ADMIN` | Yes (in-trip AI replanning) |
| `POST /api/trip-requirements/analyze` | `TRAVELER`, `ADMIN` | Yes (AI preference extraction on `/trips/plan`) |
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
- `expiresAt`: `DateTime @db.Timestamptz(3)` (retention horizon for pruning; `createdAt + 7 days`)

## 5. Admission, Fairness & Edge-Case Rules

1. **Atomic admission:** Under a PostgreSQL transaction advisory lock (keyed on principal + global/network guard), prune stale `RESERVED` leases older than 6 minutes (crashed serverless processes) to `RELEASED` and delete a bounded batch (`LIMIT 200`) of rows with `expiresAt <= now`.
2. **Idempotent replay:** If `(principalKind, principalId, endpoint, requestKey)` already has a non-`RELEASED` event, return the current quota snapshot without inserting a new row.
3. **Evaluation order when `enabled === true`:**
   - If `role === "ADMIN"` and `adminMaxMessages === 0`: skip all checks (do not charge, return unlimited snapshot).
   - Check `burstPerMinute` (`createdAt > now - 60s`, status in `RESERVED, COMMITTED`).
   - Check identity window (`createdAt > now - windowHours * 3600s`): `guestMaxMessages` / `travelerMaxMessages` / `adminMaxMessages`.
   - If `role === "GUEST"` and `guestNetworkMaxMessages > 0`: check `networkId` count across all `GUEST` events in `guestWindowHours`.
   - If `role !== "ADMIN"` and `globalDailyMaxMessages > 0`: check global count (`role IN ('GUEST', 'TRAVELER')`) in last 24 hours.
4. **Reset time calculation:** For whichever ceiling blocked the request, `resetAt = oldestCountedEvent.createdAt + windowDurationMs` (exact moment 1 slot frees up; `retryAfterSeconds = ceil((resetAt - now) / 1000)`).
5. **Commit vs Refund:**
   - Insert `status = "RESERVED"` before invoking OpenAI.
   - Mark `COMMITTED` once the AI completes normally (or streams assistant output).
   - Mark `RELEASED` if the AI call throws a server/provider `5xx`, timeout, or fails before producing a valid response (never double-count; user keeps their turn).
6. **Guest `LOCAL` network fallback:** On Vercel (`VERCEL === "1"`), `networkId` strictly uses `x-vercel-forwarded-for` (IPv6 `/64` normalized). On `LOCAL`, if `localNetworkId` is unset, fall back to `"local-dev"` (hashed with `QA_NETWORK_HMAC_SECRET` or fallback local salt `"local-dev-quota-salt"`) so local Guest testing never fails with `503`.
7. **Failure mode:** DB error during admission fails closed (`503 AI_QUOTA_UNAVAILABLE`). Missing `AI_LIMITS` config row falls back safely to defaults.

## 6. Response Contract & UI Behavior

- Successful responses from covered endpoints include non-sensitive quota headers when limited:
  - `X-AI-Quota-Limit`, `X-AI-Quota-Remaining`, `X-AI-Quota-Reset-At` (ISO), `X-AI-Quota-Window-Hours`
- Blocked responses return HTTP `429` with `Retry-After` header and `error.code = "RATE_LIMITED"`, `error.details = { quota: { reason, limit, remaining: 0, windowHours, resetAt, retryAfterSeconds, isGuest } }`, and a clear Vietnamese message naming the exact Vietnam clock (`HH:MM`, `Asia/Ho_Chi_Minh`).
- UI on `/assistant` (`TripsageChatClient` and `AssistantV2GuestChat`):
  - Hidden when `remaining > 2` (or unlimited).
  - Subtle note under composer when `remaining > 0 && remaining <= 2` (e.g. `"Còn 2 lượt hỏi AI trong khung 5 giờ."`).
  - When `429` quota hit: display the exact Vietnamese message with unlock clock (`HH:MM`) and, for `GUEST`, a direct **Đăng nhập để tiếp tục** link preserving return URL `/assistant`.
- UI on Saved-Trip AI Edit (`/trips/[id]/edit`), In-Trip Replan (`/trips/[id]/in-trip`), and Preference Analyze (`/trips/plan`): surface the server's exact `429` Vietnamese message cleanly instead of a generic error.

## 7. Verification Plan

- Prisma schema validation + additive migration inspection + client generation.
- Unit & mock-DB tests covering:
  - `AI_LIMITS` runtime config schema defaults, bounds (`0..100000`, `1..168`), CMS update & audit.
  - Sliding window exact expiry, burst cap, Guest `guestId` + `networkId` (`2×`) anti-evasion, `TRAVELER` shared across all 6 endpoints, `ADMIN` default exemption and optional cap, `globalDailyMaxMessages`, idempotent replay non-double-charge, `5xx` refund (`RELEASED`), Guest→Traveler fresh quota transition, instant Admin config update effect, fail-closed `503` on DB failure, `LOCAL` fallback.
  - HTTP integration tests on `/api/ai/chat`, `/api/ai/ask`, `/api/ai/planning`, `/api/trips/[id]/edits/ai`, `/api/trips/[id]/in-trip/replan`, `/api/trip-requirements/analyze`.
  - UI tests for `/admin/settings` `AI_LIMITS` card + 24h counter and `/assistant` soft `<= 2` notice + capped `429` banner with Vietnam reset clock & Guest sign-in CTA.
- `npx tsc --noEmit` in `apps/web` + targeted Vitest suites + `git diff --check`.
