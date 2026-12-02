import { describe, expect, it } from "vitest";
import {
  scheduleRuleFromRow,
  scheduleRuleSchema,
  scheduleRuleToRow,
  scheduleRulesSchema,
  timeWindowFromRow,
  timeWindowToRow,
  timeWindowsSchema,
} from "./destination-visit-timing";
import { destinationV3PatchSchema } from "./destination-v3-contract";
import {
  destinationDraft,
  destinationDraftPayload,
  emptyScheduleRule,
} from "@/app/admin/destinations/destination-v3-form-model";

const rule = (patch: Record<string, unknown> = {}) => ({
  kind: "LUNAR_YEARLY", effect: "ONLY_OPEN", label: "Chợ tình Khâu Vai", intervalDays: null, anchorDate: null,
  month: 3, day: 26, durationDays: 2, start: null, end: null, note: null, ...patch,
});

describe("ADR-71 time windows", () => {
  it("accepts several best/avoid windows, sorts them and allows an end of 24:00", () => {
    const parsed = timeWindowsSchema.parse([
      { kind: "BEST", start: "15:30", end: "16:30", months: [], reason: " Nắng nghiêng " },
      { kind: "AVOID", start: "17:00", end: "24:00", months: [12, 1], reason: "Tối, sương mù" },
      { kind: "BEST", start: "07:00", end: "08:30", months: [], reason: "Mát, dễ leo" },
    ]);
    expect(parsed.map(w => `${w.kind} ${w.start}-${w.end}`)).toEqual(["BEST 07:00-08:30", "BEST 15:30-16:30", "AVOID 17:00-24:00"]);
    expect(parsed[1]!.reason).toBe("Nắng nghiêng");
    expect(parsed[2]).toMatchObject({ months: [1, 12], reason: "Tối, sương mù" });
  });

  it("requires a reason for every window", () => {
    for (const reason of ["", "   ", null, undefined])
      expect(timeWindowsSchema.safeParse([{ kind: "BEST", start: "07:00", end: "09:00", months: [], reason }]).success).toBe(false);
  });

  it("rejects reversed ranges and overlaps within shared months, but not across disjoint months", () => {
    expect(timeWindowsSchema.safeParse([{ kind: "BEST", start: "10:00", end: "09:00", months: [], reason: "x" }]).success).toBe(false);
    const clash = timeWindowsSchema.safeParse([
      { kind: "BEST", start: "07:00", end: "10:00", months: [], reason: "x" },
      { kind: "AVOID", start: "09:00", end: "11:00", months: [5], reason: "y" },
    ]);
    expect(clash.success).toBe(false);
    if (!clash.success) expect(clash.error.issues[0]!.path).toEqual([1, "start"]);
    expect(timeWindowsSchema.safeParse([
      { kind: "BEST", start: "07:00", end: "10:00", months: [9, 10], reason: "x" },
      { kind: "AVOID", start: "09:00", end: "11:00", months: [5], reason: "y" },
    ]).success).toBe(true);
  });

  it("round-trips through database rows in minutes", () => {
    const [window] = timeWindowsSchema.parse([{ kind: "AVOID", start: "11:00", end: "24:00", months: [6], reason: "Nắng gắt" }]);
    const row = timeWindowToRow(window!, 0);
    expect(row).toMatchObject({ position: 0, startMinute: 660, endMinute: 1440 });
    expect(timeWindowFromRow(row)).toEqual(window);
  });
});

describe("ADR-71 schedule rules", () => {
  it("accepts a lunar yearly event and an every-N-days market", () => {
    expect(scheduleRuleSchema.safeParse(rule()).success).toBe(true);
    expect(scheduleRuleSchema.safeParse(rule({
      kind: "EVERY_N_DAYS", effect: "HIGHLIGHT", label: "Chợ phiên Phố Cáo", intervalDays: 6, anchorDate: "2026-12-04",
      month: null, day: null, durationDays: 1, start: "07:00", end: "09:00",
    })).success).toBe(true);
  });

  it("requires the fields of the chosen kind and rejects fields of the other kind", () => {
    const missing = scheduleRuleSchema.safeParse(rule({ kind: "EVERY_N_DAYS", month: null, day: null, durationDays: 1 }));
    expect(missing.success).toBe(false);
    if (!missing.success) expect(missing.error.issues.map(i => i.path[0]).sort()).toEqual(["anchorDate", "intervalDays"]);
    expect(scheduleRuleSchema.safeParse(rule({ intervalDays: 6 })).success).toBe(false);
    expect(scheduleRuleSchema.safeParse(rule({ kind: "SOLAR_YEARLY", month: 2, day: 30 })).success).toBe(false);
    expect(scheduleRuleSchema.safeParse(rule({ kind: "SOLAR_YEARLY", month: 2, day: 29 })).success).toBe(true);
    expect(scheduleRuleSchema.safeParse(rule({ day: 31 })).success).toBe(false);
    expect(scheduleRuleSchema.safeParse(rule({ anchorDate: null, kind: "EVERY_N_DAYS", intervalDays: 6, month: null, day: null, durationDays: 1 })).success).toBe(false);
    expect(scheduleRuleSchema.safeParse(rule({ kind: "EVERY_N_DAYS", intervalDays: 6, anchorDate: "2026-02-30", month: null, day: null, durationDays: 1 })).success).toBe(false);
    expect(scheduleRuleSchema.safeParse(rule({ start: "18:00" })).success).toBe(false);
    expect(scheduleRuleSchema.safeParse(rule({ label: "  " })).success).toBe(false);
    expect(scheduleRulesSchema.safeParse(Array.from({ length: 11 }, () => rule())).success).toBe(false);
  });

  it("round-trips through database rows with a UTC date anchor", () => {
    const parsed = scheduleRuleSchema.parse(rule({
      kind: "EVERY_N_DAYS", effect: "HIGHLIGHT", intervalDays: 6, anchorDate: "2026-12-04", month: null, day: null, durationDays: 1, start: "07:00", end: "09:00",
    }));
    const row = scheduleRuleToRow(parsed, 2);
    expect(row.anchorDate?.toISOString()).toBe("2026-12-04T00:00:00.000Z");
    expect(scheduleRuleFromRow(row)).toEqual(parsed);
  });
});

describe("ADR-71 admin form payload", () => {
  const dto = {
    id: "d1", name: "Chợ tình Khâu Vai", description: "x", area: "hà giang", category: "văn hóa - lịch sử", interests: ["CULTURE_HISTORY"],
    latitude: 23, longitude: 105, suggestedDurationMinutes: null, minimumDurationMinutes: null, isOutdoor: false, bestMonths: [], isMountainPass: false,
    openingDays: [], visibility: "VISIBLE", createdAt: "2026-12-01T00:00:00.000Z", updatedAt: "2026-12-01T00:00:00.000Z",
    timeWindows: [{ kind: "BEST", start: "07:00", end: "09:00", months: [], reason: "Chợ đông nhất" }],
    scheduleRules: [rule()],
  } as never;

  it("sends neither list when unchanged", () => {
    const payload = destinationDraftPayload(destinationDraft(dto), dto);
    expect(payload).not.toHaveProperty("timeWindows");
    expect(payload).not.toHaveProperty("scheduleRules");
  });

  it("sends the whole list when a row changes and nulls the fields of the other kind", () => {
    const draft = destinationDraft(dto);
    draft.timeWindows[0]!.end = "24:00";
    draft.scheduleRules.push({ ...emptyScheduleRule(), label: "Chợ phiên", intervalDays: "6", anchorDate: "2026-12-04", month: "5", day: "9" });
    const payload = destinationDraftPayload(draft, dto);
    expect(payload.timeWindows).toEqual([{ kind: "BEST", start: "07:00", end: "24:00", months: [], reason: "Chợ đông nhất" }]);
    expect(payload.scheduleRules?.[1]).toMatchObject({ kind: "EVERY_N_DAYS", intervalDays: 6, anchorDate: "2026-12-04", month: null, day: null, durationDays: 1 });
    expect(destinationV3PatchSchema.safeParse(payload).success).toBe(true);
  });
});
