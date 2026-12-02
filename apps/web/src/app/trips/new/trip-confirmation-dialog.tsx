"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertCircle, ChevronRight, ListChecks, LoaderCircle, Sparkles, X } from "lucide-react";
import {
  INTEREST_OPTIONS,
  type CompanionType,
  type TripInterest,
  type TripPace,
  type TripTransport,
} from "@/modules/trip-requirement/trip-requirement-contract";
import { formatVietnameseDate } from "@/lib/date-only";

export type TripConfirmationDialogProps = {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  /** "Tự xếp lịch": rule-based planner with the Constraint Validator, never the assistant. */
  onConfirmManual: () => void;
  /** The AI choice is offered only when the assistant can serve it; otherwise the dialog offers manual planning only. */
  assistantAvailable?: boolean;
  isSubmitting?: boolean;
  error?: string | null;

  durationDays: string;
  transport: TripTransport | "";
  startDate: string;

  companionType: CompanionType | "";
  companionGroupSize: string;
  interests: TripInterest[];
  pace: TripPace | "";
};

export default function TripConfirmationDialog({
  isOpen,
  onClose,
  onConfirm,
  onConfirmManual,
  assistantAvailable = false,
  isSubmitting = false,
  error = null,
  durationDays,
  transport,
  startDate,
  companionType,
  companionGroupSize,
  interests,
  pace,
}: TripConfirmationDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [chosen, setChosen] = useState<"assistant" | "manual">("assistant");

  // Lock body scroll, close on Escape and keep Tab inside the dialog.
  useEffect(() => {
    if (!isOpen) return;

    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isSubmitting) {
        onClose();
        return;
      }
      if (e.key !== "Tab" || !dialogRef.current) return;
      const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>("button:not(:disabled), [href], input:not(:disabled), [tabindex]:not([tabindex=\"-1\"])")];
      if (!focusable.length) return;
      const first = focusable[0]!, last = focusable.at(-1)!;
      if (e.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = originalOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, isSubmitting, onClose]);

  // Focus the dialog on open and give focus back to what opened it on close.
  useEffect(() => {
    if (!isOpen) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.focus();
    return () => opener?.focus();
  }, [isOpen]);

  if (!isOpen) return null;

  // Format Transport Label
  const transportLabel =
    transport === "MOTORCYCLE" ? "Xe máy" : transport === "CAR" ? "Ô tô" : transport || "Chưa chọn";

  // Format Date Label
  const dateLabel = startDate ? `Khởi hành ${formatVietnameseDate(startDate)}` : "Chưa chốt ngày";

  // Compute Personalization Summary Tags
  const personalizationTags: string[] = [];
  if (companionType === "SOLO") personalizationTags.push("Một mình");
  else if (companionType === "COUPLE") personalizationTags.push("Cặp đôi");
  else if (companionType === "FAMILY") personalizationTags.push(`Gia đình (${companionGroupSize || "2"} người)`);
  else if (companionType === "FRIENDS") personalizationTags.push(`Bạn bè (${companionGroupSize || "2"} người)`);
  else if (companionType === "OTHER") personalizationTags.push(`Khác (${companionGroupSize || "2"} người)`);

  for (const interest of interests) {
    const opt = INTEREST_OPTIONS.find((o) => o.value === interest);
    if (opt) personalizationTags.push(opt.label);
  }

  if (pace === "RELAXED") personalizationTags.push("Thư thả");
  else if (pace === "MODERATE") personalizationTags.push("Vừa phải");
  else if (pace === "PACKED") personalizationTags.push("Nhiều trải nghiệm");

  const hasPersonalization = personalizationTags.length > 0;
  const personalizationSummary = personalizationTags.join(" · ");

  return (
    <div
      className="trip-confirm-backdrop"
      onClick={() => {
        if (!isSubmitting) onClose();
      }}
      role="presentation"
    >
      <div
        ref={dialogRef}
        className="trip-confirm-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="trip-confirm-dialog-title"
        aria-describedby="trip-confirm-dialog-desc"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="trip-confirm-header">
          <h2 id="trip-confirm-dialog-title" className="trip-confirm-title">
            Sẵn sàng tạo hành trình
          </h2>
          <button
            type="button"
            className="trip-confirm-close"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Đóng"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="trip-confirm-body">
          <p id="trip-confirm-dialog-desc" className="trip-confirm-desc">
            Chọn cách bạn muốn tạo lịch trình.
          </p>

          {/* Recap Card */}
          <div className="trip-confirm-recap">
            <span className="trip-confirm-recap-eyebrow">CHUYẾN ĐI CỦA BẠN</span>
            <div className="trip-confirm-recap-main">
              <span className="trip-confirm-recap-primary">
                {durationDays} ngày · {transportLabel}
              </span>
              <span className="trip-confirm-recap-secondary">{dateLabel}</span>
            </div>

            <div className="trip-confirm-recap-divider" />

            {hasPersonalization ? (
              <div className="trip-confirm-personalization">{personalizationSummary}</div>
            ) : (
              <div className="trip-confirm-personalization trip-confirm-muted">
                Chưa thêm tùy chọn cá nhân hóa.
              </div>
            )}
          </div>

          <div className="trip-confirm-options" role="group" aria-label="Cách tạo lịch trình">
            <OptionCard
              primary
              icon={<ListChecks size={20} aria-hidden="true" />}
              title="Tự xếp lịch"
              description="Xếp theo quy tắc và kiểm tra ràng buộc"
              busy={isSubmitting && chosen === "manual"}
              disabled={isSubmitting}
              onClick={() => { setChosen("manual"); onConfirmManual(); }}
            />
            {assistantAvailable && (
              <OptionCard
                icon={<Sparkles size={20} aria-hidden="true" />}
                title="Tạo bằng AI"
                description="AI gợi ý hành trình theo sở thích"
                busy={isSubmitting && chosen === "assistant"}
                disabled={isSubmitting}
                onClick={() => { setChosen("assistant"); onConfirm(); }}
              />
            )}
          </div>

          <p className="trip-confirm-hint">
            Bạn vẫn có thể chỉnh sửa lịch trình sau khi tạo xong.
          </p>

          {error && (
            <div className="trip-confirm-error" role="alert">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}
        </div>

        <div className="trip-confirm-footer">
          <button type="button" className="trip-confirm-text-btn" onClick={onClose} disabled={isSubmitting}>Quay lại chỉnh sửa</button>
        </div>
      </div>
    </div>
  );
}

/** One way to create the itinerary: a whole-card button whose title and one-line description never wrap at 360px. */
function OptionCard({ primary = false, icon, title, description, busy, disabled, onClick }: {
  primary?: boolean; icon: ReactNode; title: string; description: string; busy: boolean; disabled: boolean; onClick: () => void;
}) {
  return (
    <button type="button" className={primary ? "trip-confirm-option trip-confirm-option-primary" : "trip-confirm-option"} onClick={onClick} disabled={disabled} aria-busy={busy}>
      <span className="trip-confirm-option-icon">{busy ? <LoaderCircle size={20} className="trip-spinner" aria-hidden="true" /> : icon}</span>
      <span className="trip-confirm-option-text">
        <span className="trip-confirm-option-title">{busy ? "Đang chuẩn bị…" : title}</span>
        <span className="trip-confirm-option-desc">{description}</span>
      </span>
      <ChevronRight size={18} className="trip-confirm-option-arrow" aria-hidden="true" />
    </button>
  );
}
