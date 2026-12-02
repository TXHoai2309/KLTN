"use client";

import { useEffect, useRef, useState } from "react";
import { MapPin, Upload, X } from "lucide-react";
import ManualLocationPicker from "@/components/in-trip/manual-location-picker";
import { compressImageIfNeeded } from "@/lib/client-image-compress";
import type { MapCoordinate } from "@/modules/map/map-model";
import {
  ROAD_SAFETY_ALERT_CATEGORIES,
  ROAD_SAFETY_CATEGORY_LABELS,
  type RoadSafetyAlertCategoryValue,
  type SafetyAlertItem,
} from "@/modules/safety-alerts/safety-alert-contract";
import "./safety-alerts.css";

export interface ReportDestinationOption {
  id: string;
  name: string;
  area: string;
  latitude: number;
  longitude: number;
}

interface ReportRoadAlertDialogProps {
  open: boolean;
  onClose: () => void;
  onCreated?: (alert: SafetyAlertItem) => void;
  defaultCoordinates?: MapCoordinate | null;
  publicationId?: string | null;
  destinations?: readonly ReportDestinationOption[];
}

const DEFAULT_HA_GIANG_CENTER: MapCoordinate = { latitude: 23.1681, longitude: 105.2496 };

export function ReportRoadAlertDialog({
  open,
  onClose,
  onCreated,
  defaultCoordinates,
  publicationId,
  destinations = [],
}: ReportRoadAlertDialogProps) {
  const [category, setCategory] = useState<RoadSafetyAlertCategoryValue>("LANDSLIDE");
  const [customTitle, setCustomTitle] = useState("");
  const [severity, setSeverity] = useState<"ADVISORY" | "HIGH">("HIGH");
  const [description, setDescription] = useState("");
  const [coordinates, setCoordinates] = useState<MapCoordinate>(defaultCoordinates ?? DEFAULT_HA_GIANG_CENTER);
  const [showMapPicker, setShowMapPicker] = useState(false);
  const [destinationId, setDestinationId] = useState("");
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [locating, setLocating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idempotencyKeyRef = useRef<string>(crypto.randomUUID());

  useEffect(() => {
    if (!open) return;
    if (defaultCoordinates) setCoordinates(defaultCoordinates);
    setError(null);
    idempotencyKeyRef.current = crypto.randomUUID();
  }, [open, defaultCoordinates]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  function handleLocateGps() {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setError("Trình duyệt không hỗ trợ GPS. Hãy chọn vị trí trực tiếp trên bản đồ.");
      setShowMapPicker(true);
      return;
    }
    setLocating(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoordinates({
          latitude: Number(pos.coords.latitude.toFixed(6)),
          longitude: Number(pos.coords.longitude.toFixed(6)),
        });
        setLocating(false);
      },
      () => {
        setError("Không lấy được GPS (hoặc bạn đã từ chối quyền). Hãy chấm trực tiếp trên bản đồ bên dưới.");
        setShowMapPicker(true);
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  }

  async function handleImagePick(event: React.ChangeEvent<HTMLInputElement>) {
    const picked = event.target.files?.[0];
    event.target.value = "";
    if (!picked) return;
    setUploading(true);
    setError(null);
    try {
      const compressed = await compressImageIfNeeded(picked);
      if (compressed.size > 4 * 1024 * 1024) {
        setError("Ảnh sau khi nén vẫn vượt quá 4 MB. Vui lòng chọn ảnh nhẹ hơn.");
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
        setError(json.error?.message ?? "Không tải được ảnh hiện trường.");
        return;
      }
      setImageUrl(json.data.url);
    } catch {
      setError("Mất kết nối khi tải ảnh. Bạn vẫn có thể gửi cảnh báo không cần ảnh.");
    } finally {
      setUploading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting || uploading) return;
    if (category === "OTHER" && customTitle.trim().length < 2) {
      setError("Vui lòng nhập tiêu đề ngắn khi chọn mục Khác.");
      return;
    }
    if (description.trim().length < 5) {
      setError("Vui lòng mô tả ngắn tối thiểu 5 ký tự về tình trạng đường.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const payload = {
        category,
        ...(category === "OTHER" ? { customTitle: customTitle.trim() } : {}),
        severity,
        description: description.trim(),
        latitude: coordinates.latitude,
        longitude: coordinates.longitude,
        ...(destinationId ? { destinationId } : {}),
        ...(imageUrl ? { imageUrl } : {}),
        ...(publicationId ? { publicationId } : {}),
      };
      const res = await fetch("/api/safety-alerts", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "content-type": "application/json",
          "Idempotency-Key": idempotencyKeyRef.current,
        },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as {
        success: boolean;
        operationStatus?: "SUCCESS" | "FAILED" | "UNKNOWN";
        data?: SafetyAlertItem;
        error?: { message: string };
      };
      if (json.operationStatus === "UNKNOWN" || res.status === 503) {
        setError("Chưa xác định được cảnh báo đã lưu hay chưa. Bấm Gửi lại để thử lại an toàn mà không bị trùng.");
        return;
      }
      if (!res.ok || !json.success || !json.data) {
        setError(json.error?.message ?? "Không gửi được cảnh báo.");
        idempotencyKeyRef.current = crypto.randomUUID();
        return;
      }
      idempotencyKeyRef.current = crypto.randomUUID();
      setDescription("");
      setCustomTitle("");
      setImageUrl(null);
      setDestinationId("");
      setShowMapPicker(false);
      onCreated?.(json.data);
      onClose();
    } catch {
      setError("Mất kết nối mạng. Bấm Gửi lại để thử lại an toàn (không tạo cảnh báo trùng).");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="sa-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-road-alert-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form className="sa-modal" onSubmit={(e) => void handleSubmit(e)}>
        <div className="sa-modal-header">
          <h2 id="report-road-alert-title" className="sa-modal-title">Báo tình trạng đường</h2>
          <button type="button" className="sa-btn sa-btn-sm sa-btn-secondary" aria-label="Đóng" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div className="sa-modal-body">
          {error && <div className="sa-error-msg" role="alert">{error}</div>}

          <div>
            <span className="sa-field-label">Loại cảnh báo</span>
            <div className="sa-cat-grid">
              {ROAD_SAFETY_ALERT_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`sa-cat-opt ${category === cat ? "is-selected" : ""}`}
                  onClick={() => {
                    setCategory(cat);
                    setSeverity(cat === "LANDSLIDE" || cat === "ACCIDENT" || cat === "CLOSED" ? "HIGH" : "ADVISORY");
                  }}
                >
                  {category === cat ? "✓ " : ""}{ROAD_SAFETY_CATEGORY_LABELS[cat]}
                </button>
              ))}
            </div>
          </div>

          {category === "OTHER" && (
            <div>
              <label className="sa-field-label" htmlFor="sa-custom-title">Tiêu đề sự cố (mục Khác)</label>
              <input
                id="sa-custom-title"
                className="sa-input"
                maxLength={120}
                placeholder="Ví dụ: Đá lăn nhỏ trên dốc, đàn gia súc chắn đường..."
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
              />
            </div>
          )}

          <div>
            <span className="sa-field-label">Mức độ</span>
            <div className="sa-sev-row">
              <button
                type="button"
                className={`sa-sev-opt ${severity === "ADVISORY" ? "is-advisory" : ""}`}
                onClick={() => setSeverity("ADVISORY")}
              >
                Lưu ý
              </button>
              <button
                type="button"
                className={`sa-sev-opt ${severity === "HIGH" ? "is-high" : ""}`}
                onClick={() => setSeverity("HIGH")}
              >
                Nguy hiểm
              </button>
            </div>
          </div>

          <div>
            <span className="sa-field-label">Vị trí thực tế (giữ nguyên tọa độ GPS riêng)</span>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span className="sa-coords" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <MapPin size={14} /> {coordinates.latitude.toFixed(4)}, {coordinates.longitude.toFixed(4)}
              </span>
              <button type="button" className="sa-btn sa-btn-sm sa-btn-secondary" disabled={locating} onClick={handleLocateGps}>
                {locating ? "Đang lấy GPS…" : "Lấy vị trí hiện tại"}
              </button>
              <button type="button" className="sa-btn sa-btn-sm sa-btn-link" onClick={() => setShowMapPicker((v) => !v)}>
                {showMapPicker ? "Ẩn bản đồ chọn" : "Chọn trên bản đồ"}
              </button>
            </div>
            {showMapPicker && (
              <div style={{ marginTop: 8 }}>
                <ManualLocationPicker
                  coordinates={coordinates}
                  onChange={(coord) => setCoordinates(coord)}
                  hideApplyButton
                />
              </div>
            )}
          </div>

          {destinations.length > 0 && (
            <div>
              <label className="sa-field-label" htmlFor="sa-dest-link">Gần điểm đến (không bắt buộc)</label>
              <select
                id="sa-dest-link"
                className="sa-select"
                value={destinationId}
                onChange={(e) => {
                  const id = e.target.value;
                  setDestinationId(id);
                  const found = destinations.find((d) => d.id === id);
                  if (found) setCoordinates({ latitude: found.latitude, longitude: found.longitude });
                }}
              >
                <option value="">— Không gắn điểm cụ thể —</option>
                {destinations.map((d) => (
                  <option key={d.id} value={d.id}>{d.name} ({d.area})</option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="sa-field-label" htmlFor="sa-desc">Mô tả ngắn tình trạng đường</label>
            <textarea
              id="sa-desc"
              className="sa-textarea"
              maxLength={1000}
              placeholder="Ví dụ: Đất đá sạt nửa làn đường, xe máy đi chậm vẫn qua được..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div>
            <span className="sa-field-label">Ảnh hiện trường (không bắt buộc · tối đa 4 MB)</span>
            {imageUrl ? (
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <img src={imageUrl} alt="Ảnh hiện trường" className="sa-card-thumb" />
                <button type="button" className="sa-btn sa-btn-sm sa-btn-danger-outline" onClick={() => setImageUrl(null)}>
                  Gỡ ảnh
                </button>
              </div>
            ) : (
              <label className="sa-btn sa-btn-secondary" style={{ width: "100%", borderStyle: "dashed" }}>
                <Upload size={15} />
                <span>{uploading ? "Đang tải ảnh…" : "Thêm 1 ảnh hiện trường"}</span>
                <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={uploading} onChange={(e) => void handleImagePick(e)} />
              </label>
            )}
          </div>
        </div>

        <div className="sa-modal-footer">
          <button type="button" className="sa-btn sa-btn-secondary" onClick={onClose}>Hủy</button>
          <button type="submit" className="sa-btn sa-btn-primary" disabled={submitting || uploading}>
            {submitting ? "Đang gửi…" : "Gửi cảnh báo"}
          </button>
        </div>
      </form>
    </div>
  );
}
