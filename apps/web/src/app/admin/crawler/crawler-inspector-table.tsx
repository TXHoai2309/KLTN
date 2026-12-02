"use client";

import { useMemo, useState } from "react";
import {
  Bus,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  MapPin,
  Phone,
  Search,
  TrainFront,
} from "lucide-react";
import type { CrawlerKind } from "@/modules/crawler/crawler-contract";

export type ExclusionActionTarget = {
  itemKey: string;
  itemLabel: string;
};

type BaseRow = {
  rowKey: string;
  exclusionKey: string;
  exclusionLabel: string;
  group: string;
  searchHaystack: string;
  sourceUrl: string | null;
  googleMapsSearchUrl: string | null;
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
      googleMapsSearchUrl: googleMapsPlaceSearchUrl(name, cluster),
      searchHaystack: `${name} ${address} ${kindLabel} ${cluster} ${roomSummary} ${priceText} ${checkInOut ?? ""} ${phone ?? ""}`.toLowerCase(),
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
        calendarDaysCount: cal.length,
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
      googleMapsSearchUrl: googleMapsPlaceSearchUrl(name, cluster),
      searchHaystack: `${name} ${address} ${kindLabel} ${cluster} ${openingHours ?? ""} ${specialties.join(" ")} ${priceText} ${phone ?? ""}`.toLowerCase(),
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
      googleMapsSearchUrl: googleMapsPlaceSearchUrl(name, cluster),
      searchHaystack: `${name} ${address} ${kindLabel} ${cluster} ${scheduleText ?? ""} ${openingHours ?? ""} ${ticketPrice} ${highlight ?? ""}`.toLowerCase(),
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
      googleMapsSearchUrl: googleMapsPlaceSearchUrl(name, cluster),
      searchHaystack: `${name} ${address} ${cluster} ${vehicleModels.join(" ")} ${priceText} ${openingHours ?? ""} ${earlyRestFree ? "nghi tam mien phi sang som" : ""} ${busStationDelivery ? "giao ben xe" : ""} ${phone ?? ""}`.toLowerCase(),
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

function RowTitle({
  title,
  subtitle,
  isExcluded,
}: {
  title: string;
  subtitle?: string | null;
  isExcluded: boolean;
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
    </div>
  );
}

function ActionCell({
  row,
  isExcluded,
  hideLabel = "Ẩn mục",
  allowHide = true,
  mutatingKey,
  onToggleExclusion,
}: {
  row: BaseRow;
  isExcluded: boolean;
  hideLabel?: string;
  allowHide?: boolean;
  mutatingKey: string | null;
  onToggleExclusion: (target: ExclusionActionTarget, isExcluded: boolean) => void;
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

export function CrawlerInspectorTable({
  kind,
  payload,
  loading,
  excludedSet,
  mutatingKey,
  searchQuery,
  onSearchQueryChange,
  groupFilter,
  onGroupFilterChange,
  onToggleExclusion,
}: {
  kind: CrawlerKind;
  payload: unknown;
  loading: boolean;
  excludedSet: ReadonlySet<string>;
  mutatingKey: string | null;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  groupFilter: string;
  onGroupFilterChange: (value: string) => void;
  onToggleExclusion: (target: ExclusionActionTarget, isExcluded: boolean) => void;
}) {
  const [transitModeFilter, setTransitModeFilter] = useState<"ALL" | "COACH" | "RAIL">("ALL");

  const parsed = useMemo(() => {
    switch (kind) {
      case "TRANSIT":
        return { kind: "TRANSIT" as const, ...parseTransitRows(payload) };
      case "LODGING":
        return { kind: "LODGING" as const, rows: parseLodgingRows(payload) };
      case "FLIGHTS":
        return { kind: "FLIGHTS" as const, rows: parseFlightRows(payload) };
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

  const q = searchQuery.trim().toLowerCase();
  const matches = (row: BaseRow) => {
    if (groupFilter !== "ALL" && row.group !== groupFilter) return false;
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
                        <RowTitle title={row.name} subtitle={row.address} isExcluded={isExcluded} />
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
      ) : parsed.kind === "FLIGHTS" ? (
        <div className="space-y-2">
          <p className="text-[11px] text-muted-foreground">
            Bảng tách phẳng từng hãng theo chặng (giá tham khảo đã gồm thuế phí cơ bản). Lịch 31 ngày giá sàn chưa gồm thuế phí xem trong nút <strong>JSON gốc</strong>.
          </p>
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
        </div>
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
                        <RowTitle title={row.name} subtitle={row.address} isExcluded={isExcluded} />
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
                        <RowTitle title={row.name} subtitle={row.address} isExcluded={isExcluded} />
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
                        <RowTitle title={row.name} subtitle={row.address} isExcluded={isExcluded} />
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
                        mutatingKey={mutatingKey}
                        onToggleExclusion={onToggleExclusion}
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
