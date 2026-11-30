"use client";

import { useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import {
  PACE_LABEL,
  REFERENCE_THEMES,
  REFERENCE_TRANSPORTS,
  THEME_LABEL,
  TRANSPORT_LABEL,
  type ReferenceItinerarySummaryDto,
  type ReferenceListQuery,
} from "@/modules/reference-itinerary/reference-itinerary-contract";
import "./suggested.css";

const DAY_FILTERS = [["2-3", "2–3 ngày"], ["4-5", "4–5 ngày"], ["6+", "6 ngày trở lên"]] as const;
/** Same photo set as "Hành trình của tôi" cards, rotated so cards without a destination photo still differ. */
const FALLBACK_COVERS = [
  "/images/gallery/ha-giang-terraces-golden.webp",
  "/images/gallery/ha-giang-stone-village-plum.webp",
  "/images/gallery/ha-giang-twin-mountain.webp",
  "/images/gallery/ha-giang-buckwheat-slope.webp",
  "/images/gallery/ha-giang-buckwheat-harvest.webp",
  "/images/ha-giang-hero.webp",
];

/** The list URL for a filter set; the tab stays "suggested". */
export function suggestedListHref(query: ReferenceListQuery): Route {
  const params = new URLSearchParams({ tab: "suggested" });
  if (query.theme) params.set("theme", query.theme);
  if (query.days) params.set("days", query.days);
  if (query.transport) params.set("transport", query.transport);
  return `/trips?${params.toString()}` as Route;
}

function Cover({ image, title, index }: { image: ReferenceItinerarySummaryDto["coverImage"]; title: string; index: number }) {
  const [failed, setFailed] = useState(false);
  const usable = image && !failed;
  return <img src={usable ? image.url : FALLBACK_COVERS[index % FALLBACK_COVERS.length]} alt={usable ? image.alt || title : ""} loading="lazy" onError={() => setFailed(true)} />;
}

/** Spec R3/R10: suggested trips as cards in "Chuyến đi của tôi", filtered by three dropdowns. Guests can browse. */
export function SuggestedTripsTab({ items, query }: { items: ReferenceItinerarySummaryDto[]; query: ReferenceListQuery }) {
  const router = useRouter();
  const filtered = Boolean(query.theme || query.days || query.transport);
  const go = (change: Partial<ReferenceListQuery>) => router.push(suggestedListHref({ ...query, ...change }), { scroll: false });

  return (
    <div className="sg-tab">
      <div className="sg-tab-head">
        <h1>Chuyến đi gợi ý</h1>
        <p>Các lịch đi Hà Giang theo chủ đề do nhóm biên soạn, đã qua kiểm tra giờ mở cửa và thời gian di chuyển. Chọn một lịch, đặt ngày đi rồi lưu thành chuyến của bạn.</p>
      </div>

      <div className="sg-filters" role="group" aria-label="Lọc chuyến đi gợi ý">
        <label className="sg-filter">
          <span>Chủ đề</span>
          <select value={query.theme ?? ""} onChange={e => go({ theme: (e.target.value || undefined) as ReferenceListQuery["theme"] })}>
            <option value="">Tất cả chủ đề</option>
            {REFERENCE_THEMES.map(theme => <option key={theme} value={theme}>{THEME_LABEL[theme]}</option>)}
          </select>
        </label>
        <label className="sg-filter">
          <span>Số ngày</span>
          <select value={query.days ?? ""} onChange={e => go({ days: (e.target.value || undefined) as ReferenceListQuery["days"] })}>
            <option value="">Mọi độ dài</option>
            {DAY_FILTERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="sg-filter">
          <span>Phương tiện</span>
          <select value={query.transport ?? ""} onChange={e => go({ transport: (e.target.value || undefined) as ReferenceListQuery["transport"] })}>
            <option value="">Mọi phương tiện</option>
            {REFERENCE_TRANSPORTS.map(t => <option key={t} value={t}>{TRANSPORT_LABEL[t]}</option>)}
          </select>
        </label>
        {filtered && <button type="button" className="sg-filter-reset" onClick={() => go({ theme: undefined, days: undefined, transport: undefined })}>Xóa lọc</button>}
      </div>

      <p className="sg-count" role="status">{items.length > 0 ? `${items.length} chuyến đi gợi ý` : "Chưa có chuyến nào khớp bộ lọc."}</p>

      {items.length > 0 && (
        <ul className="sg-grid">
          {items.map((item, index) => (
            <li key={item.id}>
              <Link href={`/trips/suggested/${item.slug}` as Route} className="sg-card">
                <div className="sg-card-media"><Cover image={item.coverImage} title={item.title} index={index} /></div>
                <div className="sg-card-body">
                  <span className="it-tags">{item.themes.map(theme => <span key={theme} className="it-tag">{THEME_LABEL[theme]}</span>)}</span>
                  <h2 className="sg-card-title">{item.title}</h2>
                  <p className="sg-card-summary">{item.summary}</p>
                  <span className="it-meta">{item.durationDays} ngày · {item.stopCount} điểm · nhịp {PACE_LABEL[item.pace].toLowerCase()} · {item.transports.map(t => TRANSPORT_LABEL[t]).join(", ")}</span>
                  {item.areas.length > 0 && <span className="it-meta">Nghỉ đêm: {item.areas.join(", ")}</span>}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
