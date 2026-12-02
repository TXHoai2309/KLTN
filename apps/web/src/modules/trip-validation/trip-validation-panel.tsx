"use client";

import { Button } from "@KLTN/ui/components/button";
import { CircleAlert, CircleCheck, CircleX, LoaderCircle } from "lucide-react";
import type { ReactNode } from "react";

import type { TripValidation, ValidationFinding, ValidationGroupName } from "./trip-validation";

const groups: { name: ValidationGroupName; label: string }[] = [
  { name: "openingHours", label: "Giờ hoạt động" },
  { name: "minimumDuration", label: "Thời lượng tham quan tối thiểu" },
  { name: "travelTime", label: "Thời gian di chuyển" },
  { name: "scheduleConflict", label: "Xung đột thời gian" },
];
const labels = {
  SATISFIED: "Đáp ứng",
  VIOLATION: "Vi phạm",
  INSUFFICIENT_DATA: "Chưa đủ dữ liệu để kiểm tra",
} as const;

function statusLabel(name: ValidationGroupName, status: keyof typeof labels): string {
  if (status !== "INSUFFICIENT_DATA") return labels[status];
  return name === "travelTime"
    ? "Không thể kiểm tra thời gian di chuyển"
    : "Chưa đủ thông tin để kiểm tra";
}

const tone = {
  SATISFIED: { icon: CircleCheck, card: "border-border", badge: "bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200", iconColor: "text-emerald-700 dark:text-emerald-400" },
  VIOLATION: { icon: CircleX, card: "border-red-300 bg-red-50/40 dark:border-red-900 dark:bg-red-950/30", badge: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200", iconColor: "text-red-700 dark:text-red-400" },
  INSUFFICIENT_DATA: { icon: CircleAlert, card: "border-amber-300 bg-amber-50/40 dark:border-amber-800 dark:bg-amber-950/30", badge: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-100", iconColor: "text-amber-700 dark:text-amber-400" },
} as const;

function summary(validation: TripValidation): { text: string; status: keyof typeof labels } {
  const statuses = groups.map(({ name }) => validation.groups[name].status);
  const count = (status: keyof typeof labels) => statuses.filter(item => item === status).length;
  if (count("VIOLATION")) return { text: `${count("VIOLATION")}/${groups.length} mục vi phạm`, status: "VIOLATION" };
  if (count("INSUFFICIENT_DATA")) return { text: `${count("INSUFFICIENT_DATA")}/${groups.length} mục chưa kiểm tra được`, status: "INSUFFICIENT_DATA" };
  return { text: `Đạt cả ${groups.length} mục`, status: "SATISFIED" };
}

function findingPrefix(finding: ValidationFinding, name: (id: string) => string): string {
  if (finding.affectedVisitId) return `${name(finding.affectedVisitId)}: `;
  if (finding.visitIds) return `${finding.visitIds.map(name).join(" và ")}: `;
  if (finding.fromVisitId && finding.toVisitId) return `Chặng ${name(finding.fromVisitId)} → ${name(finding.toVisitId)}: `;
  return "";
}

export function TripValidationPanel({ validation, onConfirm, pending = false, actionLabel = "Xác nhận và lưu", secondaryActions, hideAction = false, placeNames }: {
  validation: TripValidation;
  onConfirm?: () => void;
  pending?: boolean;
  actionLabel?: string;
  secondaryActions?: ReactNode;
  /** Results only: the caller owns the save button (the planner's sticky bar). */
  hideAction?: boolean;
  /** Visit id → place name; ids without a name are shown as they are. */
  placeNames?: ReadonlyMap<string, string>;
}) {
  const overall = summary(validation);
  const OverallIcon = tone[overall.status].icon;
  return <section aria-labelledby="trip-validation-heading" className="min-w-0 space-y-4 rounded-2xl border border-border bg-card p-4 text-card-foreground sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id="trip-validation-heading" className="text-lg font-semibold">Kiểm tra hành trình</h2>
      <p className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium ${tone[overall.status].badge}`}>
        <OverallIcon className="shrink-0" size={16} aria-hidden="true" />{overall.text}
      </p>
    </div>
    <ul className="grid gap-3 sm:grid-cols-2">
      {groups.map(({ name, label }) => {
        const group = validation.groups[name];
        const { icon: Icon, card, badge, iconColor } = tone[group.status];
        return <li key={name} className={`flex min-w-0 gap-3 rounded-xl border p-4 ${card}`}>
          <Icon className={`mt-0.5 shrink-0 ${iconColor}`} size={20} aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <h3 className="font-medium">{label}</h3>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${badge}`}>{statusLabel(name, group.status)}</span>
            </div>
            {group.findings.length > 0 && <div className="mt-2 space-y-1.5 break-words text-sm leading-relaxed">
              {group.findings.map((finding, index) => <p key={`${finding.reasonCode}-${index}`}>
                <strong className="font-semibold">{findingPrefix(finding, id => placeNames?.get(id) ?? id)}</strong>
                {finding.message}
              </p>)}
            </div>}
          </div>
        </li>;
      })}
    </ul>
    {(validation.advisories?.length ?? 0) > 0 && <div role="note" className="space-y-1 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
      <h3 className="font-medium">Lưu ý (không chặn lưu)</h3>
      {validation.advisories!.map((advisory, index) => <p key={`${advisory.reasonCode}-${index}`} className="break-words">{advisory.message}</p>)}
    </div>}
    {!hideAction && <div className="flex flex-wrap items-center justify-end gap-3">{secondaryActions}<Button type="button" disabled={!validation.canConfirm || !onConfirm || pending} onClick={onConfirm} aria-busy={pending}>
      {pending && <LoaderCircle className="animate-spin" aria-hidden="true" />}
      {pending ? "Đang lưu…" : actionLabel}
    </Button></div>}
  </section>;
}
