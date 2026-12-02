import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { TripJourney } from "@/modules/trip-origin/trip-origin-contract";
import TripJourneyEditor from "./trip-journey-editor";

const DA_NANG = { label: "Cầu Rồng, Đà Nẵng", latitude: 16.0611, longitude: 108.2277, source: "MANUAL" as const, confirmed: true };
const render = (journey: TripJourney, transport: "CAR" | "MOTORCYCLE") =>
  renderToStaticMarkup(createElement(TripJourneyEditor, { journey, onChange: () => {}, systemScheduled: true, transport, onTransportChange: () => {} }));
const checkedValue = (html: string, name: string) => html.match(new RegExp(`<input[^>]*name="[^"]*${name}" checked="" value="([A-Z_]+)"`))?.[1];

describe("đợt B: from Hà Nội, coach or a vehicle rented in Hà Nội", () => {
  it("offers the three onward choices after a flight to Hà Nội", () => {
    const html = render({ origin: DA_NANG, departureMinute: null, returnDepartureMinute: null, wayToHaGiang: "FLIGHT_COACH" }, "MOTORCYCLE");
    expect(html).toContain("Xe khách lên TP Hà Giang + thuê xe máy");
    expect(html).toContain("Thuê ô tô ở Hà Nội, tự lái lên");
    expect(html).toContain("Thuê xe máy ở Hà Nội, tự lái lên");
    expect(checkedValue(html, "onward")).toBe("COACH");
  });
  it("shows the rented car as chosen", () => {
    const html = render({ origin: DA_NANG, departureMinute: null, returnDepartureMinute: null, wayToHaGiang: "TRAIN_COACH", rentInHaNoi: true }, "CAR");
    expect(checkedValue(html, "onward")).toBe("RENT_CAR");
  });
  it("does not offer a rental in Hà Nội for the direct coach", () => {
    const html = render({ origin: DA_NANG, departureMinute: null, returnDepartureMinute: null, wayToHaGiang: "COACH" }, "MOTORCYCLE");
    expect(html).not.toContain("Thuê ô tô ở Hà Nội");
  });
});
