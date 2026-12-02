"use client";

import { Activity, AlertTriangle, CheckCircle2, Compass, HelpCircle } from "lucide-react";
import type { PlannerOptimizationTrace, PlannerResult } from "@/modules/trip-planner/planner-contract";

export interface MetricExplanation {
  key: string;
  value: string;
  tooltip: string;
}

export interface ItineraryDiagnosticSummary {
  tone: "good" | "caution" | "blocked";
  verdictTitle: string;
  verdictSummary: string;
  statusBullets: string[];
  actionBullets: string[];
}

export const TRACE_FIELD_TOOLTIPS: Record<string, string> = {
  mode: "Chế độ bộ tối ưu đang chạy: v2 là Hybrid Optimizer (Stage 1 Bitmask DP + Stage 2 Multi-Day Local Search); v1 là bộ xếp tuyến cũ.",
  initialScore: "Điểm mục tiêu tổng hợp ngay sau vòng Quy hoạch động trong ngày (Stage 1 DP), gồm thưởng sở thích, mùa đẹp, khung giờ BEST/AVOID, dịp HIGHLIGHT và phạt khoảng cách/hoàng hôn.",
  finalScore: "Điểm mục tiêu cuối cùng sau vòng tối ưu liên ngày (Stage 2 Local Search). Nếu bằng initialScore nghĩa là bản chia ngày đã đạt tối ưu cục bộ.",
  violationsBefore: "Số vi phạm ràng buộc cứng (đóng cửa, quá giờ, trùng lịch, thiếu điểm bắt buộc) trước khi Stage 2 Local Search chạy sửa lỗi.",
  violationsAfter: "Số vi phạm ràng buộc cứng còn lại sau khi bộ tối ưu hoàn tất. Mục tiêu lý tưởng luôn là 0.",
  dpStatesEvaluated: "Tổng số trạng thái thứ tự và khung giờ mà thuật toán Quy hoạch động Bitmask (Stage 1) đã duyệt để chọn phương án tốt nhất trong ngày.",
  dpCacheHits: "Số lần bộ nhớ đệm DayDpCache tái sử dụng lại kết quả DP của cùng một tập điểm/ngày, giúp tăng tốc vòng tìm kiếm liên ngày.",
  spatialSource: "Nguồn truy vấn không gian khi cần tìm điểm thay thế gần tuyến: POSTGIS là truy vấn GIST trên Neon DB; HAVERSINE_FALLBACK là ước lượng dự phòng; CATALOG_ONLY nghĩa là lịch không cần thay thế điểm nên bỏ qua gọi DB.",
  estimatedRouteCostVnd: "Chi phí ước tính gắn theo tuyến (vé tham quan + xăng + chi phí cố định) dùng để so với trần ngân sách. Hiện null khi người dùng chưa đặt trần ngân sách.",
  elapsedMs: "Tổng thời gian tính toán phía server của Hybrid Optimizer (mili-giây; ngưỡng thiết kế ≤ 250 ms, không tính thời gian gọi API định tuyến).",
  movesAccepted: "Số bước biến đổi thực sự giúp tăng điểm hoặc giảm vi phạm được bộ tối ưu chấp nhận trong phiên lập lịch này.",
  intraDay: "Số ngày được Stage 1 Bitmask DP sắp xếp lại thứ tự điểm dừng tối ưu trong cùng một ngày.",
  relocate: "Số lần chuyển 1 điểm dừng từ ngày này sang ngày khác để cân tải hoặc khớp ngày mở cửa/dịp chợ phiên.",
  swap: "Số lần hoán đổi 2 điểm dừng giữa hai ngày khác nhau để tối ưu tuyến đường và dịp sự kiện.",
  substitute: "Số lần tự thay thế một điểm không bắt buộc bị đóng cửa/mưa bão/vượt ngân sách bằng điểm lân cận hợp lệ.",
  fill: "Số điểm đến Khám phá thuận đường được tự động bổ sung vào khung buổi chiều còn trống rộng.",
  stretch: "Số điểm dừng được kéo giãn nhẹ thời lượng tham quan khi lịch trong ngày còn nhiều thời gian dư.",
  substitutions: "Danh sách chi tiết các điểm đã bị bộ tối ưu thay thế (nếu có) kèm lý do (giờ mở cửa, quá giờ, thời tiết, ngân sách hoặc tuyến đường).",
};

const CHECK_LABELS_VI: Record<string, string> = {
  OPENING_HOURS: "Giờ mở cửa",
  MINIMUM_DURATION: "Thời lượng tối thiểu",
  TRAVEL_TIME: "Thời gian di chuyển",
  SCHEDULE_CONFLICTS: "Chồng lấn lịch",
  MOBILITY: "Nhu cầu vận động",
};

const SUBSTITUTION_REASON_VI: Record<string, string> = {
  OPENING_HOURS: "giờ mở cửa",
  OVERTIME: "quá khung giờ ngày",
  WEATHER: "thời tiết xấu",
  BUDGET: "vượt trần ngân sách",
  ROUTE: "tối ưu tuyến đường",
};

function formatVnd(amount: number): string {
  return `${Math.round(amount).toLocaleString("vi-VN")}đ`;
}

function formatScore(score: number): string {
  return Number.isInteger(score) ? String(score) : score.toFixed(1);
}

/**
 * Deterministically evaluates the current itinerary revision (`PlannerResult` + optional `optimizationTrace`)
 * into plain Vietnamese status observations ("đang như nào / đang làm sao") and actionable next steps ("cần làm gì").
 */
export function evaluateItineraryDiagnostics(proposal: PlannerResult): ItineraryDiagnosticSummary {
  const trace = proposal.optimizationTrace;
  const violationChecks = proposal.checks.filter((c) => c.status === "VIOLATION");
  const insufficientChecks = proposal.checks.filter((c) => c.status === "INSUFFICIENT_DATA");
  const passedChecks = proposal.checks.filter((c) => c.status === "PASS").length;
  const totalChecks = proposal.checks.length;

  const hasOvernightSelfDriveWarning = proposal.warnings.some(
    (w) => w.code === "TRAVELER_CLOCK_LATE_DRIVING" || /xuyên đêm|qua nửa đêm/iu.test(w.message),
  );
  const drivingWarnLimitHours = proposal.requirement.transport === "CAR" ? 8 : 6;
  const longDrivingDays: { day: number; hours: number }[] = [];
  for (const day of proposal.days) {
    const legSeconds = (proposal.journeyPlan?.legs ?? [])
      .filter((leg) => leg.day === day.day && leg.route.status === "VERIFIED" && leg.route.durationSeconds != null)
      .reduce((sum, leg) => sum + (leg.route.durationSeconds ?? 0), 0);
    const effectiveSec = (day.travelSeconds ?? 0) > 0 ? day.travelSeconds! : legSeconds;
    const hours = Math.round(effectiveSec / 360) / 10;
    if (hours > drivingWarnLimitHours) {
      longDrivingDays.push({ day: day.day, hours });
    }
  }
  const hasLateReturnAdvisory = proposal.warnings.some((w) => w.code === "LATE_RETURN_ADVISORY");
  const hasShortVisitWarning = proposal.warnings.some((w) => w.code === "USER_SHORT_VISIT");
  const hasAssumedOriginOrDate = Boolean(
    proposal.assumedFields?.some((f) => f === "origin" || f === "startDate"),
  );

  const sightseeingCounts = proposal.days
    .filter((d) => d.journeyDayKind !== "OUTBOUND_ONLY" && d.journeyDayKind !== "RETURN_ONLY")
    .map((d) => ({ day: d.day, count: d.stops.length }));
  const maxStopsDay = sightseeingCounts.reduce<{ day: number; count: number } | null>(
    (best, cur) => (!best || cur.count > best.count ? cur : best),
    null,
  );
  const minStopsDay = sightseeingCounts.reduce<{ day: number; count: number } | null>(
    (best, cur) => (!best || cur.count < best.count ? cur : best),
    null,
  );
  const isLoadSkewed = Boolean(
    sightseeingCounts.length >= 2 && maxStopsDay && minStopsDay && maxStopsDay.count >= 5 && minStopsDay.count <= 1,
  );

  const statusBullets: string[] = [];
  const actionBullets: string[] = [];

  if (trace) {
    const speedNote = trace.elapsedMs <= 250 ? "rất nhanh" : "khá nặng, gần ngưỡng ngân sách tính toán";
    const scoreDelta = Math.round((trace.finalScore - trace.initialScore) * 10) / 10;
    const scoreText =
      scoreDelta > 0
        ? `điểm tối ưu tăng +${formatScore(scoreDelta)} (${formatScore(trace.initialScore)} → ${formatScore(trace.finalScore)})`
        : trace.movesAccepted.intraDay > 0
          ? `đạt tối ưu cục bộ ở mức ${formatScore(trace.finalScore)} ngay sau Stage 1 DP`
          : `giữ nguyên mức điểm ${formatScore(trace.finalScore)}`;
    statusBullets.push(
      `Bộ tối ưu ${trace.mode} chạy trong ${Math.round(trace.elapsedMs)} ms (${speedNote}), duyệt ${trace.dpStatesEvaluated.toLocaleString("vi-VN")} trạng thái DP (${trace.dpCacheHits} cache hits), ${scoreText}.`,
    );

    if (trace.violationsBefore > 0 && trace.violationsAfter === 0) {
      statusBullets.push(`Bộ tối ưu đã tự hóa giải toàn bộ ${trace.violationsBefore} vi phạm ràng buộc cứng ban đầu.`);
    } else if (trace.violationsAfter > 0) {
      statusBullets.push(`Sau tối ưu vẫn còn ${trace.violationsAfter} vi phạm ràng buộc cứng không thể tự giải quyết với tập điểm hiện tại.`);
    }

    const activeMoves = (Object.entries(trace.movesAccepted) as [string, number][])
      .filter(([, count]) => count > 0)
      .map(([name, count]) => `${name}: ${count}`);
    if (activeMoves.length > 0) {
      statusBullets.push(`Các thao tác tối ưu đã áp dụng: ${activeMoves.join(", ")}.`);
    }

    if (trace.substitutions.length > 0) {
      const subText = trace.substitutions
        .map((s) => `Ngày ${s.day}: ${s.removedName} → ${s.addedName} (${SUBSTITUTION_REASON_VI[s.reason] ?? s.reason})`)
        .join("; ");
      statusBullets.push(`Đã tự thay thế điểm: ${subText}.`);
    } else if (trace.spatialSource === "CATALOG_ONLY") {
      statusBullets.push("Không phát sinh thay thế điểm (spatialSource: CATALOG_ONLY) nên không cần gọi truy vấn PostGIS.");
    } else if (trace.spatialSource === "POSTGIS") {
      statusBullets.push("Đã dùng truy vấn không gian PostGIS (GIST) trên DB để xếp hạng điểm lân cận.");
    }
  } else {
    statusBullets.push("Bản lịch này chưa gắn log chi tiết Hybrid Optimizer (bản cũ hoặc lịch giữ nguyên khung).");
  }

  if (violationChecks.length > 0) {
    const names = violationChecks.map((c) => CHECK_LABELS_VI[c.key] ?? c.key).join(", ");
    statusBullets.push(`Bộ kiểm tra phát hiện vi phạm ở: ${names} (${passedChecks}/${totalChecks} đạt).`);
    actionBullets.push(`Xử lý các mục vi phạm (${names}) bằng cách đổi ngày đi, bớt/thay điểm bị đóng cửa hoặc thêm ngày rồi lập lại lịch trước khi lưu.`);
  } else if (insufficientChecks.length > 0) {
    const names = insufficientChecks.map((c) => CHECK_LABELS_VI[c.key] ?? c.key).join(", ");
    statusBullets.push(`Chưa có vi phạm nhưng còn mục thiếu dữ liệu xác minh: ${names} (${passedChecks}/${totalChecks} đạt).`);
    actionBullets.push("Bổ sung ngày khởi hành / kiểm tra lại các điểm ngoài danh mục (Google Maps) hoặc xác nhận mục chưa kiểm nếu muốn lưu.");
  } else {
    statusBullets.push(`Toàn bộ ${passedChecks}/${totalChecks} nhóm kiểm tra ràng buộc cứng đều ĐẠT.`);
  }

  if (longDrivingDays.length > 0) {
    const desc = longDrivingDays.map((d) => `Ngày ${d.day} (~${d.hours} giờ)`).join(", ");
    statusBullets.push(`Cường độ lái xe nặng: ${desc} vượt ngưỡng khuyến nghị ${drivingWarnLimitHours} giờ/ngày.`);
    const severe = longDrivingDays.some((d) => d.hours >= drivingWarnLimitHours + 3);
    actionBullets.push(
      severe
        ? `Nên giảm tải ngay cho ${desc} bằng cách thêm 1 ngày, đổi sang đi xe khách đêm lên TP Hà Giang rồi thuê xe máy, hoặc bớt 1–2 điểm ngày cuối.`
        : `Cân nhắc giãn lịch thêm 1 ngày hoặc bớt 1 điểm ở ${desc} nếu muốn đi đỡ mệt.`,
    );
  }

  if (hasOvernightSelfDriveWarning) {
    statusBullets.push("Lịch có chặng tự lái xuyên đêm qua nửa đêm (rủi ro mệt mỏi, hạn chế tầm nhìn và sương mù đường đèo).");
    actionBullets.push("Nên cân nhắc đổi sang xe khách đêm hoặc lùi giờ tự lái sang sáng sớm 06:00 (nếu giữ giờ đã chọn vẫn có thể lưu).");
  }

  if (hasLateReturnAdvisory) {
    statusBullets.push("Ngày cuối có khả năng về muộn sát/qua khuya.");
    actionBullets.push("Nhắn trợ lý bớt 1 điểm ngày cuối hoặc đổi nhịp độ sang Thư thả để về sớm hơn.");
  }

  if (isLoadSkewed && maxStopsDay && minStopsDay) {
    statusBullets.push(`Phân bổ điểm giữa các ngày hơi lệch (Ngày ${maxStopsDay.day} có ${maxStopsDay.count} điểm, Ngày ${minStopsDay.day} có ${minStopsDay.count} điểm).`);
    actionBullets.push(`Có thể nhờ trợ lý dời bớt 1–2 điểm từ Ngày ${maxStopsDay.day} sang Ngày ${minStopsDay.day} để lịch cân đối hơn.`);
  }

  if (hasShortVisitWarning) {
    statusBullets.push("Có điểm tham quan được rút ngắn hơn mức khuyến nghị tối thiểu theo yêu cầu của bạn.");
  }

  if (hasAssumedOriginOrDate) {
    actionBullets.push("Xác nhận rõ nơi xuất phát và ngày khởi hành thực tế với trợ lý để mở khóa nút Lưu chuyến.");
  }

  if (actionBullets.length === 0) {
    actionBullets.push(
      proposal.eligibleForFinalConfirmation
        ? "Bản hành trình đã tối ưu và đạt đủ điều kiện — bạn có thể bấm Lưu chuyến ở góc trên bên phải để lưu vào Chuyến đi của tôi."
        : "Xem lại thông tin chuyến đi (nơi xuất phát, ngày đi) rồi bấm Lưu chuyến khi sẵn sàng.",
    );
  }

  let tone: ItineraryDiagnosticSummary["tone"] = "good";
  let verdictTitle = "Hành trình ổn định & tối ưu tốt";
  let verdictSummary = `Đạt ${passedChecks}/${totalChecks} kiểm tra, sẵn sàng lưu chuyến.`;

  if (violationChecks.length > 0 || (trace && trace.violationsAfter > 0)) {
    tone = "blocked";
    verdictTitle = "Chưa đạt ràng buộc — cần chỉnh trước khi lưu";
    verdictSummary = `Còn ${violationChecks.length || trace?.violationsAfter || 1} vi phạm cứng cần xử lý để đạt ${totalChecks}/${totalChecks}.`;
  } else if (
    insufficientChecks.length > 0
    || hasAssumedOriginOrDate
    || hasOvernightSelfDriveWarning
    || longDrivingDays.some((d) => d.hours >= 8)
    || hasLateReturnAdvisory
  ) {
    tone = "caution";
    verdictTitle = proposal.eligibleForFinalConfirmation
      ? "Đạt kiểm tra 5/5 nhưng có cảnh báo cần cân nhắc"
      : "Cần xác nhận hoặc bổ sung thông tin trước khi lưu";
    verdictSummary =
      longDrivingDays.length > 0 || hasOvernightSelfDriveWarning
        ? "Lịch hợp lệ kỹ thuật nhưng cường độ lái xe nặng hoặc chạy đêm — nên cân nhắc tối ưu thêm."
        : "Không có vi phạm cứng, nhưng còn dữ liệu giả định hoặc mục chưa kiểm cần xác nhận.";
  }

  return { tone, verdictTitle, verdictSummary, statusBullets, actionBullets };
}

function MetricRow({ label, value, tooltip }: { label: string; value: string; tooltip: string }) {
  return (
    <div className="opt-trace-metric">
      <div className="opt-trace-key-wrap">
        <code className="opt-trace-key">{label}</code>
        <span className="opt-trace-help" tabIndex={0} aria-label={`${label}: ${tooltip}`}>
          <HelpCircle size={13} aria-hidden="true" />
          <span className="opt-trace-tooltip" role="tooltip">
            {tooltip}
          </span>
        </span>
      </div>
      <span className="opt-trace-val">{value}</span>
    </div>
  );
}

export function OptimizationTracePanel({ proposal }: { proposal: PlannerResult }) {
  const trace: PlannerOptimizationTrace | undefined = proposal.optimizationTrace;
  const diag = evaluateItineraryDiagnostics(proposal);

  return (
    <section className="opt-trace-card" data-testid="optimization-trace-panel" aria-label="Thông số Hybrid Optimizer và đánh giá hành trình">
      <div className="opt-trace-head">
        <div className="opt-trace-head-title">
          <Activity size={15} aria-hidden="true" />
          <strong>Hybrid Optimizer Trace</strong>
        </div>
        {trace && (
          <div className="opt-trace-badges">
            <span className="opt-trace-badge">mode: {trace.mode}</span>
            <span className="opt-trace-badge">{Math.round(trace.elapsedMs)} ms</span>
          </div>
        )}
      </div>

      {trace && (
        <>
          <div className="opt-trace-grid">
            <MetricRow label="mode" value={trace.mode} tooltip={TRACE_FIELD_TOOLTIPS.mode!} />
            <MetricRow label="elapsedMs" value={`${Math.round(trace.elapsedMs)} ms`} tooltip={TRACE_FIELD_TOOLTIPS.elapsedMs!} />
            <MetricRow label="initialScore" value={formatScore(trace.initialScore)} tooltip={TRACE_FIELD_TOOLTIPS.initialScore!} />
            <MetricRow label="finalScore" value={formatScore(trace.finalScore)} tooltip={TRACE_FIELD_TOOLTIPS.finalScore!} />
            <MetricRow label="violationsBefore" value={String(trace.violationsBefore)} tooltip={TRACE_FIELD_TOOLTIPS.violationsBefore!} />
            <MetricRow label="violationsAfter" value={String(trace.violationsAfter)} tooltip={TRACE_FIELD_TOOLTIPS.violationsAfter!} />
            <MetricRow label="dpStatesEvaluated" value={trace.dpStatesEvaluated.toLocaleString("vi-VN")} tooltip={TRACE_FIELD_TOOLTIPS.dpStatesEvaluated!} />
            <MetricRow label="dpCacheHits" value={String(trace.dpCacheHits)} tooltip={TRACE_FIELD_TOOLTIPS.dpCacheHits!} />
            <MetricRow label="spatialSource" value={trace.spatialSource} tooltip={TRACE_FIELD_TOOLTIPS.spatialSource!} />
            <MetricRow
              label="estimatedRouteCostVnd"
              value={trace.estimatedRouteCostVnd != null ? formatVnd(trace.estimatedRouteCostVnd) : "null"}
              tooltip={TRACE_FIELD_TOOLTIPS.estimatedRouteCostVnd!}
            />
          </div>

          <div className="opt-trace-subblock">
            <div className="opt-trace-key-wrap">
              <code className="opt-trace-key">movesAccepted</code>
              <span className="opt-trace-help" tabIndex={0} aria-label={`movesAccepted: ${TRACE_FIELD_TOOLTIPS.movesAccepted}`}>
                <HelpCircle size={13} aria-hidden="true" />
                <span className="opt-trace-tooltip" role="tooltip">
                  {TRACE_FIELD_TOOLTIPS.movesAccepted}
                </span>
              </span>
            </div>
            <div className="opt-trace-moves">
              {(["intraDay", "relocate", "swap", "substitute", "fill", "stretch"] as const).map((moveKey) => (
                <div key={moveKey} className="opt-trace-move-pill" data-active={trace.movesAccepted[moveKey] > 0 ? "true" : "false"}>
                  <code className="opt-trace-key">{moveKey}</code>
                  <span className="opt-trace-help" tabIndex={0} aria-label={`${moveKey}: ${TRACE_FIELD_TOOLTIPS[moveKey]}`}>
                    <HelpCircle size={12} aria-hidden="true" />
                    <span className="opt-trace-tooltip" role="tooltip">
                      {TRACE_FIELD_TOOLTIPS[moveKey]}
                    </span>
                  </span>
                  <strong>{trace.movesAccepted[moveKey]}</strong>
                </div>
              ))}
            </div>
          </div>

          <div className="opt-trace-subblock">
            <div className="opt-trace-key-wrap">
              <code className="opt-trace-key">substitutions</code>
              <span className="opt-trace-help" tabIndex={0} aria-label={`substitutions: ${TRACE_FIELD_TOOLTIPS.substitutions}`}>
                <HelpCircle size={13} aria-hidden="true" />
                <span className="opt-trace-tooltip" role="tooltip">
                  {TRACE_FIELD_TOOLTIPS.substitutions}
                </span>
              </span>
              {trace.substitutions.length === 0 && <span className="opt-trace-empty-val">[] (không thay thế)</span>}
            </div>
            {trace.substitutions.length > 0 && (
              <ul className="opt-trace-sub-list">
                {trace.substitutions.map((item, idx) => (
                  <li key={`${item.day}-${item.removedId}-${item.addedId}-${idx}`}>
                    Ngày {item.day}: <strong>{item.removedName}</strong> → <strong>{item.addedName}</strong> ({item.reason})
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}

      <div className={`opt-diag-box opt-diag-box--${diag.tone}`} data-testid="itinerary-diagnostic-summary">
        <div className="opt-diag-head">
          {diag.tone === "good" ? (
            <CheckCircle2 size={16} aria-hidden="true" />
          ) : diag.tone === "caution" ? (
            <AlertTriangle size={16} aria-hidden="true" />
          ) : (
            <Compass size={16} aria-hidden="true" />
          )}
          <div>
            <strong>{diag.verdictTitle}</strong>
            <p className="opt-diag-sub">{diag.verdictSummary}</p>
          </div>
        </div>

        <div className="opt-diag-group">
          <h4 className="opt-diag-label">Bản hành trình này đang như thế nào?</h4>
          <ul className="opt-diag-list">
            {diag.statusBullets.map((item, idx) => (
              <li key={`status-${idx}`}>{item}</li>
            ))}
          </ul>
        </div>

        <div className="opt-diag-group">
          <h4 className="opt-diag-label">Cần làm gì ở bản hành trình này?</h4>
          <ul className="opt-diag-list">
            {diag.actionBullets.map((item, idx) => (
              <li key={`action-${idx}`}>{item}</li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
