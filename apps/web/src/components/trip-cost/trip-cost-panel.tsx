"use client";

import { useEffect, useState } from "react";
import { compareBudget, type CostItem, type TripCostEstimate, type TripCostRequest } from "@/modules/trip-cost/trip-cost-contract";
import { companionsFor, requestTripCost } from "@/modules/trip-cost/trip-cost-client";
import { COST_CATEGORIES, COST_CATEGORY_LABELS, LODGING_TIERS, MEAL_TIERS, SERVER_COST_RATES, type LodgingTier, type MealTier } from "@/modules/tripsage-chat/tripsage-cost";

import "./trip-cost.css";

type Status = "loading" | "ready" | "error";
const vnd = (amount: number) => `${amount.toLocaleString("vi-VN")}đ`;
const sum = (items: CostItem[]) => items.reduce((total, item) => total + (item.amountVnd ?? 0), 0);
/** A group with no priced item has no figure: it must not read as 0đ. */
const subtotal = (items: CostItem[]) => items.every(item => item.amountVnd === null) ? "chưa có dữ liệu" : vnd(sum(items));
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
        <label>Ngân sách cả nhóm (đ, không bắt buộc)
          <input type="number" min={0} step={100000} value={props.budgetVnd ?? ""} onChange={event => props.onBudget(event.target.value === "" ? null : Math.max(0, Number(event.target.value)))} />
        </label>
      </div>
      {estimate && (
        <>
          <div className="trip-cost-total">
            <div>
              <span className="trip-cost-total-label">Tổng đã có giá ({estimate.travelers} người)</span>
              <strong className="trip-cost-total-amount">{vnd(estimate.totalVnd)}</strong>
              {estimate.travelers > 1 && <span className="trip-cost-total-label">≈ {vnd(Math.round(estimate.totalVnd / estimate.travelers))} / người</span>}
            </div>
            {verdict && (
              <p className={`trip-cost-verdict trip-cost-verdict-${verdict.status.toLowerCase()}`}>
                {verdict.status === "OVER" ? `Vượt ngân sách ${vnd(verdict.overByVnd!)}` : verdict.status === "WITHIN" ? "Trong ngân sách" : "Chưa kết luận: tổng còn thiếu khoản"}
              </p>
            )}
          </div>
          {estimate.missing.length > 0 && (
            <details className="trip-cost-missing-list">
              <summary>Còn thiếu {estimate.missing.length} khoản (chưa cộng vào tổng)</summary>
              <ul>{estimate.missing.map(label => <li key={label}>{label}</li>)}</ul>
            </details>
          )}
          <ul className="trip-cost-categories">
            {COST_CATEGORIES.map(category => {
              const items = estimate.items.filter(item => item.category === category);
              if (!items.length) return null;
              const partial = items.some(item => item.amountVnd === null) && items.some(item => item.amountVnd !== null);
              return (
                <li key={category}>
                  <span>{COST_CATEGORY_LABELS[category]}{partial && <span className="trip-cost-tag">thiếu giá</span>}</span>
                  <strong className={items.every(item => item.amountVnd === null) ? "trip-cost-missing" : undefined}>{subtotal(items)}</strong>
                  <span className="trip-cost-bar" aria-hidden="true"><span style={{ width: `${estimate.totalVnd ? (sum(items) / estimate.totalVnd) * 100 : 0}%` }} /></span>
                </li>
              );
            })}
          </ul>
          <div className="trip-cost-days">
            {days.map(day => {
              const items = estimate.items.filter(item => item.day === day);
              return (
                <details key={day ?? "trip"} className="trip-cost-day">
                  <summary><span>{day === null ? "Cả chuyến" : `Ngày ${day}`}</span><strong>{subtotal(items)}</strong></summary>
                  <ul>{items.map(item => <ItemRow key={item.id} item={item} />)}</ul>
                </details>
              );
            })}
          </div>
          {estimate.savings.length > 0 && (
            <div className="trip-cost-savings">
              <h4>Phương án rẻ hơn</h4>
              <ul>
                {estimate.savings.map(saving => (
                  <li key={saving.id}>
                    <div>
                      <strong>{saving.label}</strong>
                      <span className="trip-cost-saves">Tiết kiệm khoảng {vnd(saving.savesVnd)}</span>
                      <p>Theo bảng giá tham khảo. Đánh đổi: {saving.tradeOff}</p>
                    </div>
                    <button type="button" aria-label={`Áp dụng: ${saving.label}`} onClick={() => props.onApply(saving.apply)}>Áp dụng</button>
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
export function TripCostPanel({ base, debounceMs = 400, initialBudgetVnd = null }: { base: Omit<TripCostRequest, "lodgingTier" | "mealTier"> | null; debounceMs?: number; initialBudgetVnd?: number | null }) {
  const [lodgingTier, setLodgingTier] = useState<LodgingTier>("HOMESTAY");
  const [mealTier, setMealTier] = useState<MealTier>("STANDARD");
  const [travelers, setTravelers] = useState<number | null>(null);
  const [budgetVnd, setBudgetVnd] = useState<number | null>(initialBudgetVnd);
  // Same default as the access leg and the cost module: one traveler until companions are chosen.
  const groupSize = travelers ?? base?.requirement.companions?.groupSize ?? 1;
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
