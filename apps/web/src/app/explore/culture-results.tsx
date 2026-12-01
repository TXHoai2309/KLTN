"use client";

import React from "react";
import Link from "next/link";
import type { Route } from "next";
import { useRouter, useSearchParams } from "next/navigation";
import { BookOpen, ChevronLeft, ChevronRight, ExternalLink, MapPin, TriangleAlert } from "lucide-react";
import FavoriteButton from "@/components/favorite-button";
import type { PublicCulturePage } from "@/modules/culture/public-culture-list";
import { cleanDocumentSourceTitle, cleanPlaceDisplayName, cleanTravelerDisplay } from "@/lib/traveler-display-clean";
import { buildExploreReturnTo } from "@/modules/destination/destination-detail-navigation";
import { destinationDetailHref } from "@/modules/map/map-model";
import { cloudinaryLimitWidth, destinationThumbnail } from "@/modules/destination/destination-image-url";
import { culturePageHref } from "./public-section";

/** Editorial rhythm on a 3-column grid: the first story of page 1 leads; leftover cards on the last row
 *  grow so the grid never ends on a lone half-empty row. */
export function cardKind(index: number, total: number, leadCount: number): "lead" | "wide" | "half" | "" {
  if (index < leadCount) return "lead";
  const tail = (total - leadCount) % 3;
  if (tail === 0 || index < total - tail) return "";
  return tail === 1 ? "wide" : "half";
}

export default function CultureResults({ data, error }: { data?: PublicCulturePage; error?: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const returnTo = buildExploreReturnTo(new URLSearchParams(params));
  const firstResult = data && data.items.length > 0 ? (data.page - 1) * 25 + 1 : 0;
  const lastResult = data ? firstResult + data.items.length - 1 : 0;
  const leadCount = data && data.page === 1 && data.items.length > 1 ? 1 : 0;

  return (
    <section aria-labelledby="explore-culture-title" className="explore-domain explore-culture">
      <header className="explore-section-heading">
        <div>
          <h2 id="explore-culture-title">Câu chuyện văn hóa</h2>
          <p className="explore-culture-lede">Lễ hội, nghề thủ công, ẩm thực và đời sống các dân tộc Hà Giang, kể lại từ các bài báo gốc.</p>
        </div>
        {data && <p className="explore-result-count"><strong>{data.items.length}</strong> nội dung <span>·</span> trang {data.page}</p>}
      </header>

      {error ? <section className="explore-state explore-error" role="alert">
        <TriangleAlert aria-hidden="true" size={22} /><div><h3>Không thể tải nội dung văn hóa</h3><p>{error}</p></div>
        <button type="button" onClick={() => router.refresh()}>Thử lại</button>
      </section> : data && <>
        {data.items.length === 0 ? <div className="explore-state explore-empty" role="status">
          <span className="explore-empty-icon explore-book-icon"><BookOpen aria-hidden="true" size={22} /></span>
          <h3>Chưa có nội dung văn hóa công khai</h3><p>Các câu chuyện văn hóa sẽ xuất hiện tại đây khi được công khai.</p>
        </div> : <ul className="explore-culture-cards">
          {data.items.map((item, index) => {
            const href = `/culture/${encodeURIComponent(item.id)}` as Route;
            const kind = cardKind(index, data.items.length, leadCount);
            const wide = kind === "lead" || kind === "wide";
            const place = item.relatedDestinations[0] ? cleanPlaceDisplayName(item.relatedDestinations[0].name) : "Văn hóa Hà Giang";
            const shownPlaces = item.relatedDestinations.slice(0, 2);
            const morePlaces = item.relatedDestinations.length - shownPlaces.length;
            return <li className={`explore-culture-card${kind ? ` is-${kind}` : ""}`} key={item.id} style={{ "--card-index": index } as React.CSSProperties}>
              <div className="explore-culture-media">
                {item.coverImage
                  // eslint-disable-next-line @next/next/no-img-element -- remote CMS image with unknown size
                  ? <Link className="explore-culture-cover" href={href} tabIndex={-1} aria-hidden="true"><img src={wide ? cloudinaryLimitWidth(item.coverImage.url, 960) : destinationThumbnail(item.coverImage.url)} alt="" loading={index === 0 ? "eager" : "lazy"} /></Link>
                  : <Link className="explore-culture-plate" href={href} data-tone={index % 3} tabIndex={-1} aria-hidden="true"><span>{place}</span></Link>}
                <div
                  className="explore-culture-favorite"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                >
                  <FavoriteButton targetType="culture" targetId={item.id} />
                </div>
              </div>
              <div className="explore-culture-card-body">
                {kind === "lead" && <p className="explore-culture-kicker">Câu chuyện nổi bật</p>}
                <h3><Link className="explore-culture-title-link" href={href}>{cleanPlaceDisplayName(item.title)}</Link></h3>
                <p className="explore-culture-excerpt">{cleanTravelerDisplay(item.excerpt)}</p>
                {shownPlaces.length > 0 && <div className="explore-related"><ul aria-label="Địa danh liên quan">{shownPlaces.map(destination => <li key={destination.id}><Link href={destinationDetailHref(destination.id, returnTo)}><MapPin aria-hidden="true" size={13} />{cleanPlaceDisplayName(destination.name)}</Link></li>)}{morePlaces > 0 && <li><Link href={href}>+{morePlaces}</Link></li>}</ul></div>}
                <div className="explore-culture-foot">
                  <Link className="explore-culture-read" href={href}>Đọc nội dung <ChevronRight aria-hidden="true" size={15} /></Link>
                  {(item.sourceTitle || item.sourceUrl) && <p className="explore-culture-source"><span>Nguồn:</span>{item.sourceUrl ? <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer">{cleanDocumentSourceTitle(item.sourceTitle) || "Xem nguồn tham khảo"}<ExternalLink aria-hidden="true" size={13} /><span className="sr-only"> (mở tab mới)</span></a> : <span>{cleanDocumentSourceTitle(item.sourceTitle)}</span>}</p>}
                </div>
              </div>
            </li>;
          })}
        </ul>}
        <nav className="explore-pagination" aria-label="Phân trang nội dung văn hóa">
          <p>{data.items.length === 0 ? "Không có kết quả trên trang này" : <>Hiển thị <strong>{firstResult}–{lastResult}</strong> nội dung</>}<span> · Trang {data.page}</span></p>
          <div>
            {data.page > 1 ? <Link href={culturePageHref(new URLSearchParams(params), data.page - 1)} aria-label="Trang văn hóa trước"><ChevronLeft aria-hidden="true" size={17} /> Trước</Link> : <span className="explore-page-disabled"><ChevronLeft aria-hidden="true" size={17} /> Trước</span>}
            {data.hasMore ? <Link href={culturePageHref(new URLSearchParams(params), data.page + 1)} aria-label="Trang văn hóa sau">Sau <ChevronRight aria-hidden="true" size={17} /></Link> : <span className="explore-page-disabled">Sau <ChevronRight aria-hidden="true" size={17} /></span>}
          </div>
        </nav>
      </>}
    </section>
  );
}
