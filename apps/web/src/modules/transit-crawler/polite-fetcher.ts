import { createHash } from "node:crypto";
import { evaluateRobotsPolicy, parseRobotsTxt, type ParsedRobotsTxt } from "./robots-policy";

/**
 * Polite HTTP crawler client for public HTML and JSON pages:
 * - Always checks `robots.txt` per origin before fetching a page (deduplicated across parallel calls).
 * - Enforces per-domain sequential spacing (honoring `Crawl-delay` when larger) while allowing
 *   distinct domains to run concurrently via `runParallelByDomain`.
 * - Never bypasses WAF, Cloudflare Turnstile/JS challenge, CAPTCHA, or 401/403/429 blocks:
 *   detects them and returns `BLOCKED_BY_POLICY`.
 * - Supports Conditional GET (`ETag` / `If-Modified-Since`), SHA-256 content hashing, and structured
 *   event emission for real-time Admin SSE log streaming.
 */

export const DEFAULT_CRAWLER_USER_AGENT =
  "KLTN-HaGiang-TransitCrawler/1.0 (+academic-thesis; polite-rate-limited)";

const ANTI_BOT_TITLE_PATTERNS: readonly RegExp[] = [
  /<title[^>]*>\s*(?:just a moment|attention required|verify you are human|access denied|ddos-guard|checking your browser)/iu,
];

const ANTI_BOT_MARKUP_PATTERNS: readonly RegExp[] = [
  /cf-browser-verification/iu,
  /id=["']challenge-form["']/iu,
  /class=["'][^"']*cf-turnstile[^"']*["']/iu,
  /class=["'][^"']*\b(?:g-recaptcha|h-captcha)\b[^"']*["']/iu,
  /checking your browser before accessing/iu,
  /verify you are human/iu,
];

export type FetchPolicyOutcome =
  | {
      status: "OK";
      url: string;
      finalUrl: string;
      httpStatus: number;
      fetchedAt: string;
      contentHash: string;
      etag: string | null;
      lastModified: string | null;
      html: string;
      notModified: false;
    }
  | {
      status: "NOT_MODIFIED";
      url: string;
      httpStatus: 304;
      fetchedAt: string;
      etag: string | null;
      lastModified: string | null;
      notModified: true;
    }
  | {
      status: "BLOCKED_BY_POLICY";
      url: string;
      reason: "ROBOTS_DISALLOW" | "HTTP_FORBIDDEN" | "ANTI_BOT_GATE";
      httpStatus: number | null;
      fetchedAt: string;
      detail: string;
    }
  | {
      status: "ERROR";
      url: string;
      httpStatus: number | null;
      fetchedAt: string;
      detail: string;
    };

export type FetcherLogEvent = {
  at: string;
  phase: "robots" | "fetch_start" | "fetch_done";
  host: string;
  url: string;
  status?: FetchPolicyOutcome["status"] | "ALLOW" | "DISALLOW";
  httpStatus?: number | null;
  detail: string;
};

export type ConditionalCacheHint = {
  etag?: string | null;
  lastModified?: string | null;
  accept?: string;
  referer?: string;
  signal?: AbortSignal;
};

export type PoliteFetcherOptions = {
  userAgent?: string;
  minDelayMs?: number;
  timeoutMs?: number;
  maxBytes?: number;
  fetcher?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  onEvent?: (event: FetcherLogEvent) => void;
};

export function detectAntiBotChallenge(html: string): boolean {
  const headSample = html.slice(0, 16_384);
  if (ANTI_BOT_TITLE_PATTERNS.some(pattern => pattern.test(headSample))) {
    return true;
  }
  const withoutScripts = html.slice(0, 65_536).replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, " ");
  return ANTI_BOT_MARKUP_PATTERNS.some(pattern => pattern.test(withoutScripts));
}

export function sha256Hex(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

async function readTextBounded(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return await response.text();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error(`RESPONSE_TOO_LARGE:${total}>${maxBytes}`);
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8").decode(merged);
}

/**
 * Runs items grouped by hostname: distinct domains execute concurrently (up to `maxDomains`),
 * while items on the same domain always execute sequentially so per-domain politeness is preserved.
 */
export async function runParallelByDomain<T, R>(
  items: readonly T[],
  getUrl: (item: T) => string,
  worker: (item: T, index: number) => Promise<R>,
  options: { maxDomains?: number } = {},
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  const buckets = new Map<string, { item: T; index: number }[]>();
  items.forEach((item, index) => {
    let host = "__unknown__";
    try {
      host = new URL(getUrl(item)).hostname.toLowerCase();
    } catch {
      host = `__invalid_${index}`;
    }
    const list = buckets.get(host) ?? [];
    list.push({ item, index });
    buckets.set(host, list);
  });

  const queues = [...buckets.values()];
  const concurrency = Math.max(1, Math.min(options.maxDomains ?? 8, queues.length));
  let cursor = 0;

  const lanes = Array.from({ length: concurrency }, async () => {
    while (cursor < queues.length) {
      const queue = queues[cursor++];
      if (!queue) break;
      for (const entry of queue) {
        results[entry.index] = await worker(entry.item, entry.index);
      }
    }
  });

  await Promise.all(lanes);
  return results;
}

export class PoliteFetcher {
  private readonly userAgent: string;
  private readonly minDelayMs: number;
  private readonly timeoutMs: number;
  private readonly maxBytes: number;
  private readonly fetcher: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => Date;
  private readonly onEvent?: (event: FetcherLogEvent) => void;

  private readonly robotsCache = new Map<string, ParsedRobotsTxt | null>();
  private readonly robotsInFlight = new Map<string, Promise<ParsedRobotsTxt | null>>();
  private readonly lastRequestAtByHost = new Map<string, number>();
  private readonly hostTailByHost = new Map<string, Promise<void>>();

  constructor(options: PoliteFetcherOptions = {}) {
    this.userAgent = options.userAgent ?? DEFAULT_CRAWLER_USER_AGENT;
    this.minDelayMs = options.minDelayMs ?? 1200;
    this.timeoutMs = options.timeoutMs ?? 12_000;
    this.maxBytes = options.maxBytes ?? 4 * 1024 * 1024;
    this.fetcher = options.fetcher ?? fetch;
    this.sleep = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
    this.now = options.now ?? (() => new Date());
    this.onEvent = options.onEvent;
  }

  private emit(event: Omit<FetcherLogEvent, "at">): void {
    try {
      this.onEvent?.({ ...event, at: this.now().toISOString() });
    } catch {
      // Never let a log subscriber crash the crawl.
    }
  }

  /** Serializes requests targeting the same host so concurrent domain callers never violate rate limits. */
  private async withHostSlot<T>(host: string, requiredDelayMs: number, fn: () => Promise<T>): Promise<T> {
    const prev = this.hostTailByHost.get(host) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    const nextTail = prev.then(() => gate);
    this.hostTailByHost.set(host, nextTail);

    await prev;
    try {
      const last = this.lastRequestAtByHost.get(host);
      const current = this.now().getTime();
      if (last != null) {
        const elapsed = current - last;
        if (elapsed < requiredDelayMs) {
          await this.sleep(requiredDelayMs - elapsed);
        }
      }
      this.lastRequestAtByHost.set(host, this.now().getTime());
      return await fn();
    } finally {
      release();
      if (this.hostTailByHost.get(host) === nextTail) {
        this.hostTailByHost.delete(host);
      }
    }
  }

  private async loadRobots(origin: string, host: string, signal?: AbortSignal): Promise<ParsedRobotsTxt | null> {
    if (this.robotsCache.has(origin)) {
      return this.robotsCache.get(origin) ?? null;
    }
    const existing = this.robotsInFlight.get(origin);
    if (existing) return existing;

    const task = (async (): Promise<ParsedRobotsTxt | null> => {
      const robotsUrl = `${origin}/robots.txt`;
      try {
        const response = await this.withHostSlot(host, this.minDelayMs, () => {
          const timeout = AbortSignal.timeout(this.timeoutMs);
          return this.fetcher(robotsUrl, {
            headers: {
              "user-agent": this.userAgent,
              accept: "text/plain,*/*",
            },
            redirect: "follow",
            signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
          });
        });
        if (response.status >= 200 && response.status < 300) {
          const text = await readTextBounded(response, 512 * 1024);
          const parsed = parseRobotsTxt(text);
          this.robotsCache.set(origin, parsed);
          this.emit({ phase: "robots", host, url: robotsUrl, status: "ALLOW", httpStatus: response.status, detail: `Đã đọc robots.txt (${response.status})` });
          return parsed;
        }
        if (response.status === 404 || response.status === 410) {
          this.robotsCache.set(origin, null);
          this.emit({ phase: "robots", host, url: robotsUrl, status: "ALLOW", httpStatus: response.status, detail: `Không có robots.txt (${response.status}) → cho phép mặc định` });
          return null;
        }
        const conservative = parseRobotsTxt("User-agent: *\nDisallow: /");
        this.robotsCache.set(origin, conservative);
        this.emit({ phase: "robots", host, url: robotsUrl, status: "DISALLOW", httpStatus: response.status, detail: `robots.txt trả HTTP ${response.status} → tạm chặn an toàn` });
        return conservative;
      } catch (err) {
        const conservative = parseRobotsTxt("User-agent: *\nDisallow: /");
        this.robotsCache.set(origin, conservative);
        this.emit({
          phase: "robots",
          host,
          url: robotsUrl,
          status: "DISALLOW",
          httpStatus: null,
          detail: `Lỗi tải robots.txt (${err instanceof Error ? err.message : "NETWORK_ERROR"}) → tạm chặn an toàn`,
        });
        return conservative;
      } finally {
        this.robotsInFlight.delete(origin);
      }
    })();

    this.robotsInFlight.set(origin, task);
    return task;
  }

  async fetchHtml(url: string, cacheHint?: ConditionalCacheHint): Promise<FetchPolicyOutcome> {
    const fetchedAt = this.now().toISOString();
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      return { status: "ERROR", url, httpStatus: null, fetchedAt, detail: "INVALID_URL" };
    }
    if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
      return { status: "ERROR", url, httpStatus: null, fetchedAt, detail: "UNSUPPORTED_PROTOCOL" };
    }

    const robots = await this.loadRobots(parsedUrl.origin, parsedUrl.host, cacheHint?.signal);
    let requiredDelayMs = this.minDelayMs;
    if (robots) {
      const decision = evaluateRobotsPolicy(
        robots,
        `${parsedUrl.pathname}${parsedUrl.search}`,
        this.userAgent,
      );
      if (!decision.allowed) {
        const detail = `Disallowed by robots.txt rule "${decision.matchedRule?.pattern ?? "/"}"`;
        this.emit({ phase: "fetch_done", host: parsedUrl.host, url, status: "BLOCKED_BY_POLICY", httpStatus: null, detail });
        return {
          status: "BLOCKED_BY_POLICY",
          url,
          reason: "ROBOTS_DISALLOW",
          httpStatus: null,
          fetchedAt,
          detail,
        };
      }
      if (decision.crawlDelaySeconds != null) {
        requiredDelayMs = Math.max(requiredDelayMs, Math.round(decision.crawlDelaySeconds * 1000));
      }
    }

    const headers: Record<string, string> = {
      "user-agent": this.userAgent,
      accept: cacheHint?.accept ?? "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5",
      "accept-language": "vi-VN,vi;q=0.9,en;q=0.5",
    };
    if (cacheHint?.referer) headers.referer = cacheHint.referer;
    if (cacheHint?.etag) headers["if-none-match"] = cacheHint.etag;
    if (cacheHint?.lastModified) headers["if-modified-since"] = cacheHint.lastModified;

    this.emit({ phase: "fetch_start", host: parsedUrl.host, url, detail: `Đang tải ${parsedUrl.pathname || "/"}` });

    try {
      const response = await this.withHostSlot(parsedUrl.host, requiredDelayMs, () => {
        const timeout = AbortSignal.timeout(this.timeoutMs);
        return this.fetcher(parsedUrl.href, {
          headers,
          redirect: "follow",
          signal: cacheHint?.signal ? AbortSignal.any([cacheHint.signal, timeout]) : timeout,
        });
      });

      if (response.status === 304) {
        this.emit({ phase: "fetch_done", host: parsedUrl.host, url, status: "NOT_MODIFIED", httpStatus: 304, detail: "HTTP 304 Not Modified" });
        return {
          status: "NOT_MODIFIED",
          url,
          httpStatus: 304,
          fetchedAt,
          etag: response.headers.get("etag") ?? cacheHint?.etag ?? null,
          lastModified: response.headers.get("last-modified") ?? cacheHint?.lastModified ?? null,
          notModified: true,
        };
      }

      if (response.status === 401 || response.status === 403 || response.status === 429) {
        const detail = `Origin responded HTTP ${response.status}; stopping politely without bypass.`;
        this.emit({ phase: "fetch_done", host: parsedUrl.host, url, status: "BLOCKED_BY_POLICY", httpStatus: response.status, detail });
        return {
          status: "BLOCKED_BY_POLICY",
          url,
          reason: "HTTP_FORBIDDEN",
          httpStatus: response.status,
          fetchedAt,
          detail,
        };
      }

      if (!response.ok) {
        const detail = `HTTP_${response.status}`;
        this.emit({ phase: "fetch_done", host: parsedUrl.host, url, status: "ERROR", httpStatus: response.status, detail });
        return {
          status: "ERROR",
          url,
          httpStatus: response.status,
          fetchedAt,
          detail,
        };
      }

      const html = await readTextBounded(response, this.maxBytes);
      if (detectAntiBotChallenge(html)) {
        const detail = "Detected CAPTCHA or anti-bot challenge page; stopping politely without bypass.";
        this.emit({ phase: "fetch_done", host: parsedUrl.host, url, status: "BLOCKED_BY_POLICY", httpStatus: response.status, detail });
        return {
          status: "BLOCKED_BY_POLICY",
          url,
          reason: "ANTI_BOT_GATE",
          httpStatus: response.status,
          fetchedAt,
          detail,
        };
      }

      this.emit({
        phase: "fetch_done",
        host: parsedUrl.host,
        url,
        status: "OK",
        httpStatus: response.status,
        detail: `HTTP ${response.status} (${Math.round(html.length / 1024)} KB)`,
      });

      return {
        status: "OK",
        url,
        finalUrl: response.url || url,
        httpStatus: response.status,
        fetchedAt,
        contentHash: sha256Hex(html),
        etag: response.headers.get("etag"),
        lastModified: response.headers.get("last-modified"),
        html,
        notModified: false,
      };
    } catch (error) {
      const detail = error instanceof Error ? error.message : "FETCH_FAILED";
      this.emit({ phase: "fetch_done", host: parsedUrl.host, url, status: "ERROR", httpStatus: null, detail });
      return {
        status: "ERROR",
        url,
        httpStatus: null,
        fetchedAt,
        detail,
      };
    }
  }

  /** Polite JSON endpoint fetch using the same host slot, robots check, timeout, and bounded size rules. */
  async fetchJson<T = unknown>(
    url: string,
    cacheHint?: ConditionalCacheHint,
  ): Promise<
    | { status: "OK"; url: string; httpStatus: number; fetchedAt: string; contentHash: string; data: T }
    | Exclude<FetchPolicyOutcome, { status: "OK" }>
  > {
    const outcome = await this.fetchHtml(url, {
      ...cacheHint,
      accept: cacheHint?.accept ?? "application/json,text/plain;q=0.8,*/*;q=0.5",
    });
    if (outcome.status !== "OK") return outcome;
    try {
      const data = JSON.parse(outcome.html) as T;
      return {
        status: "OK",
        url: outcome.url,
        httpStatus: outcome.httpStatus,
        fetchedAt: outcome.fetchedAt,
        contentHash: outcome.contentHash,
        data,
      };
    } catch {
      return {
        status: "ERROR",
        url: outcome.url,
        httpStatus: outcome.httpStatus,
        fetchedAt: outcome.fetchedAt,
        detail: "INVALID_JSON",
      };
    }
  }
}
