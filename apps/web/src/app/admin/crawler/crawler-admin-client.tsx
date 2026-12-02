"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Building2,
  Bus,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Code2,
  Copy,
  Database,
  Download,
  ExternalLink,
  Fuel,
  History,
  Home,
  KeyRound,
  Loader2,
  MapPin,
  Plane,
  Play,
  RefreshCw,
  RotateCcw,
  Settings2,
  Terminal,
  Trash2,
  Utensils,
  X,
} from "lucide-react";
import type {
  CrawlJobRecord,
  CrawlerItemExclusionRecord,
  CrawlerKind,
  CrawlerTarget,
} from "@/modules/crawler/crawler-contract";
import type {
  CrawlerOverview,
  CrawlerStreamEvent,
  MergedSourceRule,
} from "@/modules/crawler/crawler-orchestrator";
import type {
  CrawlerItemOverrideRecord,
  FlightMonthCacheRecord,
} from "@/modules/crawler/crawler-store";
import {
  CrawlerInspectorTable,
  type ExclusionActionTarget,
  type PinOverrideActionTarget,
} from "./crawler-inspector-table";

type SnapshotInspectionPayload = {
  kind: CrawlerKind;
  label: string;
  source: "DB" | "STATIC_FALLBACK";
  snapshotId: string | null;
  version: number | null;
  isActive: boolean;
  itemCount: number;
  sourceCount: number;
  crawledAt: string;
  staleness: {
    crawledAt: string;
    ageDays: number;
    thresholdDays: number;
    isStale: boolean;
  };
  payload: unknown;
  exclusions: CrawlerItemExclusionRecord[];
  overrides?: CrawlerItemOverrideRecord[];
  flightMonthCaches?: FlightMonthCacheRecord[];
  retainedSnapshots: Array<{
    id: string;
    version: number;
    isActive: boolean;
    itemCount: number;
    sourceCount: number;
    crawledAt: string;
    jobId: string;
  }>;
};

type LogEntry = {
  id: number;
  level: "info" | "ok" | "warn" | "error";
  kind?: CrawlerKind;
  message: string;
  at: string;
};

const INSPECTOR_TABS: Array<{ kind: CrawlerKind; label: string; icon: typeof Bus }> = [
  { kind: "TRANSIT", label: "Xe & Tàu", icon: Bus },
  { kind: "LODGING", label: "Homestay", icon: Home },
  { kind: "FLIGHTS", label: "Vé máy bay", icon: Plane },
  { kind: "DINING", label: "Ẩm thực & Cà phê", icon: Utensils },
  { kind: "ACTIVITIES", label: "Điểm check-in phụ", icon: MapPin },
  { kind: "RENTALS", label: "Thuê xe Hà Giang", icon: KeyRound },
  { kind: "FUEL", label: "Giá xăng", icon: Fuel },
  { kind: "ADMIN_UNITS", label: "Xã/Phường 08", icon: Building2 },
];

function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function fmtTimeVn(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(11, 19);
  return d.toLocaleTimeString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function fmtDuration(startIso: string, endIso: string | null): string {
  if (!endIso) return "Đang chạy…";
  const ms = Math.max(0, Date.parse(endIso) - Date.parse(startIso));
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec}s`;
  return `${Math.floor(sec / 60)}p ${sec % 60}s`;
}

export default function CrawlerAdminClient() {
  const [overview, setOverview] = useState<CrawlerOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  // Live SSE runner state
  const [runningTarget, setRunningTarget] = useState<CrawlerTarget | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [logPanelVisible, setLogPanelVisible] = useState(false);
  const [logPanelCollapsed, setLogPanelCollapsed] = useState(false);
  const [progress, setProgress] = useState<{ kind: CrawlerKind; completed: number; total: number; detail: string } | null>(null);
  const logSeqRef = useRef(0);
  const consoleEndRef = useRef<HTMLDivElement | null>(null);

  // Main workbench section tab
  const [mainTab, setMainTab] = useState<"inspector" | "sources" | "history">("inspector");

  // Data Inspector state (Ticket 09)
  const [inspectorKind, setInspectorKind] = useState<CrawlerKind>("LODGING");
  const [selectedVersion, setSelectedVersion] = useState<number | null>(null);
  const [inspection, setInspection] = useState<SnapshotInspectionPayload | null>(null);
  const [inspectionLoading, setInspectionLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [groupFilter, setGroupFilter] = useState("ALL");
  const [showRawJson, setShowRawJson] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);
  const [mutatingKey, setMutatingKey] = useState<string | null>(null);
  const [sourceKindFilter, setSourceKindFilter] = useState<string>("ALL");

  // Crawl History detail drawer (Ticket 08)
  const [selectedJob, setSelectedJob] = useState<CrawlJobRecord | null>(null);

  // Admin manual Google Maps pin override modal (ADR-72)
  const [editingPin, setEditingPin] = useState<PinOverrideActionTarget | null>(null);
  const [pinUrl, setPinUrl] = useState("");
  const [pinLat, setPinLat] = useState("");
  const [pinLng, setPinLng] = useState("");
  const [pinNote, setPinNote] = useState("");
  const [pinSaving, setPinSaving] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/crawler/overview", { cache: "no-store" });
      const json = (await res.json()) as { success: boolean; data?: CrawlerOverview; error?: { message: string } };
      if (!res.ok || !json.success || !json.data) {
        throw new Error(json.error?.message ?? "Không tải được tổng quan crawler.");
      }
      setOverview(json.data);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Không tải được tổng quan crawler.");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadInspection = useCallback(async (kind: CrawlerKind, version: number | null) => {
    setInspectionLoading(true);
    try {
      const params = new URLSearchParams({ kind });
      if (version != null) params.set("version", String(version));
      const res = await fetch(`/api/admin/crawler/snapshot?${params.toString()}`, { cache: "no-store" });
      const json = (await res.json()) as { success: boolean; data?: SnapshotInspectionPayload; error?: { message: string } };
      if (!res.ok || !json.success || !json.data) {
        throw new Error(json.error?.message ?? "Không tải được snapshot.");
      }
      setInspection(json.data);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Không tải được snapshot.");
    } finally {
      setInspectionLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    setGroupFilter("ALL");
    setSearchQuery("");
    void loadInspection(inspectorKind, selectedVersion);
  }, [inspectorKind, selectedVersion, loadInspection]);

  useEffect(() => {
    if (logPanelVisible && !logPanelCollapsed) {
      consoleEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [logs, logPanelVisible, logPanelCollapsed]);

  useEffect(() => {
    if (!showRawJson && !selectedJob && !editingPin) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowRawJson(false);
        setSelectedJob(null);
        setEditingPin(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showRawJson, selectedJob, editingPin]);

  const appendLog = useCallback((level: LogEntry["level"], message: string, kind?: CrawlerKind, at?: string) => {
    // Capture incremented sequence synchronously before React batches state updaters across multi-frame SSE chunks.
    const nextId = ++logSeqRef.current;
    const timestamp = at ?? new Date().toISOString();
    setLogs(prev => [
      ...prev.slice(-240),
      { id: nextId, level, kind, message, at: timestamp },
    ]);
  }, []);

  const triggerCrawl = async (target: CrawlerTarget) => {
    if (runningTarget) return;
    setBannerError(null);
    setBannerSuccess(null);
    setRunningTarget(target);
    setProgress(null);
    setLogs([]);
    setLogPanelVisible(true);
    setLogPanelCollapsed(false);
    appendLog("info", `Gửi lệnh thu thập mục tiêu "${target}"…`);

    const idempotencyKey =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `crawl-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    try {
      const res = await fetch("/api/admin/crawler/run", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({ target }),
      });

      if (!res.ok) {
        const errJson = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        const msg = errJson?.error?.message ?? `Yêu cầu bị từ chối (HTTP ${res.status}).`;
        setBannerError(msg);
        appendLog("error", msg);
        setRunningTarget(null);
        return;
      }

      if (!res.body) {
        throw new Error("Trình duyệt không nhận được luồng sự kiện SSE.");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";

        for (const frame of frames) {
          const dataLine = frame
            .split("\n")
            .find(line => line.startsWith("data: "));
          if (!dataLine) continue;
          let ev: CrawlerStreamEvent;
          try {
            ev = JSON.parse(dataLine.slice(6)) as CrawlerStreamEvent;
          } catch {
            continue;
          }

          if (ev.type === "started") {
            appendLog(
              "info",
              ev.replayed
                ? `Phát hiện Idempotency-Key trùng — sử dụng kết quả job ${ev.jobId}.`
                : `Khởi chạy job ${ev.jobId} cho ${ev.kinds.join(", ")}.`,
              undefined,
              ev.at,
            );
          } else if (ev.type === "log") {
            appendLog(ev.level, ev.message, ev.kind, ev.at);
          } else if (ev.type === "progress") {
            setProgress({ kind: ev.kind, completed: ev.completed, total: ev.total, detail: ev.detail });
          } else if (ev.type === "kind_done") {
            appendLog(
              ev.published ? "ok" : "warn",
              ev.published
                ? `[${ev.kind}] Đã xuất bản v${ev.version} (${ev.itemCount} mục${ev.carriedForwardSources > 0 ? `, giữ lại ${ev.carriedForwardSources} nguồn cũ` : ""}).`
                : `[${ev.kind}] Giữ nguyên bản cũ: ${ev.note}`,
              ev.kind,
              ev.at,
            );
          } else if (ev.type === "done") {
            const okMsg = `Hoàn tất job ${ev.job.id}: ${ev.job.sourcesOk}/${ev.job.sourcesTotal} nguồn OK, ${ev.job.itemCount} mục.`;
            appendLog("ok", okMsg, undefined, ev.at);
            setBannerSuccess(okMsg);
          } else if (ev.type === "error") {
            appendLog("error", ev.message, undefined, ev.at);
            setBannerError(ev.message);
          }
        }
      }

      await Promise.all([loadOverview(), loadInspection(inspectorKind, null)]);
      setSelectedVersion(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Kết nối SSE bị gián đoạn.";
      setBannerError(msg);
      appendLog("error", msg);
    } finally {
      setRunningTarget(null);
    }
  };

  const handleToggleSource = async (rule: MergedSourceRule) => {
    setMutatingKey(rule.sourceKey);
    setBannerError(null);
    try {
      const res = await fetch("/api/admin/crawler/sources", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sourceKey: rule.sourceKey, enabled: !rule.enabled }),
      });
      const json = (await res.json()) as { success: boolean; error?: { message: string } };
      if (!res.ok || !json.success) {
        throw new Error(json.error?.message ?? "Không cập nhật được trạng thái nguồn.");
      }
      setBannerSuccess(`${!rule.enabled ? "Đã bật" : "Đã tắt"} nguồn "${rule.label}".`);
      await loadOverview();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Lỗi cập nhật nguồn.");
    } finally {
      setMutatingKey(null);
    }
  };

  const handleToggleExclusion = async (target: ExclusionActionTarget, isExcluded: boolean) => {
    setMutatingKey(target.itemKey);
    setBannerError(null);
    try {
      const res = await fetch("/api/admin/crawler/exclusions", {
        method: isExcluded ? "DELETE" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          isExcluded
            ? { kind: inspectorKind, itemKey: target.itemKey }
            : { kind: inspectorKind, itemKey: target.itemKey, itemLabel: target.itemLabel, reason: "Ẩn từ Admin Data Inspector" },
        ),
      });
      const json = (await res.json()) as { success: boolean; error?: { message: string } };
      if (!res.ok || !json.success) {
        throw new Error(json.error?.message ?? "Không cập nhật được danh sách ẩn.");
      }
      setBannerSuccess(isExcluded ? `Đã hiển thị lại "${target.itemLabel}".` : `Đã ẩn "${target.itemLabel}" khỏi gợi ý du khách.`);
      await Promise.all([loadOverview(), loadInspection(inspectorKind, selectedVersion)]);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Lỗi cập nhật mục ẩn.");
    } finally {
      setMutatingKey(null);
    }
  };

  const handleRollback = async (kind: CrawlerKind, snapshotId: string, version: number) => {
    setMutatingKey(snapshotId);
    setBannerError(null);
    try {
      const res = await fetch("/api/admin/crawler/rollback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ kind, snapshotId }),
      });
      const json = (await res.json()) as { success: boolean; error?: { message: string } };
      if (!res.ok || !json.success) {
        throw new Error(json.error?.message ?? "Không thể khôi phục snapshot.");
      }
      setBannerSuccess(`Đã khôi phục ${kind} về phiên bản v${version} và xóa bộ nhớ đệm runtime.`);
      setSelectedVersion(null);
      await Promise.all([loadOverview(), loadInspection(kind, null)]);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Lỗi khôi phục snapshot.");
    } finally {
      setMutatingKey(null);
    }
  };

  const formattedRawJson = useMemo(() => {
    if (!showRawJson || !inspection) return "";
    return JSON.stringify(inspection.payload, null, 2);
  }, [showRawJson, inspection]);

  const handleCopyJson = async () => {
    if (!formattedRawJson || typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(formattedRawJson);
      setCopiedJson(true);
      window.setTimeout(() => setCopiedJson(false), 1800);
    } catch {
      // Clipboard blocked in non-secure context; ignore gracefully.
    }
  };

  const handleDownloadJson = () => {
    if (!formattedRawJson || !inspection) return;
    const blob = new Blob([formattedRawJson], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `crawler-${inspection.kind.toLowerCase()}-${inspection.version ? `v${inspection.version}` : "static"}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const excludedSet = useMemo(() => new Set((inspection?.exclusions ?? []).map(e => e.itemKey)), [inspection]);
  const overrideByKey = useMemo(
    () => new Map((inspection?.overrides ?? []).map(o => [o.itemKey, o])),
    [inspection],
  );
  const overriddenSet = useMemo(() => new Set(overrideByKey.keys()), [overrideByKey]);

  const openEditPin = (target: PinOverrideActionTarget) => {
    const existing = overrideByKey.get(target.itemKey);
    setEditingPin(target);
    setPinUrl(existing?.googleMapsUrl ?? target.currentUrl ?? "");
    setPinLat(existing?.latitude != null ? String(existing.latitude) : "");
    setPinLng(existing?.longitude != null ? String(existing.longitude) : "");
    setPinNote(existing?.note ?? "");
    setPinError(null);
  };

  const handleSavePinOverride = async () => {
    if (!editingPin) return;
    const trimmedUrl = pinUrl.trim();
    if (!trimmedUrl) {
      setPinError("Vui lòng dán đường dẫn Google Maps hợp lệ.");
      return;
    }
    const latText = pinLat.trim();
    const lngText = pinLng.trim();
    let latVal: number | null = null;
    let lngVal: number | null = null;
    if (latText || lngText) {
      latVal = Number(latText);
      lngVal = Number(lngText);
      if (!Number.isFinite(latVal) || !Number.isFinite(lngVal)) {
        setPinError("Tọa độ nhập tay phải là số hợp lệ (hoặc để trống để tự động trích từ link).");
        return;
      }
    }

    setPinSaving(true);
    setPinError(null);
    setBannerError(null);
    try {
      const res = await fetch("/api/admin/crawler/overrides", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: inspectorKind,
          itemKey: editingPin.itemKey,
          itemLabel: editingPin.itemLabel,
          googleMapsUrl: trimmedUrl,
          latitude: latVal,
          longitude: lngVal,
          note: pinNote.trim() || null,
        }),
      });
      const json = (await res.json()) as {
        success: boolean;
        data?: { override?: CrawlerItemOverrideRecord };
        error?: { message: string };
      };
      if (!res.ok || !json.success) {
        throw new Error(json.error?.message ?? "Không lưu được ghim Google Maps.");
      }
      const saved = json.data?.override;
      setBannerSuccess(
        `Đã ghim link Google Maps cho "${editingPin.itemLabel}"${
          saved?.latitude != null && saved?.longitude != null
            ? ` (${saved.latitude.toFixed(5)}, ${saved.longitude.toFixed(5)})`
            : ""
        } — có hiệu lực ngay và giữ nguyên qua các lần thu thập sau.`,
      );
      setEditingPin(null);
      await loadInspection(inspectorKind, selectedVersion);
    } catch (err) {
      setPinError(err instanceof Error ? err.message : "Lỗi lưu ghim Google Maps.");
    } finally {
      setPinSaving(false);
    }
  };

  const handleRemovePinOverride = async () => {
    if (!editingPin) return;
    setPinSaving(true);
    setPinError(null);
    setBannerError(null);
    try {
      const res = await fetch("/api/admin/crawler/overrides", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: inspectorKind,
          itemKey: editingPin.itemKey,
        }),
      });
      const json = (await res.json()) as { success: boolean; error?: { message: string } };
      if (!res.ok || !json.success) {
        throw new Error(json.error?.message ?? "Không gỡ được ghim tay.");
      }
      setBannerSuccess(`Đã gỡ ghim tay cho "${editingPin.itemLabel}" — khôi phục về định vị tự động.`);
      setEditingPin(null);
      await loadInspection(inspectorKind, selectedVersion);
    } catch (err) {
      setPinError(err instanceof Error ? err.message : "Lỗi gỡ ghim tay.");
    } finally {
      setPinSaving(false);
    }
  };

  const filteredSources = useMemo(() => {
    const list = overview?.sources ?? [];
    if (sourceKindFilter === "ALL") return list;
    return list.filter(s => s.kind === sourceKindFilter);
  }, [overview, sourceKindFilter]);

  const latestLog = logs.length > 0 ? logs[logs.length - 1] : null;

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 space-y-5">
      {/* Compact Header */}
      <header className="flex flex-col gap-3 border-b border-border pb-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
            Quản trị dữ liệu · Zero-API Crawler
          </p>
          <h1 className="mt-0.5 text-xl font-bold tracking-tight text-foreground sm:text-2xl">
            Thu thập &amp; Kiểm duyệt Dữ liệu
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Tự động cập nhật hằng ngày lúc 06:00 (giờ VN) · Hỗ trợ xem chi tiết, ẩn mục và khôi phục phiên bản.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={Boolean(runningTarget)}
            onClick={() => void triggerCrawl("DAILY")}
            title="Thu thập Vé máy bay và Giá xăng vùng 2"
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-800 disabled:opacity-50"
          >
            {runningTarget === "DAILY" ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
            Chạy hằng ngày
          </button>
          <button
            type="button"
            disabled={Boolean(runningTarget)}
            onClick={() => void triggerCrawl("ALL")}
            title="Thu thập toàn bộ 7 lĩnh vực dữ liệu công khai"
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3.5 py-2 text-xs font-semibold text-foreground transition hover:bg-muted disabled:opacity-50"
          >
            {runningTarget === "ALL" ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
            Chạy toàn bộ (7)
          </button>
          {(logs.length > 0 || runningTarget) && !logPanelVisible && (
            <button
              type="button"
              onClick={() => {
                setLogPanelVisible(true);
                setLogPanelCollapsed(false);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-600/30 bg-emerald-50/70 px-3 py-2 text-xs font-medium text-emerald-800 transition hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300"
            >
              {runningTarget ? <Loader2 className="size-3.5 animate-spin" /> : <Terminal className="size-3.5" />}
              {runningTarget ? `Đang chạy ${runningTarget}` : `Nhật ký (${logs.length})`}
            </button>
          )}
        </div>
      </header>

      {/* Banners */}
      {bannerError && (
        <div role="alert" className="flex items-start justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-xs text-destructive">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span>{bannerError}</span>
          </div>
          <button type="button" onClick={() => setBannerError(null)} aria-label="Đóng thông báo">
            <X className="size-4" />
          </button>
        </div>
      )}
      {bannerSuccess && (
        <div role="status" className="flex items-start justify-between gap-3 rounded-xl border border-emerald-600/30 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          <div className="flex items-start gap-2">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
            <span>{bannerSuccess}</span>
          </div>
          <button type="button" onClick={() => setBannerSuccess(null)} aria-label="Đóng thông báo">
            <X className="size-4" />
          </button>
        </div>
      )}

      {/* Balanced 4x2 Active Snapshot Status Grid */}
      <section aria-label="Trạng thái snapshot đang hoạt động" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {(overview?.kinds ?? []).map(k => (
          <div key={k.kind} className="flex flex-col justify-between rounded-xl border border-border bg-card p-3.5 shadow-2xs">
            <div>
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-semibold leading-snug text-foreground">{k.label}</span>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    k.staleness.isStale
                      ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300"
                      : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                  }`}
                >
                  {k.staleness.isStale ? `Cũ (${k.staleness.ageDays}d)` : "Mới"}
                </span>
              </div>
              <p className="mt-1.5 text-lg font-bold tabular-nums text-foreground">
                {k.itemCount.toLocaleString("vi-VN")}{" "}
                <span className="text-xs font-normal text-muted-foreground">mục</span>
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {k.source === "DB" && k.activeVersion ? `DB v${k.activeVersion}` : "Bản tĩnh dự phòng"} · {fmtDateTime(k.crawledAt)}
              </p>
            </div>
            <div className="mt-3 flex items-center justify-between border-t border-border/60 pt-2">
              <button
                type="button"
                disabled={Boolean(runningTarget)}
                onClick={() => void triggerCrawl(k.kind)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:underline disabled:opacity-40 dark:text-emerald-400"
              >
                {runningTarget === k.kind ? <Loader2 className="size-3 animate-spin" /> : <Play className="size-3" />}
                {k.kind === "ADMIN_UNITS" ? "Đồng bộ lại" : "Thu thập lại"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMainTab("inspector");
                  setInspectorKind(k.kind);
                  setSelectedVersion(null);
                }}
                className="text-[11px] font-medium text-muted-foreground hover:text-foreground"
              >
                Xem dữ liệu →
              </button>
            </div>
          </div>
        ))}
        {loading && !overview && (
          <div className="col-span-full flex items-center gap-2 rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            Đang tải trạng thái snapshot…
          </div>
        )}
      </section>

      {/* Theme-harmonious Collapsible / Hideable Live SSE Console */}
      {logPanelVisible && (runningTarget || logs.length > 0) && (
        <section
          aria-label="Nhật ký thu thập trực tiếp (SSE)"
          className="overflow-hidden rounded-xl border border-border bg-card shadow-2xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-3.5 py-2">
            <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-foreground">
              <Terminal className="size-3.5 shrink-0 text-emerald-700 dark:text-emerald-400" />
              <span className="shrink-0">Nhật ký thu thập trực tiếp</span>
              {runningTarget ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                  <Loader2 className="size-2.5 animate-spin" />
                  Đang chạy {runningTarget}
                </span>
              ) : (
                <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground tabular-nums">
                  {logs.length} dòng
                </span>
              )}
              {progress && (
                <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-normal text-muted-foreground tabular-nums truncate">
                  <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                    [{progress.kind}] {progress.completed}/{progress.total}
                  </span>
                  <span className="max-w-[260px] truncate">{progress.detail}</span>
                </span>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setLogPanelCollapsed(prev => !prev)}
                className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-[11px] font-medium text-foreground hover:bg-muted"
              >
                {logPanelCollapsed ? <ChevronDown className="size-3" /> : <ChevronUp className="size-3" />}
                {logPanelCollapsed ? "Mở rộng" : "Thu gọn"}
              </button>
              {!runningTarget && logs.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setLogs([]);
                    setProgress(null);
                    setLogPanelVisible(false);
                  }}
                  title="Xóa nhật ký và đóng khung"
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <Trash2 className="size-3" />
                  Xóa
                </button>
              )}
              <button
                type="button"
                onClick={() => setLogPanelVisible(false)}
                title="Ẩn khung nhật ký"
                aria-label="Ẩn khung nhật ký"
                className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-3" />
                Ẩn
              </button>
            </div>
          </div>

          {logPanelCollapsed ? (
            latestLog && (
              <div className="flex items-center gap-2 bg-muted/20 px-3.5 py-2 font-mono text-[11px] text-muted-foreground">
                <span className="shrink-0">[{fmtTimeVn(latestLog.at)}]</span>
                {latestLog.kind && (
                  <span className="shrink-0 font-semibold text-sky-700 dark:text-sky-400">[{latestLog.kind}]</span>
                )}
                <span className="truncate text-foreground">{latestLog.message}</span>
              </div>
            )
          ) : (
            <div className="max-h-56 overflow-y-auto bg-muted/20 dark:bg-zinc-950/60 px-3.5 py-2.5 font-mono text-[11px] leading-relaxed space-y-1">
              {logs.map(entry => (
                <div
                  key={entry.id}
                  className={`break-words [overflow-wrap:anywhere] ${
                    entry.level === "error"
                      ? "text-rose-700 dark:text-rose-400"
                      : entry.level === "warn"
                        ? "text-amber-700 dark:text-amber-300"
                        : entry.level === "ok"
                          ? "text-emerald-700 dark:text-emerald-400"
                          : "text-foreground/85"
                  }`}
                >
                  <span className="text-muted-foreground">[{fmtTimeVn(entry.at)}]</span>{" "}
                  {entry.kind ? <span className="font-semibold text-sky-700 dark:text-sky-400">[{entry.kind}] </span> : null}
                  <span>{entry.message}</span>
                </div>
              ))}
              <div ref={consoleEndRef} />
            </div>
          )}
        </section>
      )}

      {/* Main Workbench Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border">
        <button
          type="button"
          onClick={() => setMainTab("inspector")}
          className={`inline-flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-sm font-semibold transition ${
            mainTab === "inspector"
              ? "border-emerald-700 text-emerald-800 dark:border-emerald-400 dark:text-emerald-300"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          <Database className="size-4" />
          Kiểm tra dữ liệu (8 lĩnh vực)
        </button>
        <button
          type="button"
          onClick={() => setMainTab("sources")}
          className={`inline-flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-sm font-semibold transition ${
            mainTab === "sources"
              ? "border-emerald-700 text-emerald-800 dark:border-emerald-400 dark:text-emerald-300"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          <Settings2 className="size-4" />
          Quản lý nguồn ({overview?.sources.length ?? 0})
        </button>
        <button
          type="button"
          onClick={() => setMainTab("history")}
          className={`inline-flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-sm font-semibold transition ${
            mainTab === "history"
              ? "border-emerald-700 text-emerald-800 dark:border-emerald-400 dark:text-emerald-300"
              : "border-transparent text-muted-foreground hover:text-foreground"
          }`}
        >
          <History className="size-4" />
          Lịch sử chạy ({overview?.recentJobs.length ?? 0})
        </button>
      </div>

      {/* TAB 1: 8-TAB DATA INSPECTOR & ROLLBACK */}
      {mainTab === "inspector" && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Chọn lĩnh vực dữ liệu">
              {INSPECTOR_TABS.map(tab => {
                const Icon = tab.icon;
                const active = inspectorKind === tab.kind;
                return (
                  <button
                    key={tab.kind}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setInspectorKind(tab.kind);
                      setSelectedVersion(null);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                      active
                        ? "bg-emerald-700 text-white"
                        : "border border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
                    }`}
                  >
                    <Icon className="size-3.5" />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* Version Switcher + Rollback + Raw JSON */}
            <div className="flex flex-wrap items-center gap-2">
              {inspection && inspection.retainedSnapshots.length > 0 && (
                <select
                  aria-label="Chọn phiên bản snapshot"
                  value={selectedVersion ?? ""}
                  onChange={e => setSelectedVersion(e.target.value ? Number(e.target.value) : null)}
                  className="h-8 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-foreground"
                >
                  <option value="">Đang hoạt động (Active)</option>
                  {inspection.retainedSnapshots.map(snap => (
                    <option key={snap.id} value={snap.version}>
                      v{snap.version} ({snap.itemCount} mục · {fmtDateTime(snap.crawledAt)}){snap.isActive ? " ★" : ""}
                    </option>
                  ))}
                </select>
              )}

              {inspection && inspection.snapshotId && !inspection.isActive && inspection.version != null && (
                <button
                  type="button"
                  disabled={mutatingKey === inspection.snapshotId}
                  onClick={() => void handleRollback(inspection.kind, inspection.snapshotId!, inspection.version!)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-700 disabled:opacity-50"
                >
                  <RotateCcw className="size-3.5" />
                  Khôi phục v{inspection.version}
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setCopiedJson(false);
                  setShowRawJson(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
              >
                <Code2 className="size-3.5" />
                JSON gốc
              </button>
            </div>
          </div>

          {/* Per-domain Split Inspector Table */}
          <CrawlerInspectorTable
            kind={inspectorKind}
            payload={inspection?.payload ?? null}
            flightMonthCaches={inspection?.flightMonthCaches ?? []}
            loading={inspectionLoading}
            excludedSet={excludedSet}
            overriddenSet={overriddenSet}
            mutatingKey={mutatingKey}
            searchQuery={searchQuery}
            onSearchQueryChange={setSearchQuery}
            groupFilter={groupFilter}
            onGroupFilterChange={setGroupFilter}
            onToggleExclusion={(target, isExcluded) => void handleToggleExclusion(target, isExcluded)}
            onEditPin={openEditPin}
          />
        </section>
      )}

      {/* TAB 2: SOURCE RULES GOVERNANCE */}
      {mainTab === "sources" && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              Nguồn bị tắt sẽ bị bỏ qua ở lần chạy kế tiếp và <strong>không</strong> giữ lại dữ liệu cũ (không carry-forward).
            </p>
            <select
              aria-label="Lọc nguồn theo lĩnh vực"
              value={sourceKindFilter}
              onChange={e => setSourceKindFilter(e.target.value)}
              className="h-8 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-foreground"
            >
              <option value="ALL">Tất cả lĩnh vực ({overview?.sources.length ?? 0})</option>
              <option value="TRANSIT">Xe &amp; Tàu</option>
              <option value="LODGING">Homestay</option>
              <option value="FLIGHTS">Vé máy bay</option>
              <option value="DINING">Ẩm thực &amp; Cà phê</option>
              <option value="ACTIVITIES">Điểm check-in phụ</option>
              <option value="RENTALS">Thuê xe Hà Giang</option>
              <option value="FUEL">Giá xăng</option>
              <option value="ADMIN_UNITS">Xã/Phường 08</option>
            </select>
          </div>
          <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-2xs">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="w-[1%] px-3 py-2.5 font-semibold whitespace-nowrap">Lĩnh vực</th>
                  <th className="px-3 py-2.5 font-semibold">Tên nguồn &amp; URL công khai</th>
                  <th className="w-[1%] px-3 py-2.5 font-semibold whitespace-nowrap">Adapter</th>
                  <th className="w-[1%] px-3 py-2.5 font-semibold whitespace-nowrap">Trạng thái</th>
                  <th className="w-[1%] px-3 py-2.5 font-semibold text-right whitespace-nowrap">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {filteredSources.map(rule => (
                  <tr key={rule.sourceKey} className={rule.enabled ? "hover:bg-muted/20" : "bg-muted/30 opacity-70"}>
                    <td className="w-[1%] px-3 py-2.5 font-semibold whitespace-nowrap text-foreground">{rule.kind}</td>
                    <td className="px-3 py-2.5">
                      <p className="font-medium text-foreground">{rule.label}</p>
                      <a
                        href={rule.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-0.5 inline-flex items-center gap-1 break-all text-[11px] text-emerald-700 hover:underline dark:text-emerald-400"
                      >
                        {rule.url} <ExternalLink className="size-3 shrink-0" />
                      </a>
                    </td>
                    <td className="w-[1%] px-3 py-2.5 font-mono text-[11px] whitespace-nowrap text-muted-foreground">{rule.adapter}</td>
                    <td className="w-[1%] px-3 py-2.5 whitespace-nowrap">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          rule.enabled
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                            : "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
                        }`}
                      >
                        {rule.enabled ? "Đang bật" : "Đã tắt"}
                      </span>
                    </td>
                    <td className="w-[1%] px-3 py-2.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        disabled={mutatingKey === rule.sourceKey}
                        onClick={() => void handleToggleSource(rule)}
                        className="rounded-md border border-border bg-background px-2.5 py-1 text-[11px] font-semibold text-foreground transition hover:bg-muted disabled:opacity-50"
                      >
                        {rule.enabled ? "Tắt nguồn" : "Bật nguồn"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 3: CRAWL HISTORY & AUDIT DRAWER */}
      {mainTab === "history" && (
        <section className="overflow-x-auto rounded-xl border border-border bg-card shadow-2xs">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-[11px] uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">Thời điểm</th>
                <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">Mục tiêu</th>
                <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">Nguồn kích hoạt</th>
                <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">Trạng thái</th>
                <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">OK / Chặn / Lỗi / Giữ cũ</th>
                <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">Mục</th>
                <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">Thời lượng</th>
                <th className="px-3.5 py-2.5 font-semibold text-right whitespace-nowrap">Chi tiết</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {(overview?.recentJobs ?? []).length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-muted-foreground">
                    Chưa có lịch sử chạy nào. Hãy nhấn nút thu thập phía trên để tạo bản chụp đầu tiên.
                  </td>
                </tr>
              ) : (
                (overview?.recentJobs ?? []).map(job => (
                  <tr key={job.id} className="hover:bg-muted/20">
                    <td className="px-3.5 py-2.5 tabular-nums whitespace-nowrap text-foreground">{fmtDateTime(job.startedAt)}</td>
                    <td className="px-3.5 py-2.5 font-semibold whitespace-nowrap text-foreground">{job.target}</td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap text-muted-foreground">{job.trigger}</td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          job.status === "COMPLETED"
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                            : job.status === "RUNNING"
                              ? "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300"
                              : "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300"
                        }`}
                      >
                        {job.status}
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5 tabular-nums whitespace-nowrap">
                      <span className="text-emerald-700 dark:text-emerald-400">{job.sourcesOk}</span>
                      {" / "}
                      <span className="text-amber-700 dark:text-amber-400">{job.sourcesBlocked}</span>
                      {" / "}
                      <span className="text-rose-700 dark:text-rose-400">{job.sourcesError}</span>
                      {" / "}
                      <span className="text-muted-foreground">{job.carriedForwardCount}</span>
                    </td>
                    <td className="px-3.5 py-2.5 font-semibold tabular-nums whitespace-nowrap">{job.itemCount}</td>
                    <td className="px-3.5 py-2.5 tabular-nums whitespace-nowrap text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="size-3" />
                        {fmtDuration(job.startedAt, job.completedAt)}
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setSelectedJob(job)}
                        className="rounded-md border border-border px-2.5 py-1 text-[11px] font-semibold text-foreground hover:bg-muted"
                      >
                        Xem audit
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      )}

      {/* Theme-harmonious Raw JSON Modal */}
      {showRawJson && inspection && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="Dữ liệu JSON gốc của snapshot"
          onClick={() => setShowRawJson(false)}
        >
          <div
            className="flex max-h-[84vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/35 px-4 py-3">
              <div className="flex items-center gap-2 min-w-0">
                <Code2 className="size-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
                <h2 className="truncate text-sm font-bold text-foreground">
                  JSON gốc · {inspection.label}
                </h2>
                <span className="shrink-0 rounded-full border border-border bg-card px-2 py-0.5 text-[10px] font-semibold text-muted-foreground tabular-nums">
                  {inspection.version ? `v${inspection.version}` : "Bản tĩnh"} · {inspection.itemCount} mục
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleCopyJson()}
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-muted"
                >
                  {copiedJson ? (
                    <>
                      <Check className="size-3 text-emerald-700 dark:text-emerald-400" />
                      Đã sao chép
                    </>
                  ) : (
                    <>
                      <Copy className="size-3" />
                      Sao chép
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadJson}
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-muted"
                >
                  <Download className="size-3" />
                  Tải .json
                </button>
                <button
                  type="button"
                  onClick={() => setShowRawJson(false)}
                  className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  aria-label="Đóng"
                >
                  <X className="size-4" />
                </button>
              </div>
            </div>
            <pre className="flex-1 overflow-auto bg-muted/20 dark:bg-zinc-950/75 p-4 font-mono text-[11.5px] leading-relaxed text-foreground dark:text-zinc-200">
              {formattedRawJson}
            </pre>
          </div>
        </div>
      )}

      {/* Crawl History Detail Drawer */}
      {selectedJob && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="Chi tiết lần chạy crawler"
          onClick={() => setSelectedJob(null)}
        >
          <div
            className="flex h-full w-full max-w-2xl flex-col overflow-hidden border-l border-border bg-card shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border bg-muted/30 px-5 py-4">
              <div>
                <h2 className="text-sm font-bold text-foreground">
                  Chi tiết job · {selectedJob.target} ({selectedJob.status})
                </h2>
                <p className="text-xs text-muted-foreground">
                  {selectedJob.id} · Bắt đầu {fmtDateTime(selectedJob.startedAt)} · Thời lượng {fmtDuration(selectedJob.startedAt, selectedJob.completedAt)}
                </p>
              </div>
              <button type="button" onClick={() => setSelectedJob(null)} className="rounded p-1 hover:bg-muted" aria-label="Đóng">
                <X className="size-4" />
              </button>
            </div>
            <div className="flex-1 space-y-5 overflow-y-auto p-5 text-xs">
              {selectedJob.failureReason && (
                <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-destructive">
                  <strong>Lý do lỗi:</strong> {selectedJob.failureReason}
                </div>
              )}

              {/* Diff Summary */}
              {selectedJob.diffSummary && Object.keys(selectedJob.diffSummary).length > 0 && (
                <div className="space-y-2">
                  <h3 className="font-semibold text-foreground">So sánh thay đổi với snapshot trước</h3>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {Object.entries(selectedJob.diffSummary).map(([k, diff]) => (
                      <div key={k} className="rounded-lg border border-border bg-muted/30 p-3">
                        <div className="flex items-center justify-between font-semibold">
                          <span>{k}</span>
                          <span className="tabular-nums">
                            {diff.previousItemCount} → {diff.newItemCount} ({diff.deltaItems >= 0 ? `+${diff.deltaItems}` : diff.deltaItems})
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-muted-foreground">{diff.note}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Per-URL Audit + SHA-256 */}
              <div className="space-y-2">
                <h3 className="font-semibold text-foreground">Audit từng nguồn ({(selectedJob.sourceAudit ?? []).length} URL)</h3>
                <div className="divide-y divide-border rounded-lg border border-border">
                  {(selectedJob.sourceAudit ?? []).map((row, idx) => (
                    <div key={`${row.sourceKey}-${idx}`} className="p-3 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-foreground">{row.label}</span>
                        <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px]">
                          {row.status}{row.httpStatus ? ` (${row.httpStatus})` : ""} · {row.extractedCount} mục
                        </span>
                      </div>
                      <p className="text-[11px] text-muted-foreground">{row.detail}</p>
                      <div className="flex flex-wrap items-center gap-3 text-[10px] font-mono text-muted-foreground">
                        <a href={row.url} target="_blank" rel="noopener noreferrer" className="break-all text-emerald-700 hover:underline dark:text-emerald-400">
                          {row.url} ↗
                        </a>
                        {row.contentHash && <span>SHA-256: {row.contentHash.slice(0, 16)}…</span>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Summary Log */}
              {selectedJob.summaryLog && (
                <div className="space-y-2">
                  <h3 className="font-semibold text-foreground">Nhật ký tóm tắt (summaryLog)</h3>
                  <pre className="max-h-60 overflow-auto rounded-lg border border-border bg-muted/25 dark:bg-zinc-950/60 p-3 font-mono text-[11px] text-foreground dark:text-zinc-200 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                    {selectedJob.summaryLog}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ADMIN MANUAL GOOGLE MAPS PIN OVERRIDE MODAL (ADR-72) */}
      {editingPin && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => !pinSaving && setEditingPin(null)}
        >
          <div
            className="w-full max-w-lg overflow-hidden rounded-xl border border-border bg-card shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-border bg-muted/30 px-5 py-3.5">
              <div className="min-w-0">
                <h2 className="truncate text-sm font-bold text-foreground">
                  Ghim link Google Maps chính chủ
                </h2>
                <p className="mt-0.5 truncate text-xs text-muted-foreground">
                  {editingPin.itemLabel}
                </p>
              </div>
              <button
                type="button"
                disabled={pinSaving}
                onClick={() => setEditingPin(null)}
                className="rounded p-1 hover:bg-muted disabled:opacity-50"
                aria-label="Đóng"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="space-y-3.5 p-5 text-xs">
              <p className="rounded-lg border border-emerald-600/25 bg-emerald-50/60 px-3 py-2 text-[11px] leading-relaxed text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
                Dán trực tiếp link từ thanh địa chỉ Google Maps (<code>google.com/maps/place/...</code>) hoặc link chia sẻ rút gọn (<code>maps.app.goo.gl/...</code>). Hệ thống tự giải mã link, trích tọa độ Hà Giang và <strong>giữ nguyên ghim này xuyên qua mọi lần thu thập sau</strong>.
              </p>

              {pinError && (
                <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-destructive">
                  {pinError}
                </div>
              )}

              <div className="space-y-1">
                <label className="block font-semibold text-foreground" htmlFor="crawler-pin-url">
                  Đường dẫn Google Maps chính chủ *
                </label>
                <input
                  id="crawler-pin-url"
                  type="url"
                  value={pinUrl}
                  onChange={e => setPinUrl(e.target.value)}
                  placeholder="https://www.google.com/maps/place/... hoặc https://maps.app.goo.gl/..."
                  className="h-9 w-full rounded-lg border border-border bg-background px-3 font-mono text-[11px] text-foreground placeholder:text-muted-foreground"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block font-medium text-foreground" htmlFor="crawler-pin-lat">
                    Vĩ độ (tùy chọn — tự trích từ link)
                  </label>
                  <input
                    id="crawler-pin-lat"
                    type="text"
                    inputMode="decimal"
                    value={pinLat}
                    onChange={e => setPinLat(e.target.value)}
                    placeholder={editingPin.latitude != null ? editingPin.latitude.toFixed(5) : "23.27830"}
                    className="h-8 w-full rounded-lg border border-border bg-background px-2.5 font-mono text-[11px] text-foreground placeholder:text-muted-foreground"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block font-medium text-foreground" htmlFor="crawler-pin-lng">
                    Kinh độ (tùy chọn — tự trích từ link)
                  </label>
                  <input
                    id="crawler-pin-lng"
                    type="text"
                    inputMode="decimal"
                    value={pinLng}
                    onChange={e => setPinLng(e.target.value)}
                    placeholder={editingPin.longitude != null ? editingPin.longitude.toFixed(5) : "105.36140"}
                    className="h-8 w-full rounded-lg border border-border bg-background px-2.5 font-mono text-[11px] text-foreground placeholder:text-muted-foreground"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block font-medium text-foreground" htmlFor="crawler-pin-note">
                  Ghi chú (tùy chọn)
                </label>
                <input
                  id="crawler-pin-note"
                  type="text"
                  value={pinNote}
                  onChange={e => setPinNote(e.target.value)}
                  placeholder="Ví dụ: Đã kiểm tra ghim chính chủ Google Maps"
                  className="h-8 w-full rounded-lg border border-border bg-background px-2.5 text-xs text-foreground placeholder:text-muted-foreground"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                <div>
                  {overriddenSet.has(editingPin.itemKey) && (
                    <button
                      type="button"
                      disabled={pinSaving}
                      onClick={() => void handleRemovePinOverride()}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-600/35 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-50 dark:bg-rose-950/50 dark:text-rose-300"
                    >
                      <Trash2 className="size-3.5" />
                      Gỡ ghim tay
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={pinSaving}
                    onClick={() => setEditingPin(null)}
                    className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-medium text-foreground hover:bg-muted disabled:opacity-50"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={pinSaving}
                    onClick={() => void handleSavePinOverride()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    {pinSaving && <Loader2 className="size-3.5 animate-spin" />}
                    Lưu ghim Maps
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
