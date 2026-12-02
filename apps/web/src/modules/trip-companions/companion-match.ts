/**
 * Match score for companion search (0–100%), computed at query time. Deterministic, no AI, no stored data.
 * score = 100 × Σ(weight × criterion) over the criteria the searcher filled in, weights renormalised to sum 1.
 * The host's starting point is deliberately never used.
 */
export const COMPANION_MATCH = {
  weights: { date: 0.35, transport: 0.2, destinations: 0.35, places: 0.1 },
  /** Outside the wanted range the date criterion falls linearly to 0 at this many days off. */
  dateToleranceDays: 3,
} as const;

export type CompanionTransport = "CAR" | "MOTORCYCLE";
export type CompanionWanted = {
  departureFrom?: string;
  departureTo?: string;
  transport?: CompanionTransport;
  /** Public destinations only; the caller drops ids that are not visible. */
  destinations?: readonly { id: string; name: string }[];
  travelers?: number;
};
export type CompanionMatchTrip = {
  startDate: string;
  transport: CompanionTransport;
  /** Public route stops only. */
  destinationIds: readonly string[];
  availablePlaces: number;
};
export type CompanionMatch = { score: number; reasons: string[] };

const DAY_MS = 86_400_000;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
const shortDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const TRANSPORT_LABEL: Record<CompanionTransport, string> = { CAR: "ô tô", MOTORCYCLE: "xe máy" };

export const isFullTrip = (trip: Pick<CompanionMatchTrip, "availablePlaces">) => trip.availablePlaces <= 0;

/** True when the searcher gave at least one scoring criterion; otherwise the list stays in departure order without scores. */
export function hasMatchCriteria(wanted: Omit<CompanionWanted, "destinations"> & { destinations?: readonly unknown[] }): boolean {
  return Boolean(wanted.departureFrom || wanted.departureTo || wanted.transport || wanted.destinations?.length || wanted.travelers);
}

/** Score and short Vietnamese reasons for one trip; null when no criterion was given. */
export function scoreCompanion(wanted: CompanionWanted, trip: CompanionMatchTrip): CompanionMatch | null {
  const parts: { weight: number; value: number }[] = [];
  const reasons: string[] = [];
  const { weights, dateToleranceDays } = COMPANION_MATCH;

  if (wanted.departureFrom || wanted.departureTo) {
    const before = wanted.departureFrom ? daysBetween(trip.startDate, wanted.departureFrom) : 0; // > 0: trip leaves earlier
    const after = wanted.departureTo ? daysBetween(wanted.departureTo, trip.startDate) : 0; // > 0: trip leaves later
    const off = Math.max(0, before, after);
    parts.push({ weight: weights.date, value: Math.max(0, 1 - off / dateToleranceDays) });
    reasons.push(off === 0 ? `Khởi hành ${shortDate(trip.startDate)}, đúng khoảng bạn chọn` : `Khởi hành ${shortDate(trip.startDate)}, lệch ${off} ngày`);
  }
  if (wanted.transport) {
    const same = wanted.transport === trip.transport;
    parts.push({ weight: weights.transport, value: same ? 1 : 0 });
    reasons.push(same ? `Cùng đi ${TRANSPORT_LABEL[trip.transport]}` : `Đi ${TRANSPORT_LABEL[trip.transport]}, khác phương tiện bạn chọn`);
  }
  if (wanted.destinations?.length) {
    const route = new Set(trip.destinationIds);
    const shared = wanted.destinations.filter(destination => route.has(destination.id));
    parts.push({ weight: weights.destinations, value: shared.length / wanted.destinations.length });
    reasons.push(shared.length
      ? `Có ${shared.length}/${wanted.destinations.length} điểm bạn muốn: ${shared.map(destination => destination.name).join(", ")}`
      : "Không đi qua điểm bạn muốn");
  }
  if (wanted.travelers) {
    const enough = trip.availablePlaces >= wanted.travelers;
    parts.push({ weight: weights.places, value: enough ? 1 : 0 });
    if (!isFullTrip(trip)) reasons.push(enough ? `Còn ${trip.availablePlaces} chỗ, đủ cho ${wanted.travelers} người` : `Còn ${trip.availablePlaces} chỗ, chưa đủ cho ${wanted.travelers} người`);
  }
  if (isFullTrip(trip)) reasons.push("Đã đủ người");
  if (!parts.length) return null;

  const total = parts.reduce((sum, part) => sum + part.weight, 0);
  const score = Math.round((100 * parts.reduce((sum, part) => sum + part.weight * part.value, 0)) / total);
  return { score, reasons };
}

/** Full trips last, then higher score, then the nearer departure, then id for a stable order. */
export function compareCompanionMatches(
  a: { match: CompanionMatch; trip: CompanionMatchTrip; id: string },
  b: { match: CompanionMatch; trip: CompanionMatchTrip; id: string },
): number {
  return Number(isFullTrip(a.trip)) - Number(isFullTrip(b.trip))
    || b.match.score - a.match.score
    || a.trip.startDate.localeCompare(b.trip.startDate)
    || a.id.localeCompare(b.id);
}
