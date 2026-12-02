"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import type { CompanionLiveState } from "@/modules/trip-companions/companion-live-contract";
import "./companion-live-safety.css";

export function InTripCompanionStrip({ publicationId }: { publicationId: string | null }) {
  const [live, setLive] = useState<CompanionLiveState | null>(null);

  useEffect(() => {
    if (!publicationId) return;
    let active = true;
    const load = async () => {
      try {
        const res = await fetch(`/api/trip-companions/${encodeURIComponent(publicationId)}/live-state`, {
          credentials: "same-origin",
          cache: "no-store",
        });
        if (!res.ok) return;
        const json = (await res.json()) as { success: boolean; data?: CompanionLiveState };
        if (active && json.success && json.data) setLive(json.data);
      } catch {
        // Non-blocking status strip.
      }
    };
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 15_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [publicationId]);

  if (!publicationId || !live || !live.canShareLive) return null;

  const hasSos = live.activeSos.length > 0;
  return (
    <div className={`clive-intrip-strip ${hasSos ? "has-sos" : ""}`}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
        <span className={`clive-dot ${hasSos ? "clive-dot-aging" : "clive-dot-active"}`} style={hasSos ? { background: "var(--tv-danger)" } : undefined} />
        {hasSos ? (
          <strong>
            SOS: {live.activeSos[0]!.createdBy.displayName} cần hỗ trợ ({live.activeSos[0]!.sosCategoryLabel ?? live.activeSos[0]!.title})
          </strong>
        ) : (
          <span>
            <strong>Nhóm đồng hành</strong> · {live.memberLocations.length}/{live.totalActiveParticipants} đang chia sẻ vị trí
            {live.straggler ? ` · Tụt đoàn ${live.straggler.distanceKm.toLocaleString("vi-VN")} km` : ""}
          </span>
        )}
      </span>
      <Link
        href={`/trip-companions/${publicationId}/group?tab=live` as Route}
        style={{ color: hasSos ? "var(--tv-danger)" : "var(--tv-accent)", fontWeight: 500, textDecoration: "none" }}
      >
        {hasSos ? "Xem vị trí SOS ngay →" : "Mở bản đồ đoàn →"}
      </Link>
    </div>
  );
}
