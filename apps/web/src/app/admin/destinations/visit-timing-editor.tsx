"use client";
import { Plus, Trash2 } from "lucide-react";
import {
  MAX_SCHEDULE_RULES,
  MAX_TIME_WINDOWS,
  SCHEDULE_RULE_EFFECTS,
  SCHEDULE_RULE_EFFECT_LABELS,
  SCHEDULE_RULE_KINDS,
  SCHEDULE_RULE_KIND_LABELS,
  TIME_WINDOW_KINDS,
  TIME_WINDOW_KIND_LABELS,
} from "@/modules/destination/destination-visit-timing";
import {
  emptyScheduleRule,
  emptyTimeWindow,
  type ScheduleRuleDraft,
  type TimeWindowDraft,
} from "./destination-v3-form-model";

type Errors = Record<string, string>;
const MONTHS = Array.from({ length: 12 }, (_, index) => index + 1);

function FieldError({ errors, path }: { errors: Errors; path: string }) {
  const message = errors[path];
  return message ? <p className="af-error" id={`err-${path}`} role="alert">{message}</p> : null;
}
const invalid = (errors: Errors, path: string) => ({
  "aria-invalid": Boolean(errors[path]),
  "aria-describedby": errors[path] ? `err-${path}` : undefined,
});

/** End time input that can also express "24:00" (until midnight), which a native time input cannot. */
function EndTime({ id, value, disabled, errors, path, onChange }: {
  id: string; value: string; disabled: boolean; errors: Errors; path: string; onChange: (value: string) => void;
}) {
  const midnight = value === "24:00";
  return (
    <div className="dv3-timing-end">
      {midnight
        ? <input id={id} className="af-input" value="24:00" readOnly disabled={disabled} {...invalid(errors, path)} />
        : <input id={id} className="af-input" type="time" step={60} value={value} disabled={disabled} {...invalid(errors, path)}
            onChange={(e) => onChange(e.target.value)} />}
      <label className="dv3-timing-inline">
        <input type="checkbox" checked={midnight} disabled={disabled} onChange={(e) => onChange(e.target.checked ? "24:00" : "")} />
        <span>Đến hết ngày</span>
      </label>
    </div>
  );
}

export function TimeWindowsEditor({ windows, errors, disabled, onChange }: {
  windows: TimeWindowDraft[]; errors: Errors; disabled: boolean; onChange: (windows: TimeWindowDraft[]) => void;
}) {
  const update = (index: number, patch: Partial<TimeWindowDraft>) =>
    onChange(windows.map((w, i) => (i === index ? { ...w, ...patch } : w)));
  return (
    <div className="dv3-timing">
      <p className="dv3-timing-help">
        Mỗi dòng là một khung giờ <strong>đẹp</strong> hoặc <strong>nên tránh</strong> trong ngày, kèm lý do vì sao. Bỏ trống tháng nghĩa là áp dụng cả năm.
      </p>
      {windows.map((w, index) => {
        const base = `timeWindows.${index}`;
        return (
          <fieldset key={index} className="dv3-timing-row" disabled={disabled}>
            <legend className="dv3-timing-legend">Khung giờ {index + 1}</legend>
            <div className="dv3-timing-grid">
              <div>
                <label className="dv3-timing-label" htmlFor={`destination-${base}.kind`}>Loại</label>
                <select id={`destination-${base}.kind`} className="af-select" value={w.kind} {...invalid(errors, `${base}.kind`)}
                  onChange={(e) => update(index, { kind: e.target.value as TimeWindowDraft["kind"] })}>
                  {TIME_WINDOW_KINDS.map((kind) => <option key={kind} value={kind}>{TIME_WINDOW_KIND_LABELS[kind]}</option>)}
                </select>
              </div>
              <div>
                <label className="dv3-timing-label" htmlFor={`destination-${base}.start`}>Từ</label>
                <input id={`destination-${base}.start`} className="af-input" type="time" step={60} value={w.start} {...invalid(errors, `${base}.start`)}
                  onChange={(e) => update(index, { start: e.target.value })} />
              </div>
              <div>
                <label className="dv3-timing-label" htmlFor={`destination-${base}.end`}>Đến</label>
                <EndTime id={`destination-${base}.end`} value={w.end} disabled={disabled} errors={errors} path={`${base}.end`}
                  onChange={(end) => update(index, { end })} />
              </div>
              <div className="dv3-timing-wide">
                <label className="dv3-timing-label" htmlFor={`destination-${base}.reason`}>Lý do chọn / tránh giờ này <span className="af-label-required" aria-hidden="true">*</span></label>
                <input id={`destination-${base}.reason`} className="af-input" maxLength={300} value={w.reason}
                  required placeholder="Ví dụ: săn mây, sương còn mỏng; nắng gắt, bậc thang không bóng râm" {...invalid(errors, `${base}.reason`)}
                  onChange={(e) => update(index, { reason: e.target.value })} />
              </div>
            </div>
            <FieldError errors={errors} path={`${base}.kind`} />
            <FieldError errors={errors} path={`${base}.start`} />
            <FieldError errors={errors} path={`${base}.end`} />
            <FieldError errors={errors} path={`${base}.reason`} />
            <div className="dv3-timing-months" role="group" aria-label={`Tháng áp dụng cho khung giờ ${index + 1}`}>
              <span className="dv3-timing-label">Tháng áp dụng <small>(bỏ trống = cả năm)</small></span>
              <div className="dv3-months-grid">
                {MONTHS.map((month) => (
                  <label key={month} className="dv3-month">
                    <input type="checkbox" checked={w.months.includes(month)}
                      onChange={(e) => update(index, { months: e.target.checked ? [...w.months, month] : w.months.filter((m) => m !== month) })} />
                    <span>T{month}</span>
                  </label>
                ))}
              </div>
              <FieldError errors={errors} path={`${base}.months`} />
            </div>
            <button type="button" className="dv3-timing-remove" onClick={() => onChange(windows.filter((_, i) => i !== index))}>
              <Trash2 size={14} aria-hidden="true" /> Xóa khung giờ {index + 1}
            </button>
          </fieldset>
        );
      })}
      <FieldError errors={errors} path="timeWindows" />
      <button type="button" className="dv3-timing-add" disabled={disabled || windows.length >= MAX_TIME_WINDOWS}
        onClick={() => onChange([...windows, emptyTimeWindow()])}>
        <Plus size={14} aria-hidden="true" /> Thêm khung giờ
      </button>
    </div>
  );
}

export function ScheduleRulesEditor({ rules, errors, disabled, onChange }: {
  rules: ScheduleRuleDraft[]; errors: Errors; disabled: boolean; onChange: (rules: ScheduleRuleDraft[]) => void;
}) {
  const update = (index: number, patch: Partial<ScheduleRuleDraft>) =>
    onChange(rules.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  return (
    <div className="dv3-timing">
      <p className="dv3-timing-help">
        Dùng cho chợ phiên theo chu kỳ, lễ hội âm lịch hoặc dương lịch. Chợ họp cố định một thứ trong tuần thì nhập ở <strong>Giờ hoạt động</strong>.
      </p>
      {rules.map((r, index) => {
        const base = `scheduleRules.${index}`;
        const cycle = r.kind === "EVERY_N_DAYS";
        const text = (key: keyof ScheduleRuleDraft, label: string, extra: Record<string, unknown> = {}) => (
          <div>
            <label className="dv3-timing-label" htmlFor={`destination-${base}.${key}`}>{label}</label>
            <input id={`destination-${base}.${key}`} className="af-input" value={r[key]} {...invalid(errors, `${base}.${key}`)} {...extra}
              onChange={(e) => update(index, { [key]: e.target.value })} />
          </div>
        );
        return (
          <fieldset key={index} className="dv3-timing-row" disabled={disabled}>
            <legend className="dv3-timing-legend">Lịch đặc biệt {index + 1}</legend>
            <div className="dv3-timing-grid">
              <div className="dv3-timing-wide">
                <label className="dv3-timing-label" htmlFor={`destination-${base}.label`}>Tên dịp</label>
                <input id={`destination-${base}.label`} className="af-input" maxLength={200} value={r.label}
                  placeholder="Ví dụ: Chợ phiên Phố Cáo, Chợ tình Khâu Vai" {...invalid(errors, `${base}.label`)}
                  onChange={(e) => update(index, { label: e.target.value })} />
              </div>
              <div>
                <label className="dv3-timing-label" htmlFor={`destination-${base}.kind`}>Kiểu lịch</label>
                <select id={`destination-${base}.kind`} className="af-select" value={r.kind} {...invalid(errors, `${base}.kind`)}
                  onChange={(e) => update(index, { kind: e.target.value as ScheduleRuleDraft["kind"] })}>
                  {SCHEDULE_RULE_KINDS.map((kind) => <option key={kind} value={kind}>{SCHEDULE_RULE_KIND_LABELS[kind]}</option>)}
                </select>
              </div>
              <div>
                <label className="dv3-timing-label" htmlFor={`destination-${base}.effect`}>Tác dụng</label>
                <select id={`destination-${base}.effect`} className="af-select" value={r.effect} {...invalid(errors, `${base}.effect`)}
                  onChange={(e) => update(index, { effect: e.target.value as ScheduleRuleDraft["effect"] })}>
                  {SCHEDULE_RULE_EFFECTS.map((effect) => <option key={effect} value={effect}>{SCHEDULE_RULE_EFFECT_LABELS[effect]}</option>)}
                </select>
              </div>
              {cycle ? (
                <>
                  {text("intervalDays", "Chu kỳ (ngày)", { inputMode: "numeric", placeholder: "Ví dụ: 6" })}
                  <div>
                    <label className="dv3-timing-label" htmlFor={`destination-${base}.anchorDate`}>Một ngày họp đã biết chắc</label>
                    <input id={`destination-${base}.anchorDate`} className="af-input" type="date" value={r.anchorDate} {...invalid(errors, `${base}.anchorDate`)}
                      onChange={(e) => update(index, { anchorDate: e.target.value })} />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className="dv3-timing-label" htmlFor={`destination-${base}.month`}>
                      Tháng {r.kind === "LUNAR_YEARLY" ? "âm lịch" : "dương lịch"}
                    </label>
                    <select id={`destination-${base}.month`} className="af-select" value={r.month} {...invalid(errors, `${base}.month`)}
                      onChange={(e) => update(index, { month: e.target.value })}>
                      <option value="">Chọn tháng</option>
                      {MONTHS.map((month) => <option key={month} value={String(month)}>Tháng {month}</option>)}
                    </select>
                  </div>
                  {text("day", r.kind === "LUNAR_YEARLY" ? "Ngày âm lịch" : "Ngày dương lịch", { inputMode: "numeric", placeholder: "Ví dụ: 26" })}
                  {text("durationDays", "Kéo dài (ngày)", { inputMode: "numeric" })}
                </>
              )}
              <div>
                <label className="dv3-timing-label" htmlFor={`destination-${base}.start`}>Giờ bắt đầu <small>(không bắt buộc)</small></label>
                <input id={`destination-${base}.start`} className="af-input" type="time" step={60} value={r.start} {...invalid(errors, `${base}.start`)}
                  onChange={(e) => update(index, { start: e.target.value })} />
              </div>
              <div>
                <label className="dv3-timing-label" htmlFor={`destination-${base}.end`}>Giờ kết thúc <small>(không bắt buộc)</small></label>
                <EndTime id={`destination-${base}.end`} value={r.end} disabled={disabled} errors={errors} path={`${base}.end`}
                  onChange={(end) => update(index, { end })} />
              </div>
              <div className="dv3-timing-wide">
                <label className="dv3-timing-label" htmlFor={`destination-${base}.note`}>Ghi chú</label>
                <input id={`destination-${base}.note`} className="af-input" maxLength={500} value={r.note}
                  placeholder="Ví dụ: đông vui nhất chiều và đêm ngày đầu" {...invalid(errors, `${base}.note`)}
                  onChange={(e) => update(index, { note: e.target.value })} />
              </div>
            </div>
            {(["label", "kind", "effect", "intervalDays", "anchorDate", "month", "day", "durationDays", "start", "end", "note"] as const).map((key) => (
              <FieldError key={key} errors={errors} path={`${base}.${key}`} />
            ))}
            <button type="button" className="dv3-timing-remove" onClick={() => onChange(rules.filter((_, i) => i !== index))}>
              <Trash2 size={14} aria-hidden="true" /> Xóa lịch đặc biệt {index + 1}
            </button>
          </fieldset>
        );
      })}
      <FieldError errors={errors} path="scheduleRules" />
      <button type="button" className="dv3-timing-add" disabled={disabled || rules.length >= MAX_SCHEDULE_RULES}
        onClick={() => onChange([...rules, emptyScheduleRule()])}>
        <Plus size={14} aria-hidden="true" /> Thêm lịch đặc biệt
      </button>
    </div>
  );
}
