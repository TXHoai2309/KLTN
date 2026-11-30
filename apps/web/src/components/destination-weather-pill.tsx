"use client";

import { useEffect, useState } from "react";
import { CloudSun } from "lucide-react";
import { formatMinute, todayInVietnam } from "@/modules/trip-weather/sun-times";
import type { DestinationWeather } from "@/modules/trip-weather/destination-weather-service";

export type WeatherBrief =
  | { status: "idle" }
  | { status: "loaded"; minC: number | null; maxC: number | null; rainPct: number | null; sunrise: string; sunset: string }
  | { status: "unavailable" };

export function useTodayWeather(destinationId: string, enabled: boolean): WeatherBrief {
  const [weather, setWeather] = useState<WeatherBrief>({ status: "idle" });
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const today = todayInVietnam();
    fetch(`/api/destinations/${encodeURIComponent(destinationId)}/weather?date=${encodeURIComponent(today)}`, { signal: controller.signal })
      .then(async response => {
        const body = (await response.json()) as { success?: boolean; data?: DestinationWeather };
        if (!response.ok || !body.success || !body.data) throw new Error("weather");
        const { sunTimes, forecast } = body.data;
        const day = forecast.status === "UNAVAILABLE" ? null : forecast.days.find(d => d.date === today) ?? forecast.days[0] ?? null;
        setWeather({
          status: "loaded",
          minC: day?.minTemperatureC ?? null,
          maxC: day?.maxTemperatureC ?? null,
          rainPct: day?.maxPrecipitationProbability ?? null,
          sunrise: formatMinute(sunTimes.sunriseMinute),
          sunset: formatMinute(sunTimes.sunsetMinute),
        });
      })
      .catch(() => { if (!controller.signal.aborted) setWeather({ status: "unavailable" }); });
    return () => controller.abort();
  }, [destinationId, enabled]);
  return weather;
}

/** Today's weather as a pill over the cover photo; links to the detailed forecast. */
export function DestinationWeatherPill({ destinationId, enabled }: { destinationId: string; enabled: boolean }) {
  const weather = useTodayWeather(destinationId, enabled);
  if (weather.status !== "loaded" || weather.minC === null || weather.maxC === null) return null;
  const temp = `${weather.minC.toFixed(0)}–${weather.maxC.toFixed(0)}°C`;
  const rain = weather.rainPct !== null ? `Mưa ${weather.rainPct.toFixed(0)}%` : null;
  return (
    <a href="#thoi-tiet-chi-tiet" className="destination-weather-pill" aria-label={`Thời tiết hôm nay ${temp}${rain ? `, ${rain.toLowerCase()}` : ""}. Xem dự báo chi tiết`}>
      <CloudSun size={15} aria-hidden="true" />
      <span className="weather-pill-label">Hôm nay</span>
      <strong>{temp}</strong>
      {rain && <><span className="weather-pill-sep" aria-hidden="true" /><span>{rain}</span></>}
    </a>
  );
}
