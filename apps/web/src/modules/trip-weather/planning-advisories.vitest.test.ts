import { describe, expect, it } from "vitest";
import { planningAdvisories } from "./trip-weather-service";
import { computeSunTimes } from "./sun-times";
import { planningAdvisoryText } from "./trip-weather-panel";

// Reference itineraries spec Q9/Q11 (tickets 04–05): notes only; never part of the Validator.
const pass = { id: "mpl", latitude: 23.24, longitude: 105.41, isOutdoor: true, bestMonths: [] as number[], isMountainPass: true };
const field = { id: "sung-la", latitude: 23.24, longitude: 105.2, isOutdoor: true, bestMonths: [10, 11, 12], isMountainPass: false };
const map = new Map([[pass.id, pass], [field.id, field]]);
const sunset = computeSunTimes(pass.latitude, pass.longitude, "2026-12-05").sunsetMinute!;

describe("planning advisories", () => {
  it("notes a visit outside the place's best months", () => {
    const notes = planningAdvisories([{ day: 1, date: "2026-07-10", stops: [{ destinationId: "sung-la", arrivalMinute: 600, departureMinute: 660 }] }], map);
    expect(notes).toEqual([{ kind: "OUT_OF_SEASON", day: 1, destinationId: "sung-la", month: 7, bestMonths: [10, 11, 12] }]);
    expect(planningAdvisoryText(notes[0]!, new Map([["sung-la", "Sủng Là"]]))).toBe("Ngày 1 · Sủng Là: đẹp nhất tháng 10–12, chuyến ghé vào tháng 7.");
  });
  it("is silent in season, without month data, or without a date", () => {
    expect(planningAdvisories([{ day: 1, date: "2026-11-10", stops: [{ destinationId: "sung-la", arrivalMinute: 600, departureMinute: 660 }] }], map)).toEqual([]);
    expect(planningAdvisories([{ day: 1, date: "2026-07-10", stops: [{ destinationId: "mpl", arrivalMinute: 600, departureMinute: 620 }] }], map)).toEqual([]);
    expect(planningAdvisories([{ day: 1, date: null, stops: [{ destinationId: "sung-la", arrivalMinute: 600, departureMinute: 660 }] }], map)).toEqual([]);
  });
  it("uses each visit's own month across a trip that spans two months", () => {
    const notes = planningAdvisories([
      { day: 1, date: "2026-09-30", stops: [{ destinationId: "sung-la", arrivalMinute: 600, departureMinute: 660 }] },
      { day: 2, date: "2026-10-01", stops: [{ destinationId: "sung-la", arrivalMinute: 600, departureMinute: 660 }] },
    ], map);
    expect(notes.map(note => note.day)).toEqual([1]);
  });
  it("notes a mountain pass reached or left after sunset, not before", () => {
    expect(planningAdvisories([{ day: 1, date: "2026-12-05", stops: [{ destinationId: "mpl", arrivalMinute: sunset - 60, departureMinute: sunset - 30 }] }], map)).toEqual([]);
    const late = planningAdvisories([{ day: 1, date: "2026-12-05", stops: [{ destinationId: "mpl", arrivalMinute: sunset - 10, departureMinute: sunset + 15 }] }], map);
    expect(late).toEqual([{ kind: "PASS_AFTER_DARK", day: 1, destinationId: "mpl", atMinute: sunset + 15, sunsetMinute: sunset }]);
    expect(planningAdvisoryText(late[0]!, new Map([["mpl", "Mã Pì Lèng"]]))).toContain("Không nên đổ đèo khi trời tối hoặc sương mù");
  });
  it("ignores places that are not passes and keeps one note per late pass stop in a multi-stop day", () => {
    const notes = planningAdvisories([{ day: 1, date: "2026-12-05", stops: [
      { destinationId: "sung-la", arrivalMinute: sunset + 10, departureMinute: sunset + 40 },
      { destinationId: "mpl", arrivalMinute: sunset + 60, departureMinute: sunset + 80 },
    ] }], map);
    expect(notes.filter(note => note.kind === "PASS_AFTER_DARK").map(note => note.destinationId)).toEqual(["mpl"]);
  });
});
