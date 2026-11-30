"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, LoaderCircle, X } from "lucide-react";
import { Button } from "@KLTN/ui/components/button";
import { toast } from "sonner";
import TripJourneyEditor from "./trip-journey-editor";
import type { TripProposal } from "@/modules/trip-validation/trip-proposal-contract";
import {
  isNearHaGiangHub,
  resolveWayToHaGiang,
  type OriginSelection,
  type TripJourney,
  type WayToHaGiang,
} from "@/modules/trip-origin/trip-origin-contract";
import { minuteToHHMM, selectReturnCoachDeparture } from "@/modules/trip-origin/system-scheduled-contract";
import {
  previewJourneyEditClient,
  applyJourneyEditClient,
  type JourneyEditPreviewResult,
} from "@/lib/trip-journey-edit-client";
import type { TripValidation } from "@/modules/trip-validation/trip-validation";
import { durationText } from "@/components/trip-planner/planner-presentation";

export interface TripJourneyEditModalProps {
  isOpen: boolean;
  onClose: () => void;
  tripId: string;
  baseRevision?: string;
  initialJourney?: TripJourney | null;
  onSaved: () => void;
  isLegacyOptIn?: boolean;
  returnOnly?: boolean;
}

function firstValidationFailureMessage(validation: TripValidation | undefined): string | null {
  if (!validation) return null;
  for (const group of Object.values(validation.groups)) {
    if (group.status === "SATISFIED") continue;
    const message = group.findings[0]?.message;
    if (message) return message;
  }
  return null;
}

export function TripJourneyEditModal({
  isOpen,
  onClose,
  tripId,
  baseRevision = "",
  initialJourney,
  onSaved,
  isLegacyOptIn = false,
  returnOnly = false,
}: TripJourneyEditModalProps) {
  const [origin, setOrigin] = useState<OriginSelection | null>(
    initialJourney?.origin ?? null,
  );
  const [wayToHaGiang, setWayToHaGiang] = useState<WayToHaGiang>(
    resolveWayToHaGiang(initialJourney, "COACH"),
  );
  const [previewing, setPreviewing] = useState(false);
  const [previewResult, setPreviewResult] = useState<Extract<
    JourneyEditPreviewResult,
    { ok: true }
  > | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [isUnknown, setIsUnknown] = useState(false);

  const pendingApply = useRef<{ tripId: string; baseRevision: string; candidate: TripProposal; key: string } | null>(null);
  const applyInFlight = useRef(false);
  const modalRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen && !pendingApply.current) {
      setOrigin(initialJourney?.origin ?? null);
      setWayToHaGiang(resolveWayToHaGiang(initialJourney, "COACH"));
      setPreviewResult(null);
      setPreviewError(null);
      setApplyError(null);
      setIsUnknown(false);
    }
  }, [isOpen, initialJourney]);

  if (!isOpen) return null;

  const currentJourney: TripJourney = {
    origin: origin ?? null,
    wayToHaGiang,
    departureMinute: null,
    returnDepartureMinute: null,
  };

  const isFormFilled = Boolean(origin && origin.confirmed);

  const handlePreview = async () => {
    if (!isFormFilled || !baseRevision || pendingApply.current || previewing) return;
    setPreviewing(true);
    setPreviewError(null);
    setPreviewResult(null);
    setApplyError(null);

    const res = await previewJourneyEditClient(tripId, baseRevision, currentJourney);
    setPreviewing(false);

    if (res.ok) {
      setPreviewResult(res);
      if (!res.eligibleForConfirmation) {
        setPreviewError(
          firstValidationFailureMessage(res.validation)
          ?? "Phương án di chuyển chưa đáp ứng thời gian hoặc ranh giới hành trình.",
        );
      }
    } else {
      setPreviewError(res.message);
    }
  };

  const handleApply = async () => {
    if (!previewResult?.candidate || !baseRevision || applyInFlight.current) return;
    applyInFlight.current = true;
    if (!pendingApply.current) pendingApply.current = { tripId, baseRevision, candidate: structuredClone(previewResult.candidate), key: crypto.randomUUID() };
    const intent = pendingApply.current;
    setApplying(true);
    setApplyError(null);

    const res = await applyJourneyEditClient(
      intent.tripId,
      intent.baseRevision,
      intent.candidate,
      intent.key,
    );
    setApplying(false);
    applyInFlight.current = false;

    if (res.status === "SUCCESS") {
      pendingApply.current = null;
      toast.success(
        isLegacyOptIn
          ? "Đã bổ sung nơi xuất phát thành công."
          : "Đã cập nhật nơi xuất phát và cách đi thành công.",
      );
      onSaved();
      onClose();
    } else if (res.status === "FAILED") {
      pendingApply.current = null;
      setApplyError(res.message);
      setIsUnknown(false);
    } else {
      // UNKNOWN: preserve key so retry re-sends exact same key
      setIsUnknown(true);
      setApplyError(res.message);
    }
  };

  const previewJourney = previewResult?.candidate?.journey ?? null;
  const previewOutboundLeg = previewResult?.journeyPlan?.legs.find(leg => leg.kind === "OUTBOUND") ?? null;
  const previewReturnLeg = previewResult?.journeyPlan?.legs.find(leg => leg.kind === "RETURN") ?? null;
  const previewDepartMinute = previewJourney?.departureMinute ?? previewOutboundLeg?.startMinute ?? null;
  const previewCoachFromOutside = wayToHaGiang === "COACH" && !isNearHaGiangHub(origin);
  const previewCoachReturn = wayToHaGiang === "COACH" && previewCoachFromOutside
    ? selectReturnCoachDeparture(previewReturnLeg?.endMinute ?? null)
    : null;

  return (
    <div
      className="trip-journey-modal-backdrop"
      role="presentation"
      onClick={() => {
        if (!applying && !isUnknown) onClose();
      }}
    >
      <div
        ref={modalRef}
        className="trip-journey-modal-content"
        role="dialog"
        aria-modal="true"
        aria-labelledby="journey-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="trip-journey-modal-header">
          <div>
            <h3 id="journey-modal-title" className="text-lg font-bold">
              {isLegacyOptIn ? "Bổ sung nơi xuất phát" : "Chỉnh sửa nơi xuất phát & cách đi"}
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Hệ thống tự xếp giờ đi/về phù hợp, tính toán lại lộ trình và kiểm tra tính khả thi trước khi áp dụng.
            </p>
          </div>
          <button
            type="button"
            className="trip-confirm-close"
            onClick={() => { if (!applying && !isUnknown) onClose(); }}
            disabled={applying || isUnknown}
            aria-label="Đóng"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="trip-journey-modal-body">
          <TripJourneyEditor
            systemScheduled
            journey={currentJourney}
            returnOnly={returnOnly}
            disabled={applying || isUnknown || previewing}
            onChange={next => {
              if (pendingApply.current) return;
              setOrigin(next.origin);
              setWayToHaGiang(resolveWayToHaGiang(next, "COACH"));
              setPreviewResult(null);
              setPreviewError(null);
              setApplyError(null);
            }}
          />

          {/* Validation / Preview Results */}
          {previewError && (
            <div className="trip-journey-error-banner mt-4" role="alert">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{previewError}</span>
            </div>
          )}

          {applyError && (
            <div className="trip-journey-error-banner mt-4" role="alert">
              <AlertCircle size={16} aria-hidden="true" />
              <div>
                <span>{applyError}</span>
                {isUnknown && (
                  <p className="text-xs mt-1">
                    Bấm <strong>&quot;Thử lại xác nhận&quot;</strong> để tiếp tục gửi lại yêu cầu với cùng khóa idempotency.
                  </p>
                )}
              </div>
            </div>
          )}

          {previewResult?.journeyPlan && (
            <div className="trip-journey-preview-box mt-4" data-testid="journey-preview-result">
              <div className="flex items-center gap-2 mb-2 font-semibold text-sm">
                <CheckCircle2 size={16} className="text-green-600" aria-hidden="true" />
                <span>Kết quả tính toán phương án mới (giờ do hệ thống xếp):</span>
              </div>
              <div className="text-sm flex flex-col gap-1 text-muted-foreground">
                {previewCoachFromOutside && (
                  <div>
                    Xe khách chiều đi (dự kiến):{" "}
                    <strong>21:00 tối hôm trước → 04:30 TP Hà Giang</strong>{" "}
                    <span className="text-xs">(giờ xe dự kiến, kiểm tra với nhà xe)</span>
                  </div>
                )}
                {previewDepartMinute != null && (
                  <div>
                    {wayToHaGiang === "COACH"
                      ? "Giờ xuất phát từ TP Hà Giang (hệ thống xếp): "
                      : "Giờ khởi hành (hệ thống xếp): "}
                    <strong>{minuteToHHMM(previewDepartMinute)}</strong>
                  </div>
                )}
                {previewOutboundLeg?.endMinute != null && (
                  <div>
                    Đến điểm đầu tiên (dự kiến):{" "}
                    <strong>{minuteToHHMM(previewOutboundLeg.endMinute)}</strong>
                  </div>
                )}
                {previewJourney?.returnDepartureMinute != null && (
                  <div>
                    Giờ bắt đầu về ngày cuối (hệ thống xếp):{" "}
                    <strong>{minuteToHHMM(previewJourney.returnDepartureMinute)}</strong>
                  </div>
                )}
                {previewReturnLeg?.endMinute != null && (
                  <div>
                    {wayToHaGiang === "COACH" ? "Về tới TP Hà Giang (hệ thống xếp): " : "Dự kiến về tới nơi: "}
                    <strong>
                      {previewReturnLeg.endMinute < 1440
                        ? minuteToHHMM(previewReturnLeg.endMinute)
                        : "Vượt quá 23:59"}
                    </strong>
                  </div>
                )}
                {previewCoachReturn && (
                  <div>
                    Xe khách chiều về (dự kiến):{" "}
                    <strong>{previewCoachReturn.label}</strong>{" "}
                    <span className="text-xs">(giờ xe dự kiến, kiểm tra với nhà xe)</span>
                  </div>
                )}
                {previewResult.journeyPlan.totals.drivingSeconds != null && (
                  <div>
                    Thời gian chạy xe:{" "}
                    <strong>
                      {durationText(Math.ceil(previewResult.journeyPlan.totals.drivingSeconds / 60))}
                    </strong>
                  </div>
                )}
                {previewResult.journeyPlan.totals.restMinutes != null && (
                  <div>
                    Nghỉ ven đường tự động:{" "}
                    <strong>+{previewResult.journeyPlan.totals.restMinutes} phút</strong>
                  </div>
                )}
                {previewResult.journeyPlan.totals.distanceMeters != null && (
                  <div>
                    Tổng quãng đường:{" "}
                    <strong>
                      {(previewResult.journeyPlan.totals.distanceMeters / 1000).toLocaleString(
                        "vi-VN",
                        { maximumFractionDigits: 1 }
                      )}{" "}
                      km
                    </strong>
                  </div>
                )}
                <div className="text-xs mt-1 italic">
                  * Lịch trình chưa bao gồm thời gian nhận/trả phòng lưu trú.
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="trip-journey-modal-footer">
          <Button
            type="button"
            variant="outline"
            onClick={() => { if (!applying && !isUnknown) onClose(); }}
            disabled={applying || isUnknown}
          >
            Hủy bỏ
          </Button>

          {!previewResult?.eligibleForConfirmation ? (
            <Button
              type="button"
              disabled={!isFormFilled || previewing || !baseRevision}
              onClick={handlePreview}
            >
              {previewing ? (
                <>
                  <LoaderCircle size={15} className="animate-spin mr-1.5" aria-hidden="true" />
                  Đang tính phương án…
                </>
              ) : (
                "Xem trước phương án"
              )}
            </Button>
          ) : (
            <Button
              type="button"
              variant="default"
              disabled={applying}
              onClick={handleApply}
            >
              {applying ? (
                <>
                  <LoaderCircle size={15} className="animate-spin mr-1.5" aria-hidden="true" />
                  Đang lưu thay đổi…
                </>
              ) : isUnknown ? (
                "Thử lại xác nhận"
              ) : (
                "Xác nhận & Cập nhật"
              )}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
export default TripJourneyEditModal;
