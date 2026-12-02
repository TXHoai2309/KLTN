import { beforeAll, describe, expect, it } from "vitest";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createPlannerService } from "../../modules/trip-planner/planner-service";
import { candidates, fakeRoutes, referenceTime, requirement } from "../../modules/trip-planner/__fixtures__/planner-fixtures";
import { missingLeg } from "../../modules/trip-planner/planner-routes";
import type { PlannerResult } from "../../modules/trip-planner/planner-contract";
import { PlannerActions } from "./planner-presentation";

let components: Record<string, any>;
let ready: PlannerResult;
const noop = () => {};
beforeAll(async () => {
  const bundle = await build({ entryPoints: [fileURLToPath(new URL("./trip-planner-screen.tsx", import.meta.url))], bundle: true, write: false,
    format: "cjs", platform: "node", jsx: "automatic", external: ["react", "react/*"], loader: { ".css": "empty", ".module.css": "empty" }, logLevel: "silent" });
  const module = { exports: {} };
  new Function("require", "module", "exports", bundle.outputFiles[0]!.text)(createRequire(import.meta.url), module, module.exports);
  components = module.exports;
  ready = await createPlannerService({ repository: { candidates: async () => candidates, recheck: async () => true }, routes: fakeRoutes, now: () => referenceTime }).propose("test", "ready-ui-test", requirement);
});
const screen = (proposal: PlannerResult) => renderToStaticMarkup(createElement(components.TripPlannerScreen!, { proposal, onBack: noop, onRegenerate: noop, onSaved: noop }));
describe("real planner UI server rendering", () => {
  it("renders proposal order, selection, day tabs and server checks", () => {
    const html = screen(ready);
    expect(html.indexOf("TEST Điểm đến a")).toBeLessThan(html.indexOf("TEST Điểm đến bb"));
    expect(html).toContain('role="tablist"'); expect(html).toContain('aria-selected="true"');
    expect(html).toContain('role="tabpanel"'); expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("Đề xuất đáp ứng các kiểm tra hiện tại"); expect(html).toContain("Đáp ứng");
    expect(html).toContain("Đang tải bản đồ hành trình"); expect(html).not.toContain("Google Maps");
    expect(html).toContain('/destinations/a');
    expect(html).toContain("Đang kiểm tra bốn điều kiện xác nhận");
  });
  it("missing routes display unknown times and missing data rather than zero travel", async () => {
    const proposal = await createPlannerService({ repository: { candidates: async () => candidates, recheck: async () => true }, routes: { route: async pair => missingLeg(pair, "NO_ROUTE") }, now: () => referenceTime }).propose("test", "missing-ui-test", requirement);
    const html = screen(proposal); expect(html).toContain("Chưa xác định"); expect(html).toContain("Chưa đủ dữ liệu");
    expect(html).toContain("Dịch vụ định tuyến hiện chưa cung cấp đủ dữ liệu cho chặng này."); expect(html).not.toContain("0 km");
  });
  it("relative dates remain relative and cannot claim complete verification", async () => {
    const proposal = await createPlannerService({ repository: { candidates: async () => candidates, recheck: async () => true }, routes: fakeRoutes, now: () => referenceTime }).propose("test", "relative-ui-test", { ...requirement, startDate: null });
    const html = screen(proposal); expect(html).toContain("Ngày tương đối"); expect(html).toContain("Đề xuất còn dữ liệu chưa được xác minh");
    expect(html).not.toContain("2027-01-01");
    expect(html).toContain("Chưa thể xác nhận và lưu phương án này");
    expect(html).not.toContain("Đang kiểm tra bốn điều kiện xác nhận");
  });
  it("empty candidates render no fabricated destinations or metrics", async () => {
    const proposal = await createPlannerService({ repository: { candidates: async () => [], recheck: async () => true }, routes: fakeRoutes, now: () => referenceTime }).propose("test", "empty-ui-test", requirement);
    const html = screen(proposal); expect(html).toContain("Chưa đủ điểm đến phù hợp"); expect(html).not.toContain("TEST Điểm đến"); expect(html).not.toContain("Stadia Maps · Ước tính"); expect(html).not.toContain("0 km");
  });
  it("escapes destination text and encodes detail identifiers", () => {
    const proposal = structuredClone(ready); proposal.days[0]!.stops[0]!.destination.name = '<script>alert("x")</script>';
    proposal.days[0]!.stops[0]!.destination.id = "a/b";
    const html = screen(proposal); expect(html).not.toContain("<script>"); expect(html).toContain("&lt;script&gt;"); expect(html).toContain("/destinations/a%2Fb");
  });
  it("loading and technical failure have distinct accessible states", () => {
    const loading = renderToStaticMarkup(createElement(components.PlannerLoadingState!));
    const error = renderToStaticMarkup(createElement(components.PlannerErrorState!, { error: { ok: false, code: "PLANNER_UNAVAILABLE", message: "Dịch vụ tạm thời lỗi" }, onBack: noop, onRetry: noop }));
    expect(loading).toContain('aria-busy="true"'); expect(loading).toContain('role="status"');
    expect(error).toContain('role="alert"'); expect(error).toContain("Thử lại"); expect(error).toContain("Quay lại chỉnh sửa"); expect(error).not.toContain("Chưa đủ dữ liệu");
  });
  it("authentication failure points to login and does not retry anonymously", () => {
    const html = renderToStaticMarkup(createElement(components.PlannerErrorState!, { error: { ok: false, code: "UNAUTHENTICATED", message: "Đăng nhập lại" }, onBack: noop, onRetry: noop }));
    expect(html).toContain("Đăng nhập lại"); expect(html).not.toContain("Thử lại cùng yêu cầu");
  });
  it("unreviewed database configuration offers guidance without a pointless retry", () => {
    const html = renderToStaticMarkup(createElement(components.PlannerErrorState!, { error: { ok: false, code: "PLANNER_NOT_CONFIGURED", message: "Liên hệ quản trị viên" }, onBack: noop, onRetry: noop }));
    expect(html).toContain("Liên hệ quản trị viên"); expect(html).not.toContain("Thử lại cùng yêu cầu");
  });
  it("does not let back or regenerate interrupt a save whose outcome is unresolved", () => {
    const html = renderToStaticMarkup(createElement(PlannerActions, { busy: false, disabled: true, onBack: noop, onRegenerate: noop }));
    expect(html.match(/disabled=""/g)).toHaveLength(2);
  });
  it("announces a confirmed save before navigating to the persisted Trip", () => {
    const events: string[] = [];
    components.completeTripSave("trip/one", (message: string) => events.push(`notice:${message}`), (href: string) => events.push(`navigate:${href}`));
    expect(events).toEqual([
      "notice:Đã lưu chuyến đi thành công.",
      "navigate:/trips",
    ]);
  });
});
