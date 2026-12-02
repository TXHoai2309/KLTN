"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Route } from "next";
import { CheckCircle2, ExternalLink, Info, MapPin, PhoneCall, Plus, Shield, ShieldAlert } from "lucide-react";
import DestinationMap from "@/components/map/destination-map";
import type { PublicLocation } from "@/modules/destination/public-destination-list";
import { authClient } from "@/lib/auth-client";
import { buildAuthLoginHref } from "@/lib/auth-return-to";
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
  const [viewerCoords, setViewerCoords] = useState<{ latitude: number; longitude: number } | null>(null);
  const [softConfirmVote, setSoftConfirmVote] = useState<{
    alertId: string;
    kind: "STILL_ACTIVE" | "RESOLVED";
    distanceKm: number;
  } | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const reload = useCallback(
    async (
      nextStatus: "ACTIVE" | "RESOLVED",
      nextCategory: RoadSafetyAlertCategoryValue | "ALL",
      options?: { silent?: boolean },
    ) => {
      const silent = Boolean(options?.silent);
      if (!silent) {
        setLoading(true);
        setFeedbackError(null);
      }
      try {
        const qs = new URLSearchParams({ status: nextStatus });
        if (nextCategory !== "ALL") qs.set("category", nextCategory);
        const res = await fetch(`/api/safety-alerts?${qs.toString()}`, { credentials: "same-origin", cache: "no-store" });
        const json = (await res.json()) as { success: boolean; data?: SafetyAlertListResponse };
        if (res.ok && json.success && json.data) {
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

  function requireSignInOr(action: () => void) {
    if (!isSignedIn) {
      router.push(buildAuthLoginHref("/safety-alerts") as Route);
      return;
    }
    action();
  }

  async function submitVoteNow(alert: SafetyAlertItem, kind: "STILL_ACTIVE" | "RESOLVED") {
    setActionBusyId(`${alert.id}:${kind}`);
    setFeedbackError(null);
    setSoftConfirmVote(null);
    try {
      const res = await fetch(`/api/safety-alerts/${encodeURIComponent(alert.id)}/vote`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ kind }),
      });
      const json = (await res.json()) as { success: boolean; data?: SafetyAlertItem; error?: { message: string } };
      if (!res.ok || !json.success) {
        setFeedbackError(json.error?.message ?? "Không thể gửi xác nhận.");
        return;
      }
      await reload(statusFilter, selectedCategory);
    } finally {
      setActionBusyId(null);
    }
  }

  async function handleVote(alert: SafetyAlertItem, kind: "STILL_ACTIVE" | "RESOLVED") {
    requireSignInOr(async () => {
      // Soft proximity check: never hard-blocks, only asks a gentle confirmation if viewer GPS is > 20 km away.
      if (!alert.canInstantResolve && viewerCoords) {
        const distKm = roundDistanceKm(haversineKm(viewerCoords, { latitude: alert.latitude, longitude: alert.longitude }));
        if (distKm > 20) {
          setSoftConfirmVote({ alertId: alert.id, kind, distanceKm: distKm });
          return;
        }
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
  const mapLocations = useMemo<PublicLocation[]>(() => {
    const ordered = [...data.items].sort((a, b) => (a.id === selectedAlertId ? -1 : b.id === selectedAlertId ? 1 : 0));
    return ordered.map((a) => ({
      id: a.id,
      name: `${a.customTitle || a.categoryLabel} (${a.severity === "HIGH" ? "Nguy hiểm" : "Lưu ý"})`,
      area: a.destination ? `${a.destination.name} · ${a.destination.area}` : `${a.latitude.toFixed(4)}, ${a.longitude.toFixed(4)}`,
      category: a.categoryLabel,
      latitude: a.latitude,
      longitude: a.longitude,
    }));
  }, [data.items, selectedAlertId]);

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
                Đang cảnh báo
              </button>
              <button
                type="button"
                className={`sa-status-tab ${statusFilter === "RESOLVED" ? "is-active" : ""}`}
                onClick={() => {
                  setStatusFilter("RESOLVED");
                  void reload("RESOLVED", selectedCategory);
                }}
              >
                Đã giải quyết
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
                <strong>Cộng đồng tự cập nhật:</strong> mọi người xem công khai tại đây; thành viên đã đăng nhập đi qua bấm{" "}
                <strong>Vẫn còn sự cố</strong> để xác thực, <strong>Báo đường đã thông</strong> (tác giả đóng ngay, người khác cần đủ{" "}
                <strong>2 người xác nhận</strong>) hoặc đánh dấu <strong>Đã gọi cứu hộ</strong> để tránh báo trùng.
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
                    className={`sa-card ${selectedAlertId === alert.id ? "is-selected" : ""} ${alert.isStale ? "is-stale" : ""}`}
                    onClick={() => setSelectedAlertId(alert.id)}
                  >
                    <div className="sa-card-head">
                      <div className="sa-tag-row">
                        <span className={`sa-tag ${alert.severity === "HIGH" ? "sa-tag-high" : "sa-tag-advisory"}`}>
                          {alert.severity === "HIGH" ? "Nguy hiểm" : "Lưu ý"}
                        </span>
                        <span className="sa-tag sa-tag-category">{alert.categoryLabel}</span>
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
                      {alert.imageUrl && (
                        <img
                          src={alert.imageUrl}
                          alt={`Ảnh hiện trường ${title}`}
                          className="sa-card-thumb"
                          onClick={(e) => {
                            e.stopPropagation();
                            setLightboxUrl(alert.imageUrl);
                          }}
                        />
                      )}
                    </div>

                    <div className="sa-card-meta">
                      {alert.reporterLabel} báo lúc {formatClockDateVi(alert.createdAt)} ·{" "}
                      {alert.confirmCount > 1
                        ? `${alert.confirmCount} người xác nhận (gần nhất ${formatClockDateVi(alert.lastConfirmedAt)})`
                        : "1 người báo · chưa xác thực thêm"}
                      {alert.status === "ACTIVE" && alert.resolveVoteCount > 0 && (
                        <> · {alert.resolveVoteCount}/{alert.resolveThreshold} xác nhận đã thông</>
                      )}
                    </div>

                    {alert.rescueContactedAt && (
                      <div className="sa-rescue-called" onClick={(e) => e.stopPropagation()}>
                        <div className="sa-rescue-called-head">
                          <span className="sa-rescue-called-title">
                            <CheckCircle2 size={14} aria-hidden="true" />
                            Đã có người gọi cứu hộ · {alert.rescueContactedByLabel} ({formatClockDateVi(alert.rescueContactedAt)})
                          </span>
                          {alert.canToggleRescueContacted && (
                            <button
                              type="button"
                              className="sa-btn sa-btn-sm sa-btn-link"
                              disabled={actionBusyId === `${alert.id}:rescue-status`}
                              onClick={() => void handleUpdateRescueStatus(alert, false)}
                            >
                              Gỡ trạng thái
                            </button>
                          )}
                        </div>
                        {alert.rescueNote && <p className="sa-rescue-called-note">{alert.rescueNote}</p>}
                      </div>
                    )}

                    <div className="sa-card-actions" onClick={(e) => e.stopPropagation()}>
                      {isSignedIn && alert.status === "ACTIVE" && (
                        <>
                          <button
                            type="button"
                            className={`sa-btn sa-btn-sm ${alert.viewerVotedStillActive ? "sa-btn-tint" : "sa-btn-secondary"}`}
                            disabled={alert.viewerVotedStillActive || actionBusyId === `${alert.id}:STILL_ACTIVE`}
                            onClick={() => void handleVote(alert, "STILL_ACTIVE")}
                          >
                            Vẫn còn sự cố ({alert.confirmCount})
                          </button>
                          <button
                            type="button"
                            className={`sa-btn sa-btn-sm ${alert.viewerVotedResolved ? "sa-btn-tint" : "sa-btn-secondary"}`}
                            title={
                              alert.isAuthor
                                ? "Bạn là người đăng cảnh báo này — bấm để đóng ngay khi đường đã thông"
                                : alert.canInstantResolve
                                  ? "Quản trị viên đóng cảnh báo sang Đã giải quyết (không gắn mác vi phạm)"
                                  : "Cần đủ 2 người xác nhận để tự chuyển sang Đã giải quyết"
                            }
                            disabled={alert.viewerVotedResolved || actionBusyId === `${alert.id}:RESOLVED`}
                            onClick={() => void handleVote(alert, "RESOLVED")}
                          >
                            ✓ {alert.isAuthor
                              ? "Đường đã thông (đóng ngay)"
                              : alert.canInstantResolve
                                ? "Admin · Đóng đã thông"
                                : `Báo đường đã thông (${alert.resolveVoteCount}/${alert.resolveThreshold})`}
                          </button>
                          {!alert.rescueContactedAt && (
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

                    {pendingSoft && isSignedIn && alert.status === "ACTIVE" && (
                      <div className="sa-soft-confirm" role="note" onClick={(e) => e.stopPropagation()}>
                        <span>
                          Vị trí GPS hiện tại của bạn đang cách điểm cảnh báo này{" "}
                          <strong>{pendingSoft.distanceKm.toLocaleString("vi-VN")} km</strong>. Bạn vẫn muốn gửi xác nhận{" "}
                          <strong>{pendingSoft.kind === "STILL_ACTIVE" ? "Vẫn còn sự cố" : "Báo đường đã thông"}</strong>{" "}
                          (ví dụ vừa đi qua xong tới chỗ có sóng hoặc báo hộ)?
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
                            Vẫn gửi xác nhận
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
                        {isSignedIn && alert.status === "ACTIVE" && !alert.rescueContactedAt && (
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
                disableDefaultPopup={false}
                showEmptyMap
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
