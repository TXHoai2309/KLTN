"use client";

import { Fragment, useMemo, useState } from "react";
import {
  Bus,
  CalendarDays,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  MapPin,
  Pencil,
  Phone,
  Search,
  TrainFront,
} from "lucide-react";
import type { CrawlerKind } from "@/modules/crawler/crawler-contract";
import type { FlightMonthCacheRecord } from "@/modules/crawler/crawler-store";

export type ExclusionActionTarget = {
  itemKey: string;
  itemLabel: string;
};

export type GeoSourceTag =
  | "ADMIN_PIN"
  | "GOOGLE_PLACES"
  | "HTML_LINK"
  | "OSM_OVERPASS"
  | "STADIA"
  | "NOMINATIM"
  | "CLUSTER_FALLBACK";

export type PinOverrideActionTarget = {
  itemKey: string;
  itemLabel: string;
  currentUrl: string | null;
  latitude: number | null;
  longitude: number | null;
  coordinateSource: GeoSourceTag | null;
};

type BaseRow = {
  rowKey: string;
  exclusionKey: string;
  exclusionLabel: string;
  group: string;
  searchHaystack: string;
  sourceUrl: string | null;
  googleMapsSearchUrl: string | null;
  latitude?: number | null;
  longitude?: number | null;
  coordinateSource?: GeoSourceTag | null;
};

type CoachRow = BaseRow & {
  subKind: "COACH";
  name: string;
  corridorLabel: string;
  distanceText: string | null;
  durationText: string | null;
  vehicleTypes: string[];
  outboundClocks: string[];
  returnClocks: string[];
  priceText: string;
  phone: string | null;
};

type RailRow = BaseRow & {
  subKind: "RAIL";
  code: string;
  corridorLabel: string;
  distanceText: string | null;
  departTime: string | null;
  arriveTime: string | null;
  durationText: string | null;
  priceText: string;
};

type LodgingRow = BaseRow & {
  name: string;
  address: string;
  kindLabel: string;
  cluster: string;
  roomTypes: string[];
  priceText: string;
  checkInOut: string | null;
  phone: string | null;
};

type FlightAirlineRow = BaseRow & {
  originCode: string;
  corridorLabel: string;
  airline: string;
  durationText: string;
  windowText: string | null;
  frequencyShort: string | null;
  frequencyFull: string | null;
  oneWayText: string;
  roundTripText: string;
  calendarDaysCount: number;
  preCrawledMonths: string[];
};

type DiningRow = BaseRow & {
  name: string;
  address: string;
  kindLabel: string;
  cluster: string;
  openingHours: string | null;
  specialties: string[];
  priceText: string;
  phone: string | null;
};

type ActivityRow = BaseRow & {
  name: string;
  address: string;
  kindLabel: string;
  cluster: string;
  scheduleText: string | null;
  openingHours: string | null;
  ticketPrice: string;
  highlight: string | null;
};

type RentalRow = BaseRow & {
  name: string;
  address: string;
  cluster: string;
  vehicleModels: string[];
  priceText: string;
  openingHours: string | null;
  earlyRestFree: boolean;
  busStationDelivery: boolean;
  phone: string | null;
};

type FuelRow = BaseRow & {
  fuelName: string;
  categoryLabel: string;
  sourceLabel: string;
  asOf: string;
  zone2Text: string;
  zone1Text: string;
};

type AdminUnitRow = BaseRow & {
  code: string;
  name: string;
  unitType: "Phường" | "Xã";
  provinceCode: string;
  provinceName: string;
};

const vndFmt = new Intl.NumberFormat("vi-VN");
function fmtVnd(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return `${vndFmt.format(value)} ₫`;
}

function fmtTripMinutes(minutes: unknown): string | null {
  if (typeof minutes !== "number" || !Number.isFinite(minutes) || minutes <= 0) return null;
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  if (h <= 0) return `${m}p`;
  return m > 0 ? `${h}g${String(m).padStart(2, "0")}p` : `${h}g`;
}

function foldSlug(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .replace(/đ/gu, "d")
    .replace(/Đ/gu, "D")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
}

function isPreciseCoord(source?: GeoSourceTag | null): boolean {
  return (
    source === "ADMIN_PIN" ||
    source === "GOOGLE_PLACES" ||
    source === "HTML_LINK" ||
    source === "OSM_OVERPASS" ||
    source === "STADIA" ||
    source === "NOMINATIM"
  );
}

function isGoogleLockedCoord(source?: GeoSourceTag | null): boolean {
  return source === "ADMIN_PIN" || source === "GOOGLE_PLACES";
}

function parseGeoMeta(item: Record<string, unknown>, name: string, address: string, cluster: string): {
  latitude: number | null;
  longitude: number | null;
  coordinateSource: GeoSourceTag;
  googleMapsSearchUrl: string;
} {
  const latitude = typeof item.latitude === "number" && Number.isFinite(item.latitude) ? item.latitude : null;
  const longitude = typeof item.longitude === "number" && Number.isFinite(item.longitude) ? item.longitude : null;
  const rawSource = typeof item.coordinateSource === "string" ? item.coordinateSource : null;
  const coordinateSource: GeoSourceTag =
    rawSource === "ADMIN_PIN" ||
    rawSource === "GOOGLE_PLACES" ||
    rawSource === "HTML_LINK" ||
    rawSource === "OSM_OVERPASS" ||
    rawSource === "STADIA" ||
    rawSource === "NOMINATIM" ||
    rawSource === "CLUSTER_FALLBACK"
      ? rawSource
      : "CLUSTER_FALLBACK";
  const persistedUrl =
    typeof item.googleMapsUrl === "string" && item.googleMapsUrl.trim().startsWith("https://")
      ? item.googleMapsUrl.trim()
      : null;
  return {
    latitude,
    longitude,
    coordinateSource,
    googleMapsSearchUrl: persistedUrl ?? googleMapsPlaceSearchUrl(name, address !== "Hà Giang" ? address : cluster),
  };
}

function googleMapsPlaceSearchUrl(name: string, area?: string | null): string {
  const parts = [name.trim()];
  if (area && area.trim() && !name.toLowerCase().includes(area.trim().toLowerCase())) {
    parts.push(area.trim());
  }
  const joined = parts.join(" ").toLowerCase();
  if (!joined.includes("hà giang") && !joined.includes("tuyên quang")) {
    parts.push("Hà Giang");
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(parts.join(", "))}`;
}

function shortFrequency(raw: unknown): { short: string | null; full: string | null } {
  if (typeof raw !== "string" || !raw.trim()) return { short: null, full: null };
  const full = raw.replace(/\s+/gu, " ").trim();
  const m = /(\d{1,3}\s*chuyến\s*\/\s*ngày)/iu.exec(full);
  return { short: m ? m[1]!.replace(/\s*\/\s*/gu, "/") : full.slice(0, 28), full };
}

const LODGING_KIND_LABELS: Record<string, string> = {
  HOMESTAY: "Homestay",
  HOTEL: "Khách sạn",
  GUESTHOUSE: "Nhà nghỉ",
};

const DINING_KIND_LABELS: Record<string, string> = {
  RESTAURANT: "Nhà hàng",
  CAFE: "Cà phê",
  NIGHT_MARKET: "Chợ đêm",
};

const ACTIVITY_KIND_LABELS: Record<string, string> = {
  VIEWPOINT: "Ngắm cảnh",
  MARKET: "Chợ phiên",
  VILLAGE: "Bản làng",
  NATURE: "Thiên nhiên",
  CULTURE: "Văn hóa",
};

function parseTransitRows(payload: unknown): { coaches: CoachRow[]; rails: RailRow[] } {
  const coaches: CoachRow[] = [];
  const rails: RailRow[] = [];
  if (!payload || typeof payload !== "object") return { coaches, rails };
  const data = payload as Record<string, unknown>;

  const rawCoaches = Array.isArray(data.coachCorridors) ? data.coachCorridors : [];
  for (const c of rawCoaches as Array<Record<string, unknown>>) {
    const corridorLabel = `${String(c.provinceName ?? c.provinceId ?? "")} → ${String(c.toHub ?? "TP Hà Giang")}`;
    const provinceId = String(c.provinceId ?? "");
    const sources = Array.isArray(c.sources) ? (c.sources as Array<Record<string, unknown>>) : [];
    const fallbackUrl = typeof sources[0]?.url === "string" ? sources[0].url : null;
    const durationText = fmtTripMinutes(c.typicalDurationMinutes);
    const distanceText = typeof c.distanceKm === "number" ? `~${c.distanceKm} km` : null;
    const operators = Array.isArray(c.operators) ? c.operators : [];

    for (const op of operators as Array<Record<string, unknown>>) {
      const name = String(op.name ?? "");
      const opMin = typeof op.minVnd === "number" ? op.minVnd : null;
      const opMax = typeof op.maxVnd === "number" ? op.maxVnd : null;
      const outboundClocks = Array.isArray(op.outboundClocks) ? (op.outboundClocks as string[]) : [];
      const returnClocks = Array.isArray(op.returnClocks) ? (op.returnClocks as string[]) : [];
      const vehicleTypes = Array.isArray(op.vehicleTypes) ? (op.vehicleTypes as string[]) : [];
      const phone = typeof op.hotline === "string" && op.hotline.trim() ? op.hotline.trim() : null;
      const priceText =
        opMin != null
          ? opMax && opMax !== opMin
            ? `${fmtVnd(opMin)} – ${fmtVnd(opMax)}`
            : fmtVnd(opMin)
          : "Chưa có giá";
      const exclusionKey = `coach:${provinceId}:${foldSlug(name) || "op"}`;
      coaches.push({
        subKind: "COACH",
        rowKey: exclusionKey,
        exclusionKey,
        exclusionLabel: `${name} (${corridorLabel})`,
        group: corridorLabel,
        name,
        corridorLabel,
        distanceText,
        durationText,
        vehicleTypes,
        outboundClocks,
        returnClocks,
        priceText,
        phone,
        sourceUrl: typeof op.sourceUrl === "string" ? op.sourceUrl : fallbackUrl,
        googleMapsSearchUrl: null,
        searchHaystack: `${name} ${corridorLabel} ${vehicleTypes.join(" ")} ${outboundClocks.join(" ")} ${returnClocks.join(" ")} ${phone ?? ""} ${priceText}`.toLowerCase(),
      });
    }
  }

  const rawRails = Array.isArray(data.railCorridors) ? data.railCorridors : [];
  for (const r of rawRails as Array<Record<string, unknown>>) {
    const provinceId = String(r.provinceId ?? "");
    const corridorLabel = `${String(r.stationName ?? provinceId)} → ${String(r.toStation ?? "Ga Hà Nội")}`;
    const sources = Array.isArray(r.sources) ? (r.sources as Array<Record<string, unknown>>) : [];
    const fallbackUrl = typeof sources[0]?.url === "string" ? sources[0].url : null;
    const minV = typeof r.minVnd === "number" ? r.minVnd : null;
    const maxV = typeof r.maxVnd === "number" ? r.maxVnd : null;
    const distanceText = typeof r.railDistanceKm === "number" ? `~${r.railDistanceKm} km` : null;
    const priceText = minV != null ? `${fmtVnd(minV)} – ${fmtVnd(maxV ?? minV)}` : "—";
    const trains = Array.isArray(r.trains) ? r.trains : [];
    for (const t of trains as Array<Record<string, unknown>>) {
      const code = String(t.code ?? "");
      const departTime = typeof t.departTime === "string" ? t.departTime : null;
      const arriveTime = typeof t.arriveTime === "string" ? t.arriveTime : null;
      const durationText = fmtTripMinutes(t.durationMinutes);
      const exclusionKey = `rail:${provinceId}`;
      rails.push({
        subKind: "RAIL",
        rowKey: `rail:${provinceId}:${code}`,
        exclusionKey,
        exclusionLabel: `Tuyến tàu ${corridorLabel}`,
        group: corridorLabel,
        code,
        corridorLabel,
        distanceText,
        departTime,
        arriveTime,
        durationText,
        priceText,
        sourceUrl: fallbackUrl,
        googleMapsSearchUrl: null,
        searchHaystack: `tau ${code} ${corridorLabel} ${departTime ?? ""} ${arriveTime ?? ""} ${durationText ?? ""} ${priceText}`.toLowerCase(),
      });
    }
  }

  return { coaches, rails };
}

function parseLodgingRows(payload: unknown): LodgingRow[] {
  if (!payload || typeof payload !== "object") return [];
  const items = Array.isArray((payload as Record<string, unknown>).items)
    ? ((payload as Record<string, unknown>).items as Array<Record<string, unknown>>)
    : [];
  return items.map(item => {
    const name = String(item.name ?? "");
    const cluster = String(item.clusterName ?? item.clusterId ?? "");
    const address = typeof item.address === "string" && item.address.trim() ? item.address.trim() : "Hà Giang";
    const minV = typeof item.minVndPerNight === "number" ? item.minVndPerNight : null;
    const maxV = typeof item.maxVndPerNight === "number" ? item.maxVndPerNight : null;
    const priceText =
      minV != null
        ? maxV && maxV !== minV
          ? `${fmtVnd(minV)} – ${fmtVnd(maxV)}`
          : fmtVnd(minV)
        : "Chưa có giá";
    const kindKey = String(item.kind ?? "HOMESTAY");
    const kindLabel = LODGING_KIND_LABELS[kindKey] ?? kindKey;
    const roomSummary = typeof item.roomSummary === "string" ? item.roomSummary.trim() : "";
    const roomTypes = roomSummary ? roomSummary.split(/,\s*/u).filter(Boolean) : [];
    const checkInOut = typeof item.checkInOut === "string" && item.checkInOut.trim() ? item.checkInOut.trim() : null;
    const phone = typeof item.phone === "string" && item.phone.trim() ? item.phone.trim() : null;
    const itemKey = String(item.itemKey ?? "");
    const geo = parseGeoMeta(item, name, address, cluster);
    return {
      rowKey: itemKey,
      exclusionKey: itemKey,
      exclusionLabel: name,
      group: cluster,
      name,
      address,
      kindLabel,
      cluster,
      roomTypes,
      priceText,
      checkInOut,
      phone,
      sourceUrl: typeof item.sourceUrl === "string" ? item.sourceUrl : null,
      googleMapsSearchUrl: geo.googleMapsSearchUrl,
      latitude: geo.latitude,
      longitude: geo.longitude,
      coordinateSource: geo.coordinateSource,
      searchHaystack: `${name} ${address} ${kindLabel} ${cluster} ${roomSummary} ${priceText} ${checkInOut ?? ""} ${phone ?? ""} ${geo.coordinateSource}`.toLowerCase(),
    };
  });
}

function parseFlightRows(payload: unknown): FlightAirlineRow[] {
  if (!payload || typeof payload !== "object") return [];
  const corridors = Array.isArray((payload as Record<string, unknown>).corridors)
    ? ((payload as Record<string, unknown>).corridors as Array<Record<string, unknown>>)
    : [];
  const rows: FlightAirlineRow[] = [];

  for (const c of corridors) {
    const originCode = String(c.originCode ?? "");
    const originCity = String(c.originCity ?? "");
    const corridorLabel = `${originCity} (${originCode}) → Hà Nội (HAN)`;
    const itemKey = String(c.itemKey ?? "");
    const durationText = typeof c.durationText === "string" && c.durationText ? c.durationText : "—";
    const early = typeof c.earliestDepartWindow === "string" ? c.earliestDepartWindow : null;
    const late = typeof c.latestDepartWindow === "string" ? c.latestDepartWindow : null;
    const windowText = early && late ? `${early} – ${late}` : early ? `Từ ${early}` : late ? `Đến ${late}` : null;
    const freq = shortFrequency(c.dailyFrequency);
    const cal = Array.isArray(c.calendarDailyFloors) ? c.calendarDailyFloors : [];
    const monthlyCals = Array.isArray(c.monthlyCalendars)
      ? (c.monthlyCalendars as Array<{ yearMonth?: unknown; days?: unknown[] }>)
      : [];
    const preCrawledMonths = monthlyCals
      .map(m => (typeof m.yearMonth === "string" ? m.yearMonth : ""))
      .filter(Boolean);
    const totalMonthlyDays = monthlyCals.reduce(
      (sum, m) => sum + (Array.isArray(m.days) ? m.days.length : 0),
      0,
    );
    const fares = Array.isArray(c.airlineFares) ? (c.airlineFares as Array<Record<string, unknown>>) : [];
    const sourceUrl = typeof c.sourceUrl === "string" ? c.sourceUrl : null;

    for (const f of fares) {
      const airline = String(f.airline ?? "");
      const oneWayText = fmtVnd(typeof f.oneWayVnd === "number" ? f.oneWayVnd : null);
      const roundTripText = fmtVnd(typeof f.roundTripVnd === "number" ? f.roundTripVnd : null);
      rows.push({
        rowKey: `${itemKey}:${airline}`,
        exclusionKey: itemKey,
        exclusionLabel: corridorLabel,
        group: `${originCity} (${originCode})`,
        originCode,
        corridorLabel,
        airline,
        durationText,
        windowText,
        frequencyShort: freq.short,
        frequencyFull: freq.full,
        oneWayText,
        roundTripText,
        calendarDaysCount: totalMonthlyDays > 0 ? totalMonthlyDays : cal.length,
        preCrawledMonths,
        sourceUrl,
        googleMapsSearchUrl: null,
        searchHaystack: `${originCity} ${originCode} ${airline} ${durationText} ${windowText ?? ""} ${freq.full ?? ""} ${oneWayText} ${roundTripText}`.toLowerCase(),
      });
    }
  }
  return rows;
}

function parseDiningRows(payload: unknown): DiningRow[] {
  if (!payload || typeof payload !== "object") return [];
  const items = Array.isArray((payload as Record<string, unknown>).items)
    ? ((payload as Record<string, unknown>).items as Array<Record<string, unknown>>)
    : [];
  return items.map(item => {
    const name = String(item.name ?? "");
    const cluster = String(item.clusterName ?? item.clusterId ?? "");
    const address = typeof item.address === "string" && item.address.trim() ? item.address.trim() : "Hà Giang";
    const kindKey = String(item.kind ?? "RESTAURANT");
    const kindLabel = DINING_KIND_LABELS[kindKey] ?? kindKey;
    const minV = typeof item.minVndPerMeal === "number" ? item.minVndPerMeal : null;
    const maxV = typeof item.maxVndPerMeal === "number" ? item.maxVndPerMeal : null;
    const priceText =
      minV != null
        ? maxV && maxV !== minV
          ? `${fmtVnd(minV)} – ${fmtVnd(maxV)}`
          : fmtVnd(minV)
        : "Tham khảo";
    const openingHours =
      typeof item.openingHours === "string" && item.openingHours.trim() ? item.openingHours.trim() : null;
    const specialties = Array.isArray(item.specialties) ? (item.specialties as string[]).filter(Boolean) : [];
    const phone = typeof item.phone === "string" && item.phone.trim() ? item.phone.trim() : null;
    const itemKey = String(item.itemKey ?? "");
    const geo = parseGeoMeta(item, name, address, cluster);
    return {
      rowKey: itemKey,
      exclusionKey: itemKey,
      exclusionLabel: name,
      group: cluster,
      name,
      address,
      kindLabel,
      cluster,
      openingHours,
      specialties,
      priceText,
      phone,
      sourceUrl: typeof item.sourceUrl === "string" ? item.sourceUrl : null,
      googleMapsSearchUrl: geo.googleMapsSearchUrl,
      latitude: geo.latitude,
      longitude: geo.longitude,
      coordinateSource: geo.coordinateSource,
      searchHaystack: `${name} ${address} ${kindLabel} ${cluster} ${openingHours ?? ""} ${specialties.join(" ")} ${priceText} ${phone ?? ""} ${geo.coordinateSource}`.toLowerCase(),
    };
  });
}

function parseActivityRows(payload: unknown): ActivityRow[] {
  if (!payload || typeof payload !== "object") return [];
  const items = Array.isArray((payload as Record<string, unknown>).items)
    ? ((payload as Record<string, unknown>).items as Array<Record<string, unknown>>)
    : [];
  return items.map(item => {
    const name = String(item.name ?? "");
    const cluster = String(item.clusterName ?? item.clusterId ?? "");
    const address = typeof item.address === "string" && item.address.trim() ? item.address.trim() : "Hà Giang";
    const kindKey = String(item.kind ?? "VIEWPOINT");
    const kindLabel = ACTIVITY_KIND_LABELS[kindKey] ?? kindKey;
    const scheduleText =
      typeof item.marketSchedule === "string" && item.marketSchedule.trim() ? item.marketSchedule.trim() : null;
    const openingHours =
      typeof item.openingHours === "string" && item.openingHours.trim() ? item.openingHours.trim() : null;
    const ticketPrice =
      typeof item.ticketPrice === "string" && item.ticketPrice.trim() ? item.ticketPrice.trim() : "Tham khảo";
    const highlight = typeof item.highlight === "string" && item.highlight.trim() ? item.highlight.trim() : null;
    const itemKey = String(item.itemKey ?? "");
    const geo = parseGeoMeta(item, name, address, cluster);
    return {
      rowKey: itemKey,
      exclusionKey: itemKey,
      exclusionLabel: name,
      group: cluster,
      name,
      address,
      kindLabel,
      cluster,
      scheduleText,
      openingHours,
      ticketPrice,
      highlight,
      sourceUrl: typeof item.sourceUrl === "string" ? item.sourceUrl : null,
      googleMapsSearchUrl: geo.googleMapsSearchUrl,
      latitude: geo.latitude,
      longitude: geo.longitude,
      coordinateSource: geo.coordinateSource,
      searchHaystack: `${name} ${address} ${kindLabel} ${cluster} ${scheduleText ?? ""} ${openingHours ?? ""} ${ticketPrice} ${highlight ?? ""} ${geo.coordinateSource}`.toLowerCase(),
    };
  });
}

function parseRentalRows(payload: unknown): RentalRow[] {
  if (!payload || typeof payload !== "object") return [];
  const items = Array.isArray((payload as Record<string, unknown>).items)
    ? ((payload as Record<string, unknown>).items as Array<Record<string, unknown>>)
    : [];
  return items.map(item => {
    const name = String(item.name ?? "");
    const cluster = String(item.clusterName ?? item.clusterId ?? "");
    const address = typeof item.address === "string" && item.address.trim() ? item.address.trim() : "Hà Giang";
    const minV = typeof item.minVndPerDay === "number" ? item.minVndPerDay : null;
    const maxV = typeof item.maxVndPerDay === "number" ? item.maxVndPerDay : null;
    const priceText =
      minV != null
        ? maxV && maxV !== minV
          ? `${fmtVnd(minV)} – ${fmtVnd(maxV)}`
          : fmtVnd(minV)
        : "Liên hệ";
    const openingHours =
      typeof item.openingHours === "string" && item.openingHours.trim() ? item.openingHours.trim() : null;
    const vehicleModels = Array.isArray(item.vehicleModels) ? (item.vehicleModels as string[]).filter(Boolean) : [];
    const earlyRestFree = item.earlyRestFree === true;
    const busStationDelivery = item.busStationDelivery === true;
    const phone = typeof item.phone === "string" && item.phone.trim() ? item.phone.trim() : null;
    const itemKey = String(item.itemKey ?? "");
    const geo = parseGeoMeta(item, name, address, cluster);
    return {
      rowKey: itemKey,
      exclusionKey: itemKey,
      exclusionLabel: name,
      group: cluster,
      name,
      address,
      cluster,
      vehicleModels,
      priceText,
      openingHours,
      earlyRestFree,
      busStationDelivery,
      phone,
      sourceUrl: typeof item.sourceUrl === "string" ? item.sourceUrl : null,
      googleMapsSearchUrl: geo.googleMapsSearchUrl,
      latitude: geo.latitude,
      longitude: geo.longitude,
      coordinateSource: geo.coordinateSource,
      searchHaystack: `${name} ${address} ${cluster} ${vehicleModels.join(" ")} ${priceText} ${openingHours ?? ""} ${earlyRestFree ? "nghi tam mien phi sang som" : ""} ${busStationDelivery ? "giao ben xe" : ""} ${phone ?? ""} ${geo.coordinateSource}`.toLowerCase(),
    };
  });
}

function parseFuelRows(payload: unknown): FuelRow[] {
  if (!payload || typeof payload !== "object") return [];
  const items = Array.isArray((payload as Record<string, unknown>).items)
    ? ((payload as Record<string, unknown>).items as Array<Record<string, unknown>>)
    : [];
  return items.map(item => {
    const fuelName = String(item.fuelName ?? "");
    const categoryLabel = item.isPetrol ? "Xăng" : "Dầu";
    const sourceLabel = String(item.sourceLabel ?? "Petrolimex Vùng 2");
    const asOf = String(item.asOf ?? "—");
    const zone2Text = `${fmtVnd(typeof item.zone2VndPerLiter === "number" ? item.zone2VndPerLiter : null)}/lít`;
    const zone1Text =
      typeof item.zone1VndPerLiter === "number" ? `${fmtVnd(item.zone1VndPerLiter)}/lít` : "—";
    const itemKey = String(item.itemKey ?? "");
    return {
      rowKey: itemKey,
      exclusionKey: itemKey,
      exclusionLabel: fuelName,
      group: categoryLabel,
      fuelName,
      categoryLabel,
      sourceLabel,
      asOf,
      zone2Text,
      zone1Text,
      sourceUrl: typeof item.sourceUrl === "string" ? item.sourceUrl : null,
      googleMapsSearchUrl: null,
      searchHaystack: `${fuelName} ${categoryLabel} ${sourceLabel} ${asOf} ${zone2Text} ${zone1Text}`.toLowerCase(),
    };
  });
}

function parseAdminUnitRows(payload: unknown): AdminUnitRow[] {
  if (!payload || typeof payload !== "object") return [];
  const data = payload as Record<string, unknown>;
  const communes = Array.isArray(data.communes) ? (data.communes as Array<Record<string, unknown>>) : [];
  const sourceUrl = typeof data.sourceUrl === "string" ? data.sourceUrl : null;
  return communes.map(c => {
    const code = String(c.code ?? "");
    const name = String(c.name ?? "");
    const provinceCode = String(c.provinceCode ?? data.provinceCode ?? "08");
    const provinceName = String(c.provinceName ?? data.provinceName ?? "Tỉnh Tuyên Quang");
    const unitType: "Phường" | "Xã" = /^phường\b/iu.test(name.trim()) ? "Phường" : "Xã";
    return {
      rowKey: `admin-unit:${code}`,
      exclusionKey: `admin-unit:${code}`,
      exclusionLabel: name,
      group: unitType,
      code,
      name,
      unitType,
      provinceCode,
      provinceName,
      sourceUrl,
      googleMapsSearchUrl: googleMapsPlaceSearchUrl(name, provinceName),
      searchHaystack: `${code} ${name} ${unitType} ${provinceCode} ${provinceName}`.toLowerCase(),
    };
  });
}

function ClockList({ clocks }: { clocks: readonly string[] }) {
  if (clocks.length === 0) return <span className="text-muted-foreground">—</span>;
  const shown = clocks.slice(0, 6);
  const rest = clocks.length - shown.length;
  return (
    <div className="flex flex-wrap gap-1 max-w-[180px]" title={clocks.join(", ")}>
      {shown.map(clock => (
        <span
          key={clock}
          className="inline-flex rounded border border-border/80 bg-muted/40 px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-foreground"
        >
          {clock}
        </span>
      ))}
      {rest > 0 && (
        <span className="inline-flex rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
          +{rest}
        </span>
      )}
    </div>
  );
}

function ChipList({
  items,
  tone = "neutral",
}: {
  items: readonly string[];
  tone?: "neutral" | "emerald" | "sky";
}) {
  if (items.length === 0) return <span className="text-muted-foreground">—</span>;
  const toneClass =
    tone === "emerald"
      ? "border-emerald-600/30 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
      : tone === "sky"
        ? "border-sky-600/30 bg-sky-50 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300"
        : "border-border/80 bg-muted/50 text-foreground";
  return (
    <div className="flex flex-wrap gap-1">
      {items.map(label => (
        <span
          key={label}
          className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-medium leading-snug ${toneClass}`}
        >
          {label}
        </span>
      ))}
    </div>
  );
}

function PhoneCell({ phone }: { phone: string | null }) {
  if (!phone) return <span className="text-muted-foreground">—</span>;
  const telDigits = phone.replace(/[^\d+]/gu, "");
  return (
    <a
      href={telDigits ? `tel:${telDigits}` : undefined}
      className="inline-flex items-center gap-1 whitespace-nowrap font-mono text-[11px] tabular-nums text-foreground hover:text-emerald-700 dark:hover:text-emerald-300"
    >
      <Phone className="size-3 shrink-0 text-muted-foreground" />
      {phone}
    </a>
  );
}

const GEO_SOURCE_LABELS: Record<GeoSourceTag, string> = {
  ADMIN_PIN: "Ghim Admin",
  GOOGLE_PLACES: "Google Maps ✓",
  HTML_LINK: "Đã định vị · HTML",
  OSM_OVERPASS: "Đã định vị · OSM",
  STADIA: "Đã định vị · Stadia",
  NOMINATIM: "Đã định vị · Nominatim",
  CLUSTER_FALLBACK: "Tâm cụm",
};

function geoBadgeClasses(source: GeoSourceTag): string {
  if (source === "ADMIN_PIN") {
    return "border border-indigo-600/35 bg-indigo-50 text-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300";
  }
  if (source === "GOOGLE_PLACES") {
    return "border border-emerald-700/40 bg-emerald-100/80 text-emerald-900 dark:bg-emerald-950/70 dark:text-emerald-200";
  }
  if (isPreciseCoord(source)) {
    return "border border-emerald-600/30 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300";
  }
  return "border border-amber-500/30 bg-amber-50/70 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300";
}

function RowTitle({
  title,
  subtitle,
  isExcluded,
  latitude,
  longitude,
  coordinateSource,
}: {
  title: string;
  subtitle?: string | null;
  isExcluded: boolean;
  latitude?: number | null;
  longitude?: number | null;
  coordinateSource?: GeoSourceTag | null;
}) {
  return (
    <div>
      <div className="flex items-center gap-1.5">
        <span className={`font-semibold text-foreground ${isExcluded ? "line-through" : ""}`}>
          {title}
        </span>
        {isExcluded && (
          <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800 dark:bg-rose-950 dark:text-rose-300">
            Đang ẩn
          </span>
        )}
      </div>
      {subtitle && <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{subtitle}</p>}
      {coordinateSource && latitude != null && longitude != null && (
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          <span
            className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium ${geoBadgeClasses(coordinateSource)}`}
          >
            {GEO_SOURCE_LABELS[coordinateSource]}
          </span>
          <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
            {latitude.toFixed(5)}, {longitude.toFixed(5)}
          </span>
        </div>
      )}
    </div>
  );
}

function ActionCell({
  row,
  isExcluded,
  isOverridden = false,
  hideLabel = "Ẩn mục",
  allowHide = true,
  mutatingKey,
  onToggleExclusion,
  onEditPin,
}: {
  row: BaseRow;
  isExcluded: boolean;
  isOverridden?: boolean;
  hideLabel?: string;
  allowHide?: boolean;
  mutatingKey: string | null;
  onToggleExclusion: (target: ExclusionActionTarget, isExcluded: boolean) => void;
  onEditPin?: (target: PinOverrideActionTarget) => void;
}) {
  return (
    <td className="w-[1%] px-2.5 py-2.5 align-top text-right whitespace-nowrap">
      <div className="inline-flex items-center gap-1">
        {row.googleMapsSearchUrl && (
          <a
            href={row.googleMapsSearchUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-md border border-emerald-600/30 bg-emerald-50/70 px-1.5 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300"
          >
            <MapPin className="size-3" /> Maps <ExternalLink className="size-2.5" />
          </a>
        )}
        {onEditPin && row.coordinateSource && (
          <button
            type="button"
            disabled={mutatingKey === row.exclusionKey}
            onClick={() =>
              onEditPin({
                itemKey: row.exclusionKey,
                itemLabel: row.exclusionLabel,
                currentUrl: row.googleMapsSearchUrl,
                latitude: row.latitude ?? null,
                longitude: row.longitude ?? null,
                coordinateSource: row.coordinateSource ?? null,
              })
            }
            className={`inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
              isOverridden
                ? "border border-indigo-600/40 bg-indigo-50 text-indigo-800 hover:bg-indigo-100 dark:bg-indigo-950/50 dark:text-indigo-300"
                : "border border-border bg-background text-foreground hover:bg-muted"
            }`}
            title="Dán link Google Maps chính chủ để ghim đè vĩnh viễn"
          >
            <Pencil className="size-2.5" /> {isOverridden ? "Đã ghim" : "Sửa Maps"}
          </button>
        )}
        {row.sourceUrl && (
          <a
            href={row.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-md border border-border px-1.5 py-1 text-[11px] font-medium text-foreground hover:bg-muted"
          >
            Nguồn <ExternalLink className="size-2.5" />
          </a>
        )}
        {allowHide && (
          <button
            type="button"
            disabled={mutatingKey === row.exclusionKey}
            onClick={() => onToggleExclusion({ itemKey: row.exclusionKey, itemLabel: row.exclusionLabel }, isExcluded)}
            className={`inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-semibold transition disabled:opacity-50 ${
              isExcluded
                ? "border border-emerald-600/40 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:text-emerald-300"
                : "border border-rose-600/30 bg-rose-50 text-rose-800 hover:bg-rose-100 dark:bg-rose-950/50 dark:text-rose-300"
            }`}
          >
            {isExcluded ? <Eye className="size-3" /> : <EyeOff className="size-3" />}
            {isExcluded ? "Hiện lại" : hideLabel}
          </button>
        )}
      </div>
    </td>
  );
}

type FlightCalendarDay = {
  date: string;
  baseFareVnd: number;
  airline: string | null;
  flightNumber: string | null;
};

type FlightCalendarCorridor = {
  originCode: string;
  originCity: string;
  corridorLabel: string;
  months: Array<{
    yearMonth: string;
    days: FlightCalendarDay[];
  }>;
};

function parseFlightCalendars(payload: unknown): FlightCalendarCorridor[] {
  if (!payload || typeof payload !== "object") return [];
  const corridors = Array.isArray((payload as Record<string, unknown>).corridors)
    ? ((payload as Record<string, unknown>).corridors as Array<Record<string, unknown>>)
    : [];
  return corridors.map(c => {
    const originCode = String(c.originCode ?? "");
    const originCity = String(c.originCity ?? "");
    const monthly = Array.isArray(c.monthlyCalendars)
      ? (c.monthlyCalendars as Array<Record<string, unknown>>)
      : [];
    const months = monthly
      .map(m => {
        const yearMonth = typeof m.yearMonth === "string" ? m.yearMonth : "";
        const rawDays = Array.isArray(m.days) ? (m.days as Array<Record<string, unknown>>) : [];
        const days: FlightCalendarDay[] = rawDays
          .filter(d => typeof d.date === "string" && typeof d.baseFareVnd === "number")
          .map(d => ({
            date: String(d.date),
            baseFareVnd: Number(d.baseFareVnd),
            airline: typeof d.airline === "string" ? d.airline : null,
            flightNumber: typeof d.flightNumber === "string" ? d.flightNumber : null,
          }))
          .sort((a, b) => a.date.localeCompare(b.date));
        return { yearMonth, days };
      })
      .filter(m => m.yearMonth && m.days.length > 0)
      .sort((a, b) => a.yearMonth.localeCompare(b.yearMonth));
    return {
      originCode,
      originCity,
      corridorLabel: `${originCity} (${originCode}) → Hà Nội (HAN)`,
      months,
    };
  });
}

function fmtShortDay(isoDate: string): string {
  return `${isoDate.slice(8, 10)}/${isoDate.slice(5, 7)}`;
}

function fmtYearMonthVi(yearMonth: string): string {
  return `Tháng ${yearMonth.slice(5, 7)}/${yearMonth.slice(0, 4)}`;
}

function fmtDateTimeVn(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function FlightDaysGrid({ days }: { days: readonly FlightCalendarDay[] }) {
  if (days.length === 0) {
    return (
      <p className="rounded-lg border border-border bg-muted/20 px-4 py-6 text-center text-xs text-muted-foreground">
        Chưa có dữ liệu giá từng ngày cho tháng này.
      </p>
    );
  }
  const minVnd = Math.min(...days.map(d => d.baseFareVnd));
  const maxVnd = Math.max(...days.map(d => d.baseFareVnd));
  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
        <span>
          Thấp nhất tháng:{" "}
          <strong className="text-emerald-700 dark:text-emerald-400 tabular-nums">{fmtVnd(minVnd)}</strong>
        </span>
        <span>·</span>
        <span>
          Cao nhất tháng: <strong className="text-foreground tabular-nums">{fmtVnd(maxVnd)}</strong>
        </span>
        <span>·</span>
        <span>{days.length} ngày (chưa gồm thuế phí)</span>
      </div>
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-7">
        {days.map(day => {
          const isLowest = day.baseFareVnd === minVnd;
          return (
            <div
              key={day.date}
              className={`rounded-lg border px-2.5 py-2 transition ${
                isLowest
                  ? "border-emerald-600/40 bg-emerald-50/70 dark:bg-emerald-950/40"
                  : "border-border bg-card hover:bg-muted/25"
              }`}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="font-mono text-[11px] font-semibold tabular-nums text-foreground">
                  {fmtShortDay(day.date)}
                </span>
                {isLowest && (
                  <span className="rounded bg-emerald-700 px-1 py-0.5 text-[9px] font-semibold text-white">
                    Rẻ nhất
                  </span>
                )}
              </div>
              <div
                className={`mt-1 font-mono text-xs font-bold tabular-nums ${
                  isLowest ? "text-emerald-800 dark:text-emerald-300" : "text-foreground"
                }`}
              >
                {fmtVnd(day.baseFareVnd)}
              </div>
              {day.airline && (
                <div className="mt-0.5 truncate text-[10px] text-muted-foreground" title={day.flightNumber ?? day.airline}>
                  {day.airline}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function CrawlerInspectorTable({
  kind,
  payload,
  flightMonthCaches = [],
  loading,
  excludedSet,
  overriddenSet,
  mutatingKey,
  searchQuery,
  onSearchQueryChange,
  groupFilter,
  onGroupFilterChange,
  onToggleExclusion,
  onEditPin,
}: {
  kind: CrawlerKind;
  payload: unknown;
  flightMonthCaches?: readonly FlightMonthCacheRecord[];
  loading: boolean;
  excludedSet: ReadonlySet<string>;
  overriddenSet?: ReadonlySet<string>;
  mutatingKey: string | null;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  groupFilter: string;
  onGroupFilterChange: (value: string) => void;
  onToggleExclusion: (target: ExclusionActionTarget, isExcluded: boolean) => void;
  onEditPin?: (target: PinOverrideActionTarget) => void;
}) {
  const [transitModeFilter, setTransitModeFilter] = useState<"ALL" | "COACH" | "RAIL">("ALL");
  const [geoFilter, setGeoFilter] = useState<"ALL" | "GOOGLE" | "NON_GOOGLE" | "FALLBACK">("ALL");
  const [flightSubView, setFlightSubView] = useState<"AIRLINES" | "CALENDAR_60D" | "ON_DEMAND_CACHE">("AIRLINES");
  const [selectedCalendarCorridor, setSelectedCalendarCorridor] = useState<string>("SGN");
  const [selectedCalendarMonth, setSelectedCalendarMonth] = useState<string>("");
  const [expandedCacheKey, setExpandedCacheKey] = useState<string | null>(null);

  const parsed = useMemo(() => {
    switch (kind) {
      case "TRANSIT":
        return { kind: "TRANSIT" as const, ...parseTransitRows(payload) };
      case "LODGING":
        return { kind: "LODGING" as const, rows: parseLodgingRows(payload) };
      case "FLIGHTS":
        return {
          kind: "FLIGHTS" as const,
          rows: parseFlightRows(payload),
          calendars: parseFlightCalendars(payload),
        };
      case "DINING":
        return { kind: "DINING" as const, rows: parseDiningRows(payload) };
      case "ACTIVITIES":
        return { kind: "ACTIVITIES" as const, rows: parseActivityRows(payload) };
      case "RENTALS":
        return { kind: "RENTALS" as const, rows: parseRentalRows(payload) };
      case "FUEL":
        return { kind: "FUEL" as const, rows: parseFuelRows(payload) };
      case "ADMIN_UNITS":
        return { kind: "ADMIN_UNITS" as const, rows: parseAdminUnitRows(payload) };
      default:
        return { kind: "EMPTY" as const, rows: [] as BaseRow[] };
    }
  }, [kind, payload]);

  const allBaseRows: BaseRow[] = useMemo(() => {
    if (parsed.kind === "TRANSIT") return [...parsed.coaches, ...parsed.rails];
    return parsed.rows;
  }, [parsed]);

  const availableGroups = useMemo(
    () => [...new Set(allBaseRows.map(r => r.group).filter(Boolean))].sort((a, b) => a.localeCompare(b, "vi")),
    [allBaseRows],
  );

  const isPlaceDomain =
    parsed.kind === "LODGING" ||
    parsed.kind === "DINING" ||
    parsed.kind === "ACTIVITIES" ||
    parsed.kind === "RENTALS";
  const googleLockedCount = isPlaceDomain
    ? allBaseRows.filter(r => isGoogleLockedCoord(r.coordinateSource)).length
    : 0;
  const nonGoogleCount = isPlaceDomain ? allBaseRows.length - googleLockedCount : 0;
  const fallbackCount = isPlaceDomain
    ? allBaseRows.filter(r => !isPreciseCoord(r.coordinateSource)).length
    : 0;

  const q = searchQuery.trim().toLowerCase();
  const matches = (row: BaseRow) => {
    if (groupFilter !== "ALL" && row.group !== groupFilter) return false;
    if (isPlaceDomain && geoFilter === "GOOGLE" && !isGoogleLockedCoord(row.coordinateSource)) return false;
    if (isPlaceDomain && geoFilter === "NON_GOOGLE" && isGoogleLockedCoord(row.coordinateSource)) return false;
    if (isPlaceDomain && geoFilter === "FALLBACK" && isPreciseCoord(row.coordinateSource)) return false;
    if (!q) return true;
    return row.searchHaystack.includes(q);
  };

  const filteredCoaches = parsed.kind === "TRANSIT" ? parsed.coaches.filter(matches) : [];
  const filteredRails = parsed.kind === "TRANSIT" ? parsed.rails.filter(matches) : [];
  const totalCount = allBaseRows.length;
  const shownCount =
    parsed.kind === "TRANSIT"
      ? (transitModeFilter === "RAIL" ? 0 : filteredCoaches.length)
        + (transitModeFilter === "COACH" ? 0 : filteredRails.length)
      : allBaseRows.filter(matches).length;

  const thClass = "px-2.5 py-2 font-semibold whitespace-nowrap";
  const thCompact = "w-[1%] px-2.5 py-2 font-semibold whitespace-nowrap";
  const tdCompact = "w-[1%] px-2.5 py-2.5 align-top whitespace-nowrap";

  return (
    <div className="space-y-3">
      {/* Search, Group Filter & Transit Sub-toggle */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="pointer-events-none absolute left-3 top-2.5 size-3.5 text-muted-foreground" />
          <input
            type="search"
            value={searchQuery}
            onChange={e => onSearchQueryChange(e.target.value)}
            placeholder={
              kind === "ADMIN_UNITS"
                ? "Tìm theo tên xã, phường hoặc mã ĐVHC (vd: Đồng Văn, 00691)…"
                : "Tìm theo tên, địa chỉ, cụm, hãng, giờ chạy, SĐT…"
            }
            className="h-9 w-full rounded-lg border border-border bg-card pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground"
          />
        </div>
        {parsed.kind === "TRANSIT" && (
          <div className="inline-flex items-center rounded-lg border border-border bg-card p-0.5 text-xs">
            {(
              [
                { id: "ALL", label: `Tất cả (${parsed.coaches.length + parsed.rails.length})` },
                { id: "COACH", label: `Xe khách (${parsed.coaches.length})` },
                { id: "RAIL", label: `Tàu hỏa (${parsed.rails.length})` },
              ] as const
            ).map(opt => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTransitModeFilter(opt.id)}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  transitModeFilter === opt.id
                    ? "bg-emerald-700 text-white"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
        {isPlaceDomain && totalCount > 0 && (
          <div className="inline-flex items-center rounded-lg border border-border bg-card p-0.5 text-xs">
            {(
              [
                { id: "ALL", label: `Tất cả (${totalCount})` },
                { id: "GOOGLE", label: `Google Maps ✓ (${googleLockedCount})` },
                { id: "NON_GOOGLE", label: `Chưa khớp Google (${nonGoogleCount})` },
                { id: "FALLBACK", label: `Tâm cụm (${fallbackCount})` },
              ] as const
            ).map(opt => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setGeoFilter(opt.id)}
                className={`rounded-md px-2 py-1 font-medium transition ${
                  geoFilter === opt.id
                    ? "bg-emerald-700 text-white"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
        {availableGroups.length > 1 && (
          <select
            aria-label="Lọc theo cụm hoặc tuyến"
            value={groupFilter}
            onChange={e => onGroupFilterChange(e.target.value)}
            className="h-9 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-foreground"
          >
            <option value="ALL">Tất cả nhóm ({totalCount})</option>
            {availableGroups.map(g => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        )}
        <span className="text-xs text-muted-foreground tabular-nums">
          {kind === "ADMIN_UNITS"
            ? `Hiển thị ${shownCount}/${totalCount} đơn vị hành chính`
            : `Hiển thị ${shownCount}/${totalCount} mục · Đang ẩn ${excludedSet.size} mục`}
        </span>
      </div>

      {loading ? (
        <div className="rounded-xl border border-border bg-card px-4 py-10 text-center text-xs text-muted-foreground">
          <Loader2 className="mx-auto mb-1.5 size-4 animate-spin" />
          Đang tải dữ liệu…
        </div>
      ) : parsed.kind === "TRANSIT" ? (
        <div className="space-y-5">
          {/* Block 1: Coach operators */}
          {transitModeFilter !== "RAIL" && (
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                <Bus className="size-4 text-emerald-700 dark:text-emerald-400" />
                <span>Xe khách chạy thẳng lên TP Hà Giang ({filteredCoaches.length})</span>
              </div>
              <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-2xs">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className={thClass}>Nhà xe</th>
                      <th className={thCompact}>Tuyến &amp; thời gian</th>
                      <th className={thClass}>Loại xe</th>
                      <th className={thClass}>Giờ chiều đi</th>
                      <th className={thClass}>Giờ chiều về</th>
                      <th className={thCompact}>Giá vé</th>
                      <th className={thCompact}>SĐT</th>
                      <th className={`${thCompact} text-right`}>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {filteredCoaches.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="px-4 py-6 text-center text-muted-foreground">
                          Không có nhà xe phù hợp bộ lọc.
                        </td>
                      </tr>
                    ) : (
                      filteredCoaches.map(row => {
                        const isExcluded = excludedSet.has(row.exclusionKey);
                        return (
                          <tr key={row.rowKey} className={isExcluded ? "bg-muted/30 opacity-65" : "hover:bg-muted/20"}>
                            <td className="px-2.5 py-2.5 align-top">
                              <RowTitle title={row.name} isExcluded={isExcluded} />
                            </td>
                            <td className={tdCompact}>
                              <div className="font-medium text-foreground">{row.corridorLabel}</div>
                              <div className="mt-0.5 text-[11px] text-muted-foreground">
                                {[row.distanceText, row.durationText ? `~${row.durationText}` : null].filter(Boolean).join(" · ") || "—"}
                              </div>
                            </td>
                            <td className="px-2.5 py-2.5 align-top">
                              <ChipList items={row.vehicleTypes} />
                            </td>
                            <td className="px-2.5 py-2.5 align-top">
                              <ClockList clocks={row.outboundClocks} />
                            </td>
                            <td className="px-2.5 py-2.5 align-top">
                              <ClockList clocks={row.returnClocks} />
                            </td>
                            <td className={`${tdCompact} font-medium tabular-nums text-foreground`}>
                              {row.priceText}
                            </td>
                            <td className={tdCompact}>
                              <PhoneCell phone={row.phone} />
                            </td>
                            <ActionCell
                              row={row}
                              isExcluded={isExcluded}
                              mutatingKey={mutatingKey}
                              onToggleExclusion={onToggleExclusion}
                            />
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Block 2: Rail timetable */}
          {transitModeFilter !== "COACH" && (
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                <TrainFront className="size-4 text-emerald-700 dark:text-emerald-400" />
                <span>Tàu hỏa Thống Nhất về Ga Hà Nội ({filteredRails.length})</span>
              </div>
              <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-2xs">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className={thCompact}>Mác tàu</th>
                      <th className={thClass}>Tuyến &amp; lý trình</th>
                      <th className={thCompact}>Giờ đi</th>
                      <th className={thCompact}>Giờ đến</th>
                      <th className={thCompact}>Thời lượng</th>
                      <th className={thCompact}>Giá tham khảo</th>
                      <th className={`${thCompact} text-right`}>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {filteredRails.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-6 text-center text-muted-foreground">
                          Không có chuyến tàu phù hợp bộ lọc.
                        </td>
                      </tr>
                    ) : (
                      filteredRails.map(row => {
                        const isExcluded = excludedSet.has(row.exclusionKey);
                        return (
                          <tr key={row.rowKey} className={isExcluded ? "bg-muted/30 opacity-65" : "hover:bg-muted/20"}>
                            <td className={tdCompact}>
                              <RowTitle title={`Tàu ${row.code}`} isExcluded={isExcluded} />
                            </td>
                            <td className="px-2.5 py-2.5 align-top">
                              <div className="font-medium text-foreground">{row.corridorLabel}</div>
                              {row.distanceText && (
                                <div className="mt-0.5 text-[11px] text-muted-foreground">{row.distanceText}</div>
                              )}
                            </td>
                            <td className={`${tdCompact} font-mono font-medium tabular-nums text-foreground`}>
                              {row.departTime ?? "—"}
                            </td>
                            <td className={`${tdCompact} font-mono font-medium tabular-nums text-foreground`}>
                              {row.arriveTime ?? "—"}
                            </td>
                            <td className={`${tdCompact} tabular-nums text-muted-foreground`}>
                              {row.durationText ?? "—"}
                            </td>
                            <td className={`${tdCompact} font-medium tabular-nums text-foreground`}>
                              {row.priceText}
                            </td>
                            <ActionCell
                              row={row}
                              isExcluded={isExcluded}
                              hideLabel="Ẩn tuyến"
                              mutatingKey={mutatingKey}
                              onToggleExclusion={onToggleExclusion}
                            />
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : parsed.kind === "LODGING" ? (
        <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-2xs">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className={thClass}>Cơ sở &amp; địa chỉ</th>
                <th className={thCompact}>Loại</th>
                <th className={thCompact}>Cụm</th>
                <th className={thClass}>Loại phòng</th>
                <th className={thCompact}>Giá / đêm</th>
                <th className={thCompact}>Nhận / Trả</th>
                <th className={thCompact}>SĐT</th>
                <th className={`${thCompact} text-right`}>Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {parsed.rows.filter(matches).length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">
                    Không có cơ sở lưu trú phù hợp bộ lọc.
                  </td>
                </tr>
              ) : (
                parsed.rows.filter(matches).map(row => {
                  const isExcluded = excludedSet.has(row.exclusionKey);
                  return (
                    <tr key={row.rowKey} className={isExcluded ? "bg-muted/30 opacity-65" : "hover:bg-muted/20"}>
                      <td className="min-w-[180px] max-w-[260px] px-2.5 py-2.5 align-top">
                        <RowTitle
                          title={row.name}
                          subtitle={row.address}
                          isExcluded={isExcluded}
                          latitude={row.latitude}
                          longitude={row.longitude}
                          coordinateSource={row.coordinateSource}
                        />
                      </td>
                      <td className={tdCompact}>
                        <span className="inline-flex rounded-md border border-border bg-muted/50 px-1.5 py-0.5 text-[11px] font-medium text-foreground">
                          {row.kindLabel}
                        </span>
                      </td>
                      <td className={`${tdCompact} font-medium text-foreground`}>
                        {row.cluster}
                      </td>
                      <td className="min-w-[150px] px-2.5 py-2.5 align-top">
                        <ChipList items={row.roomTypes} />
                      </td>
                      <td className={`${tdCompact} font-medium tabular-nums text-foreground`}>
                        {row.priceText}
                      </td>
                      <td className={`${tdCompact} text-[11px] text-muted-foreground`}>
                        {row.checkInOut ?? "—"}
                      </td>
                      <td className={tdCompact}>
                        <PhoneCell phone={row.phone} />
                      </td>
                      <ActionCell
                        row={row}
                        isExcluded={isExcluded}
                        isOverridden={overriddenSet?.has(row.exclusionKey) ?? false}
                        mutatingKey={mutatingKey}
                        onToggleExclusion={onToggleExclusion}
                        onEditPin={onEditPin}
                      />
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      ) : parsed.kind === "FLIGHTS" ? (
        (() => {
          const allPreMonths = [...new Set(parsed.calendars.flatMap(c => c.months.map(m => m.yearMonth)))].sort();
          const totalPreDays = parsed.calendars.reduce(
            (sum, c) => sum + c.months.reduce((ms, m) => ms + m.days.length, 0),
            0,
          );
          const activeCorridor =
            parsed.calendars.find(c => c.originCode === selectedCalendarCorridor) ?? parsed.calendars[0] ?? null;
          const activeMonthObj =
            activeCorridor?.months.find(m => m.yearMonth === selectedCalendarMonth)
            ?? activeCorridor?.months[0]
            ?? null;

          return (
            <div className="space-y-3">
              {/* 3-mode Flight Inspector Sub-toggle */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex flex-wrap items-center rounded-lg border border-border bg-card p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setFlightSubView("AIRLINES")}
                    className={`rounded-md px-2.5 py-1 font-medium transition ${
                      flightSubView === "AIRLINES"
                        ? "bg-emerald-700 text-white"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    Bảng giá theo hãng ({parsed.rows.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFlightSubView("CALENDAR_60D")}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                      flightSubView === "CALENDAR_60D"
                        ? "bg-emerald-700 text-white"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <CalendarDays className="size-3.5" />
                    Lịch giá 60 ngày ({allPreMonths.length > 0 ? allPreMonths.map(m => `${m.slice(5, 7)}/${m.slice(0, 4)}`).join(", ") : `${totalPreDays} ngày`})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFlightSubView("ON_DEMAND_CACHE")}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                      flightSubView === "ON_DEMAND_CACHE"
                        ? "bg-emerald-700 text-white"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <Database className="size-3.5" />
                    Cache On-Demand &gt; 60 ngày ({flightMonthCaches.length})
                  </button>
                </div>
                <span className="text-[11px] text-muted-foreground">
                  {flightSubView === "AIRLINES"
                    ? "Giá theo hãng đã gồm thuế phí cơ bản."
                    : flightSubView === "CALENDAR_60D"
                      ? "Giá đáy theo ngày (chưa gồm thuế phí) cào sẵn lúc 06:00 hằng ngày."
                      : "Các tháng xa hơn 60 ngày tự cào khi du khách hỏi & lưu DB 24 giờ."}
                </span>
              </div>

              {flightSubView === "AIRLINES" ? (
                <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-2xs">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className={thClass}>Chặng bay</th>
                        <th className={thCompact}>Hãng bay</th>
                        <th className={thCompact}>Thời gian bay</th>
                        <th className={thCompact}>Khung giờ bay</th>
                        <th className={thCompact}>Tần suất</th>
                        <th className={thCompact}>Giá 1 chiều</th>
                        <th className={thCompact}>Giá khứ hồi</th>
                        <th className={`${thCompact} text-right`}>Thao tác</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {parsed.rows.filter(matches).length === 0 ? (
                        <tr>
                          <td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">
                            Không có chặng bay phù hợp bộ lọc.
                          </td>
                        </tr>
                      ) : (
                        parsed.rows.filter(matches).map(row => {
                          const isExcluded = excludedSet.has(row.exclusionKey);
                          return (
                            <tr key={row.rowKey} className={isExcluded ? "bg-muted/30 opacity-65" : "hover:bg-muted/20"}>
                              <td className="px-2.5 py-2.5 align-top whitespace-nowrap">
                                <RowTitle title={row.corridorLabel} isExcluded={isExcluded} />
                              </td>
                              <td className={`${tdCompact} font-semibold text-foreground`}>
                                {row.airline}
                              </td>
                              <td className={`${tdCompact} text-muted-foreground`}>
                                {row.durationText}
                              </td>
                              <td className={`${tdCompact} font-mono tabular-nums text-foreground`}>
                                {row.windowText ?? "—"}
                              </td>
                              <td
                                className={`${tdCompact} text-muted-foreground`}
                                title={row.frequencyFull ?? undefined}
                              >
                                {row.frequencyShort ?? "—"}
                              </td>
                              <td className={`${tdCompact} font-semibold tabular-nums text-emerald-800 dark:text-emerald-300`}>
                                {row.oneWayText}
                              </td>
                              <td className={`${tdCompact} font-medium tabular-nums text-foreground`}>
                                {row.roundTripText}
                              </td>
                              <ActionCell
                                row={row}
                                isExcluded={isExcluded}
                                hideLabel="Ẩn tuyến"
                                mutatingKey={mutatingKey}
                                onToggleExclusion={onToggleExclusion}
                              />
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              ) : flightSubView === "CALENDAR_60D" ? (
                <div className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-2xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {parsed.calendars.map(corridor => {
                        const active = activeCorridor?.originCode === corridor.originCode;
                        return (
                          <button
                            key={corridor.originCode}
                            type="button"
                            onClick={() => {
                              setSelectedCalendarCorridor(corridor.originCode);
                              if (!corridor.months.some(m => m.yearMonth === selectedCalendarMonth)) {
                                setSelectedCalendarMonth(corridor.months[0]?.yearMonth ?? "");
                              }
                            }}
                            className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                              active
                                ? "bg-emerald-700 text-white"
                                : "border border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
                            }`}
                          >
                            {corridor.originCode} · {corridor.originCity}
                          </button>
                        );
                      })}
                    </div>

                    {activeCorridor && activeCorridor.months.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {activeCorridor.months.map(m => {
                          const active = activeMonthObj?.yearMonth === m.yearMonth;
                          return (
                            <button
                              key={m.yearMonth}
                              type="button"
                              onClick={() => setSelectedCalendarMonth(m.yearMonth)}
                              className={`rounded-md border px-2.5 py-1 text-xs font-semibold transition ${
                                active
                                  ? "border-emerald-700 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                                  : "border-border bg-background text-muted-foreground hover:text-foreground"
                              }`}
                            >
                              {fmtYearMonthVi(m.yearMonth)} ({m.days.length} ngày)
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {activeCorridor && activeMonthObj ? (
                    <FlightDaysGrid days={activeMonthObj.days} />
                  ) : (
                    <p className="py-6 text-center text-xs text-muted-foreground">
                      Chặng này chưa có lịch giá theo ngày trong snapshot hiện tại. Hãy nhấn <strong>Thu thập lại</strong> ở thẻ Vé máy bay.
                    </p>
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-2xs">
                  {flightMonthCaches.length === 0 ? (
                    <div className="px-6 py-10 text-center text-xs text-muted-foreground space-y-1.5">
                      <p className="font-semibold text-foreground">
                        Chưa có tháng xa hơn 60 ngày nào đang được cache trong DB.
                      </p>
                      <p>
                        Khi du khách hỏi vé máy bay ở tháng thứ 3 trở đi (hoặc chặng chiều về) trong Trợ lý AI, hệ thống sẽ tự cào 1 lần duy nhất cho cả tháng đó, lưu vào bảng <code className="rounded bg-muted px-1 py-0.5">flight_month_fare_cache</code> (TTL 24 giờ) và hiển thị ngay tại đây.
                      </p>
                    </div>
                  ) : (
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                        <tr>
                          <th className={thCompact}>Chặng</th>
                          <th className={thCompact}>Tháng</th>
                          <th className={thCompact}>Số ngày</th>
                          <th className={thCompact}>Giá sàn (chưa thuế phí)</th>
                          <th className={thCompact}>Cào lúc</th>
                          <th className={thCompact}>Hết hạn cache</th>
                          <th className={`${thCompact} text-right`}>Chi tiết</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/70">
                        {flightMonthCaches.map(cache => {
                          const rowId = `${cache.originCode}:${cache.destinationCode}:${cache.yearMonth}`;
                          const expanded = expandedCacheKey === rowId;
                          const prices = cache.days.map(d => d.baseFareVnd);
                          const minP = prices.length > 0 ? Math.min(...prices) : null;
                          const maxP = prices.length > 0 ? Math.max(...prices) : null;
                          return (
                            <Fragment key={rowId}>
                              <tr className="hover:bg-muted/20">
                                <td className={`${tdCompact} font-semibold text-foreground`}>
                                  {cache.originCode} → {cache.destinationCode}
                                </td>
                                <td className={`${tdCompact} font-medium text-foreground`}>
                                  {fmtYearMonthVi(cache.yearMonth)}
                                </td>
                                <td className={`${tdCompact} tabular-nums text-muted-foreground`}>
                                  {cache.days.length} ngày
                                </td>
                                <td className={`${tdCompact} font-medium tabular-nums text-emerald-800 dark:text-emerald-300`}>
                                  {minP != null && maxP != null ? `${fmtVnd(minP)} – ${fmtVnd(maxP)}` : "—"}
                                </td>
                                <td className={`${tdCompact} tabular-nums text-muted-foreground`}>
                                  {fmtDateTimeVn(cache.fetchedAt)}
                                </td>
                                <td className={`${tdCompact} tabular-nums text-muted-foreground`}>
                                  {fmtDateTimeVn(cache.expiresAt)}
                                </td>
                                <td className={`${tdCompact} text-right`}>
                                  <button
                                    type="button"
                                    onClick={() => setExpandedCacheKey(expanded ? null : rowId)}
                                    className="rounded-md border border-border bg-background px-2 py-1 text-[11px] font-medium text-foreground hover:bg-muted"
                                  >
                                    {expanded ? "Thu gọn" : "Xem lịch ngày"}
                                  </button>
                                </td>
                              </tr>
                              {expanded && (
                                <tr>
                                  <td colSpan={7} className="bg-muted/15 p-4">
                                    <FlightDaysGrid
                                      days={cache.days.map(d => ({
                                        date: d.date,
                                        baseFareVnd: d.baseFareVnd,
                                        airline: d.airline ?? null,
                                        flightNumber: d.flightNumber ?? null,
                                      }))}
                                    />
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </div>
          );
        })()
      ) : parsed.kind === "DINING" ? (
        <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-2xs">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className={thClass}>Quán &amp; địa chỉ</th>
                <th className={thCompact}>Loại</th>
                <th className={thCompact}>Cụm</th>
                <th className={thCompact}>Giờ mở cửa</th>
                <th className={thClass}>Món nổi bật</th>
                <th className={thCompact}>Giá tham khảo</th>
                <th className={thCompact}>SĐT</th>
                <th className={`${thCompact} text-right`}>Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {parsed.rows.filter(matches).length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">
                    Không có quán ăn phù hợp bộ lọc.
                  </td>
                </tr>
              ) : (
                parsed.rows.filter(matches).map(row => {
                  const isExcluded = excludedSet.has(row.exclusionKey);
                  return (
                    <tr key={row.rowKey} className={isExcluded ? "bg-muted/30 opacity-65" : "hover:bg-muted/20"}>
                      <td className="min-w-[180px] max-w-[260px] px-2.5 py-2.5 align-top">
                        <RowTitle
                          title={row.name}
                          subtitle={row.address}
                          isExcluded={isExcluded}
                          latitude={row.latitude}
                          longitude={row.longitude}
                          coordinateSource={row.coordinateSource}
                        />
                      </td>
                      <td className={tdCompact}>
                        <span className="inline-flex rounded-md border border-border bg-muted/50 px-1.5 py-0.5 text-[11px] font-medium text-foreground">
                          {row.kindLabel}
                        </span>
                      </td>
                      <td className={`${tdCompact} font-medium text-foreground`}>
                        {row.cluster}
                      </td>
                      <td className={`${tdCompact} font-mono tabular-nums text-foreground`}>
                        {row.openingHours ?? <span className="font-sans text-muted-foreground">—</span>}
                      </td>
                      <td className="min-w-[140px] px-2.5 py-2.5 align-top">
                        <ChipList items={row.specialties} />
                      </td>
                      <td className={`${tdCompact} font-medium tabular-nums text-foreground`}>
                        {row.priceText}
                      </td>
                      <td className={tdCompact}>
                        <PhoneCell phone={row.phone} />
                      </td>
                      <ActionCell
                        row={row}
                        isExcluded={isExcluded}
                        isOverridden={overriddenSet?.has(row.exclusionKey) ?? false}
                        mutatingKey={mutatingKey}
                        onToggleExclusion={onToggleExclusion}
                        onEditPin={onEditPin}
                      />
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      ) : parsed.kind === "ACTIVITIES" ? (
        <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-2xs">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className={thClass}>Địa điểm &amp; địa chỉ</th>
                <th className={thCompact}>Phân loại</th>
                <th className={thCompact}>Cụm</th>
                <th className={thCompact}>Lịch họp / Giờ mở cửa</th>
                <th className={thCompact}>Giá vé</th>
                <th className={thClass}>Ghi chú</th>
                <th className={`${thCompact} text-right`}>Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {parsed.rows.filter(matches).length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">
                    Không có điểm check-in phụ phù hợp bộ lọc.
                  </td>
                </tr>
              ) : (
                parsed.rows.filter(matches).map(row => {
                  const isExcluded = excludedSet.has(row.exclusionKey);
                  return (
                    <tr key={row.rowKey} className={isExcluded ? "bg-muted/30 opacity-65" : "hover:bg-muted/20"}>
                      <td className="min-w-[180px] max-w-[250px] px-2.5 py-2.5 align-top">
                        <RowTitle
                          title={row.name}
                          subtitle={row.address}
                          isExcluded={isExcluded}
                          latitude={row.latitude}
                          longitude={row.longitude}
                          coordinateSource={row.coordinateSource}
                        />
                      </td>
                      <td className={tdCompact}>
                        <span className="inline-flex rounded-md border border-border bg-muted/50 px-1.5 py-0.5 text-[11px] font-medium text-foreground">
                          {row.kindLabel}
                        </span>
                      </td>
                      <td className={`${tdCompact} font-medium text-foreground`}>
                        {row.cluster}
                      </td>
                      <td className="w-[1%] px-2.5 py-2.5 align-top whitespace-nowrap">
                        {row.scheduleText || row.openingHours ? (
                          <div className="space-y-0.5">
                            {row.scheduleText && (
                              <div className="font-medium text-emerald-800 dark:text-emerald-300">
                                {row.scheduleText}
                              </div>
                            )}
                            {row.openingHours && (
                              <div className="font-mono text-[11px] tabular-nums text-muted-foreground">
                                {row.openingHours}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className={`${tdCompact} font-medium text-foreground`}>
                        {row.ticketPrice}
                      </td>
                      <td className="min-w-[150px] px-2.5 py-2.5 align-top text-[11px] text-muted-foreground">
                        {row.highlight ?? "—"}
                      </td>
                      <ActionCell
                        row={row}
                        isExcluded={isExcluded}
                        isOverridden={overriddenSet?.has(row.exclusionKey) ?? false}
                        mutatingKey={mutatingKey}
                        onToggleExclusion={onToggleExclusion}
                        onEditPin={onEditPin}
                      />
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      ) : parsed.kind === "RENTALS" ? (
        <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-2xs">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className={thClass}>Cơ sở &amp; địa chỉ</th>
                <th className={thCompact}>Khu vực</th>
                <th className={thClass}>Loại xe</th>
                <th className={thCompact}>Giá / ngày</th>
                <th className={thCompact}>Giờ mở cửa</th>
                <th className={thClass}>Tiện ích sáng sớm</th>
                <th className={thCompact}>SĐT</th>
                <th className={`${thCompact} text-right`}>Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {parsed.rows.filter(matches).length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">
                    Không có cơ sở thuê xe phù hợp bộ lọc.
                  </td>
                </tr>
              ) : (
                parsed.rows.filter(matches).map(row => {
                  const isExcluded = excludedSet.has(row.exclusionKey);
                  return (
                    <tr key={row.rowKey} className={isExcluded ? "bg-muted/30 opacity-65" : "hover:bg-muted/20"}>
                      <td className="min-w-[180px] max-w-[240px] px-2.5 py-2.5 align-top">
                        <RowTitle
                          title={row.name}
                          subtitle={row.address}
                          isExcluded={isExcluded}
                          latitude={row.latitude}
                          longitude={row.longitude}
                          coordinateSource={row.coordinateSource}
                        />
                      </td>
                      <td className={`${tdCompact} font-medium text-foreground`}>
                        {row.cluster}
                      </td>
                      <td className="min-w-[150px] px-2.5 py-2.5 align-top">
                        <ChipList items={row.vehicleModels} />
                      </td>
                      <td className={`${tdCompact} font-medium tabular-nums text-foreground`}>
                        {row.priceText}
                      </td>
                      <td className={`${tdCompact} text-[11px] text-foreground`}>
                        {row.openingHours ?? <span className="text-muted-foreground">—</span>}
                      </td>
                      <td className="px-2.5 py-2.5 align-top">
                        {row.earlyRestFree || row.busStationDelivery ? (
                          <div className="flex flex-wrap gap-1">
                            {row.earlyRestFree && <ChipList items={["Nghỉ/tắm miễn phí"]} tone="emerald" />}
                            {row.busStationDelivery && <ChipList items={["Gần/giao bến xe"]} tone="sky" />}
                          </div>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className={tdCompact}>
                        <PhoneCell phone={row.phone} />
                      </td>
                      <ActionCell
                        row={row}
                        isExcluded={isExcluded}
                        isOverridden={overriddenSet?.has(row.exclusionKey) ?? false}
                        mutatingKey={mutatingKey}
                        onToggleExclusion={onToggleExclusion}
                        onEditPin={onEditPin}
                      />
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      ) : parsed.kind === "ADMIN_UNITS" ? (
        <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-2xs">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className={thCompact}>Mã ĐVHC</th>
                <th className={thClass}>Tên xã / phường</th>
                <th className={thCompact}>Phân loại</th>
                <th className={thCompact}>Tỉnh / Thành</th>
                <th className={`${thCompact} text-right`}>Kiểm chứng</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {parsed.rows.filter(matches).length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                    Không có đơn vị hành chính phù hợp bộ lọc.
                  </td>
                </tr>
              ) : (
                parsed.rows.filter(matches).map(row => (
                  <tr key={row.rowKey} className="hover:bg-muted/20">
                    <td className={`${tdCompact} font-mono font-semibold tabular-nums text-muted-foreground`}>
                      {row.code}
                    </td>
                    <td className="px-2.5 py-2.5 align-top font-semibold text-foreground">
                      {row.name}
                    </td>
                    <td className={tdCompact}>
                      <span
                        className={`inline-flex rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${
                          row.unitType === "Phường"
                            ? "border-sky-600/30 bg-sky-50 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300"
                            : "border-border bg-muted/50 text-foreground"
                        }`}
                      >
                        {row.unitType}
                      </span>
                    </td>
                    <td className={`${tdCompact} text-muted-foreground`}>
                      {row.provinceName} (mã {row.provinceCode})
                    </td>
                    <ActionCell
                      row={row}
                      isExcluded={false}
                      allowHide={false}
                      mutatingKey={mutatingKey}
                      onToggleExclusion={onToggleExclusion}
                    />
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-2xs">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className={thClass}>Nhiên liệu</th>
                <th className={thCompact}>Nhóm</th>
                <th className={thClass}>Nguồn &amp; ngày áp dụng</th>
                <th className={thCompact}>Giá vùng 2 (Hà Giang)</th>
                <th className={thCompact}>Giá vùng 1</th>
                <th className={`${thCompact} text-right`}>Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {parsed.kind === "FUEL" && parsed.rows.filter(matches).length > 0 ? (
                parsed.rows.filter(matches).map(row => {
                  const isExcluded = excludedSet.has(row.exclusionKey);
                  return (
                    <tr key={row.rowKey} className={isExcluded ? "bg-muted/30 opacity-65" : "hover:bg-muted/20"}>
                      <td className="px-2.5 py-2.5 align-top font-semibold text-foreground">
                        <RowTitle title={row.fuelName} isExcluded={isExcluded} />
                      </td>
                      <td className={`${tdCompact} text-foreground`}>
                        {row.categoryLabel}
                      </td>
                      <td className="px-2.5 py-2.5 align-top text-muted-foreground">
                        {row.sourceLabel} · {row.asOf}
                      </td>
                      <td className={`${tdCompact} font-semibold tabular-nums text-emerald-800 dark:text-emerald-300`}>
                        {row.zone2Text}
                      </td>
                      <td className={`${tdCompact} tabular-nums text-muted-foreground`}>
                        {row.zone1Text}
                      </td>
                      <ActionCell
                        row={row}
                        isExcluded={isExcluded}
                        isOverridden={overriddenSet?.has(row.exclusionKey) ?? false}
                        mutatingKey={mutatingKey}
                        onToggleExclusion={onToggleExclusion}
                        onEditPin={onEditPin}
                      />
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                    Không có dữ liệu phù hợp bộ lọc.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
