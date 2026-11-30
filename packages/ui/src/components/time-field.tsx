"use client";

import { cn } from "@KLTN/ui/lib/utils";
import { HOUR_OPTIONS, minuteOptions, parseClock, withHour, withMinute } from "@KLTN/ui/lib/time-field";

export type TimeFieldProps = {
  /** Given to the hour select, so an outer `<label htmlFor>` points at it. */
  id?: string;
  /** "HH:MM" in 24-hour time, or "" when empty. */
  value: string;
  onValueChange: (value: string) => void;
  disabled?: boolean;
  /** Minute step, 5 by default. */
  minuteStep?: number;
  /** Names the whole field for screen readers, e.g. "Giờ khởi hành ngày đầu". */
  "aria-label"?: string;
  className?: string;
};

const selectClass =
  "h-8 min-w-0 rounded-md border border-input bg-background px-2 text-sm tabular-nums text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30";

const pad = (n: number) => String(n).padStart(2, "0");

/** 24-hour time picker made of two native selects (hour, minute). No AM/PM, keyboard and screen-reader friendly. */
function TimeField({ id, value, onValueChange, disabled, minuteStep = 5, className, "aria-label": ariaLabel }: TimeFieldProps) {
  const clock = parseClock(value);
  const minutes = minuteOptions(minuteStep, clock?.minute ?? null);
  const name = ariaLabel ?? "Giờ";
  return (
    <span role="group" aria-label={ariaLabel} data-slot="time-field" className={cn("inline-flex items-center gap-1", className)}>
      <select
        id={id}
        aria-label={`${name}: giờ`}
        className={selectClass}
        disabled={disabled}
        value={clock ? pad(clock.hour) : ""}
        onChange={event => onValueChange(withHour(value, event.target.value))}
      >
        <option value="">--</option>
        {HOUR_OPTIONS.map(h => <option key={h} value={pad(h)}>{pad(h)}</option>)}
      </select>
      <span aria-hidden="true" className="text-muted-foreground">:</span>
      <select
        aria-label={`${name}: phút`}
        className={selectClass}
        disabled={disabled || !clock}
        value={clock ? pad(clock.minute) : ""}
        onChange={event => onValueChange(withMinute(value, event.target.value))}
      >
        {!clock && <option value="">--</option>}
        {minutes.map(m => <option key={m} value={pad(m)}>{pad(m)}</option>)}
      </select>
    </span>
  );
}

export { TimeField };
