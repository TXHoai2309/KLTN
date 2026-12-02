import type {
  CrawledCoachOperator,
  CrawledSourceEvidence,
  TargetProvinceId,
} from "../../transit-catalog/transit-catalog-contract";
import { extractContentLines, extractHtmlTables, extractHtmlTitle, extractTelLinks, stripHtmlToText } from "../html-parser";
import {
  extractDepartureClocks,
  extractDurationMinutes,
  extractKmDistance,
  extractVehicleTypes,
  extractVietnameseHotlines,
  extractVndPrices,
  foldVietnamese,
} from "../vi-transit-parser";

/**
 * Deterministic HTML adapter for public Vietnamese coach-operator and Hà Giang route pages.
 * Extracts structured operator rows, card-style operator listings, road distance (km),
 * per-person single-ticket VND ranges (filtering double-cabin room prices and phone numbers),
 * outbound/return departure clocks, vehicle types, hotlines, and pickup hubs.
 */

export type CoachPageExtract = {
  provinceId: TargetProvinceId;
  source: CrawledSourceEvidence;
  distanceKm: number | null;
  minVnd: number | null;
  maxVnd: number | null;
  typicalDurationMinutes: number | null;
  outboundClocks: string[];
  returnClocks: string[];
  vehicleTypes: string[];
  operators: CrawledCoachOperator[];
};

function cleanOperatorName(raw: string, fallbackOperator?: string): string | null {
  const cleaned = raw.replace(/\s+/gu, " ").trim();
  const folded = foldVietnamese(cleaned);
  if (!cleaned || cleaned.length < 3) return fallbackOperator ?? null;
  if (
    folded.includes("phuong an noi chuyen")
    || folded.includes("cac hang lien tuyen")
    || folded.includes("tieu chi")
    || folded.includes("phan loai")
    || folded.includes("muc gia")
  ) {
    return null;
  }
  return cleaned.slice(0, 80);
}

function isLikelyOperatorTable(headers: readonly string[]): boolean {
  const joined = foldVietnamese(headers.join(" "));
  return (
    (joined.includes("nha xe") || joined.includes("don vi khai thac") || joined.includes("hang xe"))
    && (joined.includes("gio") || joined.includes("thoi gian") || joined.includes("gia ve") || joined.includes("ben di"))
  );
}

function isPriceComparisonTable(headers: readonly string[], rows: readonly string[][]): boolean {
  const joined = foldVietnamese([...headers, ...(rows[0] ?? [])].join(" "));
  return joined.includes("muc gia") || joined.includes("phan loai") || joined.includes("tieu chi");
}

function isKeyValueServiceTable(headers: readonly string[]): boolean {
  const h0 = foldVietnamese(headers[0] ?? "");
  return headers.length === 2 && (h0.includes("tieu chi") || h0.includes("thong tin"));
}

export function parseCoachRouteHtml(input: {
  provinceId: TargetProvinceId;
  html: string;
  url: string;
  fetchedAt: string;
  contentHash: string;
  /** Optional explicit operator name when the page belongs to a single bus operator (e.g. Bằng Phấn, Kết Đoàn). */
  operatorNameHint?: string;
}): CoachPageExtract {
  const tables = extractHtmlTables(input.html);
  const title = extractHtmlTitle(input.html) ?? input.url;
  const pageTelLinks = extractTelLinks(input.html);
  const pageFallbackHotline = pageTelLinks[0] ?? null;
  const plainText = stripHtmlToText(input.html);
  const kmSamples: number[] = [];
  const priceSamples: number[] = [];

  // Extract explicit route distance from "Quãng đường 320 km" / "dài khoảng 420 km" / "420km - 8h di chuyển"
  const quangs = [
    ...plainText.matchAll(/(?:quãng đường|chiều dài|cự ly)[^.]{0,30}?(\d{3,4})\s*km\b/giu),
    ...plainText.matchAll(/\b(\d{3})\s*km\s*[-–]\s*\d{1,2}\s*(?:h|giờ|tiếng)/giu),
  ];
  for (const qm of quangs) {
    const km = extractKmDistance(`${qm[1]} km`);
    if (km != null && km >= 150 && km <= 1500) kmSamples.push(km);
  }
  const durationSamples: number[] = [];
  const outboundClocks = new Set<string>();
  const returnClocks = new Set<string>();
  const vehicleTypes = new Set<string>();
  const operatorsByKey = new Map<string, CrawledCoachOperator>();
  const evidenceSnippets: string[] = [];

  const upsertOperator = (op: CrawledCoachOperator) => {
    const key = foldVietnamese(op.name).replace(/^nha xe\s+/u, "");
    const existing = operatorsByKey.get(key);
    if (!existing) {
      operatorsByKey.set(key, op);
      return;
    }
    const mergedOut = [...new Set([...existing.outboundClocks, ...op.outboundClocks])].sort();
    const mergedRet = [...new Set([...existing.returnClocks, ...op.returnClocks])].sort();
    const mergedTypes = [...new Set([...existing.vehicleTypes, ...op.vehicleTypes])];
    const mins = [existing.minVnd, op.minVnd].filter((v): v is number => v != null);
    const maxs = [existing.maxVnd, op.maxVnd].filter((v): v is number => v != null);
    operatorsByKey.set(key, {
      ...existing,
      outboundClocks: mergedOut,
      returnClocks: mergedRet,
      vehicleTypes: mergedTypes,
      minVnd: mins.length ? Math.min(...mins) : null,
      maxVnd: maxs.length ? Math.max(...maxs) : null,
      pickupSummary: existing.pickupSummary ?? op.pickupSummary,
      hotline: existing.hotline ?? op.hotline,
    });
  };

  for (const table of tables) {
    const foldedHeaders = table.headers.map(foldVietnamese);

    // Case 1: Key-value service summary table (e.g. xebangphan.vn/xe-bang-phan-ha-giang-hai-phong)
    if (isKeyValueServiceTable(table.headers)) {
      const opOut: string[] = [];
      const opRet: string[] = [];
      const opTypes = new Set<string>();
      let pickup: string | null = null;
      let opMin: number | null = null;
      let opMax: number | null = null;

      for (const row of table.rows) {
        const key = foldVietnamese(row[0] ?? "");
        const val = row[1] ?? "";
        if (!val) continue;
        if (key.includes("gio") && key.includes("ha giang")) {
          extractDepartureClocks(val).forEach(c => {
            opRet.push(c);
            returnClocks.add(c);
          });
        } else if (key.includes("gio")) {
          extractDepartureClocks(val).forEach(c => {
            opOut.push(c);
            outboundClocks.add(c);
          });
        } else if (key.includes("thoi gian")) {
          const dur = extractDurationMinutes(val);
          if (dur) durationSamples.push(Math.round((dur.minMinutes + dur.maxMinutes) / 2));
        } else if (key.includes("dong xe") || key.includes("loai xe")) {
          extractVehicleTypes(val).forEach(t => {
            opTypes.add(t);
            vehicleTypes.add(t);
          });
        } else if (key.includes("diem don") && !key.includes("ha giang")) {
          pickup = val.slice(0, 220);
        } else if (key.includes("gia")) {
          const p = extractVndPrices(val, { allowBareThousands: true, excludeDoubleCabin: true });
          if (p) {
            opMin = p.minVnd;
            opMax = p.maxVnd;
            priceSamples.push(...p.samplesVnd);
          }
        }
      }

      if (input.operatorNameHint && (opOut.length > 0 || opRet.length > 0 || pickup != null)) {
        upsertOperator({
          name: input.operatorNameHint,
          outboundClocks: [...new Set(opOut)].sort(),
          returnClocks: [...new Set(opRet)].sort(),
          vehicleTypes: [...opTypes],
          minVnd: opMin,
          maxVnd: opMax,
          pickupSummary: pickup,
          hotline: extractVietnameseHotlines(table.rows.flat().join(" "))[0] ?? pageFallbackHotline,
          sourceUrl: input.url,
        });
        evidenceSnippets.push(
          `${input.operatorNameHint}: xuất bến ${opOut.join(", ") || "linh hoạt"}, đón tại ${pickup ?? "bến chính"}`,
        );
      }
      continue;
    }

    // Case 2: Operator schedule table (xekhachhanoihagiang.vn, ketdoanbus.com)
    if (isLikelyOperatorTable(table.headers)) {
      const opCol = foldedHeaders.findIndex(
        h => h.includes("nha xe") || h.includes("don vi") || h.includes("hang xe"),
      );
      const retCol = foldedHeaders.findIndex(
        h => h.includes("tai ha giang") || h.includes("ha giang ha noi") || h.includes("chieu ve"),
      );
      const outCol = (() => {
        const byXuatBen = foldedHeaders.findIndex(
          (h, idx) => idx !== retCol && (h.includes("xuat ben") || h.includes("ben di")),
        );
        if (byXuatBen >= 0) return byXuatBen;
        return foldedHeaders.findIndex(
          (h, idx) => idx !== retCol && !h.includes("phan loai") && (h.includes("gio") || h.includes("thoi gian")),
        );
      })();
      const priceCol = foldedHeaders.findIndex(
        h => (h.includes("gia ve") || h.includes("muc gia") || h === "gia") && !h.includes("ha giang"),
      );
      const priceColIsSingleSlashDouble =
        priceCol >= 0
        && foldedHeaders[priceCol]!.includes("don")
        && foldedHeaders[priceCol]!.includes("doi");
      const typeCol = foldedHeaders.findIndex(h => h.includes("dong xe") || h.includes("loai xe") || h.includes("tien nghi"));
      const pickupCol = foldedHeaders.findIndex(h => h.includes("diem don") || h.includes("ben di"));

      for (const row of table.rows) {
        const rawOpCell = opCol >= 0 ? row[opCol] ?? "" : "";
        // Special handling for ketdoanbus.com where col 0 is "Hải Phòng - Hà Giang 300000 ₫ Đặt vé"
        const isSingleOperatorSchedule = Boolean(
          input.operatorNameHint && foldVietnamese(rawOpCell).includes("ha giang"),
        );
        const opName = isSingleOperatorSchedule
          ? input.operatorNameHint!
          : cleanOperatorName(rawOpCell, input.operatorNameHint);
        if (!opName) continue;

        const rowText = row.join(" | ");
        const outText = outCol >= 0 ? row[outCol] ?? "" : "";
        const retText = retCol >= 0 ? row[retCol] ?? "" : "";
        const rawPriceText = priceCol >= 0 ? row[priceCol] ?? "" : rawOpCell;
        const priceText =
          priceColIsSingleSlashDouble && rawPriceText.includes("/")
            ? rawPriceText.split("/")[0]!
            : rawPriceText;
        const typeText = typeCol >= 0 ? row[typeCol] ?? "" : rowText;
        const pickupText = pickupCol >= 0 ? row[pickupCol] ?? "" : "";

        const rowOut = extractDepartureClocks(outText);
        // For ketdoanbus col 1 ("06:15 342 Đường Bùi Viện"), only the departure clock is in outCol
        const rowRet = retCol >= 0 ? extractDepartureClocks(retText) : [];
        const parsedPrices = extractVndPrices(priceText, {
          allowBareThousands: true,
          excludeDoubleCabin: true,
          minVnd: 150_000,
          maxVnd: 1_200_000,
        });
        const rowTypes = extractVehicleTypes(typeText);
        const rowDur = extractDurationMinutes(rowText);
        if (rowDur) durationSamples.push(Math.round((rowDur.minMinutes + rowDur.maxMinutes) / 2));

        rowOut.forEach(c => outboundClocks.add(c));
        rowRet.forEach(c => returnClocks.add(c));
        rowTypes.forEach(t => vehicleTypes.add(t));
        if (parsedPrices) priceSamples.push(...parsedPrices.samplesVnd);

        const cleanedPickup = pickupText
          .replace(/\b\d{1,2}[:h]\d{2}\b/gu, "")
          .replace(/\s+/gu, " ")
          .trim()
          .slice(0, 220);

        upsertOperator({
          name: opName,
          outboundClocks: rowOut,
          returnClocks: rowRet,
          vehicleTypes: rowTypes,
          minVnd: parsedPrices?.minVnd ?? null,
          maxVnd: parsedPrices?.maxVnd ?? null,
          pickupSummary: cleanedPickup || null,
          hotline: extractVietnameseHotlines(rowText)[0] ?? pageFallbackHotline,
          sourceUrl: input.url,
        });

        if (evidenceSnippets.length < 2) {
          evidenceSnippets.push(
            `${opName}: ${rowOut.slice(0, 4).join(", ") || "linh hoạt"}${
              parsedPrices ? ` · ${parsedPrices.minVnd.toLocaleString("vi-VN")}–${parsedPrices.maxVnd.toLocaleString("vi-VN")}đ` : ""
            }`,
          );
        }
      }
      continue;
    }

    // Case 3: Vehicle-class price comparison table (e.g. xebangphan.vn/ve-xe-ha-noi-ha-giang or xekhachhanoihagiang Table[0])
    if (isPriceComparisonTable(table.headers, table.rows)) {
      const allTableText = [table.headers.join(" "), ...table.rows.map(r => r.join(" "))].join(" | ");
      extractVehicleTypes(allTableText).forEach(t => vehicleTypes.add(t));

      for (const row of table.rows) {
        const joinedRow = row.join(" | ");
        const foldedRow = foldVietnamese(joinedRow);
        if (foldedRow.includes("thoi gian di chuyen")) {
          const dur = extractDurationMinutes(joinedRow);
          if (dur) durationSamples.push(Math.round((dur.minMinutes + dur.maxMinutes) / 2));
        }
        // Extract single-ticket prices per row (excluding cabin đôi pair price)
        const rowPrices = extractVndPrices(joinedRow, {
          allowBareThousands: true,
          excludeDoubleCabin: true,
          minVnd: 150_000,
          maxVnd: 1_000_000,
        });
        if (rowPrices) {
          // If row mentions "cabin cung dien 24 phong: 350.000đ - 550.000đ" where 550k is double cabin, keep min as single-cabin ceiling if >= 500k on HN-HG
          for (const sample of rowPrices.samplesVnd) {
            if (foldedRow.includes("cabin") && sample >= 500_000 && input.provinceId === "ha-noi") continue;
            priceSamples.push(sample);
          }
        }
      }

      if (input.operatorNameHint && priceSamples.length > 0) {
        const lines = extractContentLines(input.html);
        const scheduleLines = lines.filter(l => /xuất bến|giờ chạy|khởi hành/iu.test(l));
        const proseClocks = extractDepartureClocks(scheduleLines.join(" "));
        proseClocks.forEach(c => outboundClocks.add(c));
        upsertOperator({
          name: input.operatorNameHint,
          outboundClocks: proseClocks.slice(0, 10),
          returnClocks: [],
          vehicleTypes: [...vehicleTypes],
          minVnd: Math.min(...priceSamples),
          maxVnd: Math.max(...priceSamples),
          pickupSummary: null,
          hotline: pageFallbackHotline ?? extractVietnameseHotlines(lines.join(" "))[0] ?? null,
          sourceUrl: input.url,
        });
        evidenceSnippets.push(
          `${input.operatorNameHint}: bảng giá ${Math.min(...priceSamples).toLocaleString("vi-VN")}–${Math.max(...priceSamples).toLocaleString("vi-VN")}đ`,
        );
      }
    }
  }

  // Duration summary fallback from main content lines when table has no duration column (e.g. "Khoảng 8 tiếng", "Khoảng 12 - 14 tiếng")
  if (durationSamples.length === 0) {
    const lines = extractContentLines(input.html);
    for (const line of lines) {
      if (line.length > 220) continue;
      const folded = foldVietnamese(line);
      if (folded.startsWith("khoang ") || folded.includes("thoi gian di chuyen")) {
        const dur = extractDurationMinutes(line);
        if (dur && dur.minMinutes >= 240 && dur.maxMinutes <= 1200) {
          durationSamples.push(Math.round((dur.minMinutes + dur.maxMinutes) / 2));
          break;
        }
      }
    }
  }

  // Card-style operator extraction ONLY when the page had no structured operator table
  // (e.g. xekhachhanoihagiang.vn/tuyen-xe/hai-phong-ha-giang renders operator cards instead of <table>).
  if (!input.operatorNameHint && operatorsByKey.size === 0) {
    for (const cm of plainText.matchAll(
      /Nhà\s+Xe\s+([A-ZÀ-Ỹ][a-zà-ỹ]+(?:\s+[A-ZÀ-Ỹ][a-zà-ỹ]+){1,2})\s+Xe\s+(giường nằm|cabin|limousine)([^]{0,220})/gu,
    )) {
      const opName = `Nhà xe ${cm[1]!.trim()}`;
      const snippet = cm[3] ?? "";
      const cardKm = extractKmDistance(snippet);
      if (cardKm != null && cardKm >= 150 && cardKm <= 1500) kmSamples.push(cardKm);
      const cardDur = extractDurationMinutes(snippet);
      if (cardDur && cardDur.minMinutes >= 240 && cardDur.maxMinutes <= 1200) {
        durationSamples.push(Math.round((cardDur.minMinutes + cardDur.maxMinutes) / 2));
      }
      const cardPrices = extractVndPrices(snippet, {
        excludeDoubleCabin: true,
        minVnd: 150_000,
        maxVnd: input.provinceId === "ha-noi" ? 450_000 : 1_000_000,
      });
      const cardTypes = extractVehicleTypes(`Xe ${cm[2]} ${snippet}`);
      cardTypes.forEach(t => vehicleTypes.add(t));
      if (cardPrices) priceSamples.push(...cardPrices.samplesVnd);
      upsertOperator({
        name: opName,
        outboundClocks: [],
        returnClocks: [],
        vehicleTypes: cardTypes,
        minVnd: cardPrices?.minVnd ?? null,
        maxVnd: cardPrices?.maxVnd ?? null,
        pickupSummary: null,
        hotline: pageFallbackHotline,
        sourceUrl: input.url,
      });
    }
  }

  // Prose fallback for pages with no HTML tables (e.g., xekhachhanoihagiang.vn/tuyen-xe/hai-phong-ha-giang, xemanhquan.vn, xedihagiang.vn)
  const proseMaxSingleVnd = input.provinceId === "ha-noi" ? 450_000 : 900_000;
  if (tables.length === 0 || (priceSamples.length === 0 && outboundClocks.size === 0)) {
    const lines = extractContentLines(input.html);
    for (const line of lines) {
      const folded = foldVietnamese(line);
      if (
        folded.includes("gia ve")
        || folded.includes("gia tham khao")
        || folded.includes("niem yet")
        || (Boolean(input.operatorNameHint) && (folded.includes("giuong") || folded.includes("cabin") || folded.includes("limousine") || folded.includes("ve")))
      ) {
        const p = extractVndPrices(line, { excludeDoubleCabin: true, minVnd: 200_000, maxVnd: proseMaxSingleVnd });
        if (p) {
          priceSamples.push(...p.samplesVnd);
          if (evidenceSnippets.length < 2) evidenceSnippets.push(line.slice(0, 180));
        }
      }
      if (folded.includes("xuat ben") || folded.includes("khoi hanh") || folded.includes("gio chay") || folded.includes("ha noi") && folded.includes("ha giang")) {
        extractDepartureClocks(line).forEach(c => outboundClocks.add(c));
      }
      if (folded.includes("thoi gian") && (folded.includes("tieng") || folded.includes("gio"))) {
        const dur = extractDurationMinutes(line);
        if (dur) durationSamples.push(Math.round((dur.minMinutes + dur.maxMinutes) / 2));
      }
      extractVehicleTypes(line).forEach(t => vehicleTypes.add(t));
    }
    if (input.operatorNameHint && operatorsByKey.size === 0 && (outboundClocks.size > 0 || pageFallbackHotline || priceSamples.length > 0)) {
      upsertOperator({
        name: input.operatorNameHint,
        outboundClocks: [...outboundClocks].sort().slice(0, 12),
        returnClocks: [...returnClocks].sort().slice(0, 12),
        vehicleTypes: [...vehicleTypes],
        minVnd: priceSamples.length ? Math.min(...priceSamples) : null,
        maxVnd: priceSamples.length ? Math.max(...priceSamples) : null,
        pickupSummary: null,
        hotline: pageFallbackHotline,
        sourceUrl: input.url,
      });
    }
  }

  const sortedPrices = [...new Set(priceSamples)].sort((a, b) => a - b);
  const typicalDurationMinutes =
    durationSamples.length > 0
      ? Math.round(durationSamples.reduce((sum, v) => sum + v, 0) / durationSamples.length)
      : null;
  const distanceKm =
    kmSamples.length > 0
      ? kmSamples[0]!
      : null;

  const evidenceQuote =
    evidenceSnippets.join(" ; ").slice(0, 300)
    || `${title}: ${sortedPrices.length ? `${sortedPrices[0]!.toLocaleString("vi-VN")}–${sortedPrices.at(-1)!.toLocaleString("vi-VN")}đ` : "lịch chạy & nhà xe công khai"}`;

  return {
    provinceId: input.provinceId,
    source: {
      url: input.url,
      title: title.slice(0, 200),
      fetchedAt: input.fetchedAt,
      contentHash: input.contentHash,
      evidenceQuote,
    },
    distanceKm,
    minVnd: sortedPrices.length > 0 ? sortedPrices[0]! : null,
    maxVnd: sortedPrices.length > 0 ? sortedPrices[sortedPrices.length - 1]! : null,
    typicalDurationMinutes,
    outboundClocks: [...outboundClocks].sort(),
    returnClocks: [...returnClocks].sort(),
    vehicleTypes: [...vehicleTypes],
    operators: [...operatorsByKey.values()],
  };
}
