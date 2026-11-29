import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TripsageCostCard } from "@/components/tripsage-chat/tripsage-cost-card";
import { summarizeItinerary } from "./tripsage-chat-context";
import { retierTripCost } from "./tripsage-cost-retier";
import { personaPlanningDeps } from "./__fixtures__/persona-catalog";
import { PERSONA_CASES, runPersona } from "./__fixtures__/persona-cases";

/** Ticket 17 (Q34): switching a tier re-prices on the server, shows each option's difference, never calls the model. */
const journey = { origin: { label: "TP Hà Giang (bến xe phía Nam)", latitude: 22.8036, longitude: 104.9783, source: "MANUAL" as const, confirmed: true }, departureMinute: 645, returnDeadlineMinute: 720, returnDepartureMinute: null };

async function baseline() {
  const run = await runPersona(PERSONA_CASES.find(p => p.id === "06a4bbcf")!);
  const body = (selections: object, cost = run.cost!) => ({ journey, tripInfo: run.tripInfo, currentItinerary: summarizeItinerary(run.plan!), accessLeg: run.accessLeg, cost, selections });
  return { run, body };
}

describe("cost tier switch (ticket 17)", () => {
  it("HOMESTAY → HOTEL adds 4 nights × 1 room × 300.000đ; switching back restores the total", async () => {
    const { run, body } = await baseline();
    const start = run.cost!;
    const hotel = await retierTripCost({ body: body({ lodgingTier: "HOTEL", mealTier: start.selections!.mealTier, rentalTier: start.selections!.rentalTier }), planning: personaPlanningDeps() });
    expect(hotel.cost.total - start.total).toBe(4 * 300_000);
    expect(hotel.cost.selections?.lodgingTier).toBe("HOTEL");
    expect(hotel.deltas.lodgingTier.HOMESTAY).toBe(-1_200_000);
    const back = await retierTripCost({ body: body({ lodgingTier: "HOMESTAY", mealTier: start.selections!.mealTier, rentalTier: start.selections!.rentalTier }, hotel.cost), planning: personaPlanningDeps() });
    expect(back.cost.total).toBe(start.total);
  });

  it("over the cap the label turns to 'Vượt', and options that would break the cap say so", async () => {
    const { run, body } = await baseline();
    const tight = { ...run.cost!, budgetCap: run.cost!.total + 100_000 };
    const out = await retierTripCost({ body: body({ lodgingTier: "HOTEL", mealTier: "COMFORT", rentalTier: tight.selections!.rentalTier }, tight), planning: personaPlanningDeps() });
    expect(out.cost.withinCap).toBe(false);
    const html = renderToStaticMarkup(createElement(TripsageCostCard, { cost: out.cost, onRetier: () => {}, tierDeltas: out.deltas }));
    expect(html).toContain("Vượt trần");
    expect(html).toMatch(/aria-pressed="true"[^>]*>[^<]*<span>Khách sạn 2–3 sao/u);
    expect(html).toContain("Chưa cộng vào tổng");
    const fresh = await retierTripCost({ body: body({ ...tight.selections! }, tight), planning: personaPlanningDeps() });
    const card = renderToStaticMarkup(createElement(TripsageCostCard, { cost: fresh.cost, onRetier: () => {}, tierDeltas: fresh.deltas }));
    expect(card).toContain("vượt trần");
  });

  it("refuses a request without the shown cost (no guessing)", async () => {
    await expect(retierTripCost({ body: { selections: { lodgingTier: "HOTEL", mealTier: "BUDGET" } }, planning: personaPlanningDeps() })).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });
});
