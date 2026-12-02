"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Camera, Check, ChevronDown, ChevronRight, ImagePlus, MapPin, Search, X } from "lucide-react";
import ManualLocationPicker from "@/components/in-trip/manual-location-picker";
import { compressImageIfNeeded } from "@/lib/client-image-compress";
import type { MapCoordinate } from "@/modules/map/map-model";
import {
  ROAD_SAFETY_ALERT_CATEGORIES,
  ROAD_SAFETY_CATEGORY_LABELS,
  type RoadSafetyAlertCategoryValue,
  type SafetyAlertItem,
} from "@/modules/safety-alerts/safety-alert-contract";
import { parseBrowserGeolocationCoords } from "@/modules/safety-alerts/safety-alert-geo";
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

function normalizeSearch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "d")
    .toLowerCase()
    .trim();
}

function isWithinHaGiangBounds(lat: number, lng: number): boolean {
  return lat >= 21.5 && lat <= 24.0 && lng >= 103.5 && lng <= 106.5;
}

export function ReportRoadAlertDialog({
  open,
  onClose,
  onCreated,
  defaultCoordinates,
  publicationId,
  destinations = [],
}: ReportRoadAlertDialogProps) {
  const [category, setCategory] = useState<RoadSafetyAlertCategoryValue>("LANDSLIDE");
  const [categoryMenuOpen, setCategoryMenuOpen] = useState(false);
  const [categoryQuery, setCategoryQuery] = useState("");
  const [customTitle, setCustomTitle] = useState("");
  const [severity, setSeverity] = useState<"ADVISORY" | "HIGH">("HIGH");
  const [description, setDescription] = useState("");
  const [coordinates, setCoordinates] = useState<MapCoordinate>(defaultCoordinates ?? DEFAULT_HA_GIANG_CENTER);
  const [gpsStatusNote, setGpsStatusNote] = useState<string | null>(null);
  const [showMapPicker, setShowMapPicker] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [destinationId, setDestinationId] = useState("");
  const [destinationQuery, setDestinationQuery] = useState("");
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [locating, setLocating] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const idempotencyKeyRef = useRef<string>(crypto.randomUUID());
  const comboRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const filteredCategories = useMemo(() => {
    const q = normalizeSearch(categoryQuery);
    if (!q) return [...ROAD_SAFETY_ALERT_CATEGORIES];
    return ROAD_SAFETY_ALERT_CATEGORIES.filter((cat) =>
      normalizeSearch(ROAD_SAFETY_CATEGORY_LABELS[cat]).includes(q),
    );
  }, [categoryQuery]);

  const filteredDestinations = useMemo(() => {
    const q = normalizeSearch(destinationQuery);
    if (!q) return destinations;
    return destinations.filter(
      (d) => normalizeSearch(d.name).includes(q) || normalizeSearch(d.area).includes(q),
    );
  }, [destinations, destinationQuery]);

  const selectedDestination = useMemo(
    () => destinations.find((d) => d.id === destinationId) ?? null,
    [destinations, destinationId],
  );

  // Reset form session + automatically locate GPS when opening the dialog
  useEffect(() => {
    if (!open) return;
    setError(null);
    setCategoryMenuOpen(false);
    setCategoryQuery("");
    setShowAdvanced(false);
    setDestinationQuery("");
    idempotencyKeyRef.current = crypto.randomUUID();

    if (defaultCoordinates) {
      setCoordinates(defaultCoordinates);
      setGpsStatusNote(null);
      return;
    }

    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGpsStatusNote("Trình duyệt không hỗ trợ GPS tự động — có thể chấm trực tiếp trên bản đồ.");
      return;
    }

    let cancelled = false;
    setLocating(true);
    setGpsStatusNote("Đang tự động lấy vị trí GPS hiện tại…");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (cancelled) return;
        try {
          const parsed = parseBrowserGeolocationCoords(pos?.coords);
          if (!parsed) {
            setGpsStatusNote("Chưa đọc được tọa độ GPS tự động — bấm Lấy lại GPS hoặc Chọn trên bản đồ.");
            return;
          }
          if (!isWithinHaGiangBounds(parsed.latitude, parsed.longitude)) {
            setGpsStatusNote("GPS hiện tại nằm ngoài khu vực Hà Giang — hãy chọn vị trí trên bản đồ.");
            return;
          }
          setCoordinates({ latitude: parsed.latitude, longitude: parsed.longitude });
          setGpsStatusNote("Đã tự động lấy vị trí GPS hiện tại.");
        } finally {
          setLocating(false);
        }
      },
      () => {
        if (cancelled) return;
        setLocating(false);
        setGpsStatusNote("Chưa cấp quyền GPS tự động — bấm Lấy lại GPS hoặc Chọn trên bản đồ.");
      },
      { enableHighAccuracy: true, timeout: 8_000 },
    );

    return () => {
      cancelled = true;
    };
  }, [open, defaultCoordinates]);

  // Focus category search box when opening dropdown
  useEffect(() => {
    if (!categoryMenuOpen) return;
    const id = window.requestAnimationFrame(() => searchInputRef.current?.focus());
    const onPointerDown = (e: MouseEvent) => {
      if (comboRef.current && !comboRef.current.contains(e.target as Node)) {
        setCategoryMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.cancelAnimationFrame(id);
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, [categoryMenuOpen]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (categoryMenuOpen) {
          setCategoryMenuOpen(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, categoryMenuOpen, onClose]);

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
        try {
          const parsed = parseBrowserGeolocationCoords(pos?.coords);
          if (!parsed) {
            setError("Tọa độ GPS trả về không hợp lệ. Hãy kiểm tra cài đặt GPS hoặc chấm trực tiếp trên bản đồ.");
            setShowMapPicker(true);
            return;
          }
          if (!isWithinHaGiangBounds(parsed.latitude, parsed.longitude)) {
            setError("Tọa độ GPS hiện tại nằm ngoài khu vực Hà Giang. Hãy chấm trực tiếp trên bản đồ.");
            setShowMapPicker(true);
            return;
          }
          setCoordinates({
            latitude: parsed.latitude,
            longitude: parsed.longitude,
          });
          setGpsStatusNote("Đã cập nhật theo vị trí GPS hiện tại.");
        } finally {
          setLocating(false);
        }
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
      setError("Mất kết nối khi tải ảnh. Vui lòng thử lại để gửi cảnh báo.");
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
    if (!imageUrl) {
      setError("Vui lòng chụp hoặc chọn ảnh hiện trường trước khi gửi cảnh báo.");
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
      setDestinationQuery("");
      setShowMapPicker(false);
      setShowAdvanced(false);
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

          <div className="sa-combo" ref={comboRef}>
            <span className="sa-field-label">Loại cảnh báo</span>
            <button
              type="button"
              className="sa-combo-trigger"
              aria-haspopup="listbox"
              aria-expanded={categoryMenuOpen}
              onClick={() => {
                setCategoryMenuOpen((v) => !v);
                setCategoryQuery("");
              }}
            >
              <span>{ROAD_SAFETY_CATEGORY_LABELS[category]}</span>
              <ChevronDown size={16} aria-hidden="true" />
            </button>

            {categoryMenuOpen && (
              <div className="sa-combo-menu" role="listbox" aria-label="Chọn loại cảnh báo">
                <div className="sa-combo-search-wrap">
                  <Search size={14} aria-hidden="true" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    className="sa-combo-search"
                    placeholder="Tìm loại cảnh báo (vd: sạt lở, sương mù, khác)..."
                    value={categoryQuery}
                    onChange={(e) => setCategoryQuery(e.target.value)}
                  />
                </div>
                <div className="sa-combo-list">
                  {filteredCategories.length === 0 ? (
                    <div className="sa-combo-empty">Không có loại phù hợp.</div>
                  ) : (
                    filteredCategories.map((cat) => {
                      const selected = category === cat;
                      return (
                        <button
                          key={cat}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          className={`sa-combo-item ${selected ? "is-selected" : ""}`}
                          onClick={() => {
                            setCategory(cat);
                            setSeverity(cat === "LANDSLIDE" || cat === "ACCIDENT" || cat === "CLOSED" ? "HIGH" : "ADVISORY");
                            setCategoryMenuOpen(false);
                            setCategoryQuery("");
                          }}
                        >
                          <span>{ROAD_SAFETY_CATEGORY_LABELS[cat]}</span>
                          {selected && <Check size={14} aria-hidden="true" />}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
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
                {locating ? "Đang lấy GPS…" : "Lấy lại GPS"}
              </button>
              <button type="button" className="sa-btn sa-btn-sm sa-btn-link" onClick={() => setShowMapPicker((v) => !v)}>
                {showMapPicker ? "Ẩn bản đồ chọn" : "Chọn trên bản đồ"}
              </button>
            </div>
            {gpsStatusNote && <div className="sa-gps-note">{gpsStatusNote}</div>}
            {showMapPicker && (
              <div style={{ marginTop: 8 }}>
                <ManualLocationPicker
                  coordinates={coordinates}
                  onChange={(coord) => {
                    setCoordinates(coord);
                    setGpsStatusNote("Đã chọn tọa độ thủ công trên bản đồ.");
                  }}
                  hideApplyButton
                />
              </div>
            )}
          </div>

          <div>
            <label className="sa-field-label" htmlFor="sa-desc">Mô tả ngắn tình trạng đường (không bắt buộc)</label>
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
            <span className="sa-field-label">
              Ảnh hiện trường <span className="sa-required-mark" aria-hidden="true">*</span> (bắt buộc · tối đa 4 MB)
            </span>
            {imageUrl ? (
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <img src={imageUrl} alt="Ảnh hiện trường" className="sa-card-thumb" />
                <button type="button" className="sa-btn sa-btn-sm sa-btn-danger-outline" onClick={() => setImageUrl(null)}>
                  Gỡ ảnh
                </button>
              </div>
            ) : (
              <>
                <div className="sa-photo-btn-row">
                  <label className="sa-btn sa-btn-tint" style={{ flex: 1 }}>
                    <Camera size={15} aria-hidden="true" />
                    <span>{uploading ? "Đang tải ảnh…" : "Chụp ảnh ngay"}</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      capture="environment"
                      hidden
                      disabled={uploading}
                      onChange={(e) => void handleImagePick(e)}
                    />
                  </label>
                  <label className="sa-btn sa-btn-secondary" style={{ flex: 1, borderStyle: "dashed" }}>
                    <ImagePlus size={15} aria-hidden="true" />
                    <span>{uploading ? "Đang tải…" : "Chọn từ thư viện"}</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      hidden
                      disabled={uploading}
                      onChange={(e) => void handleImagePick(e)}
                    />
                  </label>
                </div>
                <div className="sa-gps-note">
                  Bắt buộc đính kèm ảnh hiện trường để xác thực sự cố (bấm Chụp ảnh ngay trên điện thoại hoặc chọn ảnh đã chụp sẵn khi qua đoạn mất sóng).
                </div>
              </>
            )}
          </div>

          {destinations.length > 0 && (
            <div className="sa-advanced">
              <button
                type="button"
                className="sa-advanced-toggle"
                aria-expanded={showAdvanced}
                onClick={() => setShowAdvanced((v) => !v)}
              >
                <span className="sa-advanced-left">
                  {showAdvanced ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}
                  <span>Tùy chọn nâng cao</span>
                </span>
                {selectedDestination && (
                  <span className="sa-advanced-badge">{selectedDestination.name}</span>
                )}
              </button>

              {showAdvanced && (
                <div className="sa-advanced-body">
                  <label className="sa-field-label" htmlFor="sa-dest-link" style={{ marginBottom: 0 }}>
                    Gắn gần điểm đến (không bắt buộc)
                  </label>
                  <input
                    type="text"
                    className="sa-input"
                    placeholder="Lọc nhanh tên điểm đến hoặc khu vực..."
                    value={destinationQuery}
                    onChange={(e) => setDestinationQuery(e.target.value)}
                  />
                  <select
                    id="sa-dest-link"
                    className="sa-select"
                    value={destinationId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setDestinationId(id);
                      const found = destinations.find((d) => d.id === id);
                      if (found) {
                        setCoordinates({ latitude: found.latitude, longitude: found.longitude });
                        setGpsStatusNote(`Đã lấy tọa độ gần ${found.name}.`);
                      }
                    }}
                  >
                    <option value="">— Không gắn điểm cụ thể —</option>
                    {filteredDestinations.map((d) => (
                      <option key={d.id} value={d.id}>{d.name} ({d.area})</option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="sa-modal-footer">
          <button type="button" className="sa-btn sa-btn-secondary" onClick={onClose}>Hủy</button>
          <button
            type="submit"
            className="sa-btn sa-btn-primary"
            disabled={submitting || uploading || !imageUrl}
            title={!imageUrl ? "Vui lòng chụp hoặc chọn ảnh hiện trường trước khi gửi cảnh báo" : undefined}
          >
            {submitting ? "Đang gửi…" : "Gửi cảnh báo"}
          </button>
        </div>
      </form>
    </div>
  );
}
