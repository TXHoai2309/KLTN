import type {
  CrawledRailCorridor,
  CrawledRailTrain,
  TargetProvinceId,
} from "../../transit-catalog/transit-catalog-contract";
import { extractHtmlTables, extractHtmlTitle } from "../html-parser";
import {
  extractDepartureClocks,
  extractDurationMinutes,
  extractKmDistance,
  extractTrainCodes,
  extractVndPrices,
  foldVietnamese,
} from "../vi-transit-parser";

/**
 * Deterministic HTML table adapter for public Vietnam Railways timetable & fare pages
 * (e.g. `vetau247.vn/tau-ha-noi-vinh`, `tau-ha-noi-da-nang`, `tau-sai-gon-ha-noi`).
 * Parses train codes (`SE1..SE19`, `NA1`), departure/arrival clocks, durations, km distance,
 * and seat/sleeper fare ranges directly from HTML `<table>` elements.
 */

export function parseRailTimetableHtml(input: {
  provinceId: TargetProvinceId;
  stationName: string;
  fallbackRailDistanceKm: number;
  html: string;
  url: string;
  fetchedAt: string;
  contentHash: string;
}): CrawledRailCorridor {
  const tables = extractHtmlTables(input.html);
  const title = extractHtmlTitle(input.html) ?? input.url;

  let railDistanceKm = input.fallbackRailDistanceKm;
  const trainCodes = new Set<string>();
  const trains: CrawledRailTrain[] = [];
  const seenTrain = new Set<string>();
  const durationSamples: number[] = [];
  const seatPrices: number[] = [];
  const sleeperPrices: number[] = [];
  const allPrices: number[] = [];

  for (const table of tables) {
    const foldedHeaders = table.headers.map(foldVietnamese);
    const joinedHeaders = foldedHeaders.join(" ");

    // 1. Summary key-value tables (distance, train list, overview price)
    if (table.headers.length === 2 && (joinedHeaders.includes("thong tin") || joinedHeaders.includes("chi tiet"))) {
      for (const row of table.rows) {
        const key = foldVietnamese(row[0] ?? "");
        const val = row[1] ?? "";
        if (key.includes("khoang cach")) {
          const km = extractKmDistance(val);
          if (km != null && km >= 50) railDistanceKm = km;
        }
        if (key.includes("mac tau") || key.includes("tau nhanh")) {
          extractTrainCodes(val).forEach(code => trainCodes.add(code));
        }
        if (key.includes("thoi gian di") || key.includes("tau nhanh")) {
          const dur = extractDurationMinutes(val);
          if (dur) durationSamples.push(dur.minMinutes, dur.maxMinutes);
        }
      }
      continue;
    }

    // 2. Fare-tier table ("Hạng vé | Giá vé tham khảo (VNĐ) | Đặc điểm dịch vụ")
    if (joinedHeaders.includes("hang ve") || (joinedHeaders.includes("loai cho") && joinedHeaders.includes("gia"))) {
      for (const row of table.rows) {
        const tierLabel = foldVietnamese(row[0] ?? "");
        const priceCell = row[1] ?? "";
        const parsed = extractVndPrices(priceCell, {
          allowBareThousands: true,
          minVnd: 80_000,
          maxVnd: 3_500_000,
        });
        if (!parsed) continue;
        allPrices.push(...parsed.samplesVnd);
        if (tierLabel.includes("ghe")) {
          seatPrices.push(...parsed.samplesVnd);
        } else if (tierLabel.includes("nam") || tierLabel.includes("giuong") || tierLabel.includes("khoang")) {
          sleeperPrices.push(...parsed.samplesVnd);
        }
      }
      continue;
    }

    // 3. Train timetable table ("Mác tàu | Giờ xuất phát | Giờ đến dự kiến | Tổng thời gian")
    if (
      (joinedHeaders.includes("mac tau") || joinedHeaders.includes("ten tau"))
      && (joinedHeaders.includes("gio") || joinedHeaders.includes("thoi gian"))
    ) {
      for (const row of table.rows) {
        const code = extractTrainCodes(row[0] ?? "")[0];
        if (!code || seenTrain.has(code)) continue;
        const departTime = extractDepartureClocks(row[1] ?? "")[0];
        if (!departTime) continue;
        const arriveRaw = row[2]?.trim() || null;
        const dur = extractDurationMinutes(row[3] ?? "");
        const durationMinutes = dur ? dur.minMinutes : null;
        if (durationMinutes != null) durationSamples.push(durationMinutes);

        seenTrain.add(code);
        trainCodes.add(code);
        trains.push({
          code,
          departTime,
          arriveTime: arriveRaw ? arriveRaw.slice(0, 24) : null,
          durationMinutes,
        });
      }
    }
  }

  if (allPrices.length === 0 || trainCodes.size === 0 || durationSamples.length === 0) {
    throw new Error(`RAIL_TIMETABLE_INCOMPLETE:${input.url}`);
  }

  const sortedAll = [...new Set(allPrices)].sort((a, b) => a - b);
  const sortedSeat = [...new Set(seatPrices)].sort((a, b) => a - b);
  const sortedSleeper = [...new Set(sleeperPrices)].sort((a, b) => a - b);
  const sortedDur = [...new Set(durationSamples)].sort((a, b) => a - b);
  const orderedCodes = [...trainCodes];

  const evidenceQuote = `${input.stationName} ⇄ Ga Hà Nội (~${railDistanceKm} km): tàu ${orderedCodes.slice(0, 6).join(", ")}, ${Math.round(sortedDur[0]! / 60)}–${Math.round(sortedDur.at(-1)! / 60)} giờ, giá tham khảo ${sortedAll[0]!.toLocaleString("vi-VN")}–${sortedAll.at(-1)!.toLocaleString("vi-VN")}đ.`;

  return {
    provinceId: input.provinceId,
    stationName: input.stationName,
    toStation: "Ga Hà Nội",
    railDistanceKm,
    minDurationMinutes: sortedDur[0]!,
    maxDurationMinutes: sortedDur[sortedDur.length - 1]!,
    seatMinVnd: sortedSeat.length ? sortedSeat[0]! : null,
    seatMaxVnd: sortedSeat.length ? sortedSeat[sortedSeat.length - 1]! : null,
    sleeperMinVnd: sortedSleeper.length ? sortedSleeper[0]! : null,
    sleeperMaxVnd: sortedSleeper.length ? sortedSleeper[sortedSleeper.length - 1]! : null,
    minVnd: sortedAll[0]!,
    maxVnd: sortedAll[sortedAll.length - 1]!,
    trainCodes: orderedCodes,
    trains,
    sources: [
      {
        url: input.url,
        title: title.slice(0, 200),
        fetchedAt: input.fetchedAt,
        contentHash: input.contentHash,
        evidenceQuote: evidenceQuote.slice(0, 320),
      },
    ],
    crawledAt: input.fetchedAt,
  };
}
