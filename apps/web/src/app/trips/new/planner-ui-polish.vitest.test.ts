import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { saveBlockedReason } from "@/components/trip-planner/trip-confirmation-section";
import { PlannerLoadingState } from "@/components/trip-planner/trip-planner-screen";
import type { TripValidation } from "@/modules/trip-validation/trip-validation";
import TripConfirmationDialog from "./trip-confirmation-dialog";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const dialog = (assistantAvailable: boolean) => renderToStaticMarkup(createElement(TripConfirmationDialog, {
  isOpen: true, onClose: () => {}, onConfirm: () => {}, onConfirmManual: () => {}, assistantAvailable,
  durationDays: "3", transport: "MOTORCYCLE", startDate: "", companionType: "", companionGroupSize: "", interests: [], pace: "",
}));

describe("/trips/new page chrome (2026-12-02 UI polish)", () => {
  it("no longer shows the chat strip under the header or the restored-draft box", () => {
    expect(source("./page.tsx")).not.toContain("Thử lập hành trình bằng trò chuyện");
    const form = source("./trip-requirement-form.tsx");
    expect(form).not.toContain("Đã khôi phục thông tin chuyến đi");
    expect(form).not.toContain("Làm mới từ đầu");
    // The draft is still restored silently.
    expect(form).toContain("readTripCreationDraft(userId)");
  });
});

describe("'Sẵn sàng tạo hành trình' dialog", () => {
  it("shows the two ways to plan as option cards with one line each, rule-based first", () => {
    const html = dialog(true);
    expect(html).toContain("Chọn cách bạn muốn tạo lịch trình.");
    const manual = html.indexOf("Xếp theo quy tắc và kiểm tra ràng buộc");
    const ai = html.indexOf("AI gợi ý hành trình theo sở thích");
    expect(manual).toBeGreaterThan(-1);
    expect(ai).toBeGreaterThan(manual);
    expect(html.match(/class="trip-confirm-option( trip-confirm-option-primary)?"/g)).toHaveLength(2);
    expect(html).toMatch(/class="trip-confirm-option trip-confirm-option-primary"/);
  });
  it("keeps 'Quay lại chỉnh sửa' as a separate text button", () => {
    expect(dialog(true)).toMatch(/<button[^>]*class="trip-confirm-text-btn"[^>]*>Quay lại chỉnh sửa<\/button>/);
  });
  it("offers only the rule-based card when the assistant is unavailable", () => {
    const html = dialog(false);
    expect(html.match(/class="trip-confirm-option( trip-confirm-option-primary)?"/g)).toHaveLength(1);
    expect(html).not.toContain("Tạo bằng AI");
  });
});

describe("loading screen copy follows the chosen way", () => {
  it("rule-based by default, AI when the assistant builds the trip", () => {
    const manual = renderToStaticMarkup(createElement(PlannerLoadingState));
    expect(manual).toContain("Đang xếp lịch trình…");
    expect(manual).toContain("Hệ thống đang chọn điểm, sắp thứ tự và kiểm tra ràng buộc.");
    expect(manual).not.toContain("AI");
    const ai = renderToStaticMarkup(createElement(PlannerLoadingState, { mode: "assistant" }));
    expect(ai).toContain("AI đang tạo hành trình…");
    expect(ai).toContain("AI đang chọn điểm đến theo thời lượng, phương tiện và sở thích của bạn.");
  });
});

describe("save bar", () => {
  const group = (status: "SATISFIED" | "VIOLATION" | "INSUFFICIENT_DATA") => ({ status, findings: [] });
  const validation = (status: "SATISFIED" | "VIOLATION" | "INSUFFICIENT_DATA", canConfirm = status === "SATISFIED"): TripValidation => ({
    canConfirm, groups: { openingHours: group("SATISFIED"), minimumDuration: group("SATISFIED"), travelTime: group(status), scheduleConflict: group("SATISFIED") },
  } as unknown as TripValidation);
  const base = { hasStartDate: true, disabled: false, preview: "ready" as const, validation: validation("SATISFIED"), uncheckedCount: 0, acknowledged: false, saveState: "idle" as const };

  it("says why Save is locked, and nothing when it is not", () => {
    expect(saveBlockedReason(base)).toBeNull();
    expect(saveBlockedReason({ ...base, hasStartDate: false })).toBe("Chọn ngày khởi hành để lưu.");
    expect(saveBlockedReason({ ...base, preview: "loading" })).toBe("Đang kiểm tra lịch trình…");
    expect(saveBlockedReason({ ...base, preview: "error" })).toBe("Chưa kiểm tra được lịch trình. Hãy thử lại.");
    expect(saveBlockedReason({ ...base, validation: validation("VIOLATION") })).toBe("Còn vi phạm ở mục Kiểm tra hành trình.");
    expect(saveBlockedReason({ ...base, validation: validation("INSUFFICIENT_DATA") })).toBe("Còn mục chưa đủ dữ liệu ở Kiểm tra hành trình.");
    expect(saveBlockedReason({ ...base, validation: validation("INSUFFICIENT_DATA", false), uncheckedCount: 1 })).toBe("Hãy xác nhận các mục chưa kiểm ở trên.");
    expect(saveBlockedReason({ ...base, disabled: true })).toBe("Đang tạo lại lịch trình…");
    expect(saveBlockedReason({ ...base, saveState: "pending" })).toBeNull();
  });
  it("sits in the page flow, not fixed or sticky, without the old bottom padding", () => {
    const css = source("../../../components/trip-planner/trip-planner.css");
    const rule = css.match(/\.planner-save-bar\s*\{[^}]*\}/)?.[0] ?? "";
    expect(rule).not.toBe("");
    expect(rule).not.toMatch(/position:\s*(fixed|sticky)/);
    expect(css).not.toContain("padding: 0 16px 120px");
    expect(css).not.toContain("padding: 0 12px 120px");
  });
});
