import { sameAccessPlace, type AccessLegPart } from "@/modules/tripsage-chat/tripsage-access-leg";
import { resolveTransitProvince } from "@/modules/transit-catalog/transit-catalog-service";

const DESTINATION_AIRPORT_HAN = "HAN";
const CLIENT_AIRPORT_HINTS: readonly { code: string; patterns: readonly string[] }[] = [
  { code: "HAN", patterns: ["ha noi", "noi bai"] },
  { code: "HPH", patterns: ["hai phong", "cat bi"] },
  { code: "VDO", patterns: ["quang ninh", "van don", "ha long"] },
  { code: "DIN", patterns: ["dien bien"] },
  { code: "THD", patterns: ["thanh hoa", "tho xuan"] },
  { code: "VII", patterns: ["vinh", "nghe an"] },
  { code: "VDH", patterns: ["dong hoi", "quang binh"] },
  { code: "HUI", patterns: ["hue", "phu bai"] },
  { code: "DAD", patterns: ["da nang"] },
  { code: "VCL", patterns: ["chu lai", "quang nam", "quang ngai"] },
  { code: "PXU", patterns: ["pleiku", "gia lai"] },
  { code: "UIH", patterns: ["quy nhon", "phu cat", "binh dinh"] },
  { code: "TBB", patterns: ["tuy hoa", "phu yen"] },
  { code: "BMV", patterns: ["buon ma thuot", "dak lak"] },
  { code: "CXR", patterns: ["nha trang", "cam ranh", "khanh hoa"] },
  { code: "DLI", patterns: ["da lat", "lien khuong", "lam dong"] },
  { code: "SGN", patterns: ["ho chi minh", "sai gon", "tphcm", "hcm", "tan son nhat"] },
  { code: "VCA", patterns: ["can tho"] },
  { code: "PQC", patterns: ["phu quoc"] },
  { code: "VCS", patterns: ["con dao"] },
  { code: "VKG", patterns: ["rach gia"] },
  { code: "CAH", patterns: ["ca mau"] },
];

function airportCodeFromLabel(label: string | null | undefined): string | null {
  if (!label) return null;
  const codeMatch = label.match(/\(([A-Z]{3})\)/u);
  if (codeMatch?.[1]) return codeMatch[1];
  const folded = label
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .replace(/đ/gu, "d")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  if (!folded) return null;
  for (const item of CLIENT_AIRPORT_HINTS) {
    if (item.patterns.some(p => folded.includes(p))) return item.code;
  }
  return null;
}

/** Search link-outs to booking sites; nothing here books or pays (the app does not book). */
/** Search link-out only (Google Hotels shows live prices and booking sites); the app never books. */
export function googleHotelsUrl(name: string, near: string): string {
  return `https://www.google.com/travel/hotels?q=${encodeURIComponent(`${name} ${near}`)}&curr=VND&hl=vi`;
}

/** Agoda search by text with the dates filled in. */
export function agodaUrl(name: string, near: string, checkIn: string, checkOut: string, adults?: number): string {
  const query = new URLSearchParams({ textToSearch: `${name} ${near}`, checkIn, checkOut, adults: String(adults ?? 2), rooms: "1", locale: "vi-vn", currencyCode: "VND" });
  return `https://www.agoda.com/vi-vn/search?${query}`;
}

/** Traveloka hotel search needs an internal location id we do not have, so only its hotel page opens. */
export const TRAVELOKA_HOTELS_URL = "https://www.traveloka.com/vi-vn/hotel";

/** Booking.com search page with the dates already filled in. */
export function bookingComUrl(name: string, near: string, checkIn: string, checkOut: string, adults?: number): string {
  const query = new URLSearchParams({ ss: `${name} ${near}`, checkin: checkIn, checkout: checkOut, group_adults: String(adults ?? 2), selected_currency: "VND" });
  return `https://www.booking.com/searchresults.vi.html?${query}`;
}

export type ExternalBookingLink = {
  label: string;
  href: string;
  primary?: boolean;
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;

export function googleFlightsSearchUrl(input: {
  from: string;
  to: string;
  departDate?: string | null;
  returnDate?: string | null;
  currency?: string;
}): string {
  const parts = [`Flights from ${input.from} to ${input.to}`];
  if (input.departDate && ISO_DATE_RE.test(input.departDate)) {
    parts.push(`on ${input.departDate}`);
    if (input.returnDate && ISO_DATE_RE.test(input.returnDate) && input.returnDate >= input.departDate) {
      parts.push(`through ${input.returnDate}`);
    }
  }
  return `https://www.google.com/travel/flights?q=${encodeURIComponent(parts.join(" "))}&curr=${input.currency ?? "VND"}&hl=vi`;
}

export function skyscannerFlightSearchUrl(input: {
  from: string;
  to: string;
  departDate?: string | null;
  returnDate?: string | null;
  adults?: number;
}): string {
  const shortDate = (iso: string) => iso.slice(2, 4) + iso.slice(5, 7) + iso.slice(8, 10);
  const path = [input.from.toLowerCase(), input.to.toLowerCase()];
  if (input.departDate && ISO_DATE_RE.test(input.departDate)) {
    path.push(shortDate(input.departDate));
    if (input.returnDate && ISO_DATE_RE.test(input.returnDate) && input.returnDate >= input.departDate) {
      path.push(shortDate(input.returnDate));
    }
  }
  const adults = input.adults && input.adults > 1 ? `&adultsv2=${input.adults}` : "";
  return `https://www.skyscanner.com.vn/transport/flights/${path.join("/")}/?currency=VND${adults}`;
}

export function travelokaFlightSearchUrl(input: {
  from: string;
  to: string;
  departDate?: string | null;
  returnDate?: string | null;
  adults?: number;
}): string {
  const ddmmyyyy = (iso: string) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;
  if (!input.departDate || !ISO_DATE_RE.test(input.departDate)) {
    return "https://www.traveloka.com/vi-vn/flight";
  }
  const ret = input.returnDate && ISO_DATE_RE.test(input.returnDate) && input.returnDate >= input.departDate
    ? ddmmyyyy(input.returnDate)
    : "null";
  return `https://www.traveloka.com/vi-vn/flight/fullsearch?ap=${input.from}.${input.to}&dt=${ddmmyyyy(input.departDate)}.${ret}&ps=${Math.max(1, input.adults ?? 1)}.0.0&sc=ECONOMY`;
}

export const DSVN_TRAIN_BOOKING_URL = "https://dsvn.vn/#/timve";

const VEXERE_EXTRA_PROVINCES: readonly { slug: string; id: number; patterns: readonly string[] }[] = [
  { slug: "ha-giang", id: 122, patterns: ["ha giang"] },
  { slug: "quang-ninh", id: 149, patterns: ["quang ninh", "ha long", "cam pha", "mong cai", "van don"] },
];

function resolveVexereProvince(label: string | null | undefined): { slug: string; id: number } | null {
  if (!label) return null;
  // 1. Check 6 crawled demo localities (handles all 103 Wikipedia districts + frequent demo landmarks)
  const resolved = resolveTransitProvince({ label });
  if (resolved?.meta.vexere) {
    return resolved.meta.vexere;
  }
  // 2. Check extra verified corridors (Hà Giang hub, Quảng Ninh)
  const folded = label
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .replace(/đ/gu, "d")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  if (!folded) return null;
  for (const item of VEXERE_EXTRA_PROVINCES) {
    if (item.patterns.some(p => folded.includes(p))) return { slug: item.slug, id: item.id };
  }
  return null;
}

export function train12GoUrl(
  from?: string | null,
  to?: string | null,
  departDate?: string | null,
): string | null {
  const fromProv = resolveTransitProvince({ label: from });
  const toProv = resolveTransitProvince({ label: to });
  if (!fromProv || !toProv || fromProv.provinceId === toProv.provinceId) return null;
  const base = `https://12go.asia/vi/travel/${fromProv.meta.slug12Go}/${toProv.meta.slug12Go}`;
  if (departDate && ISO_DATE_RE.test(departDate)) {
    return `${base}?date=${departDate}`;
  }
  return base;
}

export function trainBaolauUrl(from?: string | null, to?: string | null): string | null {
  const fromProv = resolveTransitProvince({ label: from });
  const toProv = resolveTransitProvince({ label: to });
  if (!fromProv || !toProv || fromProv.provinceId === toProv.provinceId) return null;
  return `https://www.baolau.com/vi/s/${fromProv.meta.slugBaolau}/${toProv.meta.slugBaolau}`;
}

export function vexereBusUrl(from?: string | null, to?: string | null, departDate?: string | null): string {
  const fromProv = resolveVexereProvince(from);
  const toProv = resolveVexereProvince(to);
  if (fromProv && toProv && fromProv.id !== toProv.id) {
    const base = `https://vexere.com/vi-VN/ve-xe-khach-tu-${fromProv.slug}-di-${toProv.slug}-${fromProv.id}t${toProv.id}1.html`;
    if (departDate && ISO_DATE_RE.test(departDate)) {
      const dd = departDate.slice(8, 10);
      const mm = departDate.slice(5, 7);
      const yyyy = departDate.slice(0, 4);
      return `${base}?date=${dd}-${mm}-${yyyy}&lt=1`;
    }
    return base;
  }
  return "https://vexere.com/vi-VN";
}

function resolveFlightPair(
  segments: readonly AccessLegPart["outbound"][number][],
  homeCity?: string | null,
  preferRoundTripOutbound = false,
): { from: string; to: string } | null {
  const flightSeg = segments.find(s => s.mode === "FLIGHT");
  if (!flightSeg) return null;
  const fromCode =
    flightSeg.originAirport
    ?? airportCodeFromLabel(flightSeg.from)
    ?? (sameAccessPlace(flightSeg.to, "Hà Nội") ? airportCodeFromLabel(homeCity) : DESTINATION_AIRPORT_HAN);
  const toCode =
    flightSeg.destinationAirport
    ?? airportCodeFromLabel(flightSeg.to)
    ?? (sameAccessPlace(flightSeg.from, "Hà Nội") ? airportCodeFromLabel(homeCity) : DESTINATION_AIRPORT_HAN);
  if (fromCode && toCode && fromCode !== toCode) {
    // When opening a round-trip search from the return-leg card (HAN -> home), keep outbound->return order (home -> HAN).
    if (preferRoundTripOutbound && fromCode === DESTINATION_AIRPORT_HAN && toCode !== DESTINATION_AIRPORT_HAN) {
      return { from: toCode, to: DESTINATION_AIRPORT_HAN };
    }
    return { from: fromCode, to: toCode };
  }
  const homeCode = airportCodeFromLabel(homeCity);
  if (homeCode && homeCode !== DESTINATION_AIRPORT_HAN) {
    return { from: homeCode, to: DESTINATION_AIRPORT_HAN };
  }
  return null;
}

/**
 * ADR-66 §6: builds a single compact allow-listed set of external search links for an access leg's transport modes.
 * Read-only search link-outs only; the application never books or processes payment.
 */
export function buildAccessLegBookingLinks(input: {
  segments: readonly AccessLegPart["outbound"][number][];
  homeCity?: string | null;
  departDate?: string | null;
  returnDate?: string | null;
  /** Optional explicit bus travel date (e.g. evening before Day 1 on outbound, or Day N on return). */
  busDate?: string | null;
  direction?: "outbound" | "return";
  travelers?: number;
}): ExternalBookingLink[] {
  const links: ExternalBookingLink[] = [];
  const seen = new Set<string>();
  const add = (link: ExternalBookingLink) => {
    if (seen.has(link.label)) return;
    seen.add(link.label);
    links.push(link);
  };

  const hasRoundTripDates = Boolean(
    input.departDate
    && input.returnDate
    && ISO_DATE_RE.test(input.departDate)
    && ISO_DATE_RE.test(input.returnDate)
    && input.returnDate >= input.departDate,
  );
  const flightPair = resolveFlightPair(input.segments, input.homeCity, hasRoundTripDates);
  if (flightPair) {
    const flightDepart = !hasRoundTripDates && input.direction === "return" ? input.returnDate : input.departDate;
    const flightReturn = hasRoundTripDates ? input.returnDate : null;
    add({
      label: "Google Flights",
      href: googleFlightsSearchUrl({
        from: flightPair.from,
        to: flightPair.to,
        departDate: flightDepart,
        returnDate: flightReturn,
      }),
      primary: true,
    });
    add({
      label: "Skyscanner",
      href: skyscannerFlightSearchUrl({
        from: flightPair.from,
        to: flightPair.to,
        departDate: flightDepart,
        returnDate: flightReturn,
        adults: input.travelers,
      }),
    });
    add({
      label: "Traveloka",
      href: travelokaFlightSearchUrl({
        from: flightPair.from,
        to: flightPair.to,
        departDate: flightDepart,
        returnDate: flightReturn,
        adults: input.travelers,
      }),
    });
  }

  const trainSeg = input.segments.find(s => s.mode === "TRAIN");
  if (trainSeg) {
    const trainDate = input.direction === "return" ? input.returnDate : input.departDate;
    add({
      label: "Đường sắt VN",
      href: DSVN_TRAIN_BOOKING_URL,
      primary: links.length === 0,
    });
    const oneTwoGo = train12GoUrl(trainSeg.from, trainSeg.to, trainDate);
    if (oneTwoGo) {
      add({ label: "12Go", href: oneTwoGo });
    }
    const baolau = trainBaolauUrl(trainSeg.from, trainSeg.to);
    if (baolau) {
      add({ label: "Baolau", href: baolau });
    }
  }

  const busSeg = input.segments.find(s => s.mode === "SLEEPER_BUS" || s.mode === "SHUTTLE");
  if (busSeg) {
    const resolvedBusDate =
      input.busDate
      ?? (input.direction === "return" ? input.returnDate : input.departDate)
      ?? null;
    add({
      label: "Vexere",
      href: vexereBusUrl(busSeg.from, busSeg.to, resolvedBusDate),
      primary: links.length === 0,
    });
  }

  return links;
}

