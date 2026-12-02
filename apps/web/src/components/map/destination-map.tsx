"use client";
import React, { useEffect, useRef, useState } from "react";
import { useTheme } from "next-themes";
import type { PublicLocation } from "@/modules/destination/public-destination-list";
import type { ExploreReturnHref } from "@/modules/destination/destination-detail-navigation";
import { projectMarkers, type RouteGeometry } from "@/modules/map/map-model";
import { mapStyle, readMapBackground, saveMapBackground, type MapBackground } from "@/modules/map/map-config";
import { loadMapLibrary, mountDestinationMap, type MapStyleController } from "@/modules/map/map-renderer";
import { startMapSession } from "@/modules/map/map-session";

export default function DestinationMap({ destinations, label = "Bản đồ điểm đến Hà Giang", returnTo, routeGeometry, disableDefaultPopup = false, showEmptyMap = false, selectedId = null, onSelectDestination }: {
  destinations: readonly PublicLocation[]; label?: string; returnTo?: ExploreReturnHref; routeGeometry?: RouteGeometry; disableDefaultPopup?: boolean; showEmptyMap?: boolean; selectedId?: string | null; onSelectDestination?: (id: string) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapStyleController | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const points = projectMarkers(destinations);
  const pointsSignature = points
    .map((p) => `${p.id}:${p.latitude.toFixed(6)},${p.longitude.toFixed(6)}:${p.name}:${p.area}:${p.category}:${p.image?.url ?? ""}`)
    .join("|");
  const routeSignature = routeGeometry
    ? `${routeGeometry.type}:${routeGeometry.coordinates.length}:${routeGeometry.coordinates[0]?.join(",") ?? ""}:${routeGeometry.coordinates[routeGeometry.coordinates.length - 1]?.join(",") ?? ""}`
    : "";
  const pointsRef = useRef(points);
  pointsRef.current = points;
  const routeRef = useRef(routeGeometry);
  routeRef.current = routeGeometry;
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const onSelectRef = useRef(onSelectDestination);
  onSelectRef.current = onSelectDestination;
  const { resolvedTheme } = useTheme();
  const [background, setBackground] = useState<MapBackground>("default");
  useEffect(() => { setBackground(readMapBackground()); }, []);
  const style = mapStyle(resolvedTheme, background);
  const styleRef = useRef(style);
  styleRef.current = style;
  useEffect(() => {
    if (!container.current || (!showEmptyMap && pointsRef.current.length === 0)) return;
    const host = container.current;
    return startMapSession({ load: loadMapLibrary, onState: setState,
      mount: (library, ready, fail) => mountDestinationMap(host, library, pointsRef.current, styleRef.current, returnTo, ready, fail,
        {
          routeGeometry: routeRef.current,
          onMap: map => { mapRef.current = map; },
          disablePopup: disableDefaultPopup,
          selectedId: selectedIdRef.current,
          onSelect: id => { onSelectRef.current?.(id); },
        }),
    });
    // Depend on content signatures rather than array identity so polling or focus refreshes never remount the map unnecessarily.
  }, [pointsSignature, routeSignature, attempt, returnTo, disableDefaultPopup, showEmptyMap]);
  useEffect(() => { mapRef.current?.setStyle(style); }, [style]);
  useEffect(() => { mapRef.current?.setSelectedId?.(selectedId ?? null); }, [selectedId]);
  if (!showEmptyMap && points.length === 0) return <section className="destination-map" aria-label={label}>
    <div className="destination-map-state" role="status">{destinations.length
      ? "Các điểm đến này chưa có tọa độ hợp lệ để hiển thị trên bản đồ. Bạn vẫn có thể dùng Danh sách."
      : "Không tìm thấy điểm đến phù hợp."}</div>
  </section>;
  return <section className="destination-map" aria-label={label}>
    <div ref={container} className="destination-map-canvas" aria-label={label} style={{ visibility: state === "ready" ? "visible" : "hidden" }} />
    {state === "ready" && <button type="button" className="destination-map-background" aria-pressed={background === "terrain"}
      onClick={() => { const next = background === "terrain" ? "default" : "terrain"; setBackground(next); saveMapBackground(next); }}>
      {background === "terrain" ? "Nền thường" : "Nền địa hình"}
    </button>}
    {state !== "ready" && <div className="destination-map-state destination-map-overlay" role={state === "error" ? "alert" : "status"} aria-busy={state === "loading"}>
      <strong>{state === "loading" ? "Đang tải bản đồ…" : "Bản đồ hiện không khả dụng"}</strong>
      {state === "error" && <><p>Không thể tải bản đồ. Thông tin điểm đến và Danh sách vẫn khả dụng.</p><button type="button" onClick={() => { setState("loading"); setAttempt(value => value + 1); }}>Thử lại bản đồ</button></>}
    </div>}
    {points.length > 0 && points.length < destinations.length && <p className="destination-map-note">{destinations.length - points.length} điểm đến chưa có tọa độ hợp lệ; xem trong Danh sách.</p>}
  </section>;
}
