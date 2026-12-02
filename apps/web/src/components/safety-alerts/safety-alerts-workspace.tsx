"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Route } from "next";
import { Camera, CheckCircle2, ExternalLink, ImagePlus, Info, MapPin, PhoneCall, Plus, RotateCcw, Shield, ShieldAlert, X } from "lucide-react";
import DestinationMap from "@/components/map/destination-map";
import type { PublicLocation } from "@/modules/destination/public-destination-list";
import { authClient } from "@/lib/auth-client";
import { buildAuthLoginHref } from "@/lib/auth-return-to";
import { compressImageIfNeeded } from "@/lib/client-image-compress";
import {
  buildGoogleMapsDirectionsUrl,
  haversineKm,
  parseBrowserGeolocationCoords,
  roundDistanceKm,
} from "@/modules/safety-alerts/safety-alert-geo";
import {
  ROAD_SAFETY_ALERT_CATEGORIES,
  ROAD_SAFETY_CATEGORY_LABELS,
  type NearbyRescueResponse,
  type RoadSafetyAlertCategoryValue,
  type SafetyAlertItem,
  type SafetyAlertListResponse,
} from "@/modules/safety-alerts/safety-alert-contract";
import { ReportRoadAlertDialog, type ReportDestinationOption } from "./report-road-alert-dialog";
import "./safety-alerts.css";

interface SafetyAlertsWorkspaceProps {
  initialData: SafetyAlertListResponse;
  destinations: readonly ReportDestinationOption[];
}

function formatClockDateVi(iso: string): string {
  return new Intl.DateTimeFormat("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit",
    timeZone: "Asia/Ho_Chi_Minh",
  }).format(new Date(iso));
}

export function SafetyAlertsWorkspace({ initialData, destinations }: SafetyAlertsWorkspaceProps) {
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const isSignedIn = Boolean(session?.user?.id);

  const [data, setData] = useState<SafetyAlertListResponse>(initialData);
  const [selectedCategory, setSelectedCategory] = useState<RoadSafetyAlertCategoryValue | "ALL">("ALL");
  const [statusFilter, setStatusFilter] = useState<"ACTIVE" | "RESOLVED">("ACTIVE");
  const [mobileView, setMobileView] = useState<"list" | "map">("list");
  const [selectedAlertId, setSelectedAlertId] = useState<string | null>(initialData.items[0]?.id ?? null);
  const [reportOpen, setReportOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [rescueByAlert, setRescueByAlert] = useState<Record<string, { loading: boolean; data?: NearbyRescueResponse; error?: string }>>({});
  const [rescueFormAlertId, setRescueFormAlertId] = useState<string | null>(null);
  const [rescueNoteDraft, setRescueNoteDraft] = useState("");
  const [confirmUnsetRescueId, setConfirmUnsetRescueId] = useState<string | null>(null);
  const [viewerCoords, setViewerCoords] = useState<{ latitude: number; longitude: number } | null>(null);
  const [softConfirmVote, setSoftConfirmVote] = useState<{
    alertId: string;
    kind: "STILL_ACTIVE" | "REOPEN";
    distanceKm: number | null;
  } | null>(null);
  const [resolveModal, setResolveModal] = useState<{
    alert: SafetyAlertItem;
    distanceKm: number | null;
  } | null>(null);
  const [resolveImageUrl, setResolveImageUrl] = useState<string | null>(null);
  const [resolveUploading, setResolveUploading] = useState(false);
  const [resolveUploadError, setResolveUploadError] = useState<string | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const lastDataJsonRef = useRef<string>(JSON.stringify(initialData));
  const lastSilentSyncAtRef = useRef<number>(0);

  // Keep Header active alert pill immediately synced whenever workspace data updates.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("kltn:safety-alerts-count", { detail: data.totalActive }));
  }, [data.totalActive]);

  const reload = useCallback(
    async (
      nextStatus: "ACTIVE" | "RESOLVED",
      nextCategory: RoadSafetyAlertCategoryValue | "ALL",
      options?: { silent?: boolean },
    ) => {
      const silent = Boolean(options?.silent);
      if (silent) {
        const nowMs = Date.now();
        if (nowMs - lastSilentSyncAtRef.current < 2_500) return;
        lastSilentSyncAtRef.current = nowMs;
      } else {
        setLoading(true);
        setFeedbackError(null);
      }
      try {
        const qs = new URLSearchParams({ status: nextStatus });
        if (nextCategory !== "ALL") qs.set("category", nextCategory);
        const res = await fetch(`/api/safety-alerts?${qs.toString()}`, { credentials: "same-origin", cache: "no-store" });
        const json = (await res.json()) as { success: boolean; data?: SafetyAlertListResponse };
        if (res.ok && json.success && json.data) {
          const serialized = JSON.stringify(json.data);
          if (silent && serialized === lastDataJsonRef.current) return;
          lastDataJsonRef.current = serialized;
          setData(json.data);
          setSelectedAlertId((prev) => (json.data!.items.some((i) => i.id === prev) ? prev : (json.data!.items[0]?.id ?? null)));
        }
      } catch {
        // Silent background sync fails quietly without disrupting interaction.
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [],
  );

  // Live background sync (10s while tab visible + immediate refresh on window focus / tab switch).
  useEffect(() => {
    const syncNow = () => {
      if (document.visibilityState === "visible") {
        void reload(statusFilter, selectedCategory, { silent: true });
      }
    };
    const timer = window.setInterval(syncNow, 10_000);
    window.addEventListener("focus", syncNow);
    document.addEventListener("visibilitychange", syncNow);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", syncNow);
      document.removeEventListener("visibilitychange", syncNow);
    };
  }, [reload, statusFilter, selectedCategory]);

  // Soft proximity awareness: read GPS quietly only when permission is already granted (zero unexpected popup).
  useEffect(() => {
    if (!isSignedIn || typeof navigator === "undefined" || !navigator.geolocation) return;
    let cancelled = false;
    const readQuietGps = () => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (cancelled) return;
          const parsed = parseBrowserGeolocationCoords(pos?.coords);
          if (parsed) setViewerCoords({ latitude: parsed.latitude, longitude: parsed.longitude });
        },
        () => {},
        { enableHighAccuracy: false, timeout: 6_000, maximumAge: 60_000 },
      );
    };
    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: "geolocation" as PermissionName })
        .then((perm) => {
          if (!cancelled && perm.state === "granted") readQuietGps();
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [isSignedIn]);

  // Close resolve popup on Escape (when lightbox is not open and not actively uploading/submitting).
  useEffect(() => {
    if (!resolveModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (lightboxUrl) {
          setLightboxUrl(null);
          return;
        }
        if (!resolveUploading && actionBusyId !== `${resolveModal.alert.id}:RESOLVED`) {
          setResolveModal(null);
          setResolveImageUrl(null);
          setResolveUploadError(null);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [resolveModal, resolveUploading, actionBusyId, lightboxUrl]);

  function closeResolveModal() {
    if (resolveUploading || (resolveModal && actionBusyId === `${resolveModal.alert.id}:RESOLVED`)) return;
    setResolveModal(null);
    setResolveImageUrl(null);
    setResolveUploadError(null);
  }

  function requireSignInOr(action: () => void) {
    if (!isSignedIn) {
      router.push(buildAuthLoginHref("/safety-alerts") as Route);
      return;
    }
    action();
  }

  async function handleResolveImagePick(event: React.ChangeEvent<HTMLInputElement>) {
    const picked = event.target.files?.[0];
    event.target.value = "";
    if (!picked) return;
    setResolveUploading(true);
    setResolveUploadError(null);
    try {
      const compressed = await compressImageIfNeeded(picked);
      if (compressed.size > 4 * 1024 * 1024) {
        setResolveUploadError("Ảnh sau khi nén vẫn vượt quá 4 MB. Vui lòng chọn ảnh nhẹ hơn.");
        return;
      }
      const fd = new FormData();
      fd.append("file", compressed);
      const res = await fetch("/api/safety-alerts/images", {
        method: "POST",
        credentials: "same-origin",
        body: fd,
      });
      const json = (await res.json()) as { success: boolean; data?: { url: string }; error?: { message: string } };
      if (!res.ok || !json.success || !json.data?.url) {
        setResolveUploadError(json.error?.message ?? "Không tải được ảnh xác nhận.");
        return;
      }
      setResolveImageUrl(json.data.url);
    } catch {
      setResolveUploadError("Mất kết nối khi tải ảnh. Vui lòng thử lại.");
    } finally {
      setResolveUploading(false);
    }
  }

  async function submitVoteNow(
    alert: SafetyAlertItem,
    kind: "STILL_ACTIVE" | "RESOLVED" | "REOPEN",
    resolvedImg?: string | null,
  ) {
    if (kind === "RESOLVED" && !resolvedImg) {
      setResolveUploadError("Vui lòng chụp hoặc chọn ảnh xác nhận đường đã thông.");
      return;
    }
    setActionBusyId(`${alert.id}:${kind}`);
    setFeedbackError(null);
    setResolveUploadError(null);
    try {
      const res = await fetch(`/api/safety-alerts/${encodeURIComponent(alert.id)}/vote`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify(
          kind === "RESOLVED" ? { kind, resolvedImageUrl: resolvedImg } : { kind },
        ),
      });
      const json = (await res.json()) as { success: boolean; data?: SafetyAlertItem; error?: { message: string } };
      if (!res.ok || !json.success) {
        const msg = json.error?.message ?? "Không thể gửi xác nhận.";
        if (kind === "RESOLVED") setResolveUploadError(msg);
        else setFeedbackError(msg);
        return;
      }
      setSoftConfirmVote(null);
      setResolveModal(null);
      setResolveImageUrl(null);
      await reload(statusFilter, selectedCategory);
    } finally {
      setActionBusyId(null);
    }
  }

  async function handleVote(alert: SafetyAlertItem, kind: "STILL_ACTIVE" | "RESOLVED" | "REOPEN") {
    requireSignInOr(async () => {
      const distKm = viewerCoords
        ? roundDistanceKm(haversineKm(viewerCoords, { latitude: alert.latitude, longitude: alert.longitude }))
        : null;
      // Open dedicated popup modal for RESOLVED (with required road-cleared photo proof).
      if (kind === "RESOLVED") {
        setSoftConfirmVote(null);
        setResolveImageUrl(null);
        setResolveUploadError(null);
        setResolveModal({ alert, distanceKm: distKm });
        return;
      }
      // Lightweight inline confirmation for REOPEN.
      if (kind === "REOPEN") {
        setSoftConfirmVote({ alertId: alert.id, kind: "REOPEN", distanceKm: distKm });
        return;
      }
      // Soft proximity check for STILL_ACTIVE when viewer GPS is > 20 km away.
      if (!alert.canInstantResolve && distKm !== null && distKm > 20) {
        setSoftConfirmVote({ alertId: alert.id, kind: "STILL_ACTIVE", distanceKm: distKm });
        return;
      }
      await submitVoteNow(alert, kind);
    });
  }

  async function handleAdminHide(alert: SafetyAlertItem) {
    const reason = window.prompt("Nhập lý do ẩn cảnh báo vi phạm (tối thiểu 3 ký tự):");
    if (!reason || reason.trim().length < 3) return;
    setActionBusyId(`${alert.id}:hide`);
    setFeedbackError(null);
    try {
      const res = await fetch(`/api/safety-alerts/${encodeURIComponent(alert.id)}/hide`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const json = (await res.json()) as { success: boolean; error?: { message: string } };
      if (!res.ok || !json.success) {
        setFeedbackError(json.error?.message ?? "Không thể ẩn cảnh báo.");
        return;
      }
      await reload(statusFilter, selectedCategory);
    } finally {
      setActionBusyId(null);
    }
  }

  async function handleUpdateRescueStatus(alert: SafetyAlertItem, contacted: boolean, note?: string) {
    requireSignInOr(async () => {
      setActionBusyId(`${alert.id}:rescue-status`);
      setFeedbackError(null);
      try {
        const res = await fetch(`/api/safety-alerts/${encodeURIComponent(alert.id)}/rescue-status`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json", "Idempotency-Key": crypto.randomUUID() },
          body: JSON.stringify({
            contacted,
            ...(contacted && note?.trim() ? { note: note.trim() } : {}),
          }),
        });
        const json = (await res.json()) as { success: boolean; error?: { message: string } };
        if (!res.ok || !json.success) {
          setFeedbackError(json.error?.message ?? "Không cập nhật được trạng thái gọi cứu hộ.");
          return;
        }
        setRescueFormAlertId(null);
        setRescueNoteDraft("");
        setConfirmUnsetRescueId(null);
        await reload(statusFilter, selectedCategory);
      } finally {
        setActionBusyId(null);
      }
    });
  }

  async function handleLoadRescue(alert: SafetyAlertItem) {
    requireSignInOr(async () => {
      setRescueByAlert((prev) => ({ ...prev, [alert.id]: { loading: true } }));
      try {
        const res = await fetch(`/api/safety-alerts/${encodeURIComponent(alert.id)}/nearby-rescue`, {
          credentials: "same-origin",
          cache: "no-store",
        });
        const json = (await res.json()) as { success: boolean; data?: NearbyRescueResponse; error?: { message: string } };
        if (!res.ok || !json.success || !json.data) {
          setRescueByAlert((prev) => ({ ...prev, [alert.id]: { loading: false, error: json.error?.message ?? "Chưa tra cứu được điểm cứu hộ." } }));
          return;
        }
        setRescueByAlert((prev) => ({ ...prev, [alert.id]: { loading: false, data: json.data } }));
      } catch {
        setRescueByAlert((prev) => ({ ...prev, [alert.id]: { loading: false, error: "Mất kết nối khi tìm điểm cứu hộ." } }));
      }
    });
  }

  // Project each individual alert coordinate onto the map without merging GPS coordinates.
  // Keep deterministic item order (never re-sort by selectedAlertId) so clicking cards never remounts the map.
  const mapLocations = useMemo<PublicLocation[]>(() => {
    return data.items.map((a) => ({
      id: a.id,
      name: `${a.customTitle || a.categoryLabel} (${a.severity === "HIGH" ? "Nguy hiểm" : "Lưu ý"})`,
      area: a.destination ? `${a.destination.name} · ${a.destination.area}` : `${a.latitude.toFixed(4)}, ${a.longitude.toFixed(4)}`,
      category: a.categoryLabel,
      latitude: a.latitude,
      longitude: a.longitude,
    }));
  }, [data.items]);

  return (
    <main className="sa-page" lang="vi">
      <div className="sa-container">
        <header className="sa-header">
          <div>
            <h1 className="sa-title">Cảnh báo đường đèo Hà Giang</h1>
            <p className="sa-subtitle">
              Báo cáo cộng đồng theo đúng tọa độ thực · Chỉ mang tính lưu ý khi di chuyển, không chặn lưu lịch trình
            </p>
          </div>
          <button
            type="button"
            className="sa-btn sa-btn-primary"
            onClick={() => requireSignInOr(() => setReportOpen(true))}
          >
            <Plus size={16} aria-hidden="true" />
            Báo tình trạng đường
          </button>
        </header>

        <section className="sa-controls" aria-label="Bộ lọc cảnh báo">
          <div className="sa-chip-row" role="tablist" aria-label="Lọc theo loại cảnh báo">
            <button
              type="button"
              role="tab"
              aria-selected={selectedCategory === "ALL"}
              className={`sa-chip ${selectedCategory === "ALL" ? "is-active" : ""}`}
              onClick={() => {
                setSelectedCategory("ALL");
                void reload(statusFilter, "ALL");
              }}
            >
              Tất cả <span className="sa-chip-count">{data.totalActive}</span>
            </button>
            {ROAD_SAFETY_ALERT_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={selectedCategory === cat}
                className={`sa-chip ${selectedCategory === cat ? "is-active" : ""}`}
                onClick={() => {
                  setSelectedCategory(cat);
                  void reload(statusFilter, cat);
                }}
              >
                {ROAD_SAFETY_CATEGORY_LABELS[cat]}
                <span className="sa-chip-count">{data.categoryCounts[cat] ?? 0}</span>
              </button>
            ))}
          </div>

          <div className="sa-subbar">
            <div className="sa-status-switch" role="group" aria-label="Trạng thái cảnh báo">
              <button
                type="button"
                className={`sa-status-tab ${statusFilter === "ACTIVE" ? "is-active" : ""}`}
                onClick={() => {
                  setStatusFilter("ACTIVE");
                  void reload("ACTIVE", selectedCategory);
                }}
              >
                Đang cảnh báo ({data.totalActive})
              </button>
              <button
                type="button"
                className={`sa-status-tab ${statusFilter === "RESOLVED" ? "is-active" : ""}`}
                onClick={() => {
                  setStatusFilter("RESOLVED");
                  void reload("RESOLVED", selectedCategory);
                }}
              >
                Đã giải quyết ({data.totalResolved})
              </button>
            </div>

            <span className="sa-sync-hint" title="Danh sách tự cập nhật mỗi 10 giây và khi quay lại tab">
              <span className="sa-sync-dot" aria-hidden="true" />
              Tự cập nhật mỗi 10 giây
            </span>

            <div className="sa-status-switch sa-mobile-view-switch" role="group" aria-label="Chế độ xem di động">
              <button
                type="button"
                className={`sa-status-tab ${mobileView === "list" ? "is-active" : ""}`}
                onClick={() => setMobileView("list")}
              >
                Danh sách ({data.items.length})
              </button>
              <button
                type="button"
                className={`sa-status-tab ${mobileView === "map" ? "is-active" : ""}`}
                onClick={() => setMobileView("map")}
              >
                Bản đồ
              </button>
            </div>
          </div>
        </section>

        {feedbackError && (
          <div className="sa-error-msg" role="alert" style={{ marginBottom: 12 }}>
            {feedbackError}
          </div>
        )}

        <section className="sa-workspace" data-mobile-view={mobileView}>
          <div className="sa-list" aria-busy={loading}>
            <div className="sa-guide-strip" role="note">
              <Info size={15} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
              <span>
                <strong>Cộng đồng tự cập nhật có ảnh xác thực:</strong> mọi người xem công khai tại đây; báo sự cố mới và xác nhận{" "}
                <strong>Đường đã thông</strong> đều yêu cầu <strong>ảnh hiện trường</strong> (chụp ngay hoặc chọn từ thư viện) để chống spam, kèm nút{" "}
                <strong>Mở lại</strong> và <strong>Đã gọi cứu hộ</strong>.
              </span>
            </div>

            {data.items.length === 0 ? (
              <div className="sa-empty">
                {statusFilter === "ACTIVE"
                  ? "Hiện chưa có cảnh báo nào ở mục này. Nếu bạn đang trên đèo và thấy sự cố, hãy bấm Báo tình trạng đường để chia sẻ cho cộng đồng."
                  : "Chưa có cảnh báo nào đã được đánh dấu giải quyết ở mục này."}
              </div>
            ) : (
              data.items.map((alert) => {
                const rescue = rescueByAlert[alert.id];
                const title = alert.customTitle || alert.categoryLabel;
                const rescueFormOpen = rescueFormAlertId === alert.id;
                const distanceKm = viewerCoords
                  ? roundDistanceKm(haversineKm(viewerCoords, { latitude: alert.latitude, longitude: alert.longitude }))
                  : null;
                const pendingSoft = softConfirmVote?.alertId === alert.id ? softConfirmVote : null;
                return (
                  <article
                    key={alert.id}
                    id={`sa-card-${alert.id}`}
                    className={`sa-card ${selectedAlertId === alert.id ? "is-selected" : ""} ${alert.isStale ? "is-stale" : ""}`}
                    onClick={() => setSelectedAlertId(alert.id)}
                  >
                    <div className="sa-card-head">
                      <div className="sa-tag-row">
                        <span className={`sa-tag ${alert.severity === "HIGH" ? "sa-tag-high" : "sa-tag-advisory"}`}>
                          {alert.severity === "HIGH" ? "Nguy hiểm" : "Lưu ý"}
                        </span>
                        <span className="sa-tag sa-tag-category">{alert.categoryLabel}</span>
                        {alert.imageUrl && (
                          <span className="sa-tag sa-tag-photo">
                            <Camera size={11} aria-hidden="true" /> Có ảnh hiện trường
                          </span>
                        )}
                        {alert.status === "RESOLVED" && alert.resolvedImageUrl && (
                          <span className="sa-tag sa-tag-photo">
                            <Camera size={11} aria-hidden="true" /> Có ảnh đã thông
                          </span>
                        )}
                        {alert.status === "RESOLVED" && <span className="sa-tag sa-tag-resolved">Đã giải quyết</span>}
                        {alert.isStale && (
                          <span className="sa-tag sa-tag-stale" title="Cảnh báo đã quá 24 giờ chưa có ai xác nhận thêm">
                            Chưa có xác nhận mới (&gt; 24h)
                          </span>
                        )}
                        {distanceKm !== null && (
                          <span className={`sa-tag ${distanceKm <= 3 ? "sa-tag-nearby" : "sa-tag-far"}`}>
                            {distanceKm <= 3
                              ? `Cách bạn ${distanceKm.toLocaleString("vi-VN")} km · Gần hiện trường`
                              : `Cách bạn ${distanceKm.toLocaleString("vi-VN")} km`}
                          </span>
                        )}
                      </div>
                      <span className="sa-coords">{alert.latitude.toFixed(4)}, {alert.longitude.toFixed(4)}</span>
                    </div>

                    <div className="sa-card-body">
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <h2 className="sa-card-title">{title}</h2>
                        <p className="sa-card-loc">
                          <MapPin size={13} aria-hidden="true" />
                          {alert.destination
                            ? `Gần ${alert.destination.name} (${alert.destination.area}) · Bán kính ${alert.radiusKm} km`
                            : `Bán kính đối chiếu ${alert.radiusKm} km quanh tọa độ thực`}
                        </p>
                        {alert.description.trim() && <p className="sa-card-desc">{alert.description}</p>}
                      </div>
                      {(alert.imageUrl || (alert.status === "RESOLVED" && alert.resolvedImageUrl)) && (
                        <div className="sa-card-photos">
                          {alert.imageUrl && (
                            <figure className="sa-card-photo-item">
                              <img
                                src={alert.imageUrl}
                                alt={`Ảnh hiện trường ${title}`}
                                className="sa-card-thumb"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setLightboxUrl(alert.imageUrl);
                                }}
                              />
                              {alert.status === "RESOLVED" && alert.resolvedImageUrl && (
                                <figcaption className="sa-card-photo-cap">Lúc báo</figcaption>
                              )}
                            </figure>
                          )}
                          {alert.status === "RESOLVED" && alert.resolvedImageUrl && (
                            <figure className="sa-card-photo-item">
                              <img
                                src={alert.resolvedImageUrl}
                                alt={`Ảnh xác nhận đã thông ${title}`}
                                className="sa-card-thumb"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setLightboxUrl(alert.resolvedImageUrl);
                                }}
                              />
                              <figcaption className="sa-card-photo-cap">Đã thông</figcaption>
                            </figure>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="sa-card-meta">
                      {alert.reporterLabel} báo lúc {formatClockDateVi(alert.createdAt)} ·{" "}
                      {alert.confirmCount > 1
                        ? `${alert.confirmCount} người xác nhận (gần nhất ${formatClockDateVi(alert.lastConfirmedAt)})`
                        : "1 người báo · chưa xác thực thêm"}
                      {alert.status === "RESOLVED" && alert.resolvedAt && (
                        <>
                          {" · "}
                          <strong>
                            {alert.resolvedByLabel ?? "Cộng đồng"} xác nhận đã thông lúc {formatClockDateVi(alert.resolvedAt)}
                          </strong>
                        </>
                      )}
                    </div>

                    {alert.rescueContactedAt && (
                      <div className="sa-rescue-called" onClick={(e) => e.stopPropagation()}>
                        <div className="sa-rescue-called-head">
                          <span className="sa-rescue-called-title">
                            <CheckCircle2 size={14} aria-hidden="true" />
                            Đã có người gọi cứu hộ · {alert.rescueContactedByLabel} ({formatClockDateVi(alert.rescueContactedAt)})
                          </span>
                          {alert.canToggleRescueContacted && confirmUnsetRescueId !== alert.id && (
                            <button
                              type="button"
                              className="sa-btn sa-btn-sm sa-btn-link"
                              disabled={actionBusyId === `${alert.id}:rescue-status`}
                              onClick={() => setConfirmUnsetRescueId(alert.id)}
                            >
                              Gỡ trạng thái
                            </button>
                          )}
                        </div>
                        {alert.rescueNote && <p className="sa-rescue-called-note">{alert.rescueNote}</p>}
                        {confirmUnsetRescueId === alert.id && (
                          <div className="sa-rescue-unset-confirm" role="alertdialog" aria-label="Xác nhận gỡ trạng thái gọi cứu hộ">
                            <span>Bạn chắc chắn muốn gỡ trạng thái đã gọi cứu hộ của cảnh báo này?</span>
                            <div className="sa-soft-confirm-actions">
                              <button
                                type="button"
                                className="sa-btn sa-btn-sm sa-btn-secondary"
                                disabled={actionBusyId === `${alert.id}:rescue-status`}
                                onClick={() => setConfirmUnsetRescueId(null)}
                              >
                                Hủy
                              </button>
                              <button
                                type="button"
                                className="sa-btn sa-btn-sm sa-btn-danger-outline"
                                disabled={actionBusyId === `${alert.id}:rescue-status`}
                                onClick={() => void handleUpdateRescueStatus(alert, false)}
                              >
                                {actionBusyId === `${alert.id}:rescue-status` ? "Đang gỡ…" : "Xác nhận gỡ"}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="sa-card-actions" onClick={(e) => e.stopPropagation()}>
                      {isSignedIn && alert.status === "ACTIVE" && (
                        <>
                          <button
                            type="button"
                            className={`sa-btn sa-btn-sm ${alert.viewerVotedStillActive ? "sa-btn-tint" : "sa-btn-secondary"}`}
                            title={
                              alert.viewerVotedResolved
                                ? "Bạn đã báo đường thông cho cảnh báo này"
                                : undefined
                            }
                            disabled={
                              alert.viewerVotedStillActive ||
                              alert.viewerVotedResolved ||
                              actionBusyId === `${alert.id}:STILL_ACTIVE`
                            }
                            onClick={() => void handleVote(alert, "STILL_ACTIVE")}
                          >
                            Vẫn còn sự cố ({alert.confirmCount})
                          </button>
                          <button
                            type="button"
                            className={`sa-btn sa-btn-sm ${alert.viewerVotedResolved ? "sa-btn-tint" : "sa-btn-secondary"}`}
                            title="Bấm khi đoạn đường đã đi qua bình thường để chuyển sang Đã giải quyết"
                            disabled={alert.viewerVotedResolved || actionBusyId === `${alert.id}:RESOLVED`}
                            onClick={() => void handleVote(alert, "RESOLVED")}
                          >
                            ✓ Đường đã thông
                          </button>
                          {!alert.rescueContactedAt && !alert.viewerVotedResolved && (
                            <button
                              type="button"
                              className="sa-btn sa-btn-sm sa-btn-secondary"
                              disabled={actionBusyId === `${alert.id}:rescue-status`}
                              onClick={() => {
                                setRescueFormAlertId(rescueFormOpen ? null : alert.id);
                                setRescueNoteDraft("");
                              }}
                            >
                              <PhoneCall size={13} aria-hidden="true" />
                              Đã gọi cứu hộ
                            </button>
                          )}
                        </>
                      )}

                      {isSignedIn && alert.status === "RESOLVED" && (
                        <button
                          type="button"
                          className="sa-btn sa-btn-sm sa-btn-secondary"
                          title="Mở lại cảnh báo nếu sự cố vẫn còn hoặc bị đóng nhầm"
                          disabled={actionBusyId === `${alert.id}:REOPEN`}
                          onClick={() => void handleVote(alert, "REOPEN")}
                        >
                          <RotateCcw size={13} aria-hidden="true" />
                          Mở lại cảnh báo
                        </button>
                      )}

                      {isSignedIn && (
                        <button
                          type="button"
                          className="sa-btn sa-btn-sm sa-btn-link"
                          disabled={rescue?.loading}
                          onClick={() => void handleLoadRescue(alert)}
                        >
                          <ShieldAlert size={13} aria-hidden="true" />
                          {rescue?.loading ? "Đang tìm…" : "Tìm cứu hộ gần đây"}
                        </button>
                      )}

                      <a
                        className="sa-btn sa-btn-sm sa-btn-link"
                        href={buildGoogleMapsDirectionsUrl(alert.latitude, alert.longitude)}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Google Maps <ExternalLink size={12} aria-hidden="true" />
                      </a>

                      {alert.canAdminHide && (
                        <button
                          type="button"
                          className="sa-btn sa-btn-sm sa-btn-danger-outline"
                          title="Chỉ Quản trị viên nhìn thấy — dùng để gỡ cảnh báo rác/sai sự thật"
                          disabled={actionBusyId === `${alert.id}:hide`}
                          onClick={() => void handleAdminHide(alert)}
                        >
                          <Shield size={13} aria-hidden="true" />
                          Admin · Ẩn vi phạm
                        </button>
                      )}
                    </div>

                    {!isSignedIn && alert.status === "ACTIVE" && (
                      <div className="sa-guest-hint" onClick={(e) => e.stopPropagation()}>
                        <span>Bạn đang xem chế độ khách.</span>
                        <Link href={buildAuthLoginHref("/safety-alerts") as Route}>
                          Đăng nhập để xác nhận sự cố, báo đường đã thông hoặc tìm cứu hộ →
                        </Link>
                      </div>
                    )}

                    {pendingSoft && isSignedIn && (
                      <div className="sa-soft-confirm" role="alertdialog" aria-label="Xác nhận thao tác cảnh báo" onClick={(e) => e.stopPropagation()}>
                        <span>
                          {pendingSoft.kind === "REOPEN" ? (
                            <>
                              Đoạn đường này vẫn còn sự cố hoặc bị đóng nhầm? Mở lại lên mục{" "}
                              <strong>Đang cảnh báo</strong> để cộng đồng tiếp tục theo dõi.
                            </>
                          ) : (
                            <>
                              Vị trí GPS hiện tại của bạn đang cách điểm cảnh báo này{" "}
                              <strong>{(pendingSoft.distanceKm ?? 0).toLocaleString("vi-VN")} km</strong>. Bạn vẫn muốn gửi xác nhận{" "}
                              <strong>Vẫn còn sự cố</strong> (ví dụ vừa đi qua xong tới chỗ có sóng hoặc báo hộ)?
                            </>
                          )}
                        </span>

                        <div className="sa-soft-confirm-actions">
                          <button
                            type="button"
                            className="sa-btn sa-btn-sm sa-btn-secondary"
                            onClick={() => setSoftConfirmVote(null)}
                          >
                            Hủy
                          </button>
                          <button
                            type="button"
                            className="sa-btn sa-btn-sm sa-btn-primary"
                            disabled={actionBusyId === `${alert.id}:${pendingSoft.kind}`}
                            onClick={() => void submitVoteNow(alert, pendingSoft.kind)}
                          >
                            {pendingSoft.kind === "REOPEN" ? "Xác nhận mở lại" : "Vẫn gửi xác nhận"}
                          </button>
                        </div>
                      </div>
                    )}

                    {rescueFormOpen && isSignedIn && alert.status === "ACTIVE" && !alert.rescueContactedAt && (
                      <div className="sa-rescue-called-form" onClick={(e) => e.stopPropagation()}>
                        <label className="sa-field-label" htmlFor={`rescue-note-${alert.id}`} style={{ marginBottom: 0 }}>
                          Đánh dấu đã có người liên hệ cứu hộ (tránh nhiều người gọi trùng)
                        </label>
                        <input
                          id={`rescue-note-${alert.id}`}
                          type="text"
                          className="sa-input"
                          maxLength={300}
                          placeholder="Ghi chú ngắn (không bắt buộc), vd: Đã gọi Cứu hộ A Toàn, khoảng 15 phút nữa tới..."
                          value={rescueNoteDraft}
                          onChange={(e) => setRescueNoteDraft(e.target.value)}
                        />
                        <div className="sa-rescue-called-form-actions">
                          <button
                            type="button"
                            className="sa-btn sa-btn-sm sa-btn-secondary"
                            onClick={() => {
                              setRescueFormAlertId(null);
                              setRescueNoteDraft("");
                            }}
                          >
                            Hủy
                          </button>
                          <button
                            type="button"
                            className="sa-btn sa-btn-sm sa-btn-primary"
                            disabled={actionBusyId === `${alert.id}:rescue-status`}
                            onClick={() => void handleUpdateRescueStatus(alert, true, rescueNoteDraft)}
                          >
                            {actionBusyId === `${alert.id}:rescue-status` ? "Đang lưu…" : "Xác nhận đã gọi cứu hộ"}
                          </button>
                        </div>
                      </div>
                    )}

                    {rescue && !rescue.loading && (
                      <div className="sa-rescue-box" onClick={(e) => e.stopPropagation()}>
                        {rescue.error ? (
                          <span style={{ color: "var(--tv-danger)" }}>{rescue.error}</span>
                        ) : rescue.data?.status === "UNAVAILABLE" ? (
                          <span>Dịch vụ tìm điểm cứu hộ Google Maps hiện chưa khả dụng. Trong trường hợp khẩn cấp hãy gọi 115 / 113.</span>
                        ) : !rescue.data?.items.length ? (
                          <span>Không tìm thấy tiệm sửa xe / trạm y tế gần tọa độ này trên Google Maps.</span>
                        ) : (
                          <>
                            <strong>Điểm hỗ trợ gần vị trí cảnh báo (từ Google Maps):</strong>
                            <ul className="sa-rescue-list">
                              {rescue.data.items.map((item) => (
                                <li key={item.placeId} className="sa-rescue-item">
                                  <span>
                                    <strong>{item.name}</strong> · {item.kindLabel} ({item.distanceKm.toLocaleString("vi-VN")} km)
                                  </span>
                                  <a
                                    className="sa-btn sa-btn-sm sa-btn-link"
                                    href={item.googleMapsUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                  >
                                    Chỉ đường ↗
                                  </a>
                                </li>
                              ))}
                            </ul>
                          </>
                        )}
                        {isSignedIn && alert.status === "ACTIVE" && !alert.rescueContactedAt && !alert.viewerVotedResolved && (
                          <div className="sa-rescue-box-footer">
                            <span>Bạn vừa liên hệ được đơn vị cứu hộ / sửa xe?</span>
                            <button
                              type="button"
                              className="sa-btn sa-btn-sm sa-btn-tint"
                              onClick={() => {
                                setRescueFormAlertId(alert.id);
                                setRescueNoteDraft("");
                              }}
                            >
                              <PhoneCall size={13} aria-hidden="true" />
                              Đánh dấu đã gọi cứu hộ
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>

          <aside className="sa-map-col" aria-label="Bản đồ cảnh báo tuyến đường">
            <div className="sa-map-frame">
              <DestinationMap
                destinations={mapLocations}
                label="Bản đồ cảnh báo đường đèo Hà Giang"
                disableDefaultPopup
                showEmptyMap
                selectedId={selectedAlertId}
                onSelectDestination={(id) => {
                  setSelectedAlertId(id);
                  document.getElementById(`sa-card-${id}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
                }}
              />
              <div className="sa-map-note">
                <span>Mỗi ghim giữ nguyên tọa độ GPS độc lập của báo cáo</span>
                <span>{data.items.length} điểm đang hiển thị</span>
              </div>
            </div>
          </aside>
        </section>
      </div>

      <ReportRoadAlertDialog
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        destinations={destinations}
        onCreated={() => {
          setStatusFilter("ACTIVE");
          setSelectedCategory("ALL");
          void reload("ACTIVE", "ALL");
        }}
      />

      {resolveModal && isSignedIn && (
        <div
          className="sa-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sa-resolve-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeResolveModal();
          }}
        >
          <div className="sa-modal sa-resolve-modal">
            <div className="sa-modal-header">
              <h2 id="sa-resolve-modal-title" className="sa-modal-title">Xác nhận đường đã thông</h2>
              <button
                type="button"
                className="sa-btn sa-btn-sm sa-btn-secondary"
                aria-label="Đóng"
                onClick={closeResolveModal}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>

            <div className="sa-modal-body">
              <div className="sa-resolve-summary">
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="sa-tag-row" style={{ marginBottom: 4 }}>
                    <span className={`sa-tag ${resolveModal.alert.severity === "HIGH" ? "sa-tag-high" : "sa-tag-advisory"}`}>
                      {resolveModal.alert.severity === "HIGH" ? "Nguy hiểm" : "Lưu ý"}
                    </span>
                    <span className="sa-tag sa-tag-category">{resolveModal.alert.categoryLabel}</span>
                  </div>
                  <div className="sa-resolve-summary-title">
                    {resolveModal.alert.customTitle || resolveModal.alert.categoryLabel}
                  </div>
                  <div className="sa-resolve-summary-sub">
                    {resolveModal.alert.destination
                      ? `Gần ${resolveModal.alert.destination.name} (${resolveModal.alert.destination.area})`
                      : `${resolveModal.alert.latitude.toFixed(4)}, ${resolveModal.alert.longitude.toFixed(4)}`}
                  </div>
                </div>
                {resolveModal.alert.imageUrl && (
                  <img
                    src={resolveModal.alert.imageUrl}
                    alt="Ảnh hiện trường lúc báo"
                    className="sa-card-thumb"
                    onClick={() => setLightboxUrl(resolveModal.alert.imageUrl)}
                  />
                )}
              </div>

              {resolveModal.distanceKm !== null && resolveModal.distanceKm > 20 && (
                <div className="sa-soft-confirm" style={{ marginTop: 0 }}>
                  <span>
                    Lưu ý: GPS hiện tại của bạn đang cách điểm này{" "}
                    <strong>{resolveModal.distanceKm.toLocaleString("vi-VN")} km</strong>. Hãy đảm bảo ảnh xác nhận chụp đúng đoạn đường đã thông.
                  </span>
                </div>
              )}

              {resolveUploadError && <div className="sa-error-msg" role="alert">{resolveUploadError}</div>}

              <div>
                <span className="sa-field-label">
                  Ảnh xác nhận đường đã thông <span className="sa-required-mark" aria-hidden="true">*</span> (bắt buộc · tối đa 4 MB)
                </span>
                {resolveImageUrl ? (
                  <div className="sa-resolve-preview-wrap">
                    <img
                      src={resolveImageUrl}
                      alt="Ảnh xác nhận đường đã thông"
                      className="sa-resolve-preview"
                      onClick={() => setLightboxUrl(resolveImageUrl)}
                    />
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                      <span className="sa-gps-note" style={{ marginTop: 0 }}>Bấm vào ảnh để phóng to kiểm tra</span>
                      <button
                        type="button"
                        className="sa-btn sa-btn-sm sa-btn-danger-outline"
                        disabled={actionBusyId === `${resolveModal.alert.id}:RESOLVED`}
                        onClick={() => setResolveImageUrl(null)}
                      >
                        Gỡ ảnh
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="sa-photo-btn-row">
                      <label className="sa-btn sa-btn-tint" style={{ flex: 1 }}>
                        <Camera size={15} aria-hidden="true" />
                        <span>{resolveUploading ? "Đang tải ảnh…" : "Chụp ảnh ngay"}</span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          capture="environment"
                          hidden
                          disabled={resolveUploading}
                          onChange={(e) => void handleResolveImagePick(e)}
                        />
                      </label>
                      <label className="sa-btn sa-btn-secondary" style={{ flex: 1, borderStyle: "dashed" }}>
                        <ImagePlus size={15} aria-hidden="true" />
                        <span>{resolveUploading ? "Đang tải…" : "Chọn từ thư viện"}</span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          hidden
                          disabled={resolveUploading}
                          onChange={(e) => void handleResolveImagePick(e)}
                        />
                      </label>
                    </div>
                    <div className="sa-gps-note">
                      Đính kèm ảnh mặt đường đã đi qua bình thường để chuyển cảnh báo sang <strong>Đã giải quyết</strong> (cộng đồng vẫn có thể bấm Mở lại nếu cần).
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="sa-modal-footer">
              <button
                type="button"
                className="sa-btn sa-btn-secondary"
                disabled={resolveUploading || actionBusyId === `${resolveModal.alert.id}:RESOLVED`}
                onClick={closeResolveModal}
              >
                Hủy
              </button>
              <button
                type="button"
                className="sa-btn sa-btn-primary"
                disabled={resolveUploading || !resolveImageUrl || actionBusyId === `${resolveModal.alert.id}:RESOLVED`}
                title={!resolveImageUrl ? "Vui lòng chụp hoặc chọn ảnh xác nhận đường đã thông" : undefined}
                onClick={() => void submitVoteNow(resolveModal.alert, "RESOLVED", resolveImageUrl)}
              >
                {actionBusyId === `${resolveModal.alert.id}:RESOLVED` ? "Đang lưu…" : "Xác nhận đã thông"}
              </button>
            </div>
          </div>
        </div>
      )}

      {lightboxUrl && (
        <div
          className="sa-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Xem ảnh hiện trường"
          onClick={() => setLightboxUrl(null)}
        >
          <img
            src={lightboxUrl}
            alt="Ảnh hiện trường cảnh báo"
            style={{ maxWidth: "92vw", maxHeight: "88svh", borderRadius: 12, boxShadow: "var(--tv-shadow-float)" }}
          />
        </div>
      )}
    </main>
  );
}
