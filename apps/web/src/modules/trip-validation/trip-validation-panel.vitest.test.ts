import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { validateItinerary } from "./trip-validation";
import { TripValidationPanel } from "./trip-validation-panel";

const reference = new Date("2026-10-15T00:00:00.000Z");
const visit = { visitId: "day-1-visit-1", dayIndex: 1, order: 1, localDate: "2026-10-20", startMinute: 480, plannedDurationMinutes: 60, minimumDurationMinutes: 30, openingDays: [{ dayOfWeek: "TUESDAY" as const, status: "OPEN" as const, intervals: [{ opensAtMinute: 0, closesAtMinute: 1440 }] }] };

describe("US-29C result UI", () => {
  it("renders exactly four named groups and an enabled confirmation when all satisfy", () => {
    const html = renderToStaticMarkup(createElement(TripValidationPanel, { validation: validateItinerary([visit], [], reference), onConfirm: () => undefined }));
    for (const label of ["Giờ hoạt động", "Thời lượng tham quan tối thiểu", "Thời gian di chuyển", "Xung đột thời gian"]) expect(html).toContain(label);
    expect(html.match(/<li\b/g)).toHaveLength(4);
    expect(html).toContain("Đạt cả 4 mục");
    expect(html).not.toMatch(/<button[^>]*\sdisabled(?:\s|=|>)/);
  });
  it("renders missing data and disables confirmation", () => {
    const html = renderToStaticMarkup(createElement(TripValidationPanel, { validation: validateItinerary([{ ...visit, minimumDurationMinutes: null }], [], reference), onConfirm: () => undefined }));
    expect(html).toContain("Chưa đủ thông tin để kiểm tra");
    expect(html).toContain("Thiếu thời lượng tham quan tối thiểu");
    expect(html).toMatch(/<button[^>]*\sdisabled(?:\s|=|>)/);
  });
  it("names the affected visit when a check violates", () => {
    const html = renderToStaticMarkup(createElement(TripValidationPanel, { validation: validateItinerary([{ ...visit, minimumDurationMinutes: 90 }], [], reference), onConfirm: () => undefined }));
    expect(html).toContain("day-1-visit-1");
    expect(html).toContain("Vi phạm");
    expect(html).toContain("1/4 mục vi phạm");
  });
  it("distinguishes routing failure from missing business data", () => {
    const routing = renderToStaticMarkup(createElement(TripValidationPanel, {
      validation: validateItinerary([
        visit,
        { ...visit, visitId: "day-1-visit-2", order: 2, startMinute: 600 },
      ], [{ fromVisitId: "day-1-visit-1", toVisitId: "day-1-visit-2", route: { kind: "unavailable" } }], reference),
    }));
    expect(routing).toContain("Không thể kiểm tra thời gian di chuyển");
    expect(routing).toContain("Dịch vụ định tuyến hiện chưa cung cấp đủ dữ liệu cho chặng này.");

    const business = renderToStaticMarkup(createElement(TripValidationPanel, {
      validation: validateItinerary([{ ...visit, minimumDurationMinutes: null }], [], reference),
    }));
    expect(business).toContain("Chưa đủ thông tin để kiểm tra");
    expect(business).not.toContain("Dịch vụ định tuyến");
  });
  it("names places instead of raw ids and never prints undefined for a finding without ids", () => {
    const validation = validateItinerary([{ ...visit, minimumDurationMinutes: 90 }], [], reference);
    validation.groups.travelTime.findings.push({ group: "travelTime", status: "VIOLATION", reasonCode: "X", message: "Chưa khớp." });
    const html = renderToStaticMarkup(createElement(TripValidationPanel, { validation, placeNames: new Map([["day-1-visit-1", "Cột cờ Lũng Cú"]]) }));
    expect(html).toContain("Cột cờ Lũng Cú");
    expect(html).not.toContain("day-1-visit-1");
    expect(html).not.toContain("undefined");
  });
  it("hides its own action when the caller owns the save button", () => {
    const html = renderToStaticMarkup(createElement(TripValidationPanel, { validation: validateItinerary([visit], [], reference), hideAction: true }));
    expect(html).toContain("Kiểm tra hành trình");
    expect(html).not.toContain("<button");
  });
  it("shows driving notices in yellow, without turning them into errors", () => {
    const validation = { ...validateItinerary([visit], [], reference), advisories: [{ reasonCode: "DAILY_DRIVING_LONG", message: "Ngày 1 lái xe máy khoảng 9 giờ.", dayIndex: 1 }] };
    const html = renderToStaticMarkup(createElement(TripValidationPanel, { validation, hideAction: true }));
    expect(html).toContain("Lưu ý");
    expect(html).toContain("Ngày 1 lái xe máy khoảng 9 giờ.");
    expect(html).not.toContain("Vi phạm");
  });
});
