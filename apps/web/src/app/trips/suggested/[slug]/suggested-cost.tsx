"use client";

import { useId, useMemo, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { TripsageCostCard } from "@/components/tripsage-chat/tripsage-cost-card";
import { formatVnd, MAX_COST_TRAVELERS } from "@/modules/tripsage-chat/tripsage-cost";
import {
  estimateReferenceCost,
  parseReferenceTravelers,
  REFERENCE_COST_DEFAULTS_TEXT,
  type ReferenceFuelPrice,
} from "@/modules/reference-itinerary/reference-itinerary-cost";
import type { ReferenceCostBasis } from "@/modules/reference-itinerary/reference-itinerary-extras";

/**
 * Spec S5 + ADR-64 T5: "Chi phí ước tính" for a suggested trip. Anyone (guests too) can adjust the group size 1–99;
 * coach tickets and Hà Giang fuel are computed on the same contract as saved trips.
 */
export function SuggestedCost({
  basis,
  fuel,
  travelers,
  onTravelersChange,
  caption,
}: {
  basis: ReferenceCostBasis;
  fuel: ReferenceFuelPrice;
  travelers: number;
  onTravelersChange: (travelers: number) => void;
  caption: string;
}) {
  const inputId = useId();
  const [text, setText] = useState(String(travelers));
  const invalid = parseReferenceTravelers(text) === null;
  const cost = useMemo(() => estimateReferenceCost(basis, travelers, fuel), [basis, travelers, fuel]);
  const perPerson = Math.round(cost.total / Math.max(1, travelers));

  function stepTravelers(delta: number) {
    const next = Math.min(MAX_COST_TRAVELERS, Math.max(1, travelers + delta));
    setText(String(next));
    onTravelersChange(next);
  }

  return (
    <section className="sg-card-panel sg-cost" aria-labelledby={`${inputId}-title`}>
      <div className="sg-card-head">
        <h2 id={`${inputId}-title`}>Chi phí ước tính</h2>
        <p>{caption}</p>
      </div>

      <div className="sg-cost-people">
        <label htmlFor={inputId}>Số người trong đoàn</label>
        <div className="sg-stepper">
          <button
            type="button"
            className="sg-stepper-btn"
            aria-label="Giảm số người"
            disabled={travelers <= 1}
            onClick={() => stepTravelers(-1)}
          >
            <Minus size={14} aria-hidden="true" />
          </button>
          <input
            id={inputId}
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_COST_TRAVELERS}
            step={1}
            value={text}
            aria-invalid={invalid}
            aria-describedby={invalid ? `${inputId}-error` : undefined}
            onChange={event => {
              setText(event.target.value);
              const next = parseReferenceTravelers(event.target.value);
              if (next !== null) onTravelersChange(next);
            }}
            onBlur={() => { if (invalid) setText(String(travelers)); }}
          />
          <button
            type="button"
            className="sg-stepper-btn"
            aria-label="Tăng số người"
            disabled={travelers >= MAX_COST_TRAVELERS}
            onClick={() => stepTravelers(1)}
          >
            <Plus size={14} aria-hidden="true" />
          </button>
        </div>
        {invalid && <small id={`${inputId}-error`} className="sg-cost-error">Nhập từ 1 đến {MAX_COST_TRAVELERS} người.</small>}
      </div>

      <dl className="sg-cost-summary" aria-live="polite">
        <div className="sg-cost-kpi">
          <dt>Trung bình mỗi người</dt>
          <dd>{formatVnd(perPerson)}</dd>
        </div>
        <div className="sg-cost-kpi">
          <dt>Tổng cả nhóm ({travelers} người)</dt>
          <dd>{formatVnd(cost.total)}</dd>
        </div>
      </dl>

      {cost.isIncomplete && (
        <p className="sg-cost-incomplete" role="status">
          Một số chặng chưa có bảng giá tham khảo ({cost.missingItems?.join(", ") ?? "chưa tính"}), nên tổng trên chưa gồm vé xe khách.
        </p>
      )}

      <p className="sg-cost-defaults">{REFERENCE_COST_DEFAULTS_TEXT}</p>
      <TripsageCostCard cost={cost} />
    </section>
  );
}
