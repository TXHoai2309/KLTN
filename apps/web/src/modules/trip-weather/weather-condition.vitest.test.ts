import { describe, expect, it } from "vitest";
import { dayCondition, weatherCondition } from "./weather-condition";

describe("weather condition labels", () => {
  it("maps WMO codes to Vietnamese labels and rejects missing codes", () => {
    expect(weatherCondition(0)?.label).toBe("Trời quang");
    expect(weatherCondition(3)?.kind).toBe("cloudy");
    expect(weatherCondition(45)?.label).toBe("Sương mù");
    expect(weatherCondition(81)?.label).toBe("Mưa rào");
    expect(weatherCondition(95)?.kind).toBe("storm");
    expect(weatherCondition(null)).toBeNull();
    expect(weatherCondition(4)).toBeNull();
  });

  it("headlines the most severe daytime code, ignoring the night", () => {
    const hours = [
      { time: "2026-11-30T02:00", weatherCode: 95 },
      { time: "2026-11-30T09:00", weatherCode: 1 },
      { time: "2026-11-30T15:00", weatherCode: 61 },
    ];
    expect(dayCondition(hours)?.label).toBe("Mưa");
    expect(dayCondition([{ time: "2026-11-30T09:00", weatherCode: null }])).toBeNull();
  });
});
