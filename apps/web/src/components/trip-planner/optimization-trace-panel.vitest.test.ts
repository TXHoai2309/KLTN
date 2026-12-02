import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  CHECK_KEYS,
  type PlannerOptimizationTrace,
  type PlannerResult,
} from "@/modules/trip-planner/planner-contract";
import { tripRequirementInputSchema } from "@/modules/trip-requirement/trip-requirement-contract";
import {
  evaluateItineraryDiagnostics,
  OptimizationTracePanel,
  TRACE_FIELD_TOOLTIPS,
} from "./optimization-trace-panel";

function makeTrace(overrides: Partial<PlannerOptimizationTrace> = {}): PlannerOptimizationTrace {
  return {
    mode: "v2",
    initialScore: 6397.2,
    finalScore: 6397.2,
    violationsBefore: 0,
    violationsAfter: 0,
    dpStatesEvaluated: 20118,
    dpCacheHits: 20,
    movesAccepted: {
      intraDay: 1,
      relocate: 0,
      swap: 0,
      substitute: 0,
      fill: 0,
      stretch: 0,
    },
    substitutions: [],
    spatialSource: "CATALOG_ONLY",
    estimatedRouteCostVnd: null,
    elapsedMs: 111,
    ...overrides,
  };
}

function makeProposal(overrides: Partial<PlannerResult> = {}): PlannerResult {
  return {
    proposalId: "prop-trace-1",
    phase: "PRELIMINARY_PROPOSAL",
    status: "PROPOSAL_READY",
    requirement: tripRequirementInputSchema.parse({
      startDate: "2026-12-05",
      durationDays: 3,
      transport: "MOTORCYCLE",
      interests: ["NATURE"],
    }),
    timezone: "Asia/Ho_Chi_Minh",
    days: [
      {
        day: 1,
        date: "2026-12-05",
        distanceMeters: 120_000,
        travelSeconds: 10_800, // 3h
        stops: [
          {
            order: 1,
            destination: {
              id: "d1",
              name: "Cổng trời Quản Bạ",
              description: "Điểm ngắm núi đôi",
              area: "Quản Bạ",
              address: null,
              category: "Cảnh quan",
              latitude: 23.07,
              longitude: 104.98,
              image: null,
            },
            arrivalMinute: 540,
            departureMinute: 600,
            visitDurationMinutes: 60,
            scheduleState: "PLANNED",
            inbound: null,
            validationStatus: "PASS",
          },
        ],
      },
      {
        day: 2,
        date: "2026-12-06",
        distanceMeters: 110_000,
        travelSeconds: 12_600, // 3.5h
        stops: [
          {
            order: 1,
            destination: {
              id: "d2",
              name: "Đèo Mã Pí Lèng",
              description: "Tứ đại đỉnh đèo",
              area: "Mèo Vạc",
              address: null,
              category: "Cảnh quan",
              latitude: 23.25,
              longitude: 105.41,
              image: null,
            },
            arrivalMinute: 540,
            departureMinute: 600,
            visitDurationMinutes: 60,
            scheduleState: "PLANNED",
            inbound: null,
            validationStatus: "PASS",
          },
        ],
      },
    ],
    checks: CHECK_KEYS.map((key) => ({ key, status: "PASS" as const, issues: [] })),
    warnings: [],
    reasonCodes: [],
    eligibleForFinalConfirmation: true,
    optimizationTrace: makeTrace(),
    ...overrides,
  };
}

describe("OptimizationTracePanel & evaluateItineraryDiagnostics", () => {
  it("evaluates a clean 5/5 optimal itinerary as good and ready to save", () => {
    const diag = evaluateItineraryDiagnostics(makeProposal());
    expect(diag.tone).toBe("good");
    expect(diag.verdictTitle).toContain("ổn định");
    expect(diag.statusBullets.some((b) => b.includes("111 ms") && b.includes("20"))).toBe(true);
    expect(diag.statusBullets.some((b) => b.includes("5/5"))).toBe(true);
    expect(diag.actionBullets.some((b) => b.includes("Lưu chuyến"))).toBe(true);
  });

  it("flags heavy driving days (>6h motorbike) and overnight self-drive warning as caution with concrete actions", () => {
    const proposal = makeProposal({
      days: [
        {
          ...makeProposal().days[0]!,
          day: 1,
          travelSeconds: Math.round(7.2 * 3600),
        },
        {
          ...makeProposal().days[1]!,
          day: 3,
          travelSeconds: Math.round(13 * 3600),
        },
      ],
      warnings: [
        {
          code: "TRAVELER_CLOCK_LATE_DRIVING",
          day: 1,
          destinationId: null,
          message:
            "Cảnh báo an toàn lái xe xuyên đêm: tự lái từ tối hôm trước kéo qua nửa đêm tới rạng sáng Ngày 1 có nguy cơ mệt mỏi.",
        },
      ],
    });
    const diag = evaluateItineraryDiagnostics(proposal);
    expect(diag.tone).toBe("caution");
    expect(diag.statusBullets.some((b) => b.includes("7.2 giờ") && b.includes("13 giờ"))).toBe(true);
    expect(diag.statusBullets.some((b) => b.includes("xuyên đêm"))).toBe(true);
    expect(diag.actionBullets.some((b) => b.includes("xe khách đêm"))).toBe(true);
  });

  it("flags hard constraint violations as blocked with fix guidance", () => {
    const proposal = makeProposal({
      eligibleForFinalConfirmation: false,
      checks: CHECK_KEYS.map((key) =>
        key === "OPENING_HOURS"
          ? {
              key,
              status: "VIOLATION" as const,
              issues: [{ code: "CLOSED_ON_DAY", day: 2, destinationId: "d2", message: "Chợ đóng cửa vào thứ Hai." }],
            }
          : { key, status: "PASS" as const, issues: [] },
      ),
      optimizationTrace: makeTrace({ violationsBefore: 2, violationsAfter: 1 }),
    });
    const diag = evaluateItineraryDiagnostics(proposal);
    expect(diag.tone).toBe("blocked");
    expect(diag.statusBullets.some((b) => b.includes("Giờ mở cửa"))).toBe(true);
    expect(diag.actionBullets.some((b) => b.includes("Giờ mở cửa"))).toBe(true);
  });

  it("renders all English trace keys, ? tooltips with Vietnamese explanations, and diagnosis sections", () => {
    const proposal = makeProposal({
      optimizationTrace: makeTrace({
        estimatedRouteCostVnd: 1_250_000,
        spatialSource: "POSTGIS",
        movesAccepted: { intraDay: 2, relocate: 1, swap: 0, substitute: 1, fill: 0, stretch: 0 },
        substitutions: [
          {
            day: 2,
            removedId: "old-1",
            removedName: "Chợ phiên Đồng Văn",
            addedId: "new-1",
            addedName: "Phố cổ Đồng Văn",
            reason: "OPENING_HOURS",
          },
        ],
      }),
    });

    const html = renderToStaticMarkup(createElement(OptimizationTracePanel, { proposal }));

    // All English metric keys preserved verbatim
    const expectedEnglishKeys = [
      "mode",
      "elapsedMs",
      "initialScore",
      "finalScore",
      "violationsBefore",
      "violationsAfter",
      "dpStatesEvaluated",
      "dpCacheHits",
      "spatialSource",
      "estimatedRouteCostVnd",
      "movesAccepted",
      "intraDay",
      "relocate",
      "swap",
      "substitute",
      "fill",
      "stretch",
      "substitutions",
    ];
    for (const key of expectedEnglishKeys) {
      expect(html).toContain(`>${key}<`);
      expect(TRACE_FIELD_TOOLTIPS[key]).toBeTruthy();
      expect(html).toContain(TRACE_FIELD_TOOLTIPS[key]!);
    }

    // Tooltip accessibility + values + substitution detail
    expect(html).toContain('role="tooltip"');
    expect(html).toContain("POSTGIS");
    expect(html).toContain("1.250.000đ");
    expect(html).toContain("Chợ phiên Đồng Văn");
    expect(html).toContain("Phố cổ Đồng Văn");

    // Vietnamese evaluation sections below the metrics
    expect(html).toContain("Bản hành trình này đang như thế nào?");
    expect(html).toContain("Cần làm gì ở bản hành trình này?");
  });
});

