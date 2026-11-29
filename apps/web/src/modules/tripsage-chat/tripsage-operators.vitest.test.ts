import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { TripsageAccessLegCard } from "@/components/tripsage-chat/tripsage-access-leg-card";
import type { ServiceEntryDto } from "../service-directory/service-directory-contract";
import { suggestOperators } from "./tripsage-operators";
import { PERSONA_CASES, runPersona } from "./__fixtures__/persona-cases";

/** Ticket 19 (ADR-61 §4–7): directory first, Google as labelled fallback, taxi in time and cost, links built by the UI. */
const entry = (name: string, extra: Partial<ServiceEntryDto> = {}): ServiceEntryDto => ({
  id: name, kind: "BUS_OPERATOR", name, area: "Hà Nội", url: "https://example.vn/ve", phone: "0912 345 678", schedule: "21:00", vehicleType: "Giường nằm",
  priceNote: "300.000đ", pickupPoint: "Bến xe Mỹ Đình", pickupLatitude: 21.0287, pickupLongitude: 105.7782, verifiedOn: "2026-11-29", visibility: "VISIBLE", updatedAt: "2026-11-29T00:00:00.000Z", ...extra,
});

describe("bus operators (ticket 19)", () => {
  it("uses the directory and never calls Places when it has enough entries; a child prefers cabins", async () => {
    const places = vi.fn(async () => []);
    const out = await suggestOperators({ deps: { directory: async () => [entry("Xe A"), entry("Xe Cabin", { vehicleType: "Cabin đôi", verifiedOn: "2026-10-01" })], places }, fromCity: "Hà Nội", hasYoungChild: true });
    expect(places).not.toHaveBeenCalled();
    expect(out.operators.map(o => o.name)).toEqual(["Xe Cabin", "Xe A"]);
    expect(out.operators[0]).toMatchObject({ source: "DIRECTORY", domain: "example.vn" });
    expect(out.pickupTaxi).toMatchObject({ pickupPoint: "Bến xe Mỹ Đình" });
    expect(out.pickupTaxi!.fareVnd).toBeGreaterThan(0);
  });

  it("falls back to Google Places, labelled, without directory pickup taxi", async () => {
    const places = vi.fn(async () => [{ placeId: "ChIJx", name: "Nhà xe Google", latitude: 21, longitude: 105.8, websiteUri: "https://xe.example.com/", phone: "024 1234 567" }]);
    const out = await suggestOperators({ deps: { directory: async () => [], places }, fromCity: "Hà Nội", hasYoungChild: false });
    expect(places).toHaveBeenCalledTimes(1);
    expect(out.operators[0]).toMatchObject({ source: "GOOGLE", placeId: "ChIJx", domain: "xe.example.com" });
    const html = renderToStaticMarkup(createElement(TripsageAccessLegCard, { leg: { hubName: "TP Hà Giang", homeCity: "Hà Nội", travelers: 2, outboundMinutes: 390, returnMinutes: 390, totalVnd: 0,
      outbound: [{ mode: "SLEEPER_BUS", from: "Hà Nội", to: "TP Hà Giang", departTime: "21:00", durationMinutes: 390, priceVndPerPerson: 0 }],
      return: [{ mode: "SLEEPER_BUS", from: "TP Hà Giang", to: "Hà Nội", departTime: "21:00", durationMinutes: 390, priceVndPerPerson: 0 }], operators: out.operators } }));
    expect(html).toContain("Từ Google Maps, chưa kiểm chứng");
    expect(html).not.toContain("Đặt vé"); // web data is text only for an unreviewed source
    expect(html).toContain("Website: xe.example.com");
    expect(html).toContain("Chọn xe an toàn");
  });

  it("the pickup taxi is added to the cost total", async () => {
    const persona = PERSONA_CASES.find(p => p.id === "06a4bbcf")!;
    const base = await runPersona(persona);
    const withTaxi = await runPersona(persona, { operators: { directory: async () => [entry("Xe A")] } });
    const taxi = withTaxi.cost!.lines.find(l => l.label === "Taxi ra điểm đón (đi và về)");
    expect(taxi?.amount).toBeGreaterThan(0);
    expect(withTaxi.cost!.total - base.cost!.total).toBe(taxi!.amount);
    expect(withTaxi.accessLeg!.operators?.[0]?.name).toBe("Xe A");
  });
});
