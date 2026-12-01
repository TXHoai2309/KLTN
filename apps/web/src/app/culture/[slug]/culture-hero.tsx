"use client";
import { useState, type ReactNode } from "react";

/**
 * Same openings as the destination article: a panorama for wide photos (≥ 1200px), a split panel for smaller
 * originals (kept at their own size, never upscaled), and a text-only opening when the article has no image.
 */
export default function CultureHero({ image, children }: { image: { url: string; alt: string; caption: string | null } | null; children: ReactNode }) {
  const [layout, setLayout] = useState<"panorama" | "split">("panorama");
  if (!image) return <header className="ed-hero ed-hero--text"><div className="ed-hero-text">{children}</div></header>;
  return (
    <header className={`ed-hero ed-hero--${layout}`}>
      <div className="ed-hero-text">{children}</div>
      <div className="ed-hero-visual" data-resolution={layout === "split" ? "limited" : undefined}>
        <figure className="emg-photo">
          {/* eslint-disable-next-line @next/next/no-img-element -- remote CMS image with unknown size */}
          <img
            src={image.url}
            alt={image.alt}
            loading="eager"
            onLoad={event => { if (event.currentTarget.naturalWidth < 1200) setLayout("split"); }}
          />
          {image.caption ? <figcaption className="ca-caption">{image.caption}</figcaption> : null}
        </figure>
      </div>
    </header>
  );
}
