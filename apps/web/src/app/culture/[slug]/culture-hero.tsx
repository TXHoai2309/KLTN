import type { ReactNode } from "react";

/**
 * Editorial opening for Culture articles: clean typographic header in the reading column,
 * followed by a wide 16:9 centerpiece photograph with zero layout shift on load.
 */
export default function CultureHero({
  image,
  children,
}: {
  image: { url: string; alt: string; caption: string | null } | null;
  children: ReactNode;
}) {
  return (
    <header className={`ca-hero${image ? "" : " ca-hero--text-only"}`}>
      <div className="ca-hero-header">{children}</div>
      {image ? (
        <figure className="ca-hero-media">
          {/* eslint-disable-next-line @next/next/no-img-element -- remote CMS image with unknown size */}
          <img src={image.url} alt={image.alt} loading="eager" />
          {image.caption ? <figcaption className="ca-caption">{image.caption}</figcaption> : null}
        </figure>
      ) : null}
    </header>
  );
}
