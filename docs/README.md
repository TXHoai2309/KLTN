# KLTN documentation

This folder is the developer and AI-agent handoff for KLTN. It separates product requirements, the architecture currently in the repository, design references, implementation contracts, and session progress. Source documents are references for requirements; they do not replace the repository rules in `/AGENTS.md`.

## Reading paths

**New developer**

`/AGENTS.md` → this page → [source baselines](source-baselines.md) → [product contract](product/product-spec.md) → [technical architecture](architecture/technical-architecture.md) → [current story](stories/README.md) → [AI progress](ai-progress.md)

**AI agent starting a task**

Follow the required order in `/AGENTS.md`: include [user flows](flow/user-flow.md), the active story, and the relevant implementation guide. Do not reread every document for a narrowly scoped task, but do verify the current story and its source references.

## Source-of-truth hierarchy

The current task instruction defines the scope, method, and goal of that task. It does not automatically override locked product/business invariants. Only an explicitly approved requirement or project decision changes the baseline.

Within that boundary:

1. The Product Document is the product/business source of truth.
2. The System Specification details behavior and edge cases.
3. The current repository is the implementation truth.
4. Accepted decisions in [decisions](decisions.md) are implementation decisions.
5. The old Architecture document is historical reference when it conflicts with current sources.
6. Figma is the UI/interaction baseline only; it cannot override product rules.

When sources conflict and this hierarchy does not resolve the conflict, record the question and get a decision before implementing it.

## Start and finish a story

Start from a story contract under `docs/stories/`. Use [US-TEMPLATE.md](stories/US-TEMPLATE.md), link product/system sources, and confirm scope, rules, authorization, ownership, dependencies, acceptance criteria, and blockers before marking it `READY`. The backlog is managed externally until story files are added here.

At handoff, record implementation changes and evidence in the story and append a dated entry to [ai-progress.md](ai-progress.md). Report checks run, migration state, smoke/deployment result, known gaps, and the next step. Do not rewrite prior progress entries except to correct a documented error.

## Document map

| File | Purpose |
| --- | --- |
| [source-baselines.md](source-baselines.md) | Resolves which source controls product, implementation, historical architecture, and UI. |
| [decisions.md](decisions.md) | Lightweight record of accepted architecture and workflow decisions. |
| [roadmap.md](roadmap.md) | Verified foundation status and next backlog handoff, without inventing stories. |
| [ai-progress.md](ai-progress.md) | Append-only handoff history between developers and AI sessions. |
| [changelog.md](changelog.md) | Significant project/documentation baselines, not a commit log. |
| [product/product-spec.md](product/product-spec.md) | Condensed developer-facing product contract. |
| [architecture/technical-architecture.md](architecture/technical-architecture.md) | Current repository architecture and implemented-versus-planned boundary. |
| [flow/user-flow.md](flow/user-flow.md) | Requirement-level flows for MVP capabilities. |
| [design/ui-baseline.md](design/ui-baseline.md) | UI source precedence, responsive requirements, and interaction states. |
| [design/traveler-ui-system.md](design/traveler-ui-system.md) | Slim traveler UI system (tokens, buttons, day tabs, plan panel/sheet) for Assistant, My Trips and shared trip pages; spec in `stories/TRAVELER-UI-SLIM-REDESIGN.md`. |
| [implementation/EN-01-foundation-acceptance.md](implementation/EN-01-foundation-acceptance.md) | Foundation scope, repository evidence, and assumptions for future stories. |
| [implementation/development-workflow.md](implementation/development-workflow.md) | TXH, dev, and master branch roles and review flow. |
| [implementation/environment-deployment.md](implementation/environment-deployment.md) | Environment files, database mapping, Vercel, and migration workflow. |
| [implementation/trip-companions-user-stories-tasks.md](implementation/trip-companions-user-stories-tasks.md) | Vietnamese User Story and BE/FE/test task summary for the approved travel-companions extension. |
| [implementation/trip-origin-design.md](implementation/trip-origin-design.md) | Approved origin/return decisions Q1–Q22; planning only, not implementation authorization. |
| [implementation/trip-origin-plan.md](implementation/trip-origin-plan.md) | Consolidated origin/return plan, nine proposed work items, dependencies and acceptance groups; awaiting review. |
| [product/trip-origin-spec.md](product/trip-origin-spec.md) | Consolidated feature spec from Q1–Q22: user stories, implementation/testing decisions and scope; documentation only. |
| [product/trip-edit-redesign-spec.md](product/trip-edit-redesign-spec.md) | Consolidated `/trips/[id]/edit` redesign spec from Q1–Q19 (unified manual+AI draft, origin/routing/external-place integration, workspace UI); documentation only. |
| [product/saved-trip-assistant-spec.md](product/saved-trip-assistant-spec.md) | Standalone `to-spec` contract (`ready-for-agent`) from Q1–Q10 (`ADR-38`): unified `Saved-trip assistant` merging `/edit` & `/in-trip`, 2-step grounded advisory pipeline, 7 question archetypes, and 1-click `Actionable advice suggestion` cards; documentation only. |
| [product/saved-trip-assistant-natural-streaming-spec.md](product/saved-trip-assistant-natural-streaming-spec.md) | `implemented` (2026-11-21, `ADR-40`): natural companion voice, streamed answers with visible tool steps and Stop, decisions via `apply_to_draft` / `show_options`, stream-time ID/URL filtering and Correction notes. |
| [product/saved-trip-assistant-reasoning-spec.md](product/saved-trip-assistant-reasoning-spec.md) | `to-spec` (implemented locally 2026-11-21, `ADR-39`): why saved-trip AI replies fell back to the fixed template, Phase A composer fix on `gpt-6.1-terra`, Phase B bounded tool-using reasoning loop with fallback to `ADR-38`; live OpenAI run pending. |
| [Saved-trip assistant tickets](../.scratch/saved-trip-assistant/README.md) | Seven vertical slices (`01`–`07`) with blocking edges and full coverage of all 38 user stories in `saved-trip-assistant-spec.md` under `ready-for-agent` triage; plan-only until coding session starts. |
| [Trip edit redesign tickets](../.scratch/trip-edit-redesign/README.md) | Nine vertical slices (`01`–`09`) with dependency edges and user-story coverage under `ready-for-agent` triage; plan-only until coding authorization. |
| [specs/reference-itineraries-spec.md](specs/reference-itineraries-spec.md) | Owner-approved Q1–Q24 (2026-11-30): admin-curated themed reference itineraries with "use as my trip", per-day 05:00–21:00 planning window (proposed ADR-62), season and mountain-pass advisories; not implemented. |
| [specs/hybrid-itinerary-optimizer-spec.md](specs/hybrid-itinerary-optimizer-spec.md) | `ready-for-agent` (2026-12-02, `ADR-67`, Q1–Q13): two-stage hybrid itinerary optimization (Exact Single-Day Bitmask DP + Multi-Day Local Search with Substitute Pool, 3-tier objective for budget/mountain-pass/weather), In-Trip Bitmask DP with `DP drop option`, and PostGIS `geography(Point, 4326)` + `GIST` spatial queries; Wave 1 before `HaGiang-TravelBench`. |
| [specs/in-trip-safety-notifications-and-live-group-spec.md](specs/in-trip-safety-notifications-and-live-group-spec.md) | Owner-approved Q1–Q19 (2026-12-02, `ADR-67`, `ready-for-agent`): Notification Center, self-operating 8-category Road safety alerts (no Admin pre-approval/TTL/GPS merge), opt-in Group live location (3 presets, zero history, straggler alert), Rally points & SOS beacons, and Cloudinary Image/Voice group chat (open through `COMPLETED`); spec only, not implemented. |
| [design/in-trip-safety-notifications-and-live-group-design.md](design/in-trip-safety-notifications-and-live-group-design.md) | System, DB/ER, API and UI/UX design (Desktop + Mobile 360px+, `--tv-*` tokens, edge-case matrix, 2-tab defense demo flow) for `ADR-67`; awaiting owner review before coding. |
| [In-trip safety & live group tickets](../.scratch/in-trip-safety-notifications-and-live-group/README.md) | Ten vertical slices (`01`–`10`) across Phase 1 & Phase 2 covering all 45 User Stories of `ADR-67` under `ready-for-agent` triage; plan-only, no code yet. |
| [Reference itinerary tickets](../.scratch/reference-itineraries/README.md) | Twelve vertical slices (`01`–`12`) with blocking edges under `ready-for-agent` triage; plan-only, no code yet. |
| [analysis/19-destination-data-verification-2026-11-30.md](analysis/19-destination-data-verification-2026-11-30.md) | Source check of seed-17 destinations, ticket prices and cloud-watching viewpoints; input to ticket 09. |
| [Origin/return tickets](../.scratch/trip-origin/README.md) | Ten local vertical slices; backend 01–09 and BE integration receipts available, FE/browser/live acceptance and shared migration deployment pending. |
| [Origin backend prompt](../.scratch/trip-origin/prompts/backend.md), [frontend prompt](../.scratch/trip-origin/prompts/frontend.md) | Separate BE/FE ownership and contract handoffs within the ten tickets; prompts are prepared, not executed. |
| [stories/TRIP-ORIGIN-ROUND-TRIP.md](stories/TRIP-ORIGIN-ROUND-TRIP.md) | Origin/return in progress; backend routing/rest, Save/read/privacy, Assistant ORIGIN and saved edit/legacy opt-in implemented locally; FE/vertical acceptance pending. |
| [stories/README.md](stories/README.md) | Story lifecycle and READY criteria. |
| [Google Maps provider switch spec](specs/google-maps-provider-switch-spec.md), [story](stories/MAPS-PROVIDER-SWITCH.md), [runbook](implementation/google-maps-provider-switch-runbook.md) | Owner-confirmed Google/Stadia switch; local implementation and verification, live acceptance pending. |
| [Google Maps provider switch tickets](implementation/google-maps-provider-switch-tickets-plan.md) | Eight local issues with blocking edges, implementation authorized; evidence and remaining live acceptance recorded separately. |
| [Google Maps verification](implementation/google-maps-provider-switch-verification.md) | Local implementation, automated/full-suite results, webpack build, secret scan and Standards/Spec review; real-provider acceptance pending. |
| [stories/US-TEMPLATE.md](stories/US-TEMPLATE.md) | Reusable implementation contract for future stories. |
| [templates/decision-template.md](templates/decision-template.md) | Format for adding an architecture decision. |
| [templates/ai-progress-entry-template.md](templates/ai-progress-entry-template.md) | Format for appending a task handoff entry. |
