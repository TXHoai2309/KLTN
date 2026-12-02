"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ExternalLink, MapPin, Navigation, ShieldAlert, Upload, X } from "lucide-react";
import DestinationMap from "@/components/map/destination-map";
import ManualLocationPicker from "@/components/in-trip/manual-location-picker";
import { ReportRoadAlertDialog } from "@/components/safety-alerts/report-road-alert-dialog";
import { compressImageIfNeeded } from "@/lib/client-image-compress";
import type { MapCoordinate } from "@/modules/map/map-model";
import type { PublicLocation } from "@/modules/destination/public-destination-list";
import { haversineKm, parseBrowserGeolocationCoords, roundDistanceKm } from "@/modules/safety-alerts/safety-alert-geo";
import {
  COMPANION_SHARE_MODES,
  COMPANION_SHARE_MODE_LABELS,
  COMPANION_SOS_CATEGORIES,
  COMPANION_SOS_CATEGORY_LABELS,
  type CompanionLiveState,
  type CompanionShareModeValue,
  type CompanionSosCategoryValue,
} from "@/modules/trip-companions/companion-live-contract";
import "./companion-live-safety.css";
import "../safety-alerts/safety-alerts.css";

interface CompanionLivePanelProps {
  publicationId: string;
  liveState: CompanionLiveState | null;
  loading: boolean;
  onRefresh: () => Promise<void>;
  onSwitchToChat: () => void;
}

const DEFAULT_CENTER: MapCoordinate = { latitude: 23.2768, longitude: 105.3627 };

function formatVnClock(iso: string): string {
  return new Intl.DateTimeFormat("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit",
    timeZone: "Asia/Ho_Chi_Minh",
  }).format(new Date(iso));
}

function freshnessLabel(freshness: "ACTIVE" | "AGING" | "STALE", ageMinutes: number, updatedAt: string): string {
  if (freshness === "ACTIVE") return ageMinutes < 1 ? "Vừa xong" : `${ageMinutes} phút`;
  if (freshness === "AGING") return `${ageMinutes} phút trước`;
  const hhmm = new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(updatedAt));
  return `Gần nhất ${hhmm}`;
}

export function CompanionLivePanel({
  publicationId,
  liveState,
  loading,
  onRefresh,
  onSwitchToChat,
}: CompanionLivePanelProps) {
  const [shareMode, setShareMode] = useState<CompanionShareModeValue>(liveState?.myLocation?.shareMode ?? "END_OF_DAY");
  const [gpsSharingActive, setGpsSharingActive] = useState(false);
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [manualCoords, setManualCoords] = useState<MapCoordinate>(DEFAULT_CENTER);
  const [rallyOpen, setRallyOpen] = useState(false);
  const [rallyTitle, setRallyTitle] = useState("");
  const [rallyNote, setRallyNote] = useState("");
  const [rallyMeetTime, setRallyMeetTime] = useState("");
  const [rallyCoords, setRallyCoords] = useState<MapCoordinate>(DEFAULT_CENTER);
  const [sosOpen, setSosOpen] = useState(false);
  const [sosCategory, setSosCategory] = useState<CompanionSosCategoryValue>("FLAT_TIRE");
  const [sosNote, setSosNote] = useState("");
  const [sosCoords, setSosCoords] = useState<MapCoordinate>(DEFAULT_CENTER);
  const [sosImageUrl, setSosImageUrl] = useState<string | null>(null);
  const [sosUploading, setSosUploading] = useState(false);
  const [reportRoadOpen, setReportRoadOpen] = useState(false);
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shareModeRef = useRef(shareMode);
  shareModeRef.current = shareMode;

  // Auto-focus active SOS or Rally Point when one newly appears so its marker stands out immediately on the map.
  const activeRallyId = liveState?.activeRallyPoint?.id ?? null;
  const firstSosId = liveState?.activeSos[0]?.id ?? null;
  useEffect(() => {
    if (firstSosId) {
      setSelectedPinId(`sos_${firstSosId}`);
    } else if (activeRallyId) {
      setSelectedPinId(`rally_${activeRallyId}`);
    }
  }, [firstSosId, activeRallyId]);

  useEffect(() => {
    if (liveState?.myLocation?.shareMode) {
      setShareMode(liveState.myLocation.shareMode);
    }
  }, [liveState?.myLocation?.shareMode]);

  const sendLocation = async (coords: MapCoordinate, source: "GPS" | "MANUAL", mode: CompanionShareModeValue, accuracyMeters?: number | null) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/trip-companions/${encodeURIComponent(publicationId)}/location`, {
        method: "PUT",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          latitude: coords.latitude,
          longitude: coords.longitude,
          ...(typeof accuracyMeters === "number" ? { accuracyMeters } : {}),
          source,
          shareMode: mode,
        }),
      });
      const json = (await res.json()) as { success: boolean; error?: { message: string } };
      if (!res.ok || !json.success) {
        setError(json.error?.message ?? "Không cập nhật được vị trí.");
        return;
      }
      await onRefresh();
    } catch {
      setError("Mất kết nối khi gửi vị trí.");
    } finally {
      setBusy(false);
    }
  };

  function requestGpsAndSend(mode: CompanionShareModeValue) {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setError("Trình duyệt không hỗ trợ GPS. Hãy dùng nút Chấm vị trí tay.");
      setManualModalOpen(true);
      return;
    }
    setBusy(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const parsed = parseBrowserGeolocationCoords(pos?.coords);
        if (!parsed) {
          setBusy(false);
          setGpsSharingActive(false);
          setError("Tọa độ GPS trả về không hợp lệ. Bạn có thể chấm vị trí thủ công trên bản đồ.");
          setManualModalOpen(true);
          return;
        }
        setGpsSharingActive(true);
        void sendLocation(
          { latitude: parsed.latitude, longitude: parsed.longitude },
          "GPS",
          mode,
          parsed.accuracyMeters ?? undefined,
        );
      },
      () => {
        setBusy(false);
        setGpsSharingActive(false);
        setError("Không lấy được quyền GPS. Bạn có thể chấm vị trí thủ công trên bản đồ.");
        setManualModalOpen(true);
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  }

  // Periodic GPS refresh while user actively opted into GPS sharing and tab stays visible.
  useEffect(() => {
    if (!gpsSharingActive || !liveState?.canShareLive || !liveState.myLocation) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (typeof navigator === "undefined" || !navigator.geolocation) return;
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const parsed = parseBrowserGeolocationCoords(pos?.coords);
          if (!parsed) return;
          void sendLocation(
            { latitude: parsed.latitude, longitude: parsed.longitude },
            "GPS",
            shareModeRef.current,
            parsed.accuracyMeters ?? undefined,
          );
        },
        () => {},
        { enableHighAccuracy: true, timeout: 8_000 },
      );
    }, 18_000);
    return () => clearInterval(timer);
  }, [gpsSharingActive, liveState?.canShareLive, liveState?.myLocation?.userId]);

  async function handleStopSharing() {
    setBusy(true);
    setError(null);
    setGpsSharingActive(false);
    try {
      await fetch(`/api/trip-companions/${encodeURIComponent(publicationId)}/location`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      await onRefresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateRally(e: React.FormEvent) {
    e.preventDefault();
    if (rallyTitle.trim().length < 2) {
      setError("Nhập tên điểm hẹn tối thiểu 2 ký tự.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      let meetAtIso: string | undefined;
      if (rallyMeetTime) {
        const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
        meetAtIso = new Date(`${today}T${rallyMeetTime}:00+07:00`).toISOString();
      }
      const res = await fetch(`/api/trip-companions/${encodeURIComponent(publicationId)}/beacons`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({
          kind: "RALLY_POINT",
          title: rallyTitle.trim(),
          ...(rallyNote.trim() ? { note: rallyNote.trim() } : {}),
          latitude: rallyCoords.latitude,
          longitude: rallyCoords.longitude,
          ...(meetAtIso ? { meetAt: meetAtIso } : {}),
        }),
      });
      const json = (await res.json()) as { success: boolean; error?: { message: string } };
      if (!res.ok || !json.success) {
        setError(json.error?.message ?? "Không tạo được điểm hẹn.");
        return;
      }
      setRallyTitle("");
      setRallyNote("");
      setRallyMeetTime("");
      setRallyOpen(false);
      await onRefresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleResolveRally(beaconId: string) {
    setBusy(true);
    try {
      await fetch(`/api/trip-companions/${encodeURIComponent(publicationId)}/beacons/${encodeURIComponent(beaconId)}/resolve`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ confirm: true }),
      });
      await onRefresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleSosImagePick(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setSosUploading(true);
    setError(null);
    try {
      const compressed = await compressImageIfNeeded(file);
      const fd = new FormData();
      fd.append("file", compressed);
      fd.append("kind", "IMAGE");
      fd.append("target", "sos");
      const res = await fetch(`/api/trip-companions/${encodeURIComponent(publicationId)}/media`, {
        method: "POST",
        credentials: "same-origin",
        body: fd,
      });
      const json = (await res.json()) as { success: boolean; data?: { url: string }; error?: { message: string } };
      if (!res.ok || !json.success || !json.data?.url) {
        setError(json.error?.message ?? "Không tải được ảnh SOS.");
        return;
      }
      setSosImageUrl(json.data.url);
    } finally {
      setSosUploading(false);
    }
  }

  async function handleSendSos(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/trip-companions/${encodeURIComponent(publicationId)}/beacons`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({
          kind: "SOS",
          sosCategory,
          ...(sosNote.trim() ? { note: sosNote.trim() } : {}),
          latitude: sosCoords.latitude,
          longitude: sosCoords.longitude,
          ...(sosImageUrl ? { imageUrl: sosImageUrl } : {}),
        }),
      });
      const json = (await res.json()) as { success: boolean; error?: { message: string } };
      if (!res.ok || !json.success) {
        setError(json.error?.message ?? "Không gửi được tín hiệu SOS.");
        return;
      }
      setSosNote("");
      setSosImageUrl(null);
      setSosOpen(false);
      await onRefresh();
    } finally {
      setBusy(false);
    }
  }

  const mapLocations = useMemo<PublicLocation[]>(() => {
    if (!liveState) return [];
    const points: PublicLocation[] = [];
    for (const sos of liveState.activeSos) {
      points.push({
        id: `sos_${sos.id}`,
        name: `SOS · ${sos.createdBy.displayName}: ${sos.sosCategoryLabel ?? sos.title}`,
        area: sos.note ?? "Cần hỗ trợ khẩn cấp",
        category: "SOS",
        latitude: sos.latitude,
        longitude: sos.longitude,
      });
    }
    if (liveState.activeRallyPoint) {
      const r = liveState.activeRallyPoint;
      points.push({
        id: `rally_${r.id}`,
        name: `Điểm hẹn: ${r.title}`,
        area: r.meetAt ? `Giờ hẹn ${formatVnClock(r.meetAt)}` : `Ghim bởi ${r.createdBy.displayName}`,
        category: "Điểm hẹn",
        latitude: r.latitude,
        longitude: r.longitude,
      });
    }
    for (const m of liveState.memberLocations) {
      points.push({
        id: `mem_${m.userId}`,
        name: `${m.displayName}${m.relationship === "HOST" ? " (Chủ chuyến)" : ""}`,
        area: `${freshnessLabel(m.freshness, m.ageMinutes, m.updatedAt)} · ${m.source === "GPS" ? "GPS" : "Chọn tay"}`,
        category: "Thành viên",
        latitude: m.latitude,
        longitude: m.longitude,
      });
    }
    return points;
  }, [liveState]);

  if (loading && !liveState) {
    return <div className="clive-locked-card">Đang tải trạng thái vị trí & an toàn nhóm…</div>;
  }

  if (!liveState) {
    return <div className="clive-locked-card">Không tải được trạng thái vị trí nhóm. Hãy thử tải lại trang.</div>;
  }

  if (!liveState.canShareLive) {
    return (
      <section className="clive-locked-card" aria-label="Chia sẻ vị trí đã đóng">
        <p style={{ margin: "0 0 10px", fontWeight: 600, color: "var(--tv-ink)" }}>
          {liveState.lockReason === "COMPLETED"
            ? "Chuyến đi đã hoàn thành — chia sẻ vị trí, điểm hẹn và SOS đã đóng tự động."
            : "Chuyến đồng hành đã hủy — tính năng chia sẻ vị trí đã khóa."}
        </p>
        {liveState.lockReason === "COMPLETED" && (
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span>Nhóm vẫn có thể tiếp tục trò chuyện, gửi ảnh kỷ niệm và tin nhắn thoại.</span>
            <button type="button" className="sa-btn sa-btn-sm sa-btn-primary" onClick={onSwitchToChat}>
              Mở Trò chuyện nhóm
            </button>
          </div>
        )}
      </section>
    );
  }

  const myCoords = liveState.myLocation
    ? { latitude: liveState.myLocation.latitude, longitude: liveState.myLocation.longitude }
    : null;

  return (
    <section aria-label="Vị trí đoàn và an toàn">
      {error && (
        <div className="sa-error-msg" role="alert" style={{ marginBottom: 12 }}>
          {error}
        </div>
      )}

      <div className="clive-grid">
        <div className="clive-left">
          {/* Card 1: My Location Sharing */}
          <div className="clive-card">
            <div className="clive-card-head">
              <span>Chia sẻ vị trí của bạn</span>
              <span style={{ color: liveState.myLocation ? "var(--tv-accent)" : "var(--tv-ink-3)" }}>
                <span className={`clive-dot ${liveState.myLocation ? "clive-dot-active" : "clive-dot-stale"}`} style={{ marginRight: 6 }} />
                {liveState.myLocation ? "Đang bật" : "Chưa bật"}
              </span>
            </div>

            {liveState.myLocation && (
              <div style={{ fontSize: 12.5, color: "var(--tv-ink-2)" }}>
                Tự tắt lúc <strong style={{ color: "var(--tv-ink)" }}>{formatVnClock(liveState.myLocation.expiresAt)}</strong> (giờ VN)
              </div>
            )}

            <div className="clive-preset-grid" role="group" aria-label="Chọn thời hạn chia sẻ vị trí">
              {COMPANION_SHARE_MODES.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={`clive-preset-btn ${shareMode === mode ? "is-active" : ""}`}
                  onClick={() => {
                    setShareMode(mode);
                    if (liveState.myLocation) {
                      void sendLocation(
                        { latitude: liveState.myLocation.latitude, longitude: liveState.myLocation.longitude },
                        liveState.myLocation.source,
                        mode,
                        liveState.myLocation.accuracyMeters,
                      );
                    }
                  }}
                >
                  {COMPANION_SHARE_MODE_LABELS[mode]}
                  {shareMode === mode ? " ✓" : ""}
                </button>
              ))}
            </div>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className="sa-btn sa-btn-sm sa-btn-primary"
                style={{ flex: 1 }}
                disabled={busy}
                onClick={() => requestGpsAndSend(shareMode)}
              >
                <Navigation size={13} aria-hidden="true" />
                {liveState.myLocation ? "Cập nhật GPS" : "Bật chia sẻ GPS"}
              </button>
              <button
                type="button"
                className="sa-btn sa-btn-sm sa-btn-secondary"
                disabled={busy}
                onClick={() => {
                  setManualCoords(myCoords ?? DEFAULT_CENTER);
                  setManualModalOpen(true);
                }}
              >
                Chấm vị trí tay
              </button>
              {liveState.myLocation && (
                <button
                  type="button"
                  className="sa-btn sa-btn-sm sa-btn-danger-outline"
                  disabled={busy}
                  onClick={() => void handleStopSharing()}
                >
                  Dừng chia sẻ
                </button>
              )}
            </div>

            <p className="clive-privacy-note">
              Chỉ lưu duy nhất 1 vị trí mới nhất, không lưu lịch sử di chuyển và tự động xóa khi dừng chia sẻ, rời nhóm hoặc hoàn thành chuyến.
            </p>
          </div>

          {/* Card 2: Quick Actions & Active Rally Point */}
          <div className="clive-card">
            <div className="clive-card-head">
              <span>Thao tác nhanh trong đoàn</span>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 8 }}>
              <button
                type="button"
                className="sa-btn sa-btn-sm sa-btn-secondary"
                onClick={() => {
                  setRallyCoords(myCoords ?? DEFAULT_CENTER);
                  setRallyOpen(true);
                }}
              >
                <MapPin size={13} aria-hidden="true" /> Ghim điểm hẹn
              </button>
              <button
                type="button"
                className="sa-btn sa-btn-sm sa-btn-danger-outline"
                onClick={() => {
                  setSosCoords(myCoords ?? DEFAULT_CENTER);
                  setSosOpen(true);
                }}
              >
                <ShieldAlert size={13} aria-hidden="true" /> Cần hỗ trợ SOS
              </button>
            </div>
            <button
              type="button"
              className="sa-btn sa-btn-sm sa-btn-secondary"
              style={{ width: "100%" }}
              onClick={() => setReportRoadOpen(true)}
            >
              <AlertTriangle size={13} aria-hidden="true" /> Báo tình trạng đường đèo
            </button>

            {liveState.activeRallyPoint && (
              <div
                className={`clive-rally-box${selectedPinId === `rally_${liveState.activeRallyPoint.id}` ? " is-selected" : ""}`}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedPinId(`rally_${liveState.activeRallyPoint!.id}`)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelectedPinId(`rally_${liveState.activeRallyPoint!.id}`);
                  }
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center", marginBottom: 3 }}>
                  <strong style={{ fontSize: 13.5, color: "var(--tv-warn-ink)" }}>
                    Điểm hẹn: {liveState.activeRallyPoint.title}
                  </strong>
                  {liveState.activeRallyPoint.meetAt && (
                    <span className="sa-tag sa-tag-advisory">{formatVnClock(liveState.activeRallyPoint.meetAt)}</span>
                  )}
                </div>
                {liveState.activeRallyPoint.note && (
                  <p style={{ fontSize: 12.5, color: "var(--tv-ink-2)", margin: "0 0 6px" }}>{liveState.activeRallyPoint.note}</p>
                )}
                <div style={{ fontSize: 12, color: "var(--tv-ink-2)", marginBottom: 8 }}>
                  {liveState.activeRallyPoint.createdBy.displayName} ghim
                  {myCoords && (
                    <>
                      {" · Cách bạn "}
                      <strong>
                        {roundDistanceKm(
                          haversineKm(myCoords, {
                            latitude: liveState.activeRallyPoint.latitude,
                            longitude: liveState.activeRallyPoint.longitude,
                          }),
                        ).toLocaleString("vi-VN")}{" "}
                        km
                      </strong>
                    </>
                  )}
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }} onClick={(e) => e.stopPropagation()}>
                  <a
                    href={liveState.activeRallyPoint.googleMapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="sa-btn sa-btn-sm sa-btn-link"
                    style={{ padding: 0 }}
                  >
                    Chỉ đường <ExternalLink size={12} aria-hidden="true" />
                  </a>
                  {liveState.activeRallyPoint.canResolve && (
                    <button
                      type="button"
                      className="sa-btn sa-btn-sm sa-btn-secondary"
                      style={{ marginLeft: "auto" }}
                      disabled={busy}
                      onClick={() => void handleResolveRally(liveState.activeRallyPoint!.id)}
                    >
                      Đã tập trung
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Card 3: Sharing Members */}
          <div className="clive-card">
            <div className="clive-card-head">
              <span>Thành viên đang chia sẻ</span>
              <span style={{ fontVariantNumeric: "tabular-nums" }}>
                {liveState.memberLocations.length}/{liveState.totalActiveParticipants} đang bật
              </span>
            </div>

            {liveState.memberLocations.length === 0 ? (
              <p style={{ fontSize: 13, color: "var(--tv-ink-2)", margin: 0 }}>
                Chưa có thành viên nào bật chia sẻ vị trí. Hãy bấm Bật chia sẻ GPS hoặc Chấm vị trí tay để bắt đầu.
              </p>
            ) : (
              <div className="clive-member-list">
                {liveState.memberLocations.map((m) => {
                  const distKm = myCoords && m.userId !== liveState.myLocation?.userId
                    ? roundDistanceKm(haversineKm(myCoords, { latitude: m.latitude, longitude: m.longitude }))
                    : null;
                  const dotClass = m.freshness === "ACTIVE"
                    ? "clive-dot-active"
                    : m.freshness === "AGING"
                      ? "clive-dot-aging"
                      : "clive-dot-stale";
                  return (
                    <div
                      key={m.userId}
                      className={`clive-member-row${selectedPinId === `mem_${m.userId}` ? " is-selected" : ""}`}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedPinId(`mem_${m.userId}`)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setSelectedPinId(`mem_${m.userId}`);
                        }
                      }}
                    >
                      <div className="clive-member-id">
                        <span className="clive-avatar" aria-hidden="true">
                          {m.avatarUrl ? <img src={m.avatarUrl} alt="" /> : m.displayName.slice(0, 1).toUpperCase()}
                        </span>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 13.5, fontWeight: 500, color: "var(--tv-ink)" }}>
                            {m.displayName}
                            {m.relationship === "HOST" && (
                              <span style={{ fontSize: 11.5, color: "var(--tv-ink-3)", fontWeight: 400 }}> · Chủ chuyến</span>
                            )}
                          </div>
                          <div style={{ fontSize: 12, color: "var(--tv-ink-2)" }}>
                            {distKm !== null
                              ? `Cách bạn ${distKm.toLocaleString("vi-VN")} km`
                              : `${m.latitude.toFixed(4)}, ${m.longitude.toFixed(4)}`}
                          </div>
                        </div>
                      </div>
                      <span className="clive-freshness">
                        <span className={`clive-dot ${dotClass}`} aria-hidden="true" />
                        {freshnessLabel(m.freshness, m.ageMinutes, m.updatedAt)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right: Group Map + Legend + Straggler Alert */}
        <div className="clive-map-wrap">
          <DestinationMap
            destinations={mapLocations}
            label="Bản đồ vị trí thành viên nhóm đồng hành"
            disableDefaultPopup
            showEmptyMap
            selectedId={selectedPinId}
            onSelectDestination={(id) => setSelectedPinId(id)}
          />
          <div className="clive-map-legend" aria-label="Chú giải ghim bản đồ nhóm">
            <span className="clive-legend-items">
              <span className="clive-legend-item">
                <span className="clive-dot clive-dot-active" aria-hidden="true" />
                Thành viên
              </span>
              <span className="clive-legend-item">
                <span className="clive-dot clive-dot-rally" aria-hidden="true" />
                Điểm hẹn tập kết
              </span>
              <span className="clive-legend-item">
                <span className="clive-dot clive-dot-sos" aria-hidden="true" />
                SOS khẩn cấp
              </span>
            </span>
            <span className="clive-legend-hint">Bấm thẻ hoặc chấm để định vị</span>
          </div>
          {liveState.straggler && (
            <div className="clive-straggler-bar" role="status">
              <span>
                <strong>Cảnh báo tụt đoàn ({liveState.straggler.distanceKm.toLocaleString("vi-VN")} km):</strong>{" "}
                {liveState.straggler.memberA.displayName} và {liveState.straggler.memberB.displayName} đang cách nhau vượt ngưỡng{" "}
                {liveState.straggler.thresholdKm} km (tín hiệu dưới 15 phút).
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Manual Pin Sharing Modal */}
      {manualModalOpen && (
        <div className="sa-modal-backdrop" role="dialog" aria-modal="true" aria-label="Chấm vị trí tay">
          <div className="sa-modal">
            <div className="sa-modal-header">
              <h2 className="sa-modal-title">Chấm vị trí hiện tại trên bản đồ</h2>
              <button type="button" className="sa-btn sa-btn-sm sa-btn-secondary" onClick={() => setManualModalOpen(false)}>
                <X size={15} />
              </button>
            </div>
            <div className="sa-modal-body">
              <ManualLocationPicker
                coordinates={manualCoords}
                onChange={(c) => setManualCoords(c)}
                hideApplyButton
              />
            </div>
            <div className="sa-modal-footer">
              <button type="button" className="sa-btn sa-btn-secondary" onClick={() => setManualModalOpen(false)}>Hủy</button>
              <button
                type="button"
                className="sa-btn sa-btn-primary"
                disabled={busy}
                onClick={() => {
                  setGpsSharingActive(false);
                  setManualModalOpen(false);
                  void sendLocation(manualCoords, "MANUAL", shareMode);
                }}
              >
                Chia sẻ vị trí này
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rally Point Modal */}
      {rallyOpen && (
        <div className="sa-modal-backdrop" role="dialog" aria-modal="true" aria-label="Ghim điểm hẹn tập kết">
          <form className="sa-modal" onSubmit={(e) => void handleCreateRally(e)}>
            <div className="sa-modal-header">
              <h2 className="sa-modal-title">Ghim điểm hẹn tập kết</h2>
              <button type="button" className="sa-btn sa-btn-sm sa-btn-secondary" onClick={() => setRallyOpen(false)}>
                <X size={15} />
              </button>
            </div>
            <div className="sa-modal-body">
              <div>
                <label className="sa-field-label" htmlFor="rally-title">Tên điểm hẹn</label>
                <input
                  id="rally-title"
                  className="sa-input"
                  maxLength={160}
                  placeholder="Ví dụ: Nghỉ uống nước đỉnh đèo, Ăn trưa quán phở..."
                  value={rallyTitle}
                  onChange={(e) => setRallyTitle(e.target.value)}
                />
              </div>
              <div>
                <label className="sa-field-label" htmlFor="rally-time">Giờ hẹn hôm nay (không bắt buộc)</label>
                <input
                  id="rally-time"
                  type="time"
                  className="sa-input"
                  value={rallyMeetTime}
                  onChange={(e) => setRallyMeetTime(e.target.value)}
                />
              </div>
              <div>
                <label className="sa-field-label" htmlFor="rally-note">Ghi chú thêm</label>
                <textarea
                  id="rally-note"
                  className="sa-textarea"
                  maxLength={1000}
                  placeholder="Ví dụ: Đỗ xe gọn bên phải gần biển chỉ dẫn..."
                  value={rallyNote}
                  onChange={(e) => setRallyNote(e.target.value)}
                />
              </div>
              <div>
                <span className="sa-field-label">Chọn tọa độ điểm hẹn</span>
                <ManualLocationPicker coordinates={rallyCoords} onChange={(c) => setRallyCoords(c)} hideApplyButton />
              </div>
            </div>
            <div className="sa-modal-footer">
              <button type="button" className="sa-btn sa-btn-secondary" onClick={() => setRallyOpen(false)}>Hủy</button>
              <button type="submit" className="sa-btn sa-btn-primary" disabled={busy}>
                {busy ? "Đang ghim…" : "Ghim điểm hẹn"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* SOS Modal */}
      {sosOpen && (
        <div className="sa-modal-backdrop" role="dialog" aria-modal="true" aria-label="Gửi tín hiệu cần hỗ trợ SOS">
          <form className="sa-modal" onSubmit={(e) => void handleSendSos(e)}>
            <div className="sa-modal-header">
              <h2 className="sa-modal-title" style={{ color: "var(--tv-danger)" }}>Gửi tín hiệu cần hỗ trợ (SOS)</h2>
              <button type="button" className="sa-btn sa-btn-sm sa-btn-secondary" onClick={() => setSosOpen(false)}>
                <X size={15} />
              </button>
            </div>
            <div className="sa-modal-body">
              <div>
                <span className="sa-field-label">Loại sự cố</span>
                <div className="sa-cat-grid">
                  {COMPANION_SOS_CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      className={`sa-cat-opt ${sosCategory === cat ? "is-selected" : ""}`}
                      onClick={() => setSosCategory(cat)}
                    >
                      {sosCategory === cat ? "✓ " : ""}{COMPANION_SOS_CATEGORY_LABELS[cat]}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="sa-field-label" htmlFor="sos-note">Mô tả ngắn vị trí / tình trạng</label>
                <textarea
                  id="sos-note"
                  className="sa-textarea"
                  maxLength={1000}
                  placeholder="Ví dụ: Xe bị đinh cách dốc 2 km, đang đứng sát lề phải..."
                  value={sosNote}
                  onChange={(e) => setSosNote(e.target.value)}
                />
              </div>
              <div>
                <span className="sa-field-label">Vị trí gửi kèm SOS</span>
                <ManualLocationPicker coordinates={sosCoords} onChange={(c) => setSosCoords(c)} hideApplyButton />
              </div>
              <div>
                <span className="sa-field-label">Ảnh hiện trường (không bắt buộc · ≤ 4 MB)</span>
                {sosImageUrl ? (
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <img src={sosImageUrl} alt="Ảnh SOS" className="sa-card-thumb" />
                    <button type="button" className="sa-btn sa-btn-sm sa-btn-danger-outline" onClick={() => setSosImageUrl(null)}>
                      Gỡ ảnh
                    </button>
                  </div>
                ) : (
                  <label className="sa-btn sa-btn-secondary" style={{ width: "100%", borderStyle: "dashed" }}>
                    <Upload size={14} />
                    <span>{sosUploading ? "Đang tải ảnh…" : "Đính kèm 1 ảnh hiện trường"}</span>
                    <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={sosUploading} onChange={(e) => void handleSosImagePick(e)} />
                  </label>
                )}
              </div>
            </div>
            <div className="sa-modal-footer">
              <button type="button" className="sa-btn sa-btn-secondary" onClick={() => setSosOpen(false)}>Hủy</button>
              <button type="submit" className="sa-btn sa-btn-danger-outline" style={{ background: "var(--tv-danger)", color: "var(--tv-on-accent)", borderColor: "var(--tv-danger)" }} disabled={busy || sosUploading}>
                {busy ? "Đang phát SOS…" : "Phát tín hiệu SOS ngay"}
              </button>
            </div>
          </form>
        </div>
      )}

      <ReportRoadAlertDialog
        open={reportRoadOpen}
        onClose={() => setReportRoadOpen(false)}
        defaultCoordinates={myCoords}
        publicationId={publicationId}
      />
    </section>
  );
}
