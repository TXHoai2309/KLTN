import { describe, expect, it } from "vitest";

import { buildAccessLeg } from "./tripsage-access-leg";

// A street address in Hà Nội whose label names no city (Thanh Xuân, ~21.0 N 105.82 E).
const HOME = "Ngõ 29 Phố Khương Hạ";
const HOME_POINT = { latitude: 20.9925, longitude: 105.8160 };
const coach = (from: string, to: string) => ({ mode: "SLEEPER_BUS" as const, from, to, durationMinutes: 450, priceVndPerPerson: 0 });
const leg = { hubId: "HA_GIANG_CITY", outbound: [coach(HOME, "TP Hà Giang (bến xe phía Nam)")], return: [coach("TP Hà Giang (bến xe phía Nam)", HOME)] };

describe("access leg fare from a street-address origin", () => {
  it("prices the coach by the origin's province, keeping the label as typed", () => {
    const priced = buildAccessLeg(leg, HOME, 1, null, null, { homePoint: HOME_POINT });
    for (const segment of [...priced.outbound, ...priced.return]) {
      expect(segment).toMatchObject({ priceSource: "ESTIMATE", priceVndPerPerson: 325_000 });
    }
    expect(priced.outbound[0]!.from).toBe(HOME);
    expect(priced.missingPriceSegments).toBeUndefined();
    expect(priced.totalVnd).toBe(650_000);
  });
  it("stays 'chưa có giá' without coordinates, and outside the known provinces", () => {
    expect(buildAccessLeg(leg, HOME, 1).outbound[0]).toMatchObject({ priceSource: "MISSING", priceVndPerPerson: 0 });
    const farAway = buildAccessLeg(leg, HOME, 1, null, null, { homePoint: { latitude: 11.94, longitude: 108.44 } });
    expect(farAway.outbound[0]).toMatchObject({ priceSource: "MISSING" });
  });
  it("keeps the estimate when the leg is rebuilt for another group size", () => {
    const priced = buildAccessLeg(leg, HOME, 1, null, null, { homePoint: HOME_POINT });
    const strip = (segments: typeof priced.outbound) => segments.map(({ priceSource: _s, priceLookupDate: _d, ...segment }) => segment);
    const rebuilt = buildAccessLeg({ hubId: "HA_GIANG_CITY", outbound: strip(priced.outbound), return: strip(priced.return) }, HOME, 3, null, priced);
    expect(rebuilt.totalVnd).toBe(3 * 650_000);
  });
});
