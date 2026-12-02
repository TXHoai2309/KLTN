/**
 * Minimal, standards-aligned `robots.txt` parser for polite crawling.
 * Evaluates exact crawler token first, then falls back to `*` (longest matching rule wins;
 * ties favor `Allow` per RFC 9309). Zero external dependencies.
 */

export type RobotsRule = {
  type: "allow" | "disallow";
  pattern: string;
};

export type RobotsGroup = {
  userAgents: string[];
  rules: RobotsRule[];
  crawlDelaySeconds: number | null;
};

export type ParsedRobotsTxt = {
  groups: RobotsGroup[];
  sitemaps: string[];
};

export type RobotsDecision = {
  allowed: boolean;
  matchedRule: RobotsRule | null;
  crawlDelaySeconds: number | null;
};

export function parseRobotsTxt(raw: string): ParsedRobotsTxt {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  let current: RobotsGroup | null = null;
  let seenRuleInGroup = false;

  for (const rawLine of raw.split(/\r?\n/u)) {
    const withoutComment = rawLine.replace(/#.*$/u, "").trim();
    if (!withoutComment) continue;
    const colon = withoutComment.indexOf(":");
    if (colon <= 0) continue;

    const field = withoutComment.slice(0, colon).trim().toLowerCase();
    const value = withoutComment.slice(colon + 1).trim();

    if (field === "sitemap") {
      if (value) sitemaps.push(value);
      continue;
    }

    if (field === "user-agent") {
      const token = value.toLowerCase();
      if (!token) continue;
      if (!current || seenRuleInGroup) {
        current = { userAgents: [token], rules: [], crawlDelaySeconds: null };
        groups.push(current);
        seenRuleInGroup = false;
      } else {
        current.userAgents.push(token);
      }
      continue;
    }

    if (!current) continue;

    if (field === "allow" || field === "disallow") {
      seenRuleInGroup = true;
      // Empty Disallow means allow all; ignore empty Allow.
      if (!value) continue;
      current.rules.push({ type: field, pattern: value });
    } else if (field === "crawl-delay") {
      seenRuleInGroup = true;
      const parsed = Number(value);
      if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 120) {
        current.crawlDelaySeconds = parsed;
      }
    }
  }

  return { groups, sitemaps };
}

function escapeRegexChar(ch: string): string {
  return ch.replace(/[.+?^${}()|[\]\\]/gu, "\\$&");
}

function matchRobotsPattern(pathAndQuery: string, pattern: string): number | null {
  const anchoredEnd = pattern.endsWith("$");
  const core = anchoredEnd ? pattern.slice(0, -1) : pattern;
  let expr = "^";
  for (let i = 0; i < core.length; i += 1) {
    const ch = core[i]!;
    expr += ch === "*" ? ".*" : escapeRegexChar(ch);
  }
  if (anchoredEnd) expr += "$";
  const regex = new RegExp(expr, "u");
  return regex.test(pathAndQuery) ? pattern.length : null;
}

function selectGroupsForAgent(parsed: ParsedRobotsTxt, userAgent: string): RobotsGroup[] {
  const productToken = userAgent.split(/[\s/]+/u)[0]?.trim().toLowerCase() ?? "";
  if (productToken) {
    const specific = parsed.groups.filter(group =>
      group.userAgents.some(ua => ua !== "*" && productToken.includes(ua)),
    );
    if (specific.length > 0) return specific;
  }
  return parsed.groups.filter(group => group.userAgents.includes("*"));
}

export function evaluateRobotsPolicy(
  parsed: ParsedRobotsTxt,
  pathnameAndSearch: string,
  userAgent: string,
): RobotsDecision {
  const path = pathnameAndSearch.startsWith("/") ? pathnameAndSearch : `/${pathnameAndSearch}`;
  const groups = selectGroupsForAgent(parsed, userAgent);
  let bestRule: RobotsRule | null = null;
  let bestLen = -1;
  let crawlDelaySeconds: number | null = null;

  for (const group of groups) {
    if (group.crawlDelaySeconds != null) {
      crawlDelaySeconds =
        crawlDelaySeconds == null ? group.crawlDelaySeconds : Math.max(crawlDelaySeconds, group.crawlDelaySeconds);
    }
    for (const rule of group.rules) {
      const matchedLen = matchRobotsPattern(path, rule.pattern);
      if (matchedLen == null) continue;
      if (matchedLen > bestLen || (matchedLen === bestLen && rule.type === "allow" && bestRule?.type === "disallow")) {
        bestLen = matchedLen;
        bestRule = rule;
      }
    }
  }

  return {
    allowed: bestRule ? bestRule.type === "allow" : true,
    matchedRule: bestRule,
    crawlDelaySeconds,
  };
}
