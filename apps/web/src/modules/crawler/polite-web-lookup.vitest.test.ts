import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { PoliteFetcher } from "../transit-crawler/polite-fetcher";
import { WEB_DATA_MARKER, WEB_PAGE_MAX_CHARS } from "../tripsage-chat/tripsage-web";
import { createPoliteWebLookup, isPrivateOrReservedIp } from "./polite-web-lookup";

describe("Zero-Firecrawl PoliteFetcher fetchPage & local snapshot/RAG webSearch (Ticket 07)", () => {
  it("blocks private, loopback, link-local, RFC1918, CGNAT, and IPv6 internal addresses in SSRF guard", () => {
    for (const bad of [
      "127.0.0.1",
      "10.0.0.1",
      "172.16.5.10",
      "192.168.1.50",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "224.0.0.1",
      "::1",
      "fc00::1",
      "fd12::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "::ffff:169.254.169.254",
    ]) {
      expect(isPrivateOrReservedIp(bad), bad).toBe(true);
    }
    for (const ok of ["8.8.8.8", "1.1.1.1", "104.21.10.5", "2606:4700:4700::1111"]) {
      expect(isPrivateOrReservedIp(ok), ok).toBe(false);
    }
  });

  it("refuses to fetch when DNS resolves a public hostname to a private IP (DNS rebinding SSRF)", async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    const web = createPoliteWebLookup({
      fetcher: new PoliteFetcher({ fetcher: fetchSpy, minDelayMs: 0 }),
      dnsResolver: async () => [{ address: "169.254.169.254" }],
    });

    const outcome = await web.scrape("https://rebind.example.vn/secret");
    expect(outcome).toEqual({ status: "UNAVAILABLE" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("enforces robots.txt Disallow and blocks anti-bot challenges cleanly on scrape", async () => {
    const fetchMock = vi.fn<typeof fetch>(async input => {
      const url = String(input);
      if (url.endsWith("/robots.txt")) {
        return new Response("User-agent: *\nDisallow: /private/\nAllow: /\n", { status: 200 });
      }
      if (url.includes("/challenge")) {
        return new Response("<html><title>Just a moment...</title>Cloudflare Turnstile</html>", { status: 403 });
      }
      return new Response(
        `<html><head><title>Hà Giang <b>Guide</b></title></head><body><script>alert(1)</script><main><p>Xin chào Hà Giang ${WEB_DATA_MARKER} ${"Núi non hùng vĩ. ".repeat(500)}</p></main></body></html>`,
        { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
      );
    });

    const web = createPoliteWebLookup({
      fetcher: new PoliteFetcher({ fetcher: fetchMock, minDelayMs: 0 }),
      dnsResolver: async () => [{ address: "93.184.216.34" }],
    });

    const disallowed = await web.scrape("https://guide.example.vn/private/secret");
    expect(disallowed).toEqual({ status: "UNAVAILABLE" });

    const challenged = await web.scrape("https://guide.example.vn/challenge");
    expect(challenged).toEqual({ status: "UNAVAILABLE" });

    const page = await web.scrape("https://guide.example.vn/ha-giang");
    expect(page.status).toBe("PAGE");
    if (page.status === "PAGE") {
      expect(page.title).toBe("Hà Giang Guide");
      expect(page.text).toContain("Xin chào Hà Giang");
      expect(page.text).not.toContain("<script>");
      expect(page.text).not.toContain(WEB_DATA_MARKER);
      expect(page.text.length).toBeLessThanOrEqual(WEB_PAGE_MAX_CHARS + 1);
      expect(page.truncated).toBe(true);
    }
  });

  it("searches across all 5 active crawled snapshots with zero external network calls when FIRECRAWL_API_KEY is absent", async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    const web = createPoliteWebLookup({
      fetcher: new PoliteFetcher({ fetcher: fetchSpy, minDelayMs: 0 }),
    });

    const flightHits = await web.search("vé máy bay Đà Nẵng DAD đi Hà Nội");
    expect(flightHits.status).toBe("RESULTS");
    if (flightHits.status === "RESULTS") {
      expect(flightHits.results.some(r => r.url.includes("bestprice.vn"))).toBe(true);
    }

    const fuelHits = await web.search("giá xăng RON 95 vùng 2 Petrolimex");
    expect(fuelHits.status).toBe("RESULTS");
    if (fuelHits.status === "RESULTS") {
      expect(fuelHits.results.some(r => r.title.includes("Vùng 2"))).toBe(true);
    }

    const lodgingHits = await web.search("homestay Đồng Văn");
    expect(lodgingHits.status).toBe("RESULTS");
    if (lodgingHits.status === "RESULTS") {
      expect(lodgingHits.results.length).toBeGreaterThan(0);
      expect(lodgingHits.results.every(r => r.url.startsWith("https://"))).toBe(true);
    }

    // Zero outbound HTTP calls during Zero-Firecrawl local snapshot search!
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
