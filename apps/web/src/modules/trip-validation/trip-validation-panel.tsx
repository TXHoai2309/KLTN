"use client";

import { Button } from "@KLTN/ui/components/button";
import { CircleAlert, LoaderCircle } from "lucide-react";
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
  return <section aria-labelledby="trip-validation-heading" className="min-w-0 space-y-4 rounded-lg border border-border bg-card p-4 text-card-foreground sm:p-6">
    <h2 id="trip-validation-heading" className="text-lg font-semibold">Kiểm tra hành trình</h2>
    <ul className="grid gap-3 sm:grid-cols-2">
      {groups.map(({ name, label }) => {
        const group = validation.groups[name];
        return <li key={name} className="min-w-0 rounded-md border border-border p-3">
          <h3 className="font-medium">{label}</h3>
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            {group.status === "INSUFFICIENT_DATA" && <CircleAlert className="shrink-0" size={15} aria-hidden="true" />}
            <span>{statusLabel(name, group.status)}</span>
          </p>
          {group.findings.length > 0 && <div className="mt-2 space-y-1 break-words text-sm">
            {group.findings.map((finding, index) => <p key={`${finding.reasonCode}-${index}`}>
              {findingPrefix(finding, id => placeNames?.get(id) ?? id)}
              {finding.message}
            </p>)}
          </div>}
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
