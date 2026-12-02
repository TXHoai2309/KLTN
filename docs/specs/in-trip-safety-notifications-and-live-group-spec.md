# Spec: In-Trip Safety Alerts, Notification Center, Opt-In Group Live Location, Beacons & Group Chat Media (ADR-67)

- **Status:** `ready-for-agent` (design accepted by owner, 2026-12-02; documentation/spec only until coding authorization)
- **Triage label:** `ready-for-agent`
- **Decision source:** Owner grilling rounds `Q1–Q19` (2026-12-02)
- **ADR & Glossary:** [ADR-67](../decisions.md#adr-67--in-trip-safety-alerts-notification-center-opt-in-group-live-location-beacons-and-group-chat-media-2026-12-02); domain terms in [GLOSSARY.md](../../GLOSSARY.md)

---

## Problem Statement

Travelers preparing for and riding through Hà Giang—especially in companion groups—currently face five practical gaps once a trip is saved or underway:

1. **No centralized awareness of critical events:** Important changes—such as a `Trip host` editing the `Saved itinerary`, members joining or leaving a group, an upcoming departure tomorrow with changing weather, or an active road hazard—are scattered across individual pages. Users miss urgent updates unless they manually open every trip and group page.
2. **No live, self-operating mountain-pass hazard sharing:** Hà Giang mountain passes experience sudden landslides, dense fog, roadwork, accidents, slippery rain, unexpected closures, and local congestion. Travelers currently have no way to report a hazard at its exact GPS location, see community-reported hazards grouped by type with nearby rescue/repair options, or get automatically warned when an active hazard affects their upcoming or ongoing trip.
3. **High risk of convoy separation on mountain passes:** `Trip host` and `Trip member` accounts can read the shared itinerary and exchange text messages, but once on the road they cannot share their current location with each other, see who has fallen far behind on a mountain pass, or drop a quick temporary meetup point without rewriting the official itinerary.
4. **Slow emergency coordination during breakdowns:** If a rider gets a flat tire, runs out of fuel, gets lost, or needs medical assistance, they must manually type where they are in plain chat instead of raising a high-priority coordinate-attached distress signal with direct directions and nearby repair/medical lookup.
5. **Text-only group chat limits both road coordination and post-trip sharing:** `Trip group conversation` currently rejects images and voice notes even though the platform already integrates Cloudinary—forcing riders to leave the app to share road photos, landmark shots, hands-free voice updates, or post-trip memories after trip completion.

---

## Solution

Deliver a cohesive, server-deterministic **In-Trip Safety, Notifications, and Live Group Coordination** suite across two structured delivery phases:

- **Phase 1 — Notification Center & Self-Operating Road Safety Alerts:**
  - Add an in-app **Notification Center** bell dropdown in the application header showing unread counts, high-signal alerts (never flooded by routine chat messages), 30-day history, mark-all-read, pagination, deduplication, and automatic 24-hour upcoming-trip reminders with Day 1 weather summary when available.
  - Add community **Road safety alerts** across **8 categories** (`LANDSLIDE`, `ACCIDENT`, `FOG`, `ROADWORK`, `WEATHER_HAZARD`, `CLOSED`, `CONGESTION`, `OTHER`) that any signed-in account (`TRAVELER` or `ADMIN` equally) can create immediately without an Admin pre-approval queue. Each alert preserves its exact GPS coordinates (never merging distinct GPS points), stays `ACTIVE` until explicitly closed via **Alert resolution** (instant by author, or consensus by at least 2 distinct signed-in users; plus *"Still active"* confirmation and an Admin-only abuse takedown), provides one-tap nearby repair/medical/rescue lookup, and automatically matches `UPCOMING` (within 7 days) and `ONGOING` trips by `destinationId` or `<= 5 km` radius to display advisory banners and send notifications.
- **Phase 2 — Opt-In Group Live Location, Rally Points, SOS Beacons & Cloudinary Image/Voice Chat:**
  - Add opt-in **Group live location** inside the companion group workspace for `UPCOMING` and `ONGOING` non-canceled trips (regardless of recruitment/listing visibility). Members choose from 3 duration presets (`1 hour`, `End of today 23:59 VN`, `End of trip`) or manual map pin fallback, with strict privacy-by-design: only **one latest coordinate** per member is stored (zero GPS history) and deleted automatically on manual stop, expiry, member departure/removal, trip completion, or cancellation. Display honest freshness tiers and trigger a **Straggler alert** when pairwise distance among fresh sharers (`< 15 min`) exceeds `5 km`.
  - Add **Rally points** (max 1 `ACTIVE` per group; any active member or host can create, replacing the previous one) and **SOS beacons** (max 1 `ACTIVE` per member; optional photo; high-priority red banner, chat notice, bell notification, Google Maps link, and nearby service lookup). Both auto-close and lock once the trip reaches `COMPLETED` or is canceled.
  - Upgrade **Trip group conversation** with **Group chat media**: free-flowing **images** (1–4 per message, grid + lightbox) and **voice notes** (browser-recorded up to 2 minutes, preview before send, inline audio player) stored via Cloudinary, available continuously before, during, and **after `COMPLETED`**, and locked only upon companion trip cancellation or loss of group membership.

---

## User Stories

### Phase 1A — In-App Notification Center (`User notification`)

1. As a signed-in traveler or admin, I want to see a notification bell with an unread badge count (`1..9+`) in the header, so that I immediately notice important trip, group, or safety updates from any page.
2. As a signed-in user, I want to open the notification dropdown to view my 20 most recent notifications within the last 30 days and load older entries on demand, so that I can review updates without leaving my current screen.
3. As a signed-in user, I want clicking a notification to mark it as read and navigate directly to the relevant trip, companion group, or safety alert, so that I can act immediately.
4. As a signed-in user, I want a "Mark all as read" action in the dropdown, so that I can clear my unread badge in one click.
5. As a signed-in user, I want high-priority notifications (such as `SOS beacon` or severe `Road safety alert` matches) to be visually distinguished from normal notifications, so that emergencies stand out immediately.
6. As a `Trip member`, I want to receive a bell notification whenever the `Trip host` saves changes to the shared `Saved itinerary`, so that I never miss schedule updates.
7. As a `Trip host`, I want to receive a bell notification when a traveler joins or leaves my companion group, so that I stay informed about my travel party.
8. As a `Trip member` removed from a group by the `Trip host`, I want to receive a clear bell notification informing me of the removal, so that I am not confused when group access ends.
9. As a traveler with an `UPCOMING` trip departing within 24 hours, I want to automatically receive one deduplicated departure reminder notification (including a brief Day 1 weather summary when available), so that I am prepared before leaving.
10. As a `Trip member` in an active group chat, I want routine text, image, and voice chat messages NOT to trigger header bell notifications (continuing to use the companion unread indicator instead), so that my notification center stays noise-free.
11. As a signed-in user with a background browser tab, I want notification polling to pause when the tab is hidden and resume when visible, so that battery and server requests are not wasted.

### Phase 1B — Self-Operating Community Road Safety Alerts (`Road safety alert`)

12. As any signed-in user (`TRAVELER` or `ADMIN`), I want to create a `Road safety alert` directly without waiting for admin approval, so that urgent Hà Giang road hazards reach travelers immediately.
13. As a user reporting a road hazard, I want to choose from 8 structured categories (`LANDSLIDE`, `ACCIDENT`, `FOG`, `ROADWORK`, `WEATHER_HAZARD`, `CLOSED`, `CONGESTION`, and `OTHER` with a short custom title) plus severity (`ADVISORY` or `HIGH`), exact location (GPS, manual map pin, or linked `Destination`), a short description, and an optional photo, so that the alert is clear and actionable.
14. As a user reporting a road hazard from `/trips/[id]/in-trip` or `/trip-companions/[id]/group`, I want a one-tap "Report road condition" button that pre-fills my current or manually chosen location, so that reporting on the road takes only seconds.
15. As a traveler or guest, I want a public `/safety-alerts` page showing active alerts on a map and in a list grouped/filterable by alert category, so that I can check current pass conditions before and during my trip.
16. As a user creating a second alert near an existing alert, I want the system to preserve each report's exact GPS coordinates as its own independent alert (never merging two GPS coordinates into one pin), while grouping counts and filters by alert category in the UI, so that distinct hazards on the same mountain pass remain accurately located.
17. As a guest or traveler viewing a public `Road safety alert`, I want to see the reporter's display label (or community label) and timestamps (*reported at* and *last confirmed at*) without ever exposing private account fields like email addresses.
18. As any signed-in user encountering an active `Road safety alert` still present on the road, I want to click "Still active" once per alert to increment its confirmation count and refresh its last-confirmed timestamp, so that others know the hazard is still real.
19. As the author of a `Road safety alert`, I want to toggle "Mark as resolved" (`Alert resolution`) to immediately transition the alert from `ACTIVE` to `RESOLVED`, so that cleared hazards stop warning other travelers.
20. As another signed-in user who passes a cleared hazard, I want to click "Mark as resolved" so that once at least 2 distinct signed-in users confirm resolution, the alert automatically transitions to `RESOLVED` without relying on an auto-expiry timer.
21. As a signed-in user viewing a serious `Road safety alert` (such as an accident, landslide, or weather hazard), I want a one-tap "Find nearby repair / medical / rescue" button anchored to the alert's coordinates, so that I can quickly locate help nearby.
22. As a platform operator protecting against spam, I want creation rate-limited to at most 3 `Road safety alerts` per account per hour, and an Admin-only post-moderation "Hide violation" action to remove abusive or fabricated reports immediately.
23. As a traveler viewing an `UPCOMING` (within 7 days) or `ONGOING` trip on `/trips/[id]` or `/trips/[id]/in-trip`, I want the system to automatically match active `Road safety alerts` by `destinationId` or within `5 km` of any scheduled stop, display an advisory banner (with a shortcut to ask the `Saved-trip assistant` to adjust the route), and send me a bell notification when a new matching alert is created.
24. As a `Trip member` reporting a road hazard from inside my companion group, I want a system notice posted immediately to our `Trip group conversation`, so that riders behind me in my own group are alerted immediately.
25. As a traveler saving or editing an itinerary, I want `Road safety alerts` to remain strictly informational advisories that never alter `Constraint Validator` results or block saving a valid trip.

### Phase 2A — Opt-In Group Live Location & Straggler Detection (`Group live location` & `Straggler alert`)

26. As a `Trip host` or active `Trip member` of a non-canceled `UPCOMING` or `ONGOING` companion trip (even if recruitment is closed or the listing is `WITHDRAWN`), I want to opt in to share my live location with my group by choosing `1 hour`, `End of today (23:59 VN)` (default), or `End of trip`, so that I do not have to re-enable sharing repeatedly during a full day of mountain riding.
27. As a group participant whose browser GPS is denied, weak, or being tested remotely, I want to set or update my shared position manually on the map, so that I can still coordinate with my group when GPS is unavailable.
28. As a group participant sharing my location, I want a one-tap "Stop sharing now" button that immediately deletes my stored location from the server, so that I retain full control over my privacy.
29. As a privacy-conscious traveler, I want the server to overwrite and keep only my single latest coordinate while sharing (storing zero historical GPS trail) and to automatically delete my location upon expiry, leaving/removal from the group, trip completion (`COMPLETED`), or trip cancellation.
30. As a group participant viewing the "Group Map & Safety" workspace inside `/trip-companions/[id]/group`, I want to see all actively sharing members' avatars on the map, honest freshness badges (`< 5 min` active, `5–30 min` aging, `> 30 min` last known time), and distances between members and to the next stop or rally point.
31. As a group participant when two freshly sharing members (`< 15 min` freshness) drift more than `5 km` apart, I want the group map to display a `Straggler alert` banner naming the separated riders and distance, and send a deduplicated bell notification (15-minute cooldown) so the lead rider knows to slow down or wait.
32. As a `Trip host` viewing `/trips/[id]/in-trip` for a trip with a companion group, I want a compact status strip showing how many members are currently sharing location and whether any `SOS beacon` is active, with a direct link to the group map.
33. As an unauthorized guest, non-member traveler, removed/left member, or non-member admin, I want all group location read and write endpoints to reject access on the server, so that member locations remain strictly private to active group participants.

### Phase 2B — Group Rally Points & SOS Beacons (`Rally point` & `SOS beacon`)

34. As a `Trip host` or active `Trip member` of a non-canceled `UPCOMING` or `ONGOING` trip, I want to pin a temporary `Rally point` (from GPS, manual map pick, or destination) with a note and optional meetup time, automatically replacing any previous active rally point so the group always has at most one clear meetup pin.
35. As a group participant when a `Rally point` is created, I want to receive a bell notification and a system chat card, see the pin on the group map with my distance to it, and open Google Maps directions to it in one tap.
36. As the creator of a `Rally point` or the `Trip host`, I want to mark the rally point as resolved/closed once everyone has regrouped.
37. As any active group participant facing a roadside emergency (`FLAT_TIRE`, `OUT_OF_FUEL`, `LOST`, `WEATHER`, `MEDICAL`, `OTHER`), I want to raise an `SOS beacon` in one tap with my current (or manually selected) coordinates, optional note, and optional photo (max 1 active SOS per member), so that the whole group is alerted immediately.
38. As a group participant when someone raises an `SOS beacon`, I want to see a prominent red banner at the top of the group page, a high-priority bell notification, and a red SOS card in chat with one-tap "Open Google Maps directions" and "Find nearby repair / medical services" actions.
39. As the sender of an `SOS beacon` or the `Trip host`, I want to click "Mark safe / Resolved" to close the SOS and post a confirmation notice in group chat.
40. As the system handling lifecycle transitions, I want leaving/being banned from a group to automatically clear that member's live location and resolve their active SOS, and completing (`COMPLETED`) or canceling (`canceledAt != null`) a trip to clear all group live locations and resolve all active rally points and SOS beacons.

### Phase 2C — Free-Flowing Cloudinary Images & Voice Notes in Group Chat (`Group chat media`)

41. As a `Trip host` or active `Trip member`, I want to send 1 to 4 images per message (`JPG/PNG/WebP`, with optional caption) at any time throughout the `Trip group conversation`—before, during, and after the trip completes (`COMPLETED`)—and tap any image in chat to inspect it in a full lightbox view.
42. As a `Trip host` or active `Trip member`, I want to record a voice note directly in the browser (up to 2 minutes, preview before sending) and send it at any time throughout the `Trip group conversation`—before, during, and after `COMPLETED`—so that riders can share quick updates without typing.
43. As a group participant viewing chat history, I want to play received voice notes inline with duration display and playback controls across desktop Chrome/Edge and mobile Safari/Android browsers.
44. As a `Trip member` whose trip has reached `COMPLETED`, I want GPS sharing, rally points, and SOS to lock automatically while text, image, and voice chat remain open indefinitely for sharing memories and staying in touch.
45. As a former member (`LEFT`/`BANNED`) or any member of a canceled companion trip (`canceledAt != null`), I want media uploads and new messages to be rejected on the server while existing group chat media remains preserved for the remaining group history.

---

## Implementation Decisions

### 1. Module Boundaries & Thin Route Handlers
- Introduce two new backend domain modules:
  - **Notifications module:** owns `UserNotification` persistence, event emission helpers with `dedupeKey` deduplication, lazy `24 h` upcoming-trip reminder generation (using the existing `trip-weather` seam for Day 1 summary), paginated reads, mark-one-read, and mark-all-read.
  - **Safety Alerts module:** owns `RoadSafetyAlert` and `RoadSafetyAlertVote` persistence, 8-category contract validation, hourly per-account rate-limit enforcement (`3/hour`), independent GPS coordinate storage (no spatial merging), author/community `Alert resolution` state transitions, Admin abuse hide action, Haversine `<= 5 km` + `destinationId` trip-matching service, and nearby rescue/repair/medical lookup delegation via the existing nearby-places seam.
- Extend the existing **Trip Companions module** with cohesive sub-services:
  - **Group Live Location sub-service:** opt-in session upsert (3 presets: `ONE_HOUR`, `END_OF_DAY` in `Asia/Ho_Chi_Minh`, `TRIP_END`), manual stop/delete, membership/lifecycle guards (`UPCOMING`/`ONGOING`, non-canceled), honest freshness classification (`< 5 min`, `5–30 min`, `> 30 min`), pairwise Haversine straggler calculation (`> 5 km` among `< 15 min` fresh sharers with `15 min` notification cooldown), and cascade cleanup hooks wired into leave, ban, manual/date trip completion, and companion cancel flows.
  - **Group Beacons sub-service:** unified management of `RALLY_POINT` (enforcing at most `1 ACTIVE` per publication inside a transaction by auto-resolving any prior active rally point) and `SOS` (enforcing at most `1 ACTIVE` per `(publicationId, createdByUserId)`), emitting `SYSTEM` notices into `TripCompanionMessage` and notifications into the Notifications module.
  - **Group Chat Media sub-service:** authenticated upload & attachment binding for `1–4` images (`JPG/PNG/WebP`) and `1` voice note (`<= 120 s`, `audio/webm` / `audio/mp4` / `audio/mpeg` / `audio/ogg`), reusing and extending the shared server-side Cloudinary media provider (`resource_type: "image"` and `resource_type: "video"` for audio).
- Keep all Next.js App Router Route Handlers thin: parse/validate input with Zod, enforce server auth/membership/ownership, invoke the domain service, and map errors to the standard API envelope (using `executeIdempotentWrite` with `SUCCESS` / `FAILED` / `UNKNOWN` for applicable business writes).

### 2. Additive Prisma Schema Changes (Migrations Only)
- **`UserNotification`:** `id`, `userId` (FK `User`, cascade), `type` (enum covering companion itinerary edit, member join/leave/removed, SOS, rally point, straggler, safety alert match, upcoming trip reminder), `priority` (`NORMAL | HIGH`), `title`, `body`, `href`, `dedupeKey` (nullable unique per `(userId, dedupeKey)` or time-bucketed key), `metadata` (`Json?`), `readAt` (`DateTime?`), `createdAt`. Indexed on `(userId, readAt, createdAt)` and `(userId, createdAt)`.
- **`RoadSafetyAlert` & `RoadSafetyAlertVote`:**
  - `RoadSafetyAlert`: `id`, `authorId` (FK `User`, restrict), `category` (`LANDSLIDE | ACCIDENT | FOG | ROADWORK | WEATHER_HAZARD | CLOSED | CONGESTION | OTHER`), `customTitle` (`VarChar(120)?`, required when `OTHER`), `severity` (`ADVISORY | HIGH`), `status` (`ACTIVE | RESOLVED | HIDDEN_BY_ADMIN`), `description` (`VarChar(1000)`), `latitude` (`Float`), `longitude` (`Float`), `destinationId` (nullable FK `Destination`, set null), `radiusKm` (`Float`, default `5`), `imageUrl` (`String?`), `confirmCount` (`Int`, default `1`), `resolveVoteCount` (`Int`, default `0`), `lastConfirmedAt` (`DateTime`), `resolvedAt` (`DateTime?`), `resolvedByUserId` (`String?`), `hiddenReason` (`VarChar(300)?`), `createdAt`, `updatedAt`. Indexed on `(status, category, createdAt)` and `(destinationId, status)`.
  - `RoadSafetyAlertVote`: composite PK `(alertId, userId, kind)` where `kind` is `STILL_ACTIVE | RESOLVED`, preventing duplicate votes from the same account.
- **`TripCompanionMemberLocation`:** composite PK `(publicationId, userId)` (guarantees at most 1 row per member and zero historical GPS trail), `latitude` (`Float`), `longitude` (`Float`), `accuracyMeters` (`Float?`), `source` (`GPS | MANUAL`), `shareMode` (`ONE_HOUR | END_OF_DAY | TRIP_END`), `expiresAt` (`DateTime`), `updatedAt` (`DateTime`). Indexed on `(publicationId, expiresAt)`.
- **`TripCompanionBeacon`:** `id`, `publicationId` (FK `TripCompanionPublication`, cascade), `createdByUserId` (FK `User`, restrict), `kind` (`RALLY_POINT | SOS`), `status` (`ACTIVE | RESOLVED`), `sosCategory` (`FLAT_TIRE | OUT_OF_FUEL | LOST | WEATHER | MEDICAL | OTHER`, nullable for rally points), `title` (`VarChar(160)`), `note` (`VarChar(1000)?`), `latitude` (`Float`), `longitude` (`Float`), `meetAt` (`DateTime?`), `imageUrl` (`String?`), `resolvedAt` (`DateTime?`), `resolvedByUserId` (`String?`), `createdAt`, `updatedAt`. Indexed on `(publicationId, kind, status)`.
- **`TripCompanionMessage` media extension:** extend message attachments via a normalized child table `TripCompanionMessageAttachment` (`id`, `messageId` FK cascade, `kind: IMAGE | VOICE`, `url`, `mimeType`, `byteSize`, `width?`, `height?`, `durationSeconds?`, `sortOrder`) and allow `TripCompanionMessage.text` to be empty (`""`) when at least one attachment is present. Extend `companionSystemNoticeSchema` with typed notices for `RALLY_POINT_CREATED`, `SOS_RAISED`, `SOS_RESOLVED`, and `ROAD_ALERT_REPORTED`.

### 3. Media Upload Architecture & Vercel `4.5 MB` Limit
- Extend the shared Cloudinary provider seam to support both `image` uploads (for alerts, SOS, and group chat images) and `video` uploads (Cloudinary's canonical resource type for audio/voice notes, returning `secure_url` and verified `duration`), organized under dedicated prefixes (`KLTN/safety-alerts/`, `KLTN/companion-sos/`, `KLTN/companion-chat/images/`, `KLTN/companion-chat/voice/`).
- Enforce per-file size `<= 4 MB` (staying safely under Vercel Serverless Functions' `4.5 MB` body cap), client-side image compression before upload for large phone photos, server-side magic-byte / MIME verification, max `4` images per chat message (uploaded individually and attached by validated Cloudinary URLs owned by the publication prefix when sending the message), and max `120` seconds for voice notes.
- Group chat upload endpoints check active membership and `!row.canceledAt` on the server—explicitly allowing uploads when the trip is `COMPLETED`, while blocking `LEFT`, `BANNED`, non-members, and canceled trips.

### 4. Lifecycle & Privacy Guarantees
- **Status gating matrix:**
  - `UPCOMING` / `ONGOING` (non-canceled, even if `recruitmentOpen = false` or `WITHDRAWN`): Group live location, Rally point, SOS, and Text/Image/Voice chat are all enabled.
  - `COMPLETED` (date-elapsed or `manuallyCompletedAt != null`, non-canceled): Group live location, Rally point, and SOS are locked and auto-cleaned; **Text, Image, and Voice chat remain enabled indefinitely**.
  - Canceled (`canceledAt != null`) or non-active member (`LEFT` / `BANNED`): Everything writeable is locked; live location is deleted and active SOS beacons are auto-resolved.
- **No GPS history:** Every location update performs an upsert on `(publicationId, userId)`. Expired rows are ignored on read and purged lazily/on write. Solo in-trip AI (`US-35`) retains its strict zero-persistence invariant.
- **Advisory isolation:** `Road safety alert` never enters `Constraint Validator` inputs, never flips `PASS`/`VIOLATION`/`INSUFFICIENT_DATA`, and never blocks saving or editing a trip.

### 5. UI & Polling Integration
- **Header:** Add the Notification Center bell trigger + dropdown alongside the user menu, polling every `20–30 s` only while `document.visibilityState === "visible"`, with zero horizontal overflow at `360 px+` and full `--tv-*` light/dark token parity.
- **Public & In-Trip Alerts:** Add `/safety-alerts` (map + category-grouped list + "+ Report road condition" drawer/modal + nearby rescue lookup) and wire quick-report buttons + matched advisory banners into `/trips/[id]`, `/trips/[id]/in-trip`, and `/trip-companions/[id]/group`.
- **Group Workspace (`/trip-companions/[id]/group`):** Add a "Group Map & Safety" tab/panel displaying member markers with freshness dots, 3-preset location-sharing controls + manual map pin fallback, Straggler alert banner, Rally point card/pin, one-tap SOS modal + red emergency banner, and upgrade the existing group chat composer with multi-image picker (up to 4) + browser voice recorder (`MediaRecorder` with live timer & preview) + inline audio player & lightbox. Extend the existing group delta polling payload to carry lightweight live location & beacon snapshots while the group view is open.

---

## Testing Decisions

### Principles of Good Tests
- Test **observable external behavior** at the highest practical seam (HTTP Route Handler / domain service entry points and user-visible UI flows): status codes, response envelopes, `SUCCESS`/`FAILED`/`UNKNOWN` + idempotency replays, server-side authorization/membership boundaries, database postconditions, and honest UI states.
- Never assert internal helper call order or mock away business rules (such as Haversine matching, straggler distance math, resolution vote thresholds, or lifecycle cleanup).

### Approved Testing Seams (4 Seams)
1. **Seam 1 — Service / Route Handler boundary (`database`, `auth`, `now`):** Reuses the existing `CompanionDependencies` dependency-injection pattern across Notifications, Safety Alerts, and extended Trip Companions services. Covers:
   - Notification creation, `dedupeKey` suppression, 30-day window, mark-read/mark-all-read, `24 h` upcoming reminder deduplication, and non-emission on routine chat messages.
   - Road safety alert creation across all 8 categories (including `OTHER` custom title validation), rate-limit `3/hour`, independent GPS coordinate retention (verifying two nearby reports remain two distinct records), `STILL_ACTIVE` confirmation, author instant resolution vs. `2`-distinct-user community resolution, Admin-only hide violation, and `<= 5 km` / `destinationId` trip matching.
   - Group live location upsert (verifying single-row latest-only storage, zero history), 3 duration presets via injected `now()`, freshness tiers, `> 5 km` straggler detection among `< 15 min` sharers with `15 min` cooldown, Rally point auto-replacement, SOS single-active-per-member rule, and automatic cleanup on `LEFT`, `BANNED`, `COMPLETED`, and `canceledAt`.
   - Authorization isolation (Guest, non-member Traveler, `LEFT`/`BANNED` member, non-member Admin cannot read/write private group locations, beacons, or chat media; `COMPLETED` locks GPS/beacons while keeping image/voice chat open).
2. **Seam 2 — Shared Cloudinary Media Provider:** Single fake provider injected at the external storage boundary for all image and voice upload tests—verifying MIME/magic-byte validation, `<= 4 MB` enforcement, max `4` images per message, `<= 120 s` voice cap, Cloudinary folder prefix allowlists, and `502`/failure handling without leaking credentials.
3. **Seam 3 — Existing Weather & Nearby Places Seams:** Reuses the repository's existing `trip-weather` and `searchNearbyServicesFromPlaces` seams without introducing new adapters, testing graceful fallback when weather or Google Places is unavailable.
4. **Seam 4 — Browser API Boundary (`navigator.geolocation` & `MediaRecorder`):** Used in Vitest UI tests and Playwright 2-tab verification (GPS allow/deny + manual map picker fallback, voice record/stop/preview/send, image grid/lightbox, and 2-tab live sync for bell notifications, safety alert banners, group map straggler alert, rally point, and SOS).

### Prior Art in Codebase
- Companion service & PostgreSQL integration tests (`companion.vitest.test.ts`, `companion-chat.vitest.test.ts`, `companion-leave/ban/cancel/notice.postgres.integration.vitest.test.ts`).
- Cloudinary media service tests (`culture-image.vitest.test.ts`, `cloudinary-provider.vitest.test.ts`).
- In-trip location privacy audit and browser location tests (`us35-location-source-audit.vitest.test.ts`, `browser-location.vitest.test.ts`).

---

## Out of Scope

- Native mobile background GPS tracking when the browser/screen is locked (web browser limitation; honest last-updated timestamps are shown instead).
- Storing historical GPS breadcrumbs, trip track replay, or speed telemetry.
- Real-time WebSocket / Push Notification infrastructure (APNs/FCM) or SMS/email notification delivery; in-app header polling and group delta polling are used so the app deploys cleanly on Vercel serverless.
- Live voice/video calls or walkie-talkie streaming (group chat supports asynchronous recorded voice notes only).
- Official integration with traffic police, rescue dispatch centers, or government road-closure APIs (alerts are community-reported advisories; rescue points come from Google Places reference data).
- Allowing `Road safety alerts` or `Rally points` to mutate a `Saved itinerary`, bypass `Trip host` edit authority, or alter `Constraint Validator` outcomes.
- Automated per-stop check-in / delay auto-replanning (explicitly excluded during design grilling).

---

## Further Notes

### Recommended Two-Phase Implementation Breakdown

| Phase | Scope | Key Deliverables |
| --- | --- | --- |
| **Phase 1** | **Notification Center + Self-Operating Road Safety Alerts** | Prisma migrations (`UserNotification`, `RoadSafetyAlert`, `RoadSafetyAlertVote`); Header bell dropdown + polling + `24 h` trip reminder; `/safety-alerts` map/list grouped by 8 categories; quick-report button on `/trips/[id]/in-trip` & `/trip-companions/[id]/group`; `Alert resolution` + *"Still active"* + Admin abuse hide; automatic `<= 5 km` / `destinationId` trip matching banners + nearby rescue lookup; tests & verification. |
| **Phase 2** | **Group Live Location + Rally Points & SOS + Cloudinary Image/Voice Chat** | Prisma migrations (`TripCompanionMemberLocation`, `TripCompanionBeacon`, `TripCompanionMessageAttachment`); Cloudinary audio (`resource_type: "video"`) + multi-image upload endpoints; "Group Map & Safety" workspace inside `/trip-companions/[id]/group` (3-preset sharing, freshness dots, `> 5 km` straggler alert, Rally point, SOS + red banner + nearby rescue lookup); lifecycle cleanup hooks; Host summary strip on `/trips/[id]/in-trip`; Group chat multi-image + browser voice recorder/player (open through `COMPLETED`); tests & 2-tab browser verification. |

### Demo Readiness Notes
- Because `UPCOMING` and `ONGOING` trips both unlock live group sharing, rally points, and SOS, every flow in Phase 1 and Phase 2 can be demonstrated live with two browser tabs (using Chrome/Edge DevTools **Sensors** or manual map pins at Hà Giang coordinates) at any time of day without clock-alignment fragility.
- Remember to keep existing `US-35` solo in-trip non-persisted-GPS tests passing alongside new latest-only/zero-history assertions for `TripCompanionMemberLocation`.
