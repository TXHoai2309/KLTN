"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { Button } from "@KLTN/ui/components/button";
import TripJourneyEditor from "@/components/trip-origin/trip-journey-editor";
import {
  resolveWayToHaGiang,
  type OriginSelection,
  type TripJourney,
  type WayToHaGiang,
} from "@/modules/trip-origin/trip-origin-contract";

export interface AssistantOriginModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialJourney?: TripJourney | null;
  onConfirm: (journey: TripJourney) => void;
  returnOnly?: boolean;
}

export function AssistantOriginModal({
  isOpen,
  onClose,
  initialJourney,
  onConfirm,
}: AssistantOriginModalProps) {
  const [origin, setOrigin] = useState<OriginSelection | null>(
    initialJourney?.origin ?? null
  );
  const [wayToHaGiang, setWayToHaGiang] = useState<WayToHaGiang>(
    resolveWayToHaGiang(initialJourney, "COACH")
  );
  const modalRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen) {
      setOrigin(initialJourney?.origin ?? null);
      setWayToHaGiang(resolveWayToHaGiang(initialJourney, "COACH"));
    }
  }, [isOpen, initialJourney]);

  if (!isOpen) return null;

  const currentJourney: TripJourney = {
    origin: origin ?? null,
    wayToHaGiang,
    departureMinute: null,
    returnDepartureMinute: null,
  };

  const isComplete = Boolean(origin && origin.confirmed);

  const handleApply = () => {
    if (!isComplete) return;
    onConfirm(currentJourney);
  };

  return (
    <div
      className="trip-journey-modal-backdrop"
      role="presentation"
      onClick={onClose}
    >
      <div
        ref={modalRef}
        className="trip-journey-modal-content"
        role="dialog"
        aria-modal="true"
        aria-labelledby="assistant-origin-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="trip-journey-modal-header">
          <div>
            <h3 id="assistant-origin-modal-title" className="text-lg font-bold">
              Chọn nơi xuất phát cho chuyến đi
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Trợ lý AI sẽ dùng nơi xuất phát và cách lên Hà Giang này để tự xếp giờ đi, giờ về và chặng di chuyển phù hợp.
            </p>
          </div>
          <button
            type="button"
            className="trip-confirm-close"
            onClick={onClose}
            aria-label="Đóng"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="trip-journey-modal-body">
          <TripJourneyEditor
            journey={currentJourney}
            systemScheduled
            onChange={next => {
              setOrigin(next.origin);
              setWayToHaGiang(resolveWayToHaGiang(next, "COACH"));
            }}
          />
        </div>

        <div className="trip-journey-modal-footer">
          <Button type="button" variant="outline" onClick={onClose}>
            Hủy bỏ
          </Button>
          <Button
            type="button"
            variant="default"
            disabled={!isComplete}
            onClick={handleApply}
          >
            Áp dụng cho Trợ lý
          </Button>
        </div>
      </div>
    </div>
  );
}
