import { z } from "zod";
import type { ServiceEntryDto } from "../service-directory/service-directory-contract";

/**
 * Ticket 19 (ADR-61 §4–7): bus operators on the access-leg card. The admin-reviewed directory comes first; Google Places only
 * fills the gap and is labelled "Từ Google Maps, chưa kiểm chứng". Links are built by the UI from these fields; the model never
 * writes a URL. Web prices and clocks stay plain text with their domain. The app books nothing.
 */
export const operatorSchema = z.object({
  name: z.string().min(1).max(200),
  source: z.enum(["DIRECTORY", "GOOGLE"]),
  verifiedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u).optional(),
  schedule: z.string().max(500).optional(),
  vehicleType: z.string().max(200).optional(),
  priceNote: z.string().max(300).optional(),
  pickupPoint: z.string().max(300).optional(),
  url: z.string().max(2000).optional(),
  phone: z.string().max(40).optional(),
  placeId: z.string().regex(/^[A-Za-z0-9_-]{1,300}$/u).optional(),
  domain: z.string().max(253).optional(),
}).strict();
export type OperatorSuggestion = z.infer<typeof operatorSchema>;
export const pickupTaxiSchema = z.object({
  pickupPoint: z.string().min(1).max(300),
  distanceKm: z.number().min(0).max(200),
  minutes: z.number().int().min(0).max(600),
  fareVnd: z.number().int().min(0).max(5_000_000),
  /** Always an estimate: the taxi starts from the home city center unless a home address is known. */
  basis: z.string().max(160),
}).strict();
export type PickupTaxi = z.infer<typeof pickupTaxiSchema>;

/** Three fixed lines from the reviewed safety document (draft: docs/rag-drafts/canh-bao-lua-dao-va-chon-xe-an-toan.md). */
export const SAFE_BUS_TIPS = [
  "Đặt qua website, tổng đài hoặc quầy bến xe của nhà xe; không chuyển khoản cho số lạ trên mạng xã hội.",
  "Kiểm tra biển số, tên nhà xe và giờ chạy trên vé trước khi lên xe; chụp lại vé.",
  "Đi với trẻ nhỏ, chọn cabin đôi hoặc limousine có dây an toàn; hỏi rõ trẻ có cần vé riêng không.",
] as const;

/** Rough city centers for the taxi estimate (home address is not geocoded in chat). */
const CITY_CENTERS: Record<string, { latitude: number; longitude: number }> = {
  "ha noi": { latitude: 21.0285, longitude: 105.8542 },
  "tp ha giang": { latitude: 22.8233, longitude: 104.9836 },
};
const fold = (s: string) => s.normalize("NFKD").toLowerCase().replace(/[\p{M}]/gu, "").replace(/đ/gu, "d").replace(/\s+/gu, " ").trim();
export const cityCenter = (city: string | undefined) => (city ? CITY_CENTERS[fold(city).replace(/^thanh pho /u, "")] ?? null : null);

const domainOf = (url: string | null | undefined) => { try { return url ? new URL(url).hostname.replace(/^www\./u, "") : undefined; } catch { return undefined; } };
const km = (a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) => {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.latitude - a.latitude) / 2) ** 2 + Math.cos(r(a.latitude)) * Math.cos(r(b.latitude)) * Math.sin(r(b.longitude - a.longitude) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
};

export type ServicePlace = { placeId: string; name: string; latitude: number; longitude: number; websiteUri?: string; phone?: string };
export type OperatorDeps = {
  directory?: (filter: { kinds: ("BUS_OPERATOR" | "LIMOUSINE")[]; area: string }) => Promise<ServiceEntryDto[]>;
  /** Google Places with website, phone and Maps link (server key, wider field mask; ADR-61 §4). */
  places?: (query: string, near: { latitude: number; longitude: number; radiusKm: number }) => Promise<ServicePlace[]>;
};

export async function suggestOperators(input: { deps: OperatorDeps; fromCity: string; hasYoungChild: boolean }): Promise<{ operators: OperatorSuggestion[]; pickupTaxi: PickupTaxi | null }> {
  const entries = (await input.deps.directory?.({ kinds: ["BUS_OPERATOR", "LIMOUSINE"], area: input.fromCity }).catch(() => [])) ?? [];
  const childFirst = (e: ServiceEntryDto) => (input.hasYoungChild && (e.kind === "LIMOUSINE" || /cabin|limousine/iu.test(e.vehicleType ?? "")) ? 0 : 1);
  const ranked = [...entries].sort((a, b) => childFirst(a) - childFirst(b) || b.verifiedOn.localeCompare(a.verifiedOn)).slice(0, 3);
  let operators: OperatorSuggestion[] = ranked.map(e => ({
    name: e.name, source: "DIRECTORY", verifiedOn: e.verifiedOn,
    ...(e.schedule ? { schedule: e.schedule } : {}), ...(e.vehicleType ? { vehicleType: e.vehicleType } : {}), ...(e.priceNote ? { priceNote: e.priceNote } : {}),
    ...(e.pickupPoint ? { pickupPoint: e.pickupPoint } : {}), ...(e.url ? { url: e.url, domain: domainOf(e.url) } : {}), ...(e.phone ? { phone: e.phone } : {}),
  }));
  const center = cityCenter(input.fromCity);
  if (operators.length < 2 && input.deps.places && center) {
    const found = await input.deps.places(input.hasYoungChild ? "nhà xe limousine cabin đi Hà Giang" : "nhà xe giường nằm đi Hà Giang", { ...center, radiusKm: 15 }).catch(() => []);
    operators = [...operators, ...found.slice(0, 3 - operators.length).map(p => ({
      name: p.name, source: "GOOGLE" as const, placeId: p.placeId,
      ...(p.websiteUri ? { url: p.websiteUri, domain: domainOf(p.websiteUri) } : {}), ...(p.phone ? { phone: p.phone } : {}),
    }))];
  }
  // Taxi from the home city center to the nearest directory pickup that has coordinates.
  const pickups = ranked.filter(e => e.pickupLatitude !== null && e.pickupLongitude !== null && e.pickupPoint);
  const nearest = center ? pickups.map(e => ({ e, d: km(center, { latitude: e.pickupLatitude!, longitude: e.pickupLongitude! }) })).sort((a, b) => a.d - b.d)[0] : undefined;
  const pickupTaxi = nearest ? (() => {
    const road = Math.round(nearest.d * 1.3 * 10) / 10;
    return { pickupPoint: nearest.e.pickupPoint!, distanceKm: road, minutes: Math.round((road / 25) * 60), fareVnd: Math.round((road * 15_000 + 20_000) / 1000) * 1000, basis: `Ước tính từ trung tâm ${input.fromCity}, khoảng ${road} km, 15.000đ/km` };
  })() : null;
  return { operators: operators.slice(0, 3), pickupTaxi };
}
