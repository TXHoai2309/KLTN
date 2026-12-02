/**
 * Zero-dependency HTML extractor tailored for Vietnamese public transit pages and Wikipedia tables.
 * Decodes HTML5 named & numeric entities (including Vietnamese accented Latin entities),
 * extracts clean `<table>` matrices, headings, list items, and plain body text.
 */

const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: "\"",
  apos: "'",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  rarr: "→",
  larr: "←",
  harr: "⇄",
  middot: "·",
  bull: "•",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  times: "×",
  // Latin-1 / Vietnamese accented letters commonly encoded in Vietnamese WordPress/CMS tables
  Agrave: "À", Aacute: "Á", Acirc: "Â", Atilde: "Ã",
  agrave: "à", aacute: "á", acirc: "â", atilde: "ã",
  Egrave: "È", Eacute: "É", Ecirc: "Ê",
  egrave: "è", eacute: "é", ecirc: "ê",
  Igrave: "Ì", Iacute: "Í",
  igrave: "ì", iacute: "í",
  Ograve: "Ò", Oacute: "Ó", Ocirc: "Ô", Otilde: "Õ",
  ograve: "ò", oacute: "ó", ocirc: "ô", otilde: "õ",
  Ugrave: "Ù", Uacute: "Ú",
  ugrave: "ù", uacute: "ú",
  Yacute: "Ý", yacute: "ý",
};

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/gu, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/gu, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&([a-zA-Z]+);/gu, (full, name: string) => NAMED_HTML_ENTITIES[name] ?? full);
}

export function stripHtmlToText(html: string): string {
  const withoutNoise = html
    .replace(/<!--[\s\S]*?-->/gu, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/giu, " ")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/giu, " ")
    .replace(/<br\s*\/?>/giu, " ")
    .replace(/<\/(?:p|div|li|tr|h[1-6]|td|th)>/giu, " ")
    .replace(/<[^>]+>/gu, " ");
  return decodeHtmlEntities(withoutNoise).replace(/\s+/gu, " ").trim();
}

export function extractHtmlTitle(html: string): string | null {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/iu);
  if (!match?.[1]) return null;
  const cleaned = stripHtmlToText(match[1]);
  return cleaned.length > 0 ? cleaned : null;
}

/** Extracts unique phone numbers from explicit `href="tel:..."` links in HTML. */
export function extractTelLinks(html: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/href=["']\s*tel:([^"']+)["']/giu)) {
    const raw = (m[1] ?? "").trim();
    const digits = raw.replace(/\D/gu, "");
    if (!digits || seen.has(digits)) continue;
    const isValidVn =
      /^(?:0(?:2\d{8,9}|(?:3[2-9]|5[25689]|7[06-9]|8[1-9]|9[0-9])\d{7})|1[89]00\d{4,6})$/u.test(digits);
    if (!isValidVn) continue;
    seen.add(digits);
    found.push(formatVietnamesePhone(digits));
  }
  return found.slice(0, 6);
}

export function formatVietnamesePhone(digits: string): string {
  if (/^1[89]00\d{4}$/u.test(digits)) return `${digits.slice(0, 4)}.${digits.slice(4)}`;
  if (/^1[89]00\d{5,6}$/u.test(digits)) return `${digits.slice(0, 4)}.${digits.slice(4, 7)}.${digits.slice(7)}`;
  if (/^0\d{9}$/u.test(digits)) return `${digits.slice(0, 4)}.${digits.slice(4, 7)}.${digits.slice(7)}`;
  if (/^02\d{9}$/u.test(digits)) return `${digits.slice(0, 4)}.${digits.slice(4, 7)}.${digits.slice(7)}`;
  return digits;
}

export type ExtractedHtmlTable = {
  index: number;
  headers: string[];
  rows: string[][];
};

/**
 * Extracts flat HTML tables (`<table>` without nested tables inside rows) into header + data rows.
 * Skips Wikipedia citation brackets like `[1]`, `[a]` when `stripCitations` is enabled.
 */
export function extractHtmlTables(html: string, options?: { stripCitations?: boolean }): ExtractedHtmlTable[] {
  const cleanCell = (raw: string) => {
    let text = stripHtmlToText(raw);
    if (options?.stripCitations) {
      text = text.replace(/\[\s*(?:\d+|[a-z]|cần dẫn nguồn)\s*\]/giu, "").replace(/\s+/gu, " ").trim();
    }
    return text;
  };

  const tables: ExtractedHtmlTable[] = [];
  let tableIndex = 0;

  for (const tableMatch of html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/giu)) {
    const body = tableMatch[1] ?? "";
    const parsedRows: string[][] = [];
    for (const rowMatch of body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/giu)) {
      const cells: string[] = [];
      for (const cellMatch of (rowMatch[1] ?? "").matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/giu)) {
        cells.push(cleanCell(cellMatch[1] ?? ""));
      }
      if (cells.length > 0 && cells.some(c => c.length > 0)) {
        parsedRows.push(cells);
      }
    }
    if (parsedRows.length >= 2) {
      tables.push({
        index: tableIndex,
        headers: parsedRows[0]!,
        rows: parsedRows.slice(1),
      });
    }
    tableIndex += 1;
  }

  return tables;
}

/** Extracts text blocks from `<p>`, `<li>`, `<h2>`..`<h4>` inside main content for prose fallback extraction. */
export function extractContentLines(html: string): string[] {
  const cleaned = html
    .replace(/<header\b[^>]*>[\s\S]*?<\/header>/giu, " ")
    .replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/giu, " ")
    .replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/giu, " ")
    .replace(/<aside\b[^>]*>[\s\S]*?<\/aside>/giu, " ");

  const lines: string[] = [];
  const seen = new Set<string>();
  for (const m of cleaned.matchAll(/<(?:h[1-4]|p|li)\b[^>]*>([\s\S]*?)<\/(?:h[1-4]|p|li)>/giu)) {
    const text = stripHtmlToText(m[1] ?? "");
    if (text.length < 6 || text.length > 600) continue;
    if (seen.has(text)) continue;
    seen.add(text);
    lines.push(text);
  }
  return lines;
}
