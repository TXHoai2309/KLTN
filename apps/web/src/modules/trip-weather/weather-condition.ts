export type WeatherConditionKind = "clear" | "partly" | "cloudy" | "fog" | "drizzle" | "rain" | "snow" | "storm";

/** WMO weather interpretation codes (Open-Meteo `weather_code`) → a short Vietnamese label. */
export function weatherCondition(code: number | null | undefined): { kind: WeatherConditionKind; label: string } | null {
  if (code === null || code === undefined || !Number.isFinite(code)) return null;
  if (code === 0) return { kind: "clear", label: "Trời quang" };
  if (code <= 2) return { kind: "partly", label: "Ít mây" };
  if (code === 3) return { kind: "cloudy", label: "Nhiều mây" };
  if (code === 45 || code === 48) return { kind: "fog", label: "Sương mù" };
  if (code >= 51 && code <= 57) return { kind: "drizzle", label: "Mưa phùn" };
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return { kind: "rain", label: code >= 80 ? "Mưa rào" : "Mưa" };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { kind: "snow", label: "Tuyết, mưa tuyết" };
  if (code >= 95) return { kind: "storm", label: "Dông" };
  return null;
}

/** The day's headline condition: the most severe code among daytime hours (06:00–18:00). */
export function dayCondition(hours: readonly { time: string; weatherCode: number | null }[]) {
  const day = hours.filter(h => { const hh = Number(h.time.slice(11, 13)); return hh >= 6 && hh <= 18; });
  const codes = (day.length ? day : hours).map(h => h.weatherCode).filter((c): c is number => c !== null);
  return codes.length ? weatherCondition(Math.max(...codes)) : null;
}
