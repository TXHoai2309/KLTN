# Spec: Unified Day 1..N Timeline, Flexible Return, Province Routing, Verified Far-Origin Multi-Modal Access & Compact Booking Links (ADR-66)

- **Status:** Accepted & Ready for Implementation (2026-12-01, branch `feat/unified-day-timeline-and-access`)
- **Decision source:** Owner grilling rounds Q1–Q14 from production conversation `a3f42460-799e-484e-b1e1-c328f802d612` and 5 production UI screenshots.
- **ADR & Glossary:** [ADR-66](../decisions.md) (amends ADR-64 §2–§5 and ADR-65 §2–§5); domain terms in [GLOSSARY.md](../../GLOSSARY.md).

---

## Problem Statement

Travelers planning a Hà Giang trip across the AI Assistant, Saved Trips, and Suggested Trips currently hit seven compounding friction points:

1. **Inflated trip length and stuck `00:00` clocks:** When a traveler requests a 4-day round trip (`"cả đi cả về gói trong 4 ngày"`), the planner repeatedly stretches it to 5–6 days (`Ngày đi 04/12`, `Ngày 1..4 5–8/12`, `Ngày về 09/12`) and refuses to reset departure/return clocks even when the traveler explicitly asks the system to auto-schedule. Omitted numeric tool fields get zero-filled (`0` → `00:00`), which looks like a traveler-chosen midnight clock and forces next-morning return coaches plus extra meal days.
2. **Rigid separation of `Ngày đi / Ngày về` outside `Ngày 1..N`:** Separate outside travel tabs contradict how travelers count trip days and prevent natural travel-day flexibility (for example, arriving by sleeper coach at `05:00`, resting in the morning, and sightseeing in the afternoon of Day 1, or catching a late return coach on Day N without silently adding Day N+1).
3. **Under-filled days and unused nearby suggestions:** Some sightseeing days finish all stops before noon while leaving the afternoon empty, and prompt guidance still hints at an outdated 2/3/4 stop pace cap instead of smoothly spreading stops across morning and afternoon while weaving in nearby places (`địa điểm nên ghé`).
4. **Missing road distance & realistic coach duration for non-Hà-Nội provinces:** Choosing coach travel from provinces such as Thái Bình shows no road distance (`km`) and falls back to Hà Nội's hardcoded 7 h 30 min duration.
5. **Terse, robotic assistant responses:** After generating or editing an itinerary, replies are capped at 3 short sentences, reading like status receipts instead of warm conversational recaps with practical tips and helpful follow-up options.
6. **Limited transport options and poor fit for far origins on Suggested Trips:** Travelers from far origins (such as TP.HCM) viewing a Suggested Trip only see Coach and Own Vehicle, with no flight/train transfer option, no check of whether their origin actually has an airport flying to Hà Nội, and no guidance toward longer 3–4+ day itineraries when they open a short 2-day template.
7. **Disappearing flight prices and missing clickable booking links:** In the AI Assistant, live flight lookups for far-origin travelers fail once the northern hub (`Hà Nội` / `TP Hà Giang`) is confirmed (`ALREADY_NEAR_HAN`), and flight/hotel cards vanish on page reload or conversation switch because they are streamed without persistence. Access-leg cards also lack direct external booking-search links, yet adding heavy button blocks would bloat the timeline UI.

---

## Solution

Deliver a cohesive, verified travel-planning experience across `/assistant`, `/trips/[id]`, and `/trips/suggested/[slug]`:

- **Unified `Ngày 1..N` timeline:** Retire separate outside `Ngày đi / Ngày về` tabs everywhere. Outbound transit (and arrival preparation) sits at the top of Day 1; return transit sits at the bottom of Day N. Overnight sleeper-bus transit before Day 1 or after Day N never creates extra hotel nights or extra meal days.
- **Flexible travel-day scheduling & Late-return advisory:** Support conversational Day 1 morning rest / afternoon start in `/assistant` and the saved-trip assistant without breaking clock resets or validation. On Day N, default to fitting the normal evening return window; if keeping stops pushes return past midnight (including past `02:00`), still schedule within `Ngày 1..N` rather than silently adding a day, attach a clear **Late-return advisory**, and proactively ask whether the traveler wants to trim Day N to return earlier.
- **Reliable strict-tool clock handling:** Make optional numeric clock/cap fields nullable so strict schemas pass `null` instead of `0`, ensure `resetClocks` always clears traveler-chosen clocks unless a clock was stated in the current turn, and guard `0` (`00:00`) unless midnight was stated.
- **Province-aware road routing:** Route `homeOrigin → TP Hà Giang` for both Coach and Own Vehicle so travelers from any Vietnamese province see real road distance (`km`) and realistic coach travel time, while preserving strict price honesty (`"Chưa có giá tham khảo"` + Vexere search link for corridors outside the approved price reference table).
- **Balanced full-day scheduling & warmer assistant replies:** Remove stale 2/3/4 stop-cap hints, improve catalog day spreading, keep nearby Google Places (`địa điểm nên ghé`) woven inline as unchecked **Suggestion markers**, and lift the 3-sentence response cap so replies naturally explain what changed, add practical destination/prep advice, and offer contextual next steps.
- **Two-layer airport-verified multi-modal Suggested Trips:** Add **Flight + Coach** and **Train + Coach** on Suggested Trips for far origins (`>= 350 km` from Hà Nội). Offer flights only after verifying both geographic proximity to a non-northern airport (`<= 120 km`) and cached SerpApi route availability to `HAN`. When a far-origin traveler opens a short Suggested Trip (`<= 2` days), keep the preview honest and show a compact banner recommending longer published Suggested Trips (`3–4+` days).
- **Persistent flight/hotel cards & compact booking links:** Resolve flight lookup departure airports from the traveler's `homeCity` before falling back to the confirmed hub, persist flight/hotel result parts with the conversation, and render one compact, flat inline external-search row on access-leg cards plus a tightened `FlightsCard` layout aligned with `design-taste-frontend` app-screen principles.

---

## User Stories

### Unified `Ngày 1..N` Timeline & Strict Clock Reliability
1. As a traveler asking for a 4-day round trip from Hà Nội, I want the itinerary to span exactly `Ngày 1..4` with no extra `Ngày đi` or `Ngày về` tabs outside those 4 days, so that the schedule matches my actual time off.
2. As a traveler using a sleeper coach overnight before Day 1, I want the outbound coach card and **Arrival preparation step** shown at the top of Day 1, so that I see my full arrival sequence in one place.
3. As a traveler catching an evening or night coach back home after Day N sightseeing, I want the return coach card shown at the bottom of Day N, so that my last day reads continuously from morning to departure home.
4. As a traveler clicking `"Xe về tối ngày 4, hệ thống tự xếp giờ"` (or asking the assistant to auto-schedule), I want any previously recorded departure/return clocks to clear completely, so that the system never gets stuck on `00:00` or next-morning departures.
5. As a traveler who did not specify a departure clock, I want omitted clock fields in tool calls to be treated as unset (`null`) rather than `00:00`, so that my trip never falsely shows midnight departure times.
6. As a traveler viewing a saved trip or a Suggested Trip, I want the same unified `Ngày 1..N` tab structure with outbound transit inside Day 1 and return transit inside Day N, so that every screen follows one mental model.
7. As a traveler reviewing the cost estimate for a 4-day sleeper-coach trip, I want overnight bus nights not to be billed as extra hotel nights or extra meal days (4 meal days, 3 lodging nights), so that the estimated budget reflects reality.

### Flexible Travel Days & Late-Return Advisory
8. As a traveler arriving in TP Hà Giang at `04:30–05:00` by sleeper coach, I want to tell the assistant in natural Vietnamese that I want to rest in the morning and start sightseeing at `13:30`, so that Day 1 shifts visits to the afternoon while keeping the morning open for rest.
9. As a traveler on a tight N-day round trip with required stops on Day N, I want the planner to default to trimming non-required Day N stops so I can catch the evening coach (`19:00–22:00`) or arrive home by `~22:30`.
10. As a traveler who explicitly keeps Day N stops that push my return past midnight (e.g., `01:00–02:00` or even later), I want the system to still schedule the trip within `Ngày 1..N` with a visible **Late-return advisory** instead of silently forcing an extra day.
11. As a traveler whose scheduled return spills past midnight, I want the assistant to clearly note the late arrival/departure time and ask whether I want to shorten Day N to return earlier (or add a night), so that I stay in control of the trade-off.
12. As a traveler using the Suggested Trip sidebar form, I want the form to stay clean without adding extra morning-rest clock knobs, knowing I can request morning rest conversationally in the assistant.

### Full-Day Balance & Inline Nearby Suggestions
13. As a traveler planning a multi-day Hà Giang trip, I want catalog sightseeing stops balanced across morning and afternoon rather than crammed into the morning with empty afternoons, while still keeping all **Constraint Validator** checks deterministic and strict.
14. As a traveler browsing each day's timeline, I want nearby Google Places (`địa điểm nên ghé`) woven neatly inline as unchecked **Suggestion markers** without altering verified timestamps, costs, or validation status, so that I always have ideas for spare gaps along the route.

### Province-Aware Road Routing (Any Vietnamese Origin)
15. As a traveler starting from a non-Hà-Nội province such as Thái Bình and choosing Coach, I want the system to compute the real road distance (`km`) and realistic estimated coach travel duration from my province to TP Hà Giang instead of showing Hà Nội's hardcoded 7 h 30 min.
16. As a traveler reviewing the trip summary and Day 1 / Day N access cards, I want the access-leg road distance (`~X km · ~Y giờ`) clearly shown and distinguished from the Hà Giang loop distance, so that I understand both legs at a glance.
17. As a traveler taking a coach on a provincial corridor not listed in the approved price reference table, I want the cost estimate and access card to honestly state `"Chưa có giá tham khảo"` alongside a Vexere search link rather than fabricating a fare.

### Conversational Warmth & Contextual Guidance
18. As a traveler receiving a newly generated or revised itinerary in `/assistant`, I want the assistant to naturally recap what it created or adjusted (*"mình đã chỉnh như này…"*), share concise practical tips/preparation notes tied to the actual stops, and ask a helpful contextual follow-up question rather than giving a terse 3-sentence receipt.
19. As a traveler editing a saved trip with the saved-trip assistant, I want equally warm, clear explanations of changes and practical warnings without robotic template phrasing.

### Multi-Modal Suggested Trips & Two-Layer Airport Verification
20. As a traveler from TP.HCM or another far province (`>= 350 km` from Hà Nội) viewing a Suggested Trip, I want to choose **Flight + Coach** or **Train + Coach** in addition to Coach and Own Vehicle, so that the preview reflects how I will actually travel.
21. As a traveler from a far province that has no nearby airport (or whose nearest airport has no flights to Hà Nội, e.g., Cà Mau or Rạch Giá), I want the system to verify both geographic airport proximity (`<= 120 km`, excluding northern airports `HAN/HPH/VDO`) and actual SerpApi flight availability to `HAN` before offering **Flight + Coach**, falling back honestly to Train/Coach when no route exists.
22. As a traveler adjusting group size or Hà Giang vehicle on a Suggested Trip, I want the server to reuse a cached `(originAirport, date)` flight-availability check, so that previews stay fast and do not burn SerpApi quota unnecessarily.
23. As a traveler from a far province viewing a short Suggested Trip (`<= 2` days, such as *"Bản làng Quản Bạ 2 ngày"*), I want to still see its accurate preview AND receive a compact inline recommendation linking to longer published Suggested Trips (`3–4+` days), so that I don't travel across the country for an overly rushed 2-day visit.
24. As a traveler from a far province taking an overnight flight+coach connection into a Suggested Trip, I want the outbound multi-modal leg attached to Day 1 and return leg attached to the last day without creating separate outside `Ngày đi / Ngày về` tabs.

### Restored Flight Prices, Persistence & Compact Booking Links
25. As a traveler from TP.HCM planning in `/assistant` after confirming the Hà Nội or TP Hà Giang hub, I want live flight lookups to determine my departure airport from my home city (`SGN`) rather than the confirmed northern hub, so that flight prices and schedules actually appear instead of failing with `ALREADY_NEAR_HAN`.
26. As a traveler who reloads the `/assistant` page or switches between sidebar conversations, I want previously fetched flight and hotel reference cards (with prices and clickable external links) to remain visible in the conversation history instead of disappearing.
27. As a traveler viewing any access-leg card (Flight, Train, or Coach) in `/assistant`, `/trips/[id]`, or `/trips/suggested/[slug]`, I want a single compact inline row of pre-filled external search links (`Google Flights ↗ · Skyscanner ↗ · Traveloka ↗`, `Đường sắt VN ↗`, `Vexere ↗`) with one subtle disclaimer (`Liên kết tham khảo ngoài · không bán vé`), so that I can immediately check real tickets without cluttering the timeline.
28. As a traveler reading a `FlightsCard` inside the chat pane alongside the itinerary panel, I want the card visually compact (clean flat surface, 1px hairline border, `tabular-nums`, top 2 offers visible with remaining offers collapsible, single horizontal link strip) so the chat pane stays easy to scan.

---

## Implementation Decisions

### 1. Strict Tool Schema & Clock State Management (`tripsage-chat` tools & state)
- Update optional numeric fields in the trip-info recording and cost-estimation tool schemas (`departureMinute`, `returnDepartureMinute`, `firstDayStartMinute`, `budgetCap`, `fuelVndPerLiter`) to `.nullable().optional()` so OpenAI Responses API `.strict()` emits `null` instead of zero-filling `0`.
- Re-expose `firstDayStartMinute` (nullable, `05:00–20:00`) alongside `dayWindows` so conversational Day 1 morning-rest requests (`"nghỉ sáng, chiều 13h30 mới đi"`) update Day 1 cleanly.
- Harden `resetClocks: true`: always delete stored `departureMinute`, `returnDepartureMinute`, and `travelerClocks` regardless of whether a numeric value was zero-filled, unless the traveler's latest message explicitly contains a time expression.
- Guard `0` (`00:00`) on `departureMinute` / `returnDepartureMinute` so `0` is ignored as an unset artifact unless the traveler's latest message explicitly mentions midnight (`0h`, `00:00`, `nửa đêm`, `12h đêm`).

### 2. Unified `Ngày 1..N` & Flexible Late-Return Scheduler (`trip-origin`, `trip-planner`, `tripsage-cost`)
- **Journey scheduling contract:** Extend `WayToHaGiang` cleanly to include `COACH`, `OWN_VEHICLE`, `FLIGHT_COACH`, and `TRAIN_COACH` (backward-compatible with existing stored `COACH` / `OWN_VEHICLE` records).
- **Flexible return scheduling:** When the traveler is planning a fixed `N`-day trip (or keeping Day N stops), compute the return coach / return drive within `Ngày 1..N` rather than automatically shifting to `nextMorning: true` (`+1 day`):
  - Default coach return window stays `19:00–22:00` (with 60-min hub buffer).
  - If hub arrival pushes the return past `22:00` (including past midnight and even past `02:00`), keep the return attached to Day N as a late-night return (`lateReturnAdvisory`), include the projected clock (`HH:mm`, plus `rạng sáng hôm sau` when spilling past midnight), and flag `returnSpillsPastMidnight` / `returnSpillsPast2Am` so both UI and assistant display the **Late-return advisory** and ask if the traveler wants to return earlier.
  - Only switch to a next-morning coach (`+1 night` at TP Hà Giang) when the traveler explicitly asks for next-morning return.
- **Own-vehicle flexible late return:** Keep deterministic **Constraint Validator** rules intact for saved-trip verification, while ensuring system-scheduled default plans target safe daytime/evening returns and traveler-kept late returns surface a clear late-return advisory and assistant follow-up option.
- **Cost date span (`computeCostDateSpan`):** When travel legs are overnight sleeper buses attached to Day 1 / Day N (with `tripStartDate` / `tripEndDate` aligned to `Ngày 1..N`), ensure `mealDays = N`, `rentalDays = N`, and `lodgingNights = N - 1` (sleeping on the bus never adds a hotel night or extra meal day).
- **UI unification across all 3 views:** Remove outside `travel-outbound` (`-1d`) and `travel-return` (`+1d`) tabs from the Assistant plan panel, Saved Trip detail view, and Suggested Trip timeline. Render the outbound access-leg block (and flexible arrival prep step) at the top of Day 1, and the return access-leg block at the bottom of Day N. Remove hardcoded `"Trước ngày 1"`, `"Sau ngày cuối"`, and `"chưa xếp điểm tham quan"` copy.

### 3. Province Road Routing for Coach & Own Vehicle (`trip-origin`, `tripsage-access-leg`, `reference-itinerary`)
- Add optional `distanceKm` to access-leg segments and to the system-scheduled coach summary.
- When `wayToHaGiang === "COACH"` (and `homeOrigin` is not already near TP Hà Giang hub), route `homeOrigin → TP Hà Giang` via the existing coordinate routing provider (car profile) to obtain actual road `distanceKm` and driving minutes, deriving realistic coach duration (e.g. `Math.round(carMinutes * 1.15)` rounded to 15-min steps, falling back to `450` min only if the routing provider is unavailable).
- Compute outbound sleeper-coach departure time dynamically from Day 1 arrival (`~04:30`) minus estimated coach duration so provinces further than Hà Nội show realistic departure times and road km.
- Surface access-leg `distanceKm` and duration on the Day 1 / Day N access card and show both Hà Giang loop km and access km clearly in the trip header summary.
- Keep `ADR-52` price reference lookup unchanged: corridors outside `PRICE_REFERENCE_BUS_ROUTES` mark missing price honestly (`Chưa có giá tham khảo`) with an external Vexere link.

### 4. Two-Layer Airport Verification & Multi-Modal Suggested Trips (`tripsage-chat`, `reference-itinerary`, Suggested Trip UI)
- Build a shared server-side airport-availability resolver combining:
  1. **Geographic filter:** origin distance to Hà Nội `>= 350 km`; nearest civil airport in `VIETNAM_AIRPORTS` excluding northern hubs (`HAN`, `HPH`, `VDO`) within `<= 120 km`.
  2. **SerpApi verification with bounded server cache:** verify route `originAirport → HAN` for the chosen date via `google_flights`, caching `{ status: "AVAILABLE" | "NO_RESULTS" | "UNAVAILABLE", cheapestOneWayOrRoundTripVnd?, durationMinutes?, checkedAt }` in memory keyed by `(originAirport, date, returnDate)` (TTL ~30 min, bounded size) so repeated previews or group-size changes reuse the cached result without burning quota.
  - On `NO_RESULTS`, do not offer `FLIGHT_COACH` for that origin (offer `TRAIN_COACH` / `COACH` instead and explain concisely if relevant).
  - On `UNAVAILABLE` (quota/network), degrade gracefully with an honest `"chưa kiểm tra được chuyến bay thực tế"` note + pre-filled flight search links.
- Expose available far-origin options (`FLIGHT_COACH`, `TRAIN_COACH`) in Suggested Trip preview/save contracts and UI whenever the confirmed origin is far (`>= 350 km`), keeping the sidebar form compact (no extra Day 1 morning-rest toggle).
- When a far-origin traveler (`>= 350 km`) previews a short Suggested Trip (`durationDays <= 2`), pass published longer Suggested Trips (`durationDays >= 3`, matching transport when possible) from the server page into the workspace and render one compact, flat recommendation notice linking to those 3–4+ day itineraries.

### 5. Flight Lookup Home-City Fix, Conversation Persistence & Compact Booking Links (`tripsage-chat`, `assistant-conversation-contract`, UI components)
- **Fix `ALREADY_NEAR_HAN`:** In the `searchFlights` tool context, resolve the departure coordinates from `tripInfo.homeCity` (geocoded / cached home origin when available) first, falling back to `confirmedOrigin()` only when no distinct far `homeCity` exists.
- **Persist `data-flights` and `data-hotels`:** Add `data-flights` and `data-hotels` schemas to the stored assistant message part union and call `recordDataPart()` when emitting them in the chat stream so page reloads, sidebar conversation switches, and DB-poll recovery preserve flight prices, hotels, and booking links.
- **External search link builder:** Centralize safe, read-only external booking-search URL builders (pre-filled where supported) for:
  - Flights: `Google Flights`, `Skyscanner`, `Traveloka` (using IATA pair, dates, travelers).
  - Train: Vietnam Railways (`https://dsvn.vn`).
  - Coach: `Vexere` (`https://vexere.com` search URL for origin → Hà Giang).
- **Compact UI (`design-taste-frontend` app-screen rules):**
  - On access-leg cards (embedded in Day 1 / Day N across all 3 views): render a single compact inline link strip separated by a 1px hairline (`--tv-border`), flat surface, muted text links (`12–13px`), `tabular-nums` for all prices/times/km, and one quiet disclaimer (`Liên kết tham khảo ngoài · không bán vé`).
  - Tighten `FlightsCard` density: clean single-line cheapest price lead (`tabular-nums`), show top 2 offers by default with remaining offers inside `<details>`, and replace tall stacked button blocks with one horizontal compact link row.

### 6. Day Balance, Inline Nearby Suggestions & Warmer Assistant Tone (`trip-planner`, `tripsage-chat`, `trip-edit`)
- Remove the stale `"(2/3/4 điểm mỗi ngày)"` hint from `recordTripInfo` / system prompts; guide day distribution so non-locked days spread stops cleanly across morning and afternoon while preserving `Constraint Validator` checks unchanged.
- Ensure existing nearby Google Places (`ACTIVITY`, `FREE`, `EVENING`) remain attached and visibly woven into timelines as unchecked **Suggestion markers** (`địa điểm nên ghé`) without impacting validation or cost.
- Update Assistant system instructions (and align saved-trip assistant guidance):
  - Remove the hard 3-sentence reply cap when creating/editing an itinerary.
  - Structure natural Vietnamese replies to: (1) warmly recap what was created or edited (*"mình đã chỉnh như này…"*), (2) highlight 1–3 concise practical tips/prep notes grounded in the itinerary's stops/season/travel legs (without fabricating prices/hours or contradicting Validator facts), and (3) end with a contextual follow-up prompt (e.g., asking whether to trim Day N to return earlier when late return applies, or adjust rest/pace).

---

## Testing Decisions

Good tests verify **external behavior through module/service/component seams** — never private helper internals or brittle CSS implementation details.

### Seams & Modules to Test
1. **Strict-tool clock handling & `resetClocks` seam (`tripsage-chat-tools` / `tripsage-chat-service`):**
   - Test that calling `recordTripInfo` with `departureMinute: null` or zero-filled `0` (when the user did not say midnight) never locks `00:00` or triggers next-morning return.
   - Test that `resetClocks: true` clears stored clocks even when numeric fields are zero-filled, restoring 4-day round-trip evening coach selection.
   - Test conversational Day 1 morning rest (`firstDayStartMinute` / `dayWindows`) shifts Day 1 visits to afternoon without breaking validation.
2. **System-scheduled journey, province routing & flexible late-return seam (`system-scheduled-journey` & `tripsage-cost`):**
   - Test `COACH` routing from a non-Hà-Nội province (e.g. Thái Bình) populates real `distanceKm` and realistic coach duration instead of hardcoded 7 h 30 min, and marks non-reference fares honestly.
   - Test late Day N hub arrival (both `00:30–02:00` and `> 02:00`) stays within `Ngày 1..N` with a **Late-return advisory** rather than silently adding `+1 day`.
   - Test `computeCostDateSpan` counts `4` meal days and `3` lodging nights for a 4-day overnight-coach round trip.
3. **Two-layer airport check & multi-modal Suggested Trips seam (`vietnam-airports` / airport availability service / `reference-itinerary-plan`):**
   - Test geographic gate (`<= 120 km`, excludes `HAN/HPH/VDO`, requires `>= 350 km` from Hà Nội) + SerpApi `RESULTS` / `NO_RESULTS` / `UNAVAILABLE` handling + cache hit avoiding duplicate SerpApi calls.
   - Test `FLIGHT_COACH` and `TRAIN_COACH` previews attach legs to Day 1 / Day N without outside travel-day tabs, and far-origin short-trip detection triggers longer-trip recommendations.
4. **Flight lookup `homeCity` & conversation persistence seam (`tripsage-extra-tools`, `assistant-conversation-contract`, `tripsage-chat-service`):**
   - Test `searchFlights` succeeds with `SGN → HAN` when `homeCity` is TP.HCM even after `confirmedOrigin` is set to Hà Nội or TP Hà Giang hub.
   - Test `data-flights` and `data-hotels` survive `storedAssistantPartSchema` serialization/deserialization and reload recovery.
5. **UI component seams (`TripsagePlanPanel`, `TripsageAccessLegCard`, `TripsageResultCards`, `SuggestedTimeline`, `SuggestedWorkspace`):**
   - Verify no outside `Ngày đi / Ngày về` tabs render; outbound leg renders inside Day 1 and return leg inside Day N.
   - Verify compact external booking-search links render with pre-filled URLs and disclaimer text, and far-origin short Suggested Trip renders longer-trip recommendation links.

### Prior Art in Codebase
- Existing Vitest suites in `apps/web/src/modules/trip-origin/`, `apps/web/src/modules/tripsage-chat/`, `apps/web/src/modules/reference-itinerary/`, and `apps/web/src/components/tripsage-chat/` (including `tripsage-departure-advice.vitest.test.ts`, `tripsage-access-leg.vitest.test.ts`, `tripsage-cost.vitest.test.ts`, `tripsage-extra-tools.vitest.test.ts`, `system-scheduled-journey.vitest.test.ts`, and `reference-itinerary-plan.vitest.test.ts`).

---

## Out of Scope

- Live bus or train timetables, live bus/train ticket pricing APIs, or in-app ticket booking/payment/checkout.
- Prisma database schema migrations (all changes live inside existing JSON structures and contracts).
- Weakening deterministic **Constraint Validator** rules (`INSUFFICIENT_DATA` never becomes `PASS`; unchecked Google Places never become verified visits).
- Adding a Day 1 morning-rest form control on Suggested Trips (kept conversational per owner decision Q12).
- Merging or pushing branches automatically.

---

## Further Notes

- Follow `AGENTS.md`: never expose server credentials (`OPENAI_API_KEY`, `SERPAPI_API_KEYS`, Stadia/routing keys) in client bundles, API responses, or logs.
- Any existing saved trips or conversation records storing legacy `wayToHaGiang`, `accessLeg`, or `travelerClocks` payloads must remain readable without migration.
- When verifying UI compactness (`design-taste-frontend` app-screen rules), preserve the existing `--tv-*` traveler design tokens and verify readability on both desktop and mobile viewports.
