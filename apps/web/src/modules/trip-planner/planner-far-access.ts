import { estimateTrainToHaNoi } from "../trip-origin/system-scheduled-journey";
import type { OriginSelection } from "../trip-origin/trip-origin-contract";
import { buildAccessLeg, type AccessLegInput, type AccessLegPart } from "../tripsage-chat/tripsage-access-leg";
import { hubOrigin } from "../tripsage-chat/trip-hubs";
import { distanceToHaNoiKm, findEligibleDepartureAirport, VIETNAM_AIRPORTS } from "../tripsage-chat/vietnam-airports";
import { haversine } from "./planner-geography";

type Segment = AccessLegInput["outbound"][number];
type Place = { name: string; latitude: number; longitude: number };
export type FarAccessMode = "FLIGHT" | "TRAIN" | "SLEEPER_BUS";

/**
 * Main North–South railway stations, used only to pick the station nearest a far origin and estimate the ride to it.
 * Positions are approximate (city-centre accuracy).
 */
const RAIL_STATIONS: readonly Place[] = [
  { name: "Ga Vinh", latitude: 18.6866, longitude: 105.6704 },
  { name: "Ga Đồng Hới", latitude: 17.47, longitude: 106.6006 },
  { name: "Ga Đông Hà", latitude: 16.8125, longitude: 107.095 },
  { name: "Ga Huế", latitude: 16.4563, longitude: 107.5788 },
  { name: "Ga Đà Nẵng", latitude: 16.0717, longitude: 108.2095 },
  { name: "Ga Tam Kỳ", latitude: 15.575, longitude: 108.479 },
  { name: "Ga Quảng Ngãi", latitude: 15.122, longitude: 108.793 },
  { name: "Ga Diêu Trì", latitude: 13.804, longitude: 109.153 },
  { name: "Ga Tuy Hòa", latitude: 13.095, longitude: 109.301 },
  { name: "Ga Nha Trang", latitude: 12.2482, longitude: 109.1832 },
  { name: "Ga Tháp Chàm", latitude: 11.596, longitude: 108.947 },
  { name: "Ga Bình Thuận", latitude: 11.008, longitude: 108.036 },
  { name: "Ga Biên Hòa", latitude: 10.956, longitude: 106.82 },
  { name: "Ga Sài Gòn", latitude: 10.7823, longitude: 106.6773 },
];
const HA_NOI_STATION: Place = { name: "Ga Hà Nội", latitude: 21.0245, longitude: 105.8412 };
const HAN = VIETNAM_AIRPORTS.find(airport => airport.code === "HAN")!;
/** The traveler's bus station is unknown: a fixed estimated allowance to reach it. */
const BUS_STATION_ALLOWANCE_MINUTES = 30;
const BUS_STATION = "Bến xe khách gần nơi ở";
const LONG_COACH_KMH = 50;
const ROAD_FACTOR = 1.3;

/** Estimated taxi / shuttle time: city speed for short rides, highway speed beyond 20 km. */
export function transferMinutes(km: number): number {
  const minutes = (km * ROAD_FACTOR) / (km <= 20 ? 30 : 50) * 60;
  return Math.max(15, Math.round(minutes / 5) * 5);
}

const shuttle = (from: string, to: string, durationMinutes: number): Segment => ({ mode: "SHUTTLE", from, to, durationMinutes, priceVndPerPerson: 0 });
const nearest = (point: OriginSelection, places: readonly Place[]) =>
  places.reduce((best, place) => (haversine(point, place) < haversine(point, best) ? place : best));
/** The same ride the other way: endpoints and airports swapped, no suggested clock. */
const reversed = (segments: readonly Segment[]): Segment[] => [...segments].reverse().map(({ departTime: _clock, originAirport, destinationAirport, ...segment }) => ({
  ...segment, from: segment.to, to: segment.from,
  ...(destinationAirport ? { originAirport: destinationAirport } : {}),
  ...(originAirport ? { destinationAirport: originAirport } : {}),
}));

function toHaNoi(home: OriginSelection, mode: FarAccessMode): { there: Segment[]; arrival: Place | null } {
  if (mode === "FLIGHT") {
    const geo = findEligibleDepartureAirport(home);
    const airport = geo.eligible ? geo.airport : geo.nearestAirport;
    // A city label keeps the approved route table and Google Flights matching (`canonicalAccessPlace`).
    const label = `Sân bay ${airport.city} (${airport.code})`;
    const arrival = `Sân bay ${HAN.city} (HAN)`;
    // Same estimated flight duration as the flight + coach way (no live flight lookup in the deterministic planner).
    const durationMinutes = Math.max(70, Math.min(150, Math.round((distanceToHaNoiKm(home) / 700) * 60 + 35)));
    return {
      there: [shuttle(home.label, label, transferMinutes(haversine(home, airport))), { mode, from: label, to: arrival, durationMinutes, priceVndPerPerson: 0, originAirport: airport.code, destinationAirport: "HAN" }],
      arrival: { name: arrival, latitude: HAN.latitude, longitude: HAN.longitude },
    };
  }
  if (mode === "TRAIN") {
    const station = nearest(home, RAIL_STATIONS);
    const train = estimateTrainToHaNoi(home);
    return {
      there: [shuttle(home.label, station.name, transferMinutes(haversine(home, station))), { mode, from: station.name, to: HA_NOI_STATION.name, durationMinutes: train.durationMinutes, priceVndPerPerson: 0, distanceKm: train.distanceKm }],
      arrival: HA_NOI_STATION,
    };
  }
  const roadKm = Math.round(distanceToHaNoiKm(home) * ROAD_FACTOR);
  return {
    there: [shuttle(home.label, BUS_STATION, BUS_STATION_ALLOWANCE_MINUTES), { mode, from: BUS_STATION, to: "Hà Nội", durationMinutes: Math.round(roadKm / LONG_COACH_KMH * 2) * 30, priceVndPerPerson: 0, distanceKm: roadKm }],
    // A long-distance coach ends at a Hà Nội bus station: the night coach leaves from the same network.
    arrival: null,
  };
}

/**
 * 2026-12-02: a far origin reaches Hà Giang through Hà Nội. Home → airport / station / bus station, the flight, train or
 * coach to Hà Nội, a transfer to bến xe Mỹ Đình, then the night coach to TP Hà Giang (`onward`), or nothing more when the
 * traveler rents a vehicle at Mỹ Đình (`onward: null`). Every time is an estimate; a price without an approved source is
 * "chưa có giá" (`buildAccessLeg`).
 */
export function viaHaNoiAccessLeg(input: {
  home: OriginSelection;
  mode: FarAccessMode;
  travelers: number;
  onward: { outbound: Segment; back: Segment } | null;
  lateReturnAdvisory?: string | null;
}): AccessLegPart {
  const myDinh = hubOrigin("HA_NOI");
  const { there, arrival } = toHaNoi(input.home, input.mode);
  const toMyDinh = arrival ? [shuttle(arrival.name, myDinh.label, transferMinutes(haversine(arrival, myDinh)))] : [];
  const outbound = [...there, ...toMyDinh, ...(input.onward ? [{ ...input.onward.outbound, from: myDinh.label }] : [])];
  const back = [...(input.onward ? [{ ...input.onward.back, to: myDinh.label }] : []), ...reversed([...there, ...toMyDinh])];
  return buildAccessLeg(
    { hubId: input.onward ? "HA_GIANG_CITY" : "HA_NOI", outbound, return: back },
    input.home.label,
    input.travelers,
    null,
    null,
    { lateReturnAdvisory: input.lateReturnAdvisory ?? null, homePoint: input.home },
  );
}

/** The night coach Hà Nội ⇄ TP Hà Giang out of a flight/train + coach leg, without its pricing fields. */
export function onwardCoachOf(leg: AccessLegPart): { outbound: Segment; back: Segment } | null {
  const strip = ({ priceSource: _source, priceLookupDate: _date, ...segment }: AccessLegPart["outbound"][number]): Segment => segment;
  const outbound = leg.outbound.find(segment => segment.mode === "SLEEPER_BUS");
  const back = leg.return.find(segment => segment.mode === "SLEEPER_BUS");
  return outbound && back ? { outbound: strip(outbound), back: strip(back) } : null;
}
