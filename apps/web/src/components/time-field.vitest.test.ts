import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TimeField } from "@KLTN/ui/components/time-field";
import { minuteOptions, parseClock, withHour, withMinute } from "@KLTN/ui/lib/time-field";

describe("TimeField helpers (UI-TIME-01)", () => {
  it("parses 24-hour clocks and rejects anything else", () => {
    expect(parseClock("05:30")).toEqual({ hour: 5, minute: 30 });
    expect(parseClock("7:05")).toEqual({ hour: 7, minute: 5 });
    expect(parseClock("24:00")).toBeNull();
    expect(parseClock("")).toBeNull();
    expect(parseClock("3 PM")).toBeNull();
  });

  it("offers 5-minute steps and keeps an off-step minute instead of rounding it", () => {
    expect(minuteOptions(5, null)).toHaveLength(12);
    const withOdd = minuteOptions(5, 7);
    expect(withOdd).toContain(7);
    expect(withOdd.indexOf(7)).toBe(withOdd.indexOf(5) + 1);
  });

  it("starts a new hour at :00, keeps the minute on hour change, and clears on empty hour", () => {
    expect(withHour("", "06")).toBe("06:00");
    expect(withHour("06:45", "17")).toBe("17:45");
    expect(withHour("06:45", "")).toBe("");
    expect(withMinute("06:00", "35")).toBe("06:35");
    expect(withMinute("", "35")).toBe("");
  });
});

describe("TimeField markup", () => {
  it("renders two selects in 24-hour form with no AM/PM", () => {
    const html = renderToStaticMarkup(createElement(TimeField, { id: "t", value: "17:07", onValueChange: () => {}, "aria-label": "Giờ khởi hành" }));
    expect(html).not.toContain('type="time"');
    expect((html.match(/<select/g) ?? []).length).toBe(2);
    expect(html).toContain('id="t"');
    expect(html).toContain('<option value="23">23</option>');
    expect(html).toMatch(/value="07"[^>]*selected|selected[^>]*value="07"/);
    expect(html).not.toMatch(/\b(AM|PM|SA|CH)\b/);
  });

  it("disables the minute select until an hour is chosen", () => {
    const html = renderToStaticMarkup(createElement(TimeField, { value: "", onValueChange: () => {} }));
    const minuteSelect = html.split("<select")[2] ?? "";
    expect(minuteSelect).toMatch(/disabled/);
  });
});
