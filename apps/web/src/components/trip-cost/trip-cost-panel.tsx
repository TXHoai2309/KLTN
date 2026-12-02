"use client";

import { useEffect, useState } from "react";
import { compareBudget, type CostItem, type TripCostEstimate, type TripCostRequest } from "@/modules/trip-cost/trip-cost-contract";
import { companionsFor, requestTripCost } from "@/modules/trip-cost/trip-cost-client";
import { COST_CATEGORIES, COST_CATEGORY_LABELS, LODGING_TIERS, MEAL_TIERS, SERVER_COST_RATES, type LodgingTier, type MealTier } from "@/modules/tripsage-chat/tripsage-cost";

import "./trip-cost.css";

type Status = "loading" | "ready" | "error";
const vnd = (amount: number) => `${amount.toLocaleString("vi-VN")}đ`;
const when = (value: string | null) => {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}$/u.test(value)) return value.split("-").reverse().join("/");
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Asia/Ho_Chi_Minh" });
};

/** Fetches the estimate for `request`, debounced while the traveler edits; the previous figures stay visible meanwhile. */
export function useTripCost(request: TripCostRequest | null, debounceMs: number) {
  const key = request ? JSON.stringify(request) : null;
  const [state, setState] = useState<{ status: Status; estimate: TripCostEstimate | null; message: string | null }>({ status: "loading", estimate: null, message: null });
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    setState(previous => ({ ...previous, status: "loading" }));
    const timer = setTimeout(() => {
      void requestTripCost(JSON.parse(key) as TripCostRequest, controller.signal).then(result => {
        if (controller.signal.aborted) return;
        setState(previous => result.ok
          ? { status: "ready", estimate: result.estimate, message: null }
          : { status: "error", estimate: previous.estimate, message: result.message });
      });
    }, debounceMs);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [key, debounceMs]);
  return state;
}

function ItemRow({ item }: { item: CostItem }) {
  const at = when(item.fetchedAt);
  return (
    <li className="trip-cost-item">
      <div className="trip-cost-item-head">
        <span>{item.label}</span>
        <strong className={item.amountVnd === null ? "trip-cost-missing" : undefined}>{item.amountVnd === null ? "chưa có dữ liệu" : vnd(item.amountVnd)}</strong>
      </div>
      <p className="trip-cost-item-basis">
        {item.basis}{item.referenceVnd !== undefined ? ` (không cộng vào tổng)` : ""}
        <br />
        Nguồn: {item.source}{at ? ` · ${at}` : ""}
      </p>
    </li>
  );
}

export type TripCostViewProps = {
  estimate: TripCostEstimate | null;
  status: Status;
  message?: string | null;
  lodgingTier: LodgingTier;
  mealTier: MealTier;
  travelers: number;
  budgetVnd: number | null;
  onLodgingTier: (tier: LodgingTier) => void;
  onMealTier: (tier: MealTier) => void;
  onTravelers: (travelers: number) => void;
  onBudget: (budget: number | null) => void;
  onApply: (apply: { lodgingTier?: LodgingTier; mealTier?: MealTier }) => void;
};

export function TripCostView(props: TripCostViewProps) {
  const { estimate, status } = props;
  const verdict = estimate ? compareBudget(estimate, props.budgetVnd) : null;
  const days = estimate ? [...new Set(estimate.items.map(item => item.day))].sort((a, b) => (a ?? 0) - (b ?? 0)) : [];
  return (
    <section className="trip-cost" aria-labelledby="trip-cost-title" aria-busy={status === "loading"}>
      <div className="trip-cost-header">
        <h3 id="trip-cost-title">Chi phí dự kiến <span className="trip-cost-badge">ước tính</span></h3>
        <p className="trip-cost-status" role="status">
          {status === "loading" ? "Đang tính lại…" : status === "error" ? props.message : estimate ? `Tính lúc ${when(estimate.computedAt)}` : null}
        </p>
      </div>
      <div className="trip-cost-controls">
        <label>Số người
          <input type="number" min={1} max={20} value={props.travelers} onChange={event => { const value = Number(event.target.value); if (Number.isInteger(value) && value >= 1 && value <= 20) props.onTravelers(value); }} />
        </label>
        <label>Lưu trú
          <select value={props.lodgingTier} onChange={event => props.onLodgingTier(event.target.value as LodgingTier)}>
            {LODGING_TIERS.map(tier => <option key={tier} value={tier}>{SERVER_COST_RATES.lodging[tier].label}</option>)}
          </select>
        </label>
        <label>Ăn uống
          <select value={props.mealTier} onChange={event => props.onMealTier(event.target.value as MealTier)}>
            {MEAL_TIERS.map(tier => <option key={tier} value={tier}>{SERVER_COST_RATES.meal[tier].label}</option>)}
          </select>
        </label>
        <label>Ngân sách (đ, không bắt buộc)
          <input type="number" min={0} step={100000} value={props.budgetVnd ?? ""} onChange={event => props.onBudget(event.target.value === "" ? null : Math.max(0, Number(event.target.value)))} />
        </label>
      </div>
      {estimate && (
        <>
          <div className="trip-cost-total">
            <span>Tổng đã có giá ({estimate.travelers} người)</span>
            <strong>{vnd(estimate.totalVnd)}</strong>
          </div>
          {estimate.missing.length > 0 && (
            <p className="trip-cost-missing-list"><strong>Còn thiếu (chưa cộng vào tổng):</strong> {estimate.missing.join("; ")}</p>
          )}
          {verdict && (
            <p className={`trip-cost-verdict trip-cost-verdict-${verdict.status.toLowerCase()}`}>
              {verdict.status === "OVER" ? `Vượt ngân sách ${vnd(verdict.overByVnd!)}` : verdict.status === "WITHIN" ? "Trong ngân sách" : "Chưa kết luận: tổng còn thiếu khoản"}
            </p>
          )}
          <ul className="trip-cost-categories">
            {COST_CATEGORIES.map(category => {
              const items = estimate.items.filter(item => item.category === category);
              if (!items.length) return null;
              const known = items.reduce((sum, item) => sum + (item.amountVnd ?? 0), 0);
              return <li key={category}><span>{COST_CATEGORY_LABELS[category]}</span><span>{vnd(known)}{items.some(item => item.amountVnd === null) ? " + chưa có dữ liệu" : ""}</span></li>;
            })}
          </ul>
          {days.map(day => (
            <details key={day ?? "trip"} className="trip-cost-day">
              <summary>{day === null ? "Cả chuyến" : `Ngày ${day}`} · {vnd(estimate.items.filter(item => item.day === day).reduce((sum, item) => sum + (item.amountVnd ?? 0), 0))}</summary>
              <ul>{estimate.items.filter(item => item.day === day).map(item => <ItemRow key={item.id} item={item} />)}</ul>
            </details>
          ))}
          {estimate.savings.length > 0 && (
            <div className="trip-cost-savings">
              <h4>Phương án rẻ hơn</h4>
              <ul>
                {estimate.savings.map(saving => (
                  <li key={saving.id}>
                    <div><strong>{saving.label}</strong>: tiết kiệm khoảng {vnd(saving.savesVnd)} (theo bảng giá tham khảo). Đánh đổi: {saving.tradeOff}</div>
                    <button type="button" onClick={() => props.onApply(saving.apply)}>Áp dụng</button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
      <p className="trip-cost-note">Mọi số là ước tính để tham khảo, ghi nguồn và thời điểm lấy giá; không phải báo giá hay đặt chỗ.</p>
    </section>
  );
}

/** Planner and saved-trip editor: the request without the tier/travelers/budget choices, which live here. */
export function TripCostPanel({ base, debounceMs = 400 }: { base: Omit<TripCostRequest, "lodgingTier" | "mealTier"> | null; debounceMs?: number }) {
  const [lodgingTier, setLodgingTier] = useState<LodgingTier>("HOMESTAY");
  const [mealTier, setMealTier] = useState<MealTier>("STANDARD");
  const [travelers, setTravelers] = useState<number | null>(null);
  const [budgetVnd, setBudgetVnd] = useState<number | null>(null);
  const groupSize = travelers ?? base?.requirement.companions?.groupSize ?? 2;
  const request = base ? { ...base, requirement: { ...base.requirement, companions: companionsFor(groupSize) }, lodgingTier, mealTier } : null;
  const state = useTripCost(request, debounceMs);
  return (
    <TripCostView
      estimate={state.estimate} status={state.status} message={state.message}
      lodgingTier={lodgingTier} mealTier={mealTier} travelers={groupSize} budgetVnd={budgetVnd}
      onLodgingTier={setLodgingTier} onMealTier={setMealTier} onTravelers={setTravelers} onBudget={setBudgetVnd}
      onApply={apply => { if (apply.lodgingTier) setLodgingTier(apply.lodgingTier); if (apply.mealTier) setMealTier(apply.mealTier); }}
    />
  );
}

export function TripCostRangeView({ estimate, status, message }: { estimate: TripCostEstimate | null; status: Status; message?: string | null }) {
  if (!estimate?.range) return status === "error" && message ? <p className="trip-cost-range" role="status">{message}</p> : null;
  return (
    <div className="trip-cost-range" role="status" aria-busy={status === "loading"}>
      <p>
        <strong>Chi phí dự kiến:</strong> khoảng {vnd(estimate.range.lowVnd)} – {vnd(estimate.range.highVnd)} cho {estimate.travelers} người
        <span className="trip-cost-badge">ước tính</span>{status === "loading" ? " · đang tính lại…" : ""}
      </p>
      <p className="trip-cost-item-basis">
        Thấp: ở tập thể, ăn tiết kiệm; cao: khách sạn, ăn thoải mái. Theo bảng giá tham khảo và giá xăng Petrolimex.
        {estimate.missing.length > 0 ? ` Chưa gồm: ${estimate.missing.join("; ")}.` : ""}
      </p>
    </div>
  );
}

/** `/trips/new`: the range for the form's current answers, refreshed 600 ms after the last change. */
export function TripCostRange({ request }: { request: TripCostRequest | null }) {
  const state = useTripCost(request, 600);
  return request ? <TripCostRangeView estimate={state.estimate} status={state.status} message={state.message} /> : null;
}
