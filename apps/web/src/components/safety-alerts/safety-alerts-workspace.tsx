"use client";

import { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { Route } from "next";
import { ExternalLink, MapPin, Plus, ShieldAlert } from "lucide-react";
import DestinationMap from "@/components/map/destination-map";
import type { PublicLocation } from "@/modules/destination/public-destination-list";
import { authClient } from "@/lib/auth-client";
import { buildAuthLoginHref } from "@/lib/auth-return-to";
import { buildGoogleMapsDirectionsUrl } from "@/modules/safety-alerts/safety-alert-geo";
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
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const reload = useCallback(async (nextStatus: "ACTIVE" | "RESOLVED", nextCategory: RoadSafetyAlertCategoryValue | "ALL") => {
    setLoading(true);
    setFeedbackError(null);
    try {
      const qs = new URLSearchParams({ status: nextStatus });
      if (nextCategory !== "ALL") qs.set("category", nextCategory);
      const res = await fetch(`/api/safety-alerts?${qs.toString()}`, { credentials: "same-origin", cache: "no-store" });
      const json = (await res.json()) as { success: boolean; data?: SafetyAlertListResponse };
      if (res.ok && json.success && json.data) {
        setData(json.data);
        setSelectedAlertId((prev) => (json.data!.items.some((i) => i.id === prev) ? prev : (json.data!.items[0]?.id ?? null)));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  function requireSignInOr(action: () => void) {
    if (!isSignedIn) {
      router.push(buildAuthLoginHref("/safety-alerts") as Route);
      return;
    }
    action();
  }

  async function handleVote(alert: SafetyAlertItem, kind: "STILL_ACTIVE" | "RESOLVED") {
    requireSignInOr(async () => {
      setActionBusyId(`${alert.id}:${kind}`);
      setFeedbackError(null);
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
                return (
                  <article
                    key={alert.id}
                    className={`sa-card ${selectedAlertId === alert.id ? "is-selected" : ""}`}
                    onClick={() => setSelectedAlertId(alert.id)}
                  >
                    <div className="sa-card-head">
                      <div className="sa-tag-row">
                        <span className={`sa-tag ${alert.severity === "HIGH" ? "sa-tag-high" : "sa-tag-advisory"}`}>
                          {alert.severity === "HIGH" ? "Nguy hiểm" : "Lưu ý"}
                        </span>
                        <span className="sa-tag sa-tag-category">{alert.categoryLabel}</span>
                        {alert.status === "RESOLVED" && <span className="sa-tag sa-tag-resolved">Đã giải quyết</span>}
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
                        <p className="sa-card-desc">{alert.description}</p>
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
                    </div>

                    <div className="sa-card-actions" onClick={(e) => e.stopPropagation()}>
                      {alert.status === "ACTIVE" && (
                        <>
                          <button
                            type="button"
                            className={`sa-btn sa-btn-sm ${alert.viewerVotedStillActive ? "sa-btn-tint" : "sa-btn-secondary"}`}
                            disabled={alert.viewerVotedStillActive || actionBusyId === `${alert.id}:STILL_ACTIVE`}
                            onClick={() => void handleVote(alert, "STILL_ACTIVE")}
                          >
                            Vẫn còn ({alert.confirmCount})
                          </button>
                          <button
                            type="button"
                            className={`sa-btn sa-btn-sm ${alert.viewerVotedResolved ? "sa-btn-tint" : "sa-btn-secondary"}`}
                            disabled={alert.viewerVotedResolved || actionBusyId === `${alert.id}:RESOLVED`}
                            onClick={() => void handleVote(alert, "RESOLVED")}
                          >
                            ✓ {alert.isAuthor ? "Đã giải quyết" : `Đã giải quyết (${alert.resolveVoteCount}/${alert.resolveThreshold})`}
                          </button>
                        </>
                      )}

                      <button
                        type="button"
                        className="sa-btn sa-btn-sm sa-btn-link"
                        disabled={rescue?.loading}
                        onClick={() => void handleLoadRescue(alert)}
                      >
                        <ShieldAlert size={13} aria-hidden="true" />
                        {rescue?.loading ? "Đang tìm…" : "Tìm cứu hộ gần đây"}
                      </button>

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
                          disabled={actionBusyId === `${alert.id}:hide`}
                          onClick={() => void handleAdminHide(alert)}
                        >
                          Ẩn vi phạm
                        </button>
                      )}
                    </div>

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
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>

          <aside className="sa-map-col" aria-label="Bản đồ cảnh báo tuyến đường">
            <div className="sa-map-frame">
              {mapLocations.length > 0 ? (
                <DestinationMap
                  destinations={mapLocations}
                  label="Bản đồ cảnh báo đường đèo Hà Giang"
                  disableDefaultPopup={false}
                />
              ) : (
                <div className="sa-map-empty">
                  <MapPin size={24} aria-hidden="true" />
                  <strong>Chưa có điểm cảnh báo trên bản đồ Hà Giang</strong>
                  <span>Khi có báo cáo mới, từng điểm sẽ hiển thị đúng theo tọa độ GPS độc lập tại đây.</span>
                </div>
              )}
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
