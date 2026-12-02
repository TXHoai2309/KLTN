import { z } from "zod";
import { addressSearchText, communeSchema } from "../destination/address-contract";
import {
  STATIC_PROVINCE_08_SNAPSHOT,
  adminUnitsSnapshotSchema,
  type AdminUnitsSnapshot,
} from "../destination/tuyen-quang-communes.generated";
import { PoliteFetcher } from "../transit-crawler/polite-fetcher";
import type { CrawlerSourceAuditRow, CrawlerSourceDefinition } from "./crawler-contract";

export const ADMIN_UNITS_PROVINCES_URL = "https://production.cas.so/address-kit/latest/provinces";
export const ADMIN_UNITS_COMMUNES_URL = "https://production.cas.so/address-kit/latest/provinces/08/communes";

export const ADMIN_UNITS_SOURCE_DEFINITIONS: readonly CrawlerSourceDefinition[] = [
  {
    sourceKey: "admin-units:province-08-communes",
    kind: "ADMIN_UNITS",
    url: ADMIN_UNITS_COMMUNES_URL,
    label: "Danh mục xã/phường tỉnh Tuyên Quang / Hà Giang (mã 08)",
    adapter: "addresskit-json",
  },
];

export type AdminUnitsSyncResult = {
  snapshot: AdminUnitsSnapshot;
  itemCount: number;
  sourceAudit: CrawlerSourceAuditRow[];
  carriedForwardSources: number;
};

export async function runAdminUnitsSync(options: {
  fetcher: PoliteFetcher;
  previousSnapshot?: AdminUnitsSnapshot | null;
  disabledSourceKeys?: ReadonlySet<string>;
  now?: () => Date;
  onProgress?: (completed: number, total: number, detail: string) => void;
}): Promise<AdminUnitsSyncResult> {
  const now = options.now ?? (() => new Date());
  const prev = options.previousSnapshot ?? STATIC_PROVINCE_08_SNAPSHOT;
  const def = ADMIN_UNITS_SOURCE_DEFINITIONS[0]!;
  const sourceAudit: CrawlerSourceAuditRow[] = [];

  if (options.disabledSourceKeys?.has(def.sourceKey)) {
    sourceAudit.push({
      sourceKey: def.sourceKey,
      kind: "ADMIN_UNITS",
      url: def.url,
      label: def.label,
      adapter: def.adapter,
      status: "DISABLED",
      httpStatus: null,
      fetchedAt: now().toISOString(),
      contentHash: null,
      extractedCount: 0,
      carriedForward: false,
      detail: "Nguồn đang tắt theo cấu hình Quản trị viên.",
    });
    options.onProgress?.(1, 1, "Bỏ qua nguồn đang tắt.");
    return { snapshot: prev, itemCount: prev.communes.length, sourceAudit, carriedForwardSources: 0 };
  }

  const provRes = await options.fetcher.fetchJson<unknown>(ADMIN_UNITS_PROVINCES_URL);
  const commRes = await options.fetcher.fetchJson<unknown>(ADMIN_UNITS_COMMUNES_URL);

  if (provRes.status === "OK" && commRes.status === "OK") {
    const provParsed = z
      .object({ provinces: z.array(z.object({ code: z.string(), name: z.string() })).max(100) })
      .safeParse(provRes.data);
    const commParsed = z
      .object({ communes: z.array(communeSchema).max(500) })
      .safeParse(commRes.data);

    const validProvince =
      provParsed.success
      && provParsed.data.provinces.some(
        p => p.code === "08" && addressSearchText(p.name) === "tinh tuyen quang",
      );

    if (validProvince && commParsed.success && commParsed.data.communes.length > 0) {
      const uniqueCodes = new Set(commParsed.data.communes.map(c => c.code));
      if (uniqueCodes.size === commParsed.data.communes.length) {
        const snapshot = adminUnitsSnapshotSchema.parse({
          schemaVersion: "1.0",
          capturedAt: commRes.fetchedAt,
          sourceUrl: ADMIN_UNITS_COMMUNES_URL,
          provinceCode: "08",
          provinceName: "Tỉnh Tuyên Quang",
          communes: commParsed.data.communes,
        });
        sourceAudit.push({
          sourceKey: def.sourceKey,
          kind: "ADMIN_UNITS",
          url: def.url,
          label: def.label,
          adapter: def.adapter,
          status: "OK",
          httpStatus: commRes.httpStatus,
          fetchedAt: commRes.fetchedAt,
          contentHash: commRes.contentHash,
          extractedCount: snapshot.communes.length,
          carriedForward: false,
          detail: `Đồng bộ thành công ${snapshot.communes.length} xã/phường tỉnh 08.`,
        });
        options.onProgress?.(1, 1, `${snapshot.communes.length} xã/phường tỉnh 08`);
        return { snapshot, itemCount: snapshot.communes.length, sourceAudit, carriedForwardSources: 0 };
      }
    }
  }

  const failDetail = commRes.status !== "OK" && "detail" in commRes ? commRes.detail : "SYNC_VALIDATION_FAILED";
  sourceAudit.push({
    sourceKey: def.sourceKey,
    kind: "ADMIN_UNITS",
    url: def.url,
    label: def.label,
    adapter: def.adapter,
    status: "CARRIED_FORWARD",
    httpStatus: commRes.httpStatus ?? null,
    fetchedAt: now().toISOString(),
    contentHash: null,
    extractedCount: prev.communes.length,
    carriedForward: true,
    detail: `Giữ nguyên bản chụp ${prev.communes.length} xã/phường trước đó (${failDetail}).`,
  });
  options.onProgress?.(1, 1, `Giữ nguyên ${prev.communes.length} xã/phường cũ`);
  return { snapshot: prev, itemCount: prev.communes.length, sourceAudit, carriedForwardSources: 1 };
}
