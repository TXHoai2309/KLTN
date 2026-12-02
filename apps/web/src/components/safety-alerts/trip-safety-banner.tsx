"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { AlertTriangle, Plus } from "lucide-react";
import type { TripMatchedSafetyAlert } from "@/modules/safety-alerts/safety-alert-contract";
import { ReportRoadAlertDialog } from "./report-road-alert-dialog";
import "./safety-alerts.css";

interface TripSafetyBannerProps {
  tripId: string;
  showReportButton?: boolean;
  publicationId?: string | null;
  onAskAiAdjust?: (prompt: string) => void;
}

export function TripSafetyBanner({
  tripId,
  showReportButton = false,
  publicationId = null,
  onAskAiAdjust,
}: TripSafetyBannerProps) {
  const [matches, setMatches] = useState<TripMatchedSafetyAlert[]>([]);
  const [reportOpen, setReportOpen] = useState(false);

  async function loadMatches() {
    try {
      const res = await fetch(`/api/trips/${encodeURIComponent(tripId)}/safety-alerts`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) return;
      const json = (await res.json()) as { success: boolean; data?: { matches: TripMatchedSafetyAlert[] } };
      if (json.success && json.data) {
        setMatches(json.data.matches);
      }
    } catch {
      // Advisory banner fails quietly.
    }
  }

  useEffect(() => {
    void loadMatches();
  }, [tripId]);

  if (matches.length === 0 && !showReportButton) {
    return null;
  }

  const adjustPrompt = matches.length > 0
    ? `Tuyến đường của mình đang có cảnh báo "${matches[0]!.alert.customTitle || matches[0]!.alert.categoryLabel}" gần ${matches[0]!.matchedStopNames[0] ?? "điểm dừng trong lịch"}. Bạn tư vấn giúp mình cách điều chỉnh lịch tránh đoạn này nhé.`
    : "";

  return (
    <>
      {matches.length > 0 && (
        <section className="sa-trip-banner" aria-label="Cảnh báo đường đèo gần chuyến đi">
          <div className="sa-trip-banner-head">
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <AlertTriangle size={16} aria-hidden="true" />
              Có {matches.length} cảnh báo đường đèo gần lịch trình của bạn
            </span>
          </div>
          <ul className="sa-trip-banner-list">
            {matches.slice(0, 3).map((m) => (
              <li key={m.alert.id}>
                <strong>{m.alert.customTitle || m.alert.categoryLabel}</strong>{" "}
                {m.nearestDistanceKm === 0 || m.nearestDistanceKm === null
                  ? `tại ${m.matchedStopNames[0]}`
                  : `cách ${m.matchedStopNames[0]} ${m.nearestDistanceKm.toLocaleString("vi-VN")} km`}{" "}
                ({m.alert.confirmCount} xác nhận
                {m.alert.rescueContactedAt ? " · đã gọi cứu hộ" : ""})
              </li>
            ))}
          </ul>
          <div className="sa-trip-banner-actions">
            <Link href={"/safety-alerts" as Route} className="sa-btn sa-btn-sm sa-btn-secondary">
              Xem bản đồ cảnh báo
            </Link>
            {onAskAiAdjust ? (
              <button
                type="button"
                className="sa-btn sa-btn-sm sa-btn-link"
                onClick={() => onAskAiAdjust(adjustPrompt)}
              >
                Nhờ Trợ lý AI điều chỉnh lịch →
              </button>
            ) : (
              <Link href={`/trips/${tripId}/in-trip` as Route} className="sa-btn sa-btn-sm sa-btn-link">
                Nhờ Trợ lý AI điều chỉnh lịch →
              </Link>
            )}
            {showReportButton && (
              <button
                type="button"
                className="sa-btn sa-btn-sm sa-btn-secondary"
                onClick={() => setReportOpen(true)}
              >
                <Plus size={13} aria-hidden="true" /> Báo tình trạng đường
              </button>
            )}
          </div>
        </section>
      )}

      {matches.length === 0 && showReportButton && (
        <div style={{ marginBottom: 10 }}>
          <button
            type="button"
            className="sa-btn sa-btn-sm sa-btn-secondary"
            onClick={() => setReportOpen(true)}
          >
            <AlertTriangle size={13} aria-hidden="true" /> Báo tình trạng đường
          </button>
        </div>
      )}

      <ReportRoadAlertDialog
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        publicationId={publicationId}
        onCreated={() => void loadMatches()}
      />
    </>
  );
}
