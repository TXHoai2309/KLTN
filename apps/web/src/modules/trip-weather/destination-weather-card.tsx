"use client";

import { useEffect, useState } from "react";
import { CalendarDays, Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudMoon, CloudRain, CloudSun, Moon, Snowflake, Sun } from "lucide-react";
import { formatMinute, formatShortViDate, todayInVietnam, type SunTimes } from "./sun-times";
import type { DestinationForecast, DestinationWeather } from "./destination-weather-service";
import { dayCondition, weatherCondition, type WeatherConditionKind } from "./weather-condition";
import type { DaySummary, ForecastHour } from "./forecast";

type LoadState = { status: "loading" } | { status: "error" } | { status: "ready"; weather: DestinationWeather };

export function SunTimesView({ sunTimes }: { sunTimes: SunTimes }) {
  const rows: Array<[string, string]> = [
    ["Bình minh", formatMinute(sunTimes.sunriseMinute)],
    ["Giờ vàng sáng", `${formatMinute(sunTimes.sunriseMinute)}–${formatMinute(sunTimes.morningGoldenEndMinute)}`],
    ["Giờ vàng chiều", `${formatMinute(sunTimes.eveningGoldenStartMinute)}–${formatMinute(sunTimes.sunsetMinute)}`],
    ["Hoàng hôn", formatMinute(sunTimes.sunsetMinute)],
  ];
  return (
    <dl className="public-detail-coordinates">
      {rows.map(([label, value]) => <div className="public-detail-coord-box" key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
  );
}

// Rounding -0.3 gives "-0"; show it as "0".
const num = (value: number | null, unit: string, digits = 0) => value === null ? "—" : `${value.toFixed(digits).replace(/^-(0(?:\.0+)?)$/, "$1")}${unit}`;
const km = (meters: number | null) => meters === null ? "—" : meters >= 10_000 ? "≥10 km" : `${(meters / 1000).toFixed(1)} km`;

export function ForecastView({ forecast, today }: { forecast: DestinationForecast; today: string }) {
  if (forecast.status === "UNAVAILABLE") return <p role="alert">Không lấy được dự báo thời tiết lúc này. Đây không phải là trời đẹp; vui lòng thử lại sau.</p>;
  const hourly = forecast.status === "NOT_YET_AVAILABLE" ? null : (
    <div className="public-detail-table-scroll" tabIndex={0} role="region" aria-label="Bảng dự báo theo giờ">
      <table className="weather-hourly">
        <caption>Dự báo theo giờ</caption>
        <thead><tr>{["Giờ", "Nhiệt độ", "Khả năng mưa", "Lượng mưa", "Tầm nhìn", "Gió giật"].map(h => <th scope="col" key={h}>{h}</th>)}</tr></thead>
        <tbody>{forecast.hours.map(h => <tr key={h.time}><th scope="row">{h.time.slice(11, 16)}</th><td>{num(h.temperatureC, "°C")}</td><td>{num(h.precipitationProbability, "%")}</td><td>{num(h.precipitationMm, " mm", 1)}</td><td>{km(h.visibilityM)}</td><td>{num(h.windGustKmh, " km/h")}</td></tr>)}</tbody>
      </table>
    </div>
  );
  return (
    <>
      {forecast.status === "NOT_YET_AVAILABLE"
        ? <p>{forecast.availableFrom > today ? `Chưa có dự báo cho ngày này, sẽ có từ ngày ${formatShortViDate(forecast.availableFrom)}.` : "Không có dự báo cho ngày này."}</p>
        : hourly}
      {forecast.days.length > 0 && (
        <details>
          <summary>Các ngày tới</summary>
          <ul>{forecast.days.map(d => <li key={d.date}>{d.date}: {num(d.minTemperatureC, "°")}–{num(d.maxTemperatureC, "°C")}, mưa tối đa {num(d.maxPrecipitationProbability, "%")} ({num(d.totalPrecipitationMm, " mm", 1)}), tầm nhìn thấp nhất {km(d.minVisibilityM)}, gió giật {num(d.maxWindGustKmh, " km/h")}</li>)}</ul>
        </details>
      )}
      {forecast.status === "AVAILABLE" && <p className="public-detail-location-sub">Nguồn: <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a> · cập nhật {new Date(forecast.fetchedAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}</p>}
    </>
  );
}

const CONDITION_ICON: Record<WeatherConditionKind, typeof Sun> = { clear: Sun, partly: CloudSun, cloudy: Cloud, fog: CloudFog, drizzle: CloudDrizzle, rain: CloudRain, snow: Snowflake, storm: CloudLightning };

function ConditionIcon({ code, kind, size, night = false }: { code?: number | null; kind?: WeatherConditionKind; size: number; night?: boolean }) {
  const resolved = kind ?? weatherCondition(code)?.kind ?? "partly";
  const Icon = night && resolved === "clear" ? Moon : night && resolved === "partly" ? CloudMoon : CONDITION_ICON[resolved];
  return <Icon size={size} aria-hidden="true" />;
}

/** Today at a glance: condition, temperature range, rain/wind, the sun's day and a 3-hourly strip. */
function WeatherOverview({ weather, date }: { weather: DestinationWeather; date: string }) {
  const { sunTimes, forecast } = weather;
  const hours = forecast.status === "AVAILABLE" ? forecast.hours.filter(h => h.time.startsWith(date)) : [];
  const day = forecast.status === "UNAVAILABLE" ? undefined : forecast.days.find(d => d.date === date);
  const condition = dayCondition(hours);
  const strip = hours.filter(h => Number(h.time.slice(11, 13)) % 3 === 0);
  const { sunriseMinute: rise, sunsetMinute: set } = sunTimes;
  const isNight = (minute: number) => rise !== null && set !== null && (minute < rise || minute > set);
  const sun: Array<[string, string]> = [
    ["Bình minh", formatMinute(sunTimes.sunriseMinute)],
    ["Giờ vàng sáng", `${formatMinute(sunTimes.sunriseMinute)}–${formatMinute(sunTimes.morningGoldenEndMinute)}`],
    ["Giờ vàng chiều", `${formatMinute(sunTimes.eveningGoldenStartMinute)}–${formatMinute(sunTimes.sunsetMinute)}`],
    ["Hoàng hôn", formatMinute(sunTimes.sunsetMinute)],
  ];
  return (
    <>
      <div className="dw-today">
        {day && day.minTemperatureC !== null && day.maxTemperatureC !== null ? (
          <div className="dw-now">
            <span className="dw-now-icon"><ConditionIcon kind={condition?.kind} size={40} /></span>
            <div>
              <p className="dw-temp">{day.minTemperatureC.toFixed(0)}°<span>–</span>{day.maxTemperatureC.toFixed(0)}°C</p>
              {condition && <p className="dw-condition">{condition.label}</p>}
            </div>
            <dl className="dw-stats">
              <div><dt>Khả năng mưa</dt><dd>{num(day.maxPrecipitationProbability, "%")}</dd></div>
              <div><dt>Lượng mưa</dt><dd>{num(day.totalPrecipitationMm, " mm", 1)}</dd></div>
              <div><dt>Gió giật</dt><dd>{num(day.maxWindGustKmh, " km/h")}</dd></div>
              <div><dt>Tầm nhìn</dt><dd>{km(day.minVisibilityM)}</dd></div>
            </dl>
          </div>
        ) : null}
        <ol className="dw-sun" aria-label="Giờ mặt trời">
          {sun.map(([label, value]) => <li key={label}><span>{label}</span><strong>{value}</strong></li>)}
        </ol>
      </div>
      {strip.length > 0 && (
        <ol className="dw-hours" aria-label="Dự báo 3 giờ một lần">
          {strip.map(h => (
            <li key={h.time}>
              <span className="dw-hour">{h.time.slice(11, 16)}</span>
              <ConditionIcon code={h.weatherCode} size={20} night={isNight(Number(h.time.slice(11, 13)) * 60)} />
              <strong>{num(h.temperatureC, "°")}</strong>
              <span className={`dw-rain${(h.precipitationProbability ?? 0) >= 40 ? " is-wet" : ""}`}>{num(h.precipitationProbability, "%")}</span>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

const WEEKDAY = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const dayLabel = (date: string, today: string) => date === today ? "Hôm nay" : `${WEEKDAY[new Date(`${date}T00:00:00Z`).getUTCDay()]}, ${date.slice(8, 10)}/${date.slice(5, 7)}`;

/** Visibility below 1 km is the fog threshold used for travel warnings (ADR-36). */
const LOW_VISIBILITY_M = 1000;

function HourlyTable({ hours }: { hours: readonly ForecastHour[] }) {
  return (
    <div className="dw-table-scroll" tabIndex={0} role="region" aria-label="Bảng dự báo theo giờ">
      <table className="dw-table">
        <thead><tr>{["Giờ", "Nhiệt độ", "Khả năng mưa", "Lượng mưa", "Tầm nhìn", "Gió giật"].map(h => <th scope="col" key={h}>{h}</th>)}</tr></thead>
        <tbody>
          {hours.map(h => (
            <tr key={h.time}>
              <th scope="row">{h.time.slice(11, 16)}</th>
              <td className="dw-cell-strong">{num(h.temperatureC, "°C")}</td>
              <td className={(h.precipitationProbability ?? 0) >= 40 ? "dw-cell-wet" : undefined}>{num(h.precipitationProbability, "%")}</td>
              <td>{num(h.precipitationMm, " mm", 1)}</td>
              <td className={h.visibilityM !== null && h.visibilityM < LOW_VISIBILITY_M ? "dw-cell-warn" : undefined}>{km(h.visibilityM)}</td>
              <td>{num(h.windGustKmh, " km/h")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One row per day: a temperature-range bar on a shared scale, rain and fog risk at a glance. */
function DaysList({ days, today }: { days: readonly DaySummary[]; today: string }) {
  const lows = days.map(d => d.minTemperatureC).filter((v): v is number => v !== null);
  const highs = days.map(d => d.maxTemperatureC).filter((v): v is number => v !== null);
  const floor = Math.min(...lows), ceil = Math.max(...highs), span = Math.max(1, ceil - floor);
  return (
    <ul className="dw-days">
      {days.map(d => {
        const hasRange = d.minTemperatureC !== null && d.maxTemperatureC !== null;
        const fog = d.minVisibilityM !== null && d.minVisibilityM < LOW_VISIBILITY_M;
        const wet = (d.maxPrecipitationProbability ?? 0) >= 40;
        return (
          <li key={d.date}>
            <span className="dw-day">{dayLabel(d.date, today)}</span>
            <span className={`dw-day-rain${wet ? " is-wet" : ""}`}><CloudRain size={15} aria-hidden="true" />{num(d.maxPrecipitationProbability, "%")}</span>
            <span className="dw-day-low">{num(d.minTemperatureC, "°")}</span>
            <span className="dw-range" aria-hidden="true">
              {hasRange && <span style={{ left: `${((d.minTemperatureC! - floor) / span) * 100}%`, right: `${100 - ((d.maxTemperatureC! - floor) / span) * 100}%` }} />}
            </span>
            <span className="dw-day-high">{num(d.maxTemperatureC, "°")}</span>
            <span className={`dw-day-note${fog ? " is-warn" : ""}`}>{fog ? `Sương mù, tầm nhìn ${km(d.minVisibilityM)}` : `Gió giật ${num(d.maxWindGustKmh, " km/h")}`}</span>
          </li>
        );
      })}
    </ul>
  );
}

function ForecastDetails({ forecast, date }: { forecast: DestinationForecast; date: string }) {
  const today = todayInVietnam();
  if (forecast.status === "UNAVAILABLE") return <p className="dw-status" role="alert">Không lấy được dự báo thời tiết lúc này. Đây không phải là trời đẹp; vui lòng thử lại sau.</p>;
  const hours = forecast.status === "AVAILABLE" ? forecast.hours.filter(h => h.time.startsWith(date)) : [];
  return (
    <div className="dw-more">
      {forecast.status === "NOT_YET_AVAILABLE" && <p className="dw-status">{forecast.availableFrom > today ? `Chưa có dự báo cho ngày này, sẽ có từ ngày ${formatShortViDate(forecast.availableFrom)}.` : "Không có dự báo cho ngày này."}</p>}
      {hours.length > 0 && <details><summary>Chi tiết từng giờ</summary><HourlyTable hours={hours} /></details>}
      {forecast.days.length > 0 && <details><summary>Dự báo {forecast.days.length} ngày tới</summary><DaysList days={forecast.days} today={today} /></details>}
      {forecast.status === "AVAILABLE" && <p className="dw-source">Nguồn <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a> · cập nhật {new Date(forecast.fetchedAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })}</p>}
    </div>
  );
}

export function DestinationWeatherCard({ destinationId }: { destinationId: string }) {
  const [date, setDate] = useState(() => todayInVietnam());
  const [state, setState] = useState<LoadState>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: "loading" });
    fetch(`/api/destinations/${encodeURIComponent(destinationId)}/weather?date=${encodeURIComponent(date)}`, { signal: controller.signal })
      .then(async response => {
        const body = await response.json() as { success?: boolean; data?: DestinationWeather };
        if (!response.ok || !body.success || !body.data) throw new Error("weather");
        setState({ status: "ready", weather: body.data });
      })
      .catch(() => { if (!controller.signal.aborted) setState({ status: "error" }); });
    return () => controller.abort();
  }, [destinationId, date]);

  return (
    <section className="dw" aria-labelledby="sun-times-title">
      <div className="dw-head">
        <div>
          <h2 id="sun-times-title">Thời tiết</h2>
          <p className="dw-sub">{formatShortViDate(date)} · giờ Việt Nam (UTC+7)</p>
        </div>
        <label className="dw-date">
          <CalendarDays size={16} aria-hidden="true" />
          <span className="sr-only">Chọn ngày xem thời tiết</span>
          <input type="date" value={date} onChange={event => { if (event.target.value) setDate(event.target.value); }} />
        </label>
      </div>
      {state.status === "loading" && <p className="dw-status" aria-live="polite">Đang tải dự báo…</p>}
      {state.status === "error" && <p className="dw-status" role="alert">Không lấy được giờ mặt trời và dự báo. Vui lòng thử lại.</p>}
      {state.status === "ready" && (
        <>
          <WeatherOverview weather={state.weather} date={date} />
          <ForecastDetails forecast={state.weather.forecast} date={date} />
        </>
      )}
    </section>
  );
}
