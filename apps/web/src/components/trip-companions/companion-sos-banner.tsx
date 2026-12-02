"use client";

import { useState } from "react";
import { AlertTriangle, CheckCircle2, ExternalLink, MapPin, ShieldAlert } from "lucide-react";
import type { CompanionBeaconDto } from "@/modules/trip-companions/companion-live-contract";
import type { NearbyRescueResponse } from "@/modules/safety-alerts/safety-alert-contract";
import "./companion-live-safety.css";
import "../safety-alerts/safety-alerts.css";

interface CompanionSosBannerProps {
  publicationId: string;
  activeSos: readonly CompanionBeaconDto[];
  onViewOnMap?: () => void;
  onResolved?: () => void;
}

function formatAgoVi(iso: string): string {
  const mins = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
  if (mins < 1) return "vừa xong";
  if (mins < 60) return `${mins} phút trước`;
  return `${Math.floor(mins / 60)} giờ trước`;
}

export function CompanionSosBanner({
  publicationId,
  activeSos,
  onViewOnMap,
  onResolved,
}: CompanionSosBannerProps) {
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [rescueById, setRescueById] = useState<Record<string, { loading: boolean; data?: NearbyRescueResponse; error?: string }>>({});

  if (activeSos.length === 0) return null;

  async function handleResolve(sos: CompanionBeaconDto) {
    setResolvingId(sos.id);
    try {
      const res = await fetch(
        `/api/trip-companions/${encodeURIComponent(publicationId)}/beacons/${encodeURIComponent(sos.id)}/resolve`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json", "Idempotency-Key": crypto.randomUUID() },
          body: JSON.stringify({ confirm: true }),
        },
      );
      if (res.ok) {
        onResolved?.();
      }
    } finally {
      setResolvingId(null);
    }
  }

  async function handleFindRescue(sos: CompanionBeaconDto) {
    setRescueById((prev) => ({ ...prev, [sos.id]: { loading: true } }));
    try {
      const res = await fetch(
        `/api/trip-companions/${encodeURIComponent(publicationId)}/beacons/${encodeURIComponent(sos.id)}/nearby-rescue`,
        { credentials: "same-origin", cache: "no-store" },
      );
      const json = (await res.json()) as { success: boolean; data?: NearbyRescueResponse; error?: { message: string } };
      if (!res.ok || !json.success || !json.data) {
        setRescueById((prev) => ({ ...prev, [sos.id]: { loading: false, error: json.error?.message ?? "Không tra cứu được điểm cứu hộ." } }));
        return;
      }
      setRescueById((prev) => ({ ...prev, [sos.id]: { loading: false, data: json.data } }));
    } catch {
      setRescueById((prev) => ({ ...prev, [sos.id]: { loading: false, error: "Mất kết nối khi tìm cứu hộ." } }));
    }
  }

  return (
    <section className="clive-sos-banner" role="alert" aria-label="Cảnh báo khẩn cấp SOS trong nhóm">
      {activeSos.map((sos) => {
        const rescue = rescueById[sos.id];
        return (
          <div key={sos.id}>
            <div className="clive-sos-row">
              <div style={{ minWidth: 0, flex: 1 }}>
                <p className="clive-sos-title">
                  <AlertTriangle size={15} style={{ display: "inline", verticalAlign: "-2px", marginRight: 6 }} aria-hidden="true" />
                  Cần hỗ trợ khẩn cấp · {sos.createdBy.displayName} báo: {sos.sosCategoryLabel ?? sos.title} ({formatAgoVi(sos.createdAt)})
                </p>
                {sos.note && <p className="clive-sos-note">&ldquo;{sos.note}&rdquo;</p>}
                {sos.imageUrl && (
                  <a href={sos.imageUrl} target="_blank" rel="noopener noreferrer" style={{ display: "inline-block", marginTop: 6 }}>
                    <img src={sos.imageUrl} alt="Ảnh hiện trường SOS" className="sa-card-thumb" />
                  </a>
                )}
              </div>

              <div className="clive-sos-actions">
                {onViewOnMap && (
                  <button type="button" className="sa-btn sa-btn-sm sa-btn-secondary" onClick={onViewOnMap}>
                    <MapPin size={13} aria-hidden="true" /> Xem bản đồ
                  </button>
                )}
                <a
                  href={sos.googleMapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="sa-btn sa-btn-sm sa-btn-secondary"
                >
                  Chỉ đường Google Maps <ExternalLink size={12} aria-hidden="true" />
                </a>
                <button
                  type="button"
                  className="sa-btn sa-btn-sm sa-btn-secondary"
                  disabled={rescue?.loading}
                  onClick={() => void handleFindRescue(sos)}
                >
                  <ShieldAlert size={13} aria-hidden="true" />
                  {rescue?.loading ? "Đang tìm…" : "Tìm sửa xe / y tế"}
                </button>
                {sos.canResolve && (
                  <button
                    type="button"
                    className="sa-btn sa-btn-sm sa-btn-primary"
                    disabled={resolvingId === sos.id}
                    onClick={() => void handleResolve(sos)}
                  >
                    <CheckCircle2 size={13} aria-hidden="true" />
                    {resolvingId === sos.id ? "Đang đóng…" : "Đã an toàn"}
                  </button>
                )}
              </div>
            </div>

            {rescue && !rescue.loading && (
              <div className="sa-rescue-box">
                {rescue.error ? (
                  <span style={{ color: "var(--tv-danger)" }}>{rescue.error}</span>
                ) : rescue.data?.status === "UNAVAILABLE" ? (
                  <span>Google Maps tạm thời chưa sẵn sàng. Trường hợp nguy cấp hãy gọi 115 / 113 ngay.</span>
                ) : !rescue.data?.items.length ? (
                  <span>Không tìm thấy tiệm sửa xe hoặc trạm y tế gần tọa độ này.</span>
                ) : (
                  <>
                    <strong>Hỗ trợ gần tọa độ của {sos.createdBy.displayName} (từ Google Maps):</strong>
                    <ul className="sa-rescue-list">
                      {rescue.data.items.map((item) => (
                        <li key={item.placeId} className="sa-rescue-item">
                          <span>
                            <strong>{item.name}</strong> · {item.kindLabel} ({item.distanceKm.toLocaleString("vi-VN")} km)
                          </span>
                          <a className="sa-btn sa-btn-sm sa-btn-link" href={item.googleMapsUrl} target="_blank" rel="noopener noreferrer">
                            Chỉ đường ↗
                          </a>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}
