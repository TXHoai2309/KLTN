import { describe, expect, it } from "vitest";
import type { Database } from "@KLTN/db";
import { weekdays } from "../destination/destination-contract";
import type { StructuredLlmClient } from "../preference-extraction/preference-extraction-client";
import { replanTrip } from "./replan-service";

const openAllWeek = (opens = 420, closes = 1260) =>
  weekdays.map(dayOfWeek => ({ dayOfWeek, status: "OPEN", intervals: [{ opensAtMinute: opens, closesAtMinute: closes }] }));

const updatedAt = new Date("2026-10-17T00:00:00.000Z");

describe("Ticket 06: In-Trip Bitmask DP rescheduling & DP drop options (Q1, Q3, Q9)", () => {
  it("deterministically reorders and computes reachable startMinute for remaining visits from current GPS while keeping Elapsed visits immutable", async () => {
    // 2026-10-17 09:00 Vietnam time = 02:00 UTC
    const now = () => new Date("2026-10-17T02:00:00.000Z");
    const trip = {
      id: "trip-intrip-1",
      userId: "traveler-1",
      startDate: new Date("2026-10-17T00:00:00.000Z"),
      durationDays: 1,
      transport: "MOTORCYCLE",
      updatedAt,
      days: [
        {
          dayIndex: 1,
          localDate: new Date("2026-10-17T00:00:00.000Z"),
          visits: [
            {
              id: "elapsed-1",
              destinationId: "dest-done",
              order: 1,
              startMinute: 450, // 07:30-08:30 (already elapsed at 09:00)
              plannedDurationMinutes: 60,
              destination: { id: "dest-done", name: "Đã đi xong", visibility: "VISIBLE", deletedAt: null },
            },
            {
              id: "rem-far",
              destinationId: "dest-far",
              order: 2,
              startMinute: 550, // LLM/old schedule had far stop first
              plannedDurationMinutes: 60,
              destination: { id: "dest-far", name: "Điểm xa hơn", visibility: "VISIBLE", deletedAt: null },
            },
            {
              id: "rem-near",
              destinationId: "dest-near",
              order: 3,
              startMinute: 700,
              plannedDurationMinutes: 60,
              destination: { id: "dest-near", name: "Điểm gần GPS", visibility: "VISIBLE", deletedAt: null },
            },
          ],
        },
      ],
    };

    const catalog = [
      {
        id: "dest-done",
        name: "Đã đi xong",
        latitude: 23.0,
        longitude: 105.0,
        suggestedDurationMinutes: 60,
        isOutdoor: true,
        isMountainPass: false,
        openingDays: openAllWeek(),
      },
      {
        id: "dest-far",
        name: "Điểm xa hơn",
        latitude: 23.18,
        longitude: 105.18,
        suggestedDurationMinutes: 60,
        isOutdoor: true,
        isMountainPass: false,
        openingDays: openAllWeek(),
      },
      {
        id: "dest-near",
        name: "Điểm gần GPS",
        latitude: 23.01,
        longitude: 105.01,
        suggestedDurationMinutes: 60,
        isOutdoor: true,
        isMountainPass: false,
        openingDays: openAllWeek(),
      },
      {
        id: "dest-added",
        name: "Điểm mới thêm gần",
        latitude: 23.02,
        longitude: 105.02,
        suggestedDurationMinutes: 45,
        isOutdoor: true,
        isMountainPass: false,
        openingDays: openAllWeek(),
      },
    ];

    const db = {
      trip: { findFirst: async () => trip },
      destination: { findMany: async () => catalog },
    } as unknown as Database;

    // LLM adds dest-added with a naive guessed time (09:05) — DP must compute physically reachable times & order!
    const llm = {
      complete: async () => ({
        rawText: JSON.stringify({
          operations: [
            {
              operationType: "ADD_VISIT",
              targetVisitId: null,
              destinationId: "dest-added",
              params: { dayIndex: 1, position: null, startTime: "09:05", durationMinutes: 45 },
            },
          ],
          mandatoryEndpoint: { destinationId: "dest-far", deadline: "17:00" },
          needsClarification: false,
          clarificationReason: null,
        }),
        model: "fake-model",
      }),
    } as StructuredLlmClient;

    const res = await replanTrip(
      "trip-intrip-1",
      "traveler-1",
      {
        baseRevision: updatedAt.toISOString(),
        location: { latitude: 23.0, longitude: 105.0, source: "GPS", capturedAt: "2026-10-17T02:00:00+07:00" },
        need: "Thêm điểm mới gần đây nhưng vẫn kịp tới Điểm xa hơn trước 17:00",
      },
      { database: db, llm, now, createVisitId: () => "visit-added-1" },
    );

    expect(res.status).toBe("PROPOSED");
    if (res.status !== "PROPOSED") return;
    const visits = res.candidate.days[0]!.visits;
    // Elapsed visit must stay strictly untouched at index 0.
    expect(visits[0]).toMatchObject({ visitId: "elapsed-1", startMinute: 450, plannedDurationMinutes: 60 });
    // Mandatory endpoint must be last and arrive <= 17:00 (1020).
    expect(visits.at(-1)!.visitId).toBe("rem-far");
    expect(visits.at(-1)!.startMinute).toBeLessThanOrEqual(1020);
    // Remaining visits must have strictly non-overlapping, chronologically increasing start times >= now (540).
    for (let i = 1; i < visits.length; i++) {
      expect(visits[i]!.startMinute).toBeGreaterThanOrEqual(540);
      if (i > 1) {
        expect(visits[i]!.startMinute).toBeGreaterThanOrEqual(visits[i - 1]!.startMinute + visits[i - 1]!.plannedDurationMinutes);
      }
    }
    expect(res.dpRescheduled).toBe(true);
    expect(res.dpDropOptions ?? []).toEqual([]);
  });

  it("never auto-deletes visits when mandatoryEndpoint deadline cannot fit all remaining stops, and returns zero-cost DP drop options (Q9)", async () => {
    // 2026-10-17 15:00 Vietnam time = 08:00 UTC (nowMinute = 900)
    const now = () => new Date("2026-10-17T08:00:00.000Z");
    const trip = {
      id: "trip-intrip-2",
      userId: "traveler-1",
      startDate: new Date("2026-10-17T00:00:00.000Z"),
      durationDays: 1,
      transport: "MOTORCYCLE",
      updatedAt,
      days: [
        {
          dayIndex: 1,
          localDate: new Date("2026-10-17T00:00:00.000Z"),
          visits: [
            {
              id: "rem-1",
              destinationId: "d1",
              order: 1,
              startMinute: 910,
              plannedDurationMinutes: 60,
              destination: { id: "d1", name: "Điểm 1", visibility: "VISIBLE", deletedAt: null },
            },
            {
              id: "rem-2",
              destinationId: "d2",
              order: 2,
              startMinute: 980,
              plannedDurationMinutes: 60,
              destination: { id: "d2", name: "Điểm 2", visibility: "VISIBLE", deletedAt: null },
            },
            {
              id: "rem-end",
              destinationId: "dend",
              order: 3,
              startMinute: 1050,
              plannedDurationMinutes: 30,
              destination: { id: "dend", name: "Bến xe Hà Giang", visibility: "VISIBLE", deletedAt: null },
            },
          ],
        },
      ],
    };

    const catalog = [
      { id: "d1", name: "Điểm 1", latitude: 23.01, longitude: 105.01, suggestedDurationMinutes: 60, isOutdoor: true, isMountainPass: false, openingDays: openAllWeek() },
      { id: "d2", name: "Điểm 2", latitude: 23.02, longitude: 105.02, suggestedDurationMinutes: 60, isOutdoor: true, isMountainPass: false, openingDays: openAllWeek() },
      { id: "dend", name: "Bến xe Hà Giang", latitude: 23.03, longitude: 105.03, suggestedDurationMinutes: 30, isOutdoor: false, isMountainPass: false, openingDays: openAllWeek() },
    ];

    const db = {
      trip: { findFirst: async () => trip },
      destination: { findMany: async () => catalog },
    } as unknown as Database;

    // Deadline 16:40 (1000) -> only 100 min from 15:00 -> d1 (60m) + d2 (60m) + drives cannot all fit,
    // so DP keeps all 3 visits in candidate (no auto-deletion!) AND returns DP drop options dropping 1 stop!
    const llm = {
      complete: async () => ({
        rawText: JSON.stringify({
          operations: [],
          mandatoryEndpoint: { destinationId: "dend", deadline: "16:40" },
          needsClarification: false,
          clarificationReason: null,
        }),
        model: "fake-model",
      }),
    } as StructuredLlmClient;

    const res = await replanTrip(
      "trip-intrip-2",
      "traveler-1",
      {
        baseRevision: updatedAt.toISOString(),
        location: { latitude: 23.0, longitude: 105.0, source: "GPS", capturedAt: "2026-10-17T02:00:00+07:00" },
        need: "Phải có mặt ở Bến xe Hà Giang trước 16:40",
      },
      { database: db, llm, now },
    );

    expect(res.status).toBe("PROPOSED");
    if (res.status !== "PROPOSED") return;
    // Q9: NO automatic deletion — all 3 visits stay in candidate!
    expect(res.candidate.days[0]!.visits.map(v => v.visitId)).toEqual(["rem-1", "rem-2", "rem-end"]);
    // Q9: DP drop options are surfaced directly from the Bitmask DP table!
    expect(res.dpDropOptions && res.dpDropOptions.length).toBeGreaterThan(0);
    for (const opt of res.dpDropOptions ?? []) {
      expect(opt.dropVisitIds).toHaveLength(1);
      expect(opt.estimatedEndpointArrivalMinute).toBeLessThanOrEqual(1000);
    }
  });
});
