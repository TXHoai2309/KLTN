const EARTH_RADIUS_KM = 6371;

/** Straight-line great-circle distance in kilometres (Haversine formula). */
export function haversineKm(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLon * sinDLon;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function roundDistanceKm(km: number): number {
  return Math.round(km * 10) / 10;
}

export function buildGoogleMapsDirectionsUrl(latitude: number, longitude: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${latitude.toFixed(6)},${longitude.toFixed(6)}`;
}

function parseCoordNumber(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw === "string") {
    const normalized = raw.trim().replace(",", ".");
    if (!normalized) return null;
    const n = Number(normalized);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/**
 * Safely parse browser GeolocationCoordinates (handles both native numbers and string values
 * injected by third-party geolocation spoofing extensions).
 */
export function parseBrowserGeolocationCoords(
  coords: { latitude?: unknown; longitude?: unknown; accuracy?: unknown } | null | undefined,
): { latitude: number; longitude: number; accuracyMeters: number | null } | null {
  if (!coords) return null;
  const lat = parseCoordNumber(coords.latitude);
  const lng = parseCoordNumber(coords.longitude);
  if (lat === null || lng === null || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return null;
  }
  const acc = parseCoordNumber(coords.accuracy);
  const accuracyMeters = acc !== null && acc >= 0 && acc <= 50_000 ? acc : null;
  return {
    latitude: Number(lat.toFixed(6)),
    longitude: Number(lng.toFixed(6)),
    accuracyMeters,
  };
}
