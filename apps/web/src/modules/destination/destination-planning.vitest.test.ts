import { describe, expect, it } from "vitest";
import { destinationDraft, destinationDraftPayload } from "@/app/admin/destinations/destination-v3-form-model";
import { destinationProfileSchema } from "../content-profile/content-profile-contract";
import { isFeaturedDestination } from "../trip-planner/planner-candidates";
import { destinationPlanningSchema } from "./destination-planning-contract";
import { proposeDestinationPlanning } from "./destination-planning-proposal";
import { destinationV3PatchSchema } from "./destination-v3-contract";

describe("destination planning data (ticket 12)", () => {
  it("validates strictly, de-duplicates and orders tags", () => {
    expect(destinationPlanningSchema.parse({ priority: 1, experienceTags: ["MARKET_DAY", "CLOUD_SUNRISE", "MARKET_DAY"], effortLevel: "EASY", visitWindows: ["SUNSET", "SUNRISE"] }))
      .toEqual({ priority: 1, experienceTags: ["CLOUD_SUNRISE", "MARKET_DAY"], effortLevel: "EASY", visitWindows: ["SUNRISE", "SUNSET"] });
    expect(destinationPlanningSchema.safeParse({ priority: 4, experienceTags: [], effortLevel: null, visitWindows: [] }).success).toBe(false);
    expect(destinationPlanningSchema.safeParse({ priority: null, experienceTags: ["SWIM"], effortLevel: null, visitWindows: [] }).success).toBe(false);
  });

  it("an old profile without planning data reads as unknown (null / empty), never as a value", () => {
    const parsed = destinationProfileSchema.parse({});
    expect(parsed).toMatchObject({ priority: null, experienceTags: [], effortLevel: null, visitWindows: [] });
  });

  it("the admin form sends only changed planning fields, and empty clears them", () => {
    const dto = { id: "d1", name: "Chợ phiên Đồng Văn", description: "x", category: "văn hóa", updatedAt: "2026-11-29T00:00:00.000Z", profile: { priority: 2, experienceTags: ["MARKET_DAY"], effortLevel: "EASY", visitWindows: [] } } as never;
    const draft = { ...destinationDraft(dto), priority: "1", visitWindows: ["MORNING" as const] };
    const payload = destinationDraftPayload(draft, dto);
    expect(payload).toMatchObject({ priority: 1, visitWindows: ["MORNING"] });
    expect(payload).not.toHaveProperty("experienceTags");
    expect(destinationV3PatchSchema.safeParse(payload).success).toBe(true);
    expect(destinationDraftPayload({ ...destinationDraft(dto), effortLevel: "" }, dto)).toMatchObject({ effortLevel: null });
  });

  it("priority replaces the featured name list once reviewed", () => {
    expect(isFeaturedDestination({ name: "Cột cờ Lũng Cú", priority: 2 })).toBe(false);
    expect(isFeaturedDestination({ name: "Rừng thông Yên Minh", priority: 1 })).toBe(true);
    expect(isFeaturedDestination({ name: "Cột cờ Lũng Cú" })).toBe(true); // not reviewed yet: legacy list
    expect(isFeaturedDestination({ name: "Pả Vi Thượng", priority: 3 })).toBe(false);
  });

  it("proposes tags only from evidence and leaves unknown effort empty", () => {
    const market = proposeDestinationPlanning({ name: "Chợ phiên Đồng Văn", category: "văn hóa", bestVisitTime: "Buổi sáng Chủ nhật", visitNotes: null, featured: false });
    expect(market).toMatchObject({ experienceTags: ["MARKET_DAY"], visitWindows: ["MORNING"], effortLevel: "EASY", priority: 2 });
    const trek = proposeDestinationPlanning({ name: "Pả Vi Thượng", category: "làng du lịch", visitNotes: "Cung trekking leo dốc, săn mây lúc bình minh", featured: false });
    expect(trek).toMatchObject({ effortLevel: "HARD", experienceTags: ["CLOUD_SUNRISE", "HIKE_STEEP"] });
    const cave = proposeDestinationPlanning({ name: "Hang Lùng Khúy", category: "thiên nhiên – hang động", featured: false });
    expect(cave).toMatchObject({ effortLevel: null, experienceTags: [], visitWindows: [] });
  });
});
