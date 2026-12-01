"use client";

import React from "react";
import Link from "next/link";
import type { Route } from "next";
import { useRouter, useSearchParams } from "next/navigation";
import { BookOpen, ChevronLeft, ChevronRight, ExternalLink, MapPin, TriangleAlert } from "lucide-react";
import type { PublicCulturePage } from "@/modules/culture/public-culture-list";
import { cleanDocumentSourceTitle, cleanPlaceDisplayName, cleanTravelerDisplay } from "@/lib/traveler-display-clean";
import { buildExploreReturnTo } from "@/modules/destination/destination-detail-navigation";
import { destinationDetailHref } from "@/modules/map/map-model";
import { destinationThumbnail } from "@/modules/destination/destination-image-url";
import { culturePageHref } from "./public-section";

export default function CultureResults({ data, error }: { data?: PublicCulturePage; error?: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const returnTo = buildExploreReturnTo(new URLSearchParams(params));
  const firstResult = data && data.items.length > 0 ? (data.page - 1) * 25 + 1 : 0;
  const lastResult = data ? firstResult + data.items.length - 1 : 0;

  return (
    <section aria-labelledby="explore-culture-title" className="explore-domain explore-culture">
      <header className="explore-section-heading">
        <div><h2 id="explore-culture-title">Câu chuyện văn hóa</h2></div>
        {data && <p className="explore-result-count"><strong>{data.items.length}</strong> nội dung <span>·</span> trang {data.page}</p>}
      </header>

      {error ? <section className="explore-state explore-error" role="alert">
        <TriangleAlert aria-hidden="true" size={22} /><div><h3>Không thể tải nội dung văn hóa</h3><p>{error}</p></div>
        <button type="button" onClick={() => router.refresh()}>Thử lại</button>
      </section> : data && <>
        {data.items.length === 0 ? <div className="explore-state explore-empty" role="status">
          <span className="explore-empty-icon explore-book-icon"><BookOpen aria-hidden="true" size={22} /></span>
          <h3>Chưa có nội dung văn hóa công khai</h3><p>Các câu chuyện văn hóa sẽ xuất hiện tại đây khi được công khai.</p>
        </div> : <ul className="explore-cards explore-culture-cards">
          {data.items.map((item, index) => <li className="explore-culture-card" key={item.id} style={{ "--card-index": index } as React.CSSProperties}>
            {item.coverImage
              // eslint-disable-next-line @next/next/no-img-element -- remote CMS image with unknown size
              ? <Link className="explore-culture-cover" href={`/culture/${encodeURIComponent(item.id)}` as Route} tabIndex={-1} aria-hidden="true"><img src={destinationThumbnail(item.coverImage.url)} alt="" loading="lazy" /></Link>
              : <div className="explore-culture-art" aria-hidden="true"><BookOpen size={25} strokeWidth={1.6} /><span>TƯ LIỆU VĂN HÓA</span><i /><i /><i /></div>}
            <div className="explore-culture-card-body"><h3><Link className="explore-culture-title-link" href={`/culture/${encodeURIComponent(item.id)}` as Route}>{cleanPlaceDisplayName(item.title)}</Link></h3><p className="explore-culture-excerpt">{cleanTravelerDisplay(item.excerpt)}</p>
              <Link className="explore-culture-read" href={`/culture/${encodeURIComponent(item.id)}` as Route}>Đọc nội dung <ChevronRight aria-hidden="true" size={15} /></Link>
              {(item.sourceTitle || item.sourceUrl) && <p className="explore-culture-source"><BookOpen aria-hidden="true" size={14} /><span>Nguồn:</span>{item.sourceUrl ? <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer">{cleanDocumentSourceTitle(item.sourceTitle) || "Xem nguồn tham khảo"}<ExternalLink aria-hidden="true" size={13} /><span className="sr-only"> (mở tab mới)</span></a> : <span>{cleanDocumentSourceTitle(item.sourceTitle)}</span>}</p>}
              {item.relatedDestinations.length > 0 && <div className="explore-related"><h4>Địa danh liên quan</h4><ul>{item.relatedDestinations.map(destination => <li key={destination.id}><Link href={destinationDetailHref(destination.id, returnTo)}><MapPin aria-hidden="true" size={13} />{cleanPlaceDisplayName(destination.name)}</Link></li>)}</ul></div>}
            </div>
          </li>)}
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
