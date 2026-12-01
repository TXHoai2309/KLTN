import { mvpFeatures } from "@/lib/mvp-features";
import { notFound, redirect } from "next/navigation";
import type { Metadata, Route } from "next";
import Link from "next/link";
import { ArrowLeft, ArrowRight, BookOpen, CalendarDays, ExternalLink, MapPin } from "lucide-react";

import "@/components/culture-content.css";
import "@/components/editorial/editorial-v5.css";
import CultureContent from "@/components/culture-content";
import FavoriteButton from "@/components/favorite-button";
import { db } from "@/services";
import { getCultureArticle, type CultureArticle } from "@/modules/culture/culture-article";
import { resolveCategoryLabel } from "@/modules/culture/culture-categories";
import { destinationDetailHref } from "@/modules/map/map-model";
import { cloudinaryLimitWidth, destinationThumbnail } from "@/modules/destination/destination-image-url";
import { cleanDocumentSourceTitle, cleanPlaceDisplayName } from "@/lib/traveler-display-clean";
import CultureHero from "./culture-hero";
import "./culture-article.css";

export const dynamic = "force-dynamic";

const EXPLORE_CULTURE = "/explore#explore-culture-title" as Route;

const unavailableMetadata: Metadata = {
  title: "Nội dung không khả dụng | Hà Giang Travel Assistant",
  description: "Nội dung văn hóa này hiện không khả dụng.",
};

async function loadArticle(slug: string): Promise<CultureArticle | null> {
  if (!/^[a-z0-9_-]{1,64}$/iu.test(slug)) return null;
  return getCultureArticle(slug, db);
}

function formatUpdatedAt(updatedAt: string): string {
  return new Intl.DateTimeFormat("vi-VN", { dateStyle: "long", timeZone: "Asia/Ho_Chi_Minh" }).format(new Date(updatedAt));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  if (!mvpFeatures.culture) return { title: "Khám phá Hà Giang | Hà Giang Travel Assistant", robots: { index: false } };
  const article = await loadArticle((await params).slug).catch(() => null);
  if (!article) return unavailableMetadata;
  return {
    title: `${article.title} | Văn hóa Hà Giang`,
    description: article.shortDescription ?? "Câu chuyện văn hóa Hà Giang.",
    ...(article.images[0] ? { openGraph: { images: [article.images[0].url] } } : {}),
  };
}

/** Culture article (owner redesign 2026-12-01): the destination article's reading frame, no AI layout step. */
export default async function CultureDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  if (!mvpFeatures.culture) redirect("/explore");
  const article = await loadArticle((await params).slug);
  if (!article) notFound();

  const [cover, ...inline] = article.images;
  const figures = inline.map(image => (
    <figure key={image.url} className="ca-figure">
      {/* eslint-disable-next-line @next/next/no-img-element -- remote CMS image with unknown size */}
      <img src={cloudinaryLimitWidth(image.url, 1520)} alt={image.alt} loading="lazy" />
      {image.caption || image.author ? (
        <figcaption className="ca-caption">
          {image.caption}
          {image.author ? <span>{image.caption ? " · " : ""}Ảnh: {image.author}</span> : null}
        </figcaption>
      ) : null}
    </figure>
  ));
  const capitalize = (text: string) => text.charAt(0).toLocaleUpperCase("vi") + text.slice(1);
  const categoryLabel = article.category ? capitalize(resolveCategoryLabel(article.category) || article.category) : null;
  const labels = [categoryLabel, ...article.communities.map(name => `Người ${name}`)].filter((label): label is string => Boolean(label));

  return (
    <main className="ca-page" lang="vi">
      <nav className="ca-back-row" aria-label="Điều hướng">
        <Link className="ca-back" href={EXPLORE_CULTURE}>
          <ArrowLeft aria-hidden="true" size={16} />
          Văn hóa trong Khám phá
        </Link>
      </nav>

      <article className="ed ca-article">
        <CultureHero image={cover ? { url: cloudinaryLimitWidth(cover.url, 1600), alt: cover.alt, caption: cover.caption } : null}>
          {labels.length > 0 ? (
            <p className="ca-kicker" aria-label="Phân loại">
              {labels.join(" · ")}
            </p>
          ) : null}
          <h1 className="ca-title">{article.title}</h1>
          {article.shortDescription ? <p className="ca-deck">{article.shortDescription}</p> : null}
          <div className="ca-hero-bar">
            <p className="ca-hero-meta">
              <span><BookOpen aria-hidden="true" size={15} /> Văn hóa Hà Giang</span>
              <span className="ca-meta-dot" aria-hidden="true">·</span>
              <span>Cập nhật <time dateTime={article.updatedAt}>{formatUpdatedAt(article.updatedAt)}</time></span>
            </p>
            <div className="ca-favorite" data-culture-slot="favorite">
              <FavoriteButton targetType="culture" targetId={article.id} />
            </div>
          </div>
        </CultureHero>

        <div className="ed-body">
          <CultureContent className="ed-prose ca-prose" content={article.body} interleave={figures} />

          {article.destinations.length > 0 ? (
            <section className="ca-section" aria-labelledby="ca-places">
              <h2 id="ca-places">Địa danh liên quan</h2>
              <ul className="ca-places" data-count={article.destinations.length}>
                {article.destinations.map(place => (
                  <li key={place.id}>
                    <Link className="ca-place" href={destinationDetailHref(place.id)}>
                      {place.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element -- remote CMS image with unknown size
                        <img src={destinationThumbnail(place.imageUrl)} alt={place.imageAlt ?? ""} loading="lazy" />
                      ) : (
                        <span className="ca-place-fallback" aria-hidden="true"><MapPin size={22} /></span>
                      )}
                      <span className="ca-place-text">
                        <small>{place.area} · {capitalize(place.category)}</small>
                        <strong>{cleanPlaceDisplayName(place.name) || place.name}</strong>
                        <span className="ca-place-more">Xem điểm đến <ArrowRight aria-hidden="true" size={14} /></span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {article.itineraries.length > 0 ? (
            <section className="ca-section" aria-labelledby="ca-trips">
              <h2 id="ca-trips">Lịch tham khảo đi qua đây</h2>
              <ul className="ca-trips" data-count={article.itineraries.length}>
                {article.itineraries.map(trip => (
                  <li key={trip.slug}>
                    <Link className="ca-trip" href={`/trips/suggested/${encodeURIComponent(trip.slug)}` as Route}>
                      <span className="ca-trip-days"><CalendarDays aria-hidden="true" size={14} /> {trip.durationDays} ngày</span>
                      <strong>{trip.title}</strong>
                      <span className="ca-trip-summary">{trip.summary}</span>
                      <span className="ca-trip-more">Xem lịch <ArrowRight aria-hidden="true" size={14} /></span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {article.sources.length > 0 ? (
            <section className="ca-section ca-sources" aria-labelledby="ca-sources">
              <h2 id="ca-sources">Nguồn</h2>
              <ol>
                {article.sources.map(source => {
                  const title = cleanDocumentSourceTitle(source.title) || source.title;
                  const meta = [source.publisher, source.publishedOn].filter(Boolean).join(" · ");
                  return (
                    <li key={`${source.title}-${source.url ?? ""}`}>
                      {source.url ? (
                        <a href={source.url} target="_blank" rel="noopener noreferrer">
                          <span>{title}</span>
                          <ExternalLink aria-hidden="true" size={13} />
                        </a>
                      ) : (
                        <span>{title}</span>
                      )}
                      {meta ? <span className="ca-source-meta"> · {meta}</span> : null}
                    </li>
                  );
                })}
              </ol>
            </section>
          ) : null}

          <footer className="ca-end" aria-label="Điều hướng cuối bài">
            <Link className="ca-back" href={EXPLORE_CULTURE}>
              <ArrowLeft aria-hidden="true" size={15} />
              Quay lại Khám phá
            </Link>
            <Link className="ca-end-next" href={"/explore" as Route}>
              Xem tất cả điểm đến
              <ArrowRight aria-hidden="true" size={15} />
            </Link>
          </footer>
        </div>
      </article>
    </main>
  );
}
