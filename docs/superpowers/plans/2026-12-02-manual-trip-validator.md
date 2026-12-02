# Tạo chuyến thủ công có Validator — kế hoạch triển khai

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Thêm nút "Tự xếp lịch" ở `/trips/new` chạy planner theo quy tắc, hiện bảng 4 nhóm Validator và chỉ lưu khi đạt (hoặc khi người đi xác nhận địa điểm ngoài danh mục).

**Architecture:** Dùng lại nhánh `TripPlannerFlow` có sẵn; một hàm thuần quyết định đi Trợ lý hay planner. `TripConfirmationSection` render lại `TripValidationPanel` và thêm phần xác nhận mục chưa kiểm, gửi `acknowledgedUnchecked` qua `submitTripSave` có sẵn.

**Tech Stack:** Next.js App Router, React 19, Vitest (`renderToStaticMarkup`), TypeScript.

**Spec:** `docs/superpowers/specs/2026-12-02-manual-trip-validator-design.md`

## Global Constraints

- Không sửa Trợ lý AI, chat, `trip-save-service`, ADR-59; nút "Tạo bằng AI" giữ nguyên hành vi.
- `INSUFFICIENT_DATA` không được tính là đạt.
- Giữ `Idempotency-Key`: cùng chữ ký (proposal + danh sách xác nhận) thì dùng lại key.
- Nhãn tiếng Việt: "Tự xếp lịch", "Tạo bằng AI", "Kiểm tra hành trình".
- Lệnh chạy test từ `apps/web`: `npx vitest run <file>`.

## Review Focus

- Người đi bấm "Tự xếp lịch", bước review mở ra, xác nhận lại → vẫn phải ở planner, không rẽ sang `/assistant` (Task 1 test review mode).
- Phương án đổi sau khi đã tick xác nhận → ô tick phải tự bỏ, không gửi danh sách cũ (Task 3 test chữ ký).
- Kết quả kiểm tra của phương án cũ còn hiển thị khi phương án mới đang tải → panel chỉ hiện khi `preview.signature === signature` (Task 3).
- Có nhóm `VIOLATION` kèm mục ngoài danh mục → không lưu dù đã tick (Task 3 test).
- Trợ lý không khả dụng → hộp xác nhận không được hiện nhãn "Tạo bằng AI" (Task 2 test).

---

### Task 1: Quyết định đi Trợ lý hay planner

**Files:**
- Modify: `apps/web/src/modules/trip-requirement/trip-assistant-handoff.ts`
- Modify: `apps/web/src/app/trips/new/trip-requirement-form.tsx` (`startPlanning`, `handleConfirmCreateTrip`, `handleReviewConfirmed`)
- Test: `apps/web/src/modules/trip-requirement/trip-assistant-handoff.vitest.test.ts`

**Interfaces:**
- Produces: `type PlanningMode = "assistant" | "manual"`; `planningRoute(input: { assistantPlanning: boolean; userId?: string; mode: PlanningMode }): "assistant" | "planner"`.
- Form: `handleConfirmCreateTrip(mode: PlanningMode)`; mode được giữ trong ref `planningModeRef` để `handleReviewConfirmed` dùng lại.

- [ ] **Step 1: Test đỏ** — `planningRoute({assistantPlanning:true,userId:"u",mode:"manual"})` → `"planner"`; `mode:"assistant"` → `"assistant"`; `assistantPlanning:false` → `"planner"`; thiếu `userId` → `"planner"`.
- [ ] **Step 2:** Chạy `npx vitest run src/modules/trip-requirement/trip-assistant-handoff.vitest.test.ts` → FAIL (chưa có export).
- [ ] **Step 3:** Viết `planningRoute`; `startPlanning` dùng nó thay cho điều kiện `assistantPlanning && userId`.
- [ ] **Step 4:** Chạy lại → PASS.

### Task 2: Nút "Tự xếp lịch" trong hộp xác nhận

**Files:**
- Modify: `apps/web/src/app/trips/new/trip-confirmation-dialog.tsx`
- Modify: `apps/web/src/app/trips/new/trip-requirement-form.tsx` (truyền prop)
- Test: `apps/web/src/app/trips/new/trip-confirmation-dialog.vitest.test.ts`

**Interfaces:**
- Props mới: `onConfirmManual: () => void`, `assistantAvailable?: boolean` (mặc định `false`).

- [ ] **Step 1: Test đỏ** — `assistantAvailable:true` → HTML chứa "Tự xếp lịch" và "Tạo bằng AI"; `assistantAvailable:false` → chứa "Tự xếp lịch", không chứa "Tạo bằng AI". Sửa hai test cũ: truyền `assistantAvailable:true`.
- [ ] **Step 2:** Chạy test → FAIL.
- [ ] **Step 3:** Render nút "Tự xếp lịch" (class `trip-confirm-secondary-btn`, cùng trạng thái `isSubmitting`); nút "Tạo bằng AI" chỉ khi `assistantAvailable`. Câu mô tả "AI sẽ dựa trên…" chỉ khi `assistantAvailable`.
- [ ] **Step 4:** Chạy test → PASS.

### Task 3: Bảng 4 nhóm và xác nhận địa điểm ngoài danh mục

**Files:**
- Modify: `apps/web/src/modules/trip-validation/trip-validation-panel.tsx` (prop `hideAction?: boolean`)
- Modify: `apps/web/src/components/trip-planner/trip-confirmation-section.tsx`
- Test: `apps/web/src/modules/trip-validation/trip-validation-panel.vitest.test.ts`, `apps/web/src/components/trip-planner/manual-save-readiness.vitest.test.ts`

**Interfaces:**
- Produces (export từ `trip-confirmation-section.tsx`): `manualSaveReadiness(input: { validation: TripValidation; unchecked: UncheckedItem[]; acknowledged: boolean }): boolean`.
  Trả `true` khi không có mục chưa kiểm và `validation.canConfirm`; hoặc khi có mục chưa kiểm, `acknowledged`, và không nhóm nào `VIOLATION`.
- Consumes: `toSaveProposal`, `toUncheckedSavePlan` (`trip-save-adapter`), `submitTripSave(proposal, key, signal, fetch, acknowledgedUnchecked)`, `uncheckedItemLabel`.

- [ ] **Step 1: Test đỏ panel** — `hideAction:true` → HTML không có `<button`; không truyền → vẫn có nút (test cũ giữ nguyên).
- [ ] **Step 2: Test đỏ readiness** — dùng `validateItinerary` như test panel: tất cả đạt, không mục chưa kiểm → `true`; thiếu `minimumDurationMinutes` (INSUFFICIENT_DATA), không mục chưa kiểm → `false`; có 1 mục chưa kiểm, chưa tick → `false`; đã tick, không VIOLATION → `true`; đã tick nhưng có VIOLATION → `false`.
- [ ] **Step 3:** Chạy hai file test → FAIL.
- [ ] **Step 4:** Cài đặt: `proposal = toSaveProposal(result) ?? toUncheckedSavePlan(result)?.proposal`; `unchecked` từ plan; state `acknowledged` reset khi chữ ký đổi; chữ ký key gồm proposal + acknowledged items. Component trả về fragment: `<TripValidationPanel hideAction>` (khi preview ready đúng chữ ký) + danh sách mục chưa kiểm với checkbox "Tôi đã đọc và vẫn muốn lưu các mục chưa kiểm" + `<footer>` cũ. `canSave` dùng `manualSaveReadiness`.
- [ ] **Step 5:** Chạy lại → PASS; chạy `npx vitest run src/components/trip-planner src/modules/trip-validation src/modules/trip-save src/app/trips/new` → PASS.

### Task 4: Kiểm tra toàn bộ và commit

- [ ] Typecheck: `npx tsc --noEmit -p apps/web` → không lỗi mới.
- [ ] Lint các file đã sửa: `npx eslint <files>` → không lỗi.
- [ ] `git diff --check` sạch.
- [ ] Thử trên giao diện local: `/trips/new` → "Tạo lịch trình" → "Tự xếp lịch" → thấy bản đồ và "Kiểm tra hành trình" 4 nhóm; nút lưu khóa khi có nhóm chưa đạt.
- [ ] Commit trên `feat/manual-trip-validator` (không push).
