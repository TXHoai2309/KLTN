import React from "react";
import DestinationDetailIframeMap from "@/components/map/destination-detail-iframe-map";
import { formatSuggestedDuration } from "@/modules/destination/public-destination-contract";
import type { EditorialLayoutV2, EditorialNodeV2, ResolvedEditorial } from "@/modules/destination-editorial/editorial-contract";
import { isV2Layout } from "@/modules/destination-editorial/editorial-contract";
import type { EditorialHeadingPresentation } from "@/modules/destination-editorial/editorial-display-transform";
import { formatHeroLocation, renderFormattedEditorialText } from "./editorial-story";
import EditorialPhoto from "./editorial-photo";
import type { EditorialPageData } from "./editorial-renderer";
import { cleanAreaDisplayLabel, cleanCategoryDisplayLabel, cleanDocumentSourceTitle, cleanPlaceDisplayName, cleanTravelerDisplay } from "@/lib/traveler-display-clean";
import { stripMarkdownHeading } from "@/modules/destination-editorial/editorial-content";
import { editorialValue, hasEditorialCoordinates, hasEditorialFacts } from "@/modules/destination-editorial/editorial-display-policy";
import { projectPublicEditorialV2 } from "@/modules/destination-editorial/editorial-display-transform";
import { editorialHeroPlan } from "@/modules/destination-editorial/editorial-hero";

/**
 * One visual system for every destination article (editorial-v5.css): the brand's type, colour and
 * spacing never change between articles. What the AI layout varies is composition only: one of three
 * openings (panorama, split, cover) and the order, pairing and grouping of text and photographs.
 */

const HERO_CLASS = { PANORAMA: "ed-hero--panorama", SPLIT: "ed-hero--split", EDITORIAL: "ed-hero--cover" } as const;

/** Every line is its own paragraph; a block of "- " lines is a list. Fixes runs of lines merged into one <p>. */
function Prose({ text, featured = false }: { text: string; featured?: boolean }) {
  if (!text) return null;
  const blocks = text.split(/\n\s*\n/).map(b => b.trim()).filter(Boolean);
  return (
    <div className={`ed-prose${featured ? " ed-prose--featured" : ""}`}>
      {blocks.flatMap((block, b) => {
        const lines = block.split("\n").map(l => l.trim()).filter(Boolean);
        if (lines.length > 1 && lines.every(l => /^[-*•+]\s+/.test(l))) return [<React.Fragment key={b}>{renderFormattedEditorialText(block)}</React.Fragment>];
        return lines.map((line, l) => <p key={`${b}-${l}`}>{renderFormattedEditorialText(line)}</p>);
      })}
    </div>
  );
}

function Heading({ fallback, heading, level = 2 }: { fallback: string; heading?: EditorialHeadingPresentation; level?: 2 | 3 }) {
  if (heading?.kind === "lead") return <p className="ed-lead-heading"><strong>{heading.text}</strong></p>;
  const text = heading?.kind === "h2" ? heading.text : fallback;
  if (!text) return null;
  return level === 3 ? <h3 id={heading?.anchorId}>{text}</h3> : <h2 id={heading?.anchorId}>{text}</h2>;
}

export default function EditorialGenerativeRenderer({
  data,
  editorial,
  summarySlot,
  heroBadge,
  sanitizeForReader = true,
}: {
  data: EditorialPageData;
  editorial: ResolvedEditorial;
  summarySlot?: React.ReactNode;
  /** Small chip in the opening's meta line (e.g. today's weather). */
  heroBadge?: React.ReactNode;
  sanitizeForReader?: boolean;
}) {
  if (!isV2Layout(editorial.layout)) return null;

  const layout = editorial.layout as EditorialLayoutV2;
  const { media, sources } = editorial;
  const projection = sanitizeForReader
    ? projectPublicEditorialV2(layout.sections)
    : { sections: layout.sections.filter(sec => !sec.hidden), headings: new Map<string, EditorialHeadingPresentation>(), toc: [] };
  const heroSections = projection.sections.filter(sec => sec.type === "HERO");
  const bodySections = projection.sections.filter(sec => sec.type !== "HERO");
  const displayCategory = cleanCategoryDisplayLabel(editorialValue(data.category));
  const cleanFactArea = cleanAreaDisplayLabel(data.area);
  const sourceTitle = (id: string) => { const t = sources.find(s => s.id === id)?.title; return t ? (cleanDocumentSourceTitle(t) || t) : ""; };

  const photo = (id: string, node: EditorialNodeV2, priority = false) => {
    const item = media.find(m => m.id === id);
    if (!item) return null;
    return (
      <EditorialPhoto
        key={id}
        media={item}
        block={{ id: node.id, type: "FULL_WIDTH_IMAGE", crop: node.crop ?? "wide", focalX: node.focalX ?? 50, focalY: node.focalY ?? 50, caption: node.caption ?? "", hidden: false, title: "", text: "", mediaIds: [id], sourceIds: [], placement: "full", gallery: "mosaic", entries: [] }}
        priority={priority}
      />
    );
  };

  const gallery = (ids: readonly string[], node: EditorialNodeV2) => (
    <div className="ed-gallery ed-wide" data-count={Math.min(ids.length, 3)}>{ids.map(id => photo(id, node))}</div>
  );

  const renderNode = (node: EditorialNodeV2): React.ReactNode => {
    if (node.hidden) return null;
    const cleanTitle = cleanPlaceDisplayName(stripMarkdownHeading(node.title ?? ""));
    const heading = projection.headings.get(node.id);
    let text = cleanTravelerDisplay(node.text ?? "");
    if (cleanTitle && text) {
      const normTitle = cleanTitle.toLowerCase();
      if (stripMarkdownHeading(text).toLowerCase() === normTitle) text = "";
      else {
        const lines = text.split("\n");
        if (lines.length > 1 && stripMarkdownHeading(lines[0]!.trim()).toLowerCase() === normTitle) text = lines.slice(1).join("\n").trim();
      }
    }
    const featured = node.emphasis === "FEATURED";
    const children = node.children?.map(child => <React.Fragment key={child.id}>{renderNode(child)}</React.Fragment>);

    switch (node.type) {
      case "HERO": {
        const heroImage = media.find(item => item.id === node.mediaIds?.[0]);
        const plan = editorialHeroPlan(layout, heroImage);
        const visual = heroImage ? photo(heroImage.id, node, true) : null;
        const title = cleanTitle || cleanPlaceDisplayName(data.name) || data.name;
        const location = formatHeroLocation(data.area, data.name);
        const meta = [displayCategory, location].filter(Boolean).join(" · ");
        return (
          <header key={node.id} className={`ed-hero ${HERO_CLASS[plan.composition]} ${visual ? "" : "ed-hero--text"}`} data-composition={plan.composition}>
            <div className="ed-hero-text">
              <h1>{title}</h1>
              {node.deck && <p className="ed-deck">{cleanTravelerDisplay(node.deck)}</p>}
              {(meta || heroBadge) && <div className="ed-hero-meta">{meta && <span>{meta}</span>}{heroBadge}</div>}
            </div>
            {visual && <div className="ed-hero-visual" data-resolution={plan.limited ? "limited" : "standard"}>{visual}</div>}
          </header>
        );
      }

      case "LEAD":
        if (!text && !cleanTitle && !heading) return null;
        return <section key={node.id} className="ed-intro"><Heading fallback={cleanTitle} heading={heading} />{text && <Prose text={text} />}</section>;

      case "IMAGE_TEXT": {
        const image = node.mediaIds?.[0] ? photo(node.mediaIds[0], node) : null;
        if (!image) return <section key={node.id} className="ed-section"><Heading fallback={cleanTitle} heading={heading} /><Prose text={text} featured={featured} />{children}</section>;
        return (
          <section key={node.id} className={`ed-pair ed-wide ed-pair--${node.placement === "left" ? "image-left" : "image-right"}`}>
            <div className="ed-pair-text"><Heading fallback={cleanTitle} heading={heading} /><Prose text={text} featured={featured} />{children}</div>
            <div className="ed-pair-image">{image}</div>
          </section>
        );
      }

      case "GRID":
      case "COLUMNS":
      case "SECTION":
      case "PAGE":
      case "CONTAINER":
      case "STACK": {
        const ids = node.mediaIds ?? [];
        return (
          <section key={node.id} className="ed-section">
            <Heading fallback={cleanTitle} heading={heading} />
            <Prose text={text} featured={featured} />
            {ids.length === 1 ? <div className="ed-figure ed-wide">{photo(ids[0]!, node)}</div> : ids.length > 1 ? gallery(ids, node) : null}
            {children}
          </section>
        );
      }

      case "HEADING": {
        const value = cleanTitle || text;
        return value ? <Heading key={node.id} fallback={value} heading={heading} level={3} /> : null;
      }

      case "PARAGRAPH":
        if (!text && !cleanTitle && !heading) return null;
        return <React.Fragment key={node.id}><Heading fallback={cleanTitle} heading={heading} level={3} /><Prose text={text} featured={featured} /></React.Fragment>;

      case "IMAGE":
      case "PANORAMA":
        if (!node.mediaIds?.[0]) return null;
        return (
          <section key={node.id} className={`ed-figure ed-wide${node.type === "PANORAMA" ? " ed-figure--panorama" : ""}`}>
            {(cleanTitle || heading) && <Heading fallback={cleanTitle} heading={heading} />}
            <Prose text={text} />
            {photo(node.mediaIds[0], node)}
          </section>
        );

      case "IMAGE_MOSAIC":
      case "GALLERY":
        if (!node.mediaIds?.length) return null;
        return (
          <section key={node.id} className="ed-section ed-section--gallery">
            <Heading fallback={cleanTitle} heading={heading} />
            <Prose text={text} />
            {gallery(node.mediaIds, node)}
          </section>
        );

      case "QUOTE": {
        if (!text) return null;
        const cite = node.sourceIds?.map(sourceTitle).filter(Boolean).join(" · ");
        return <figure key={node.id} className="ed-quote"><blockquote>{text}</blockquote>{cite && <figcaption>{cite}</figcaption>}</figure>;
      }

      case "TIMELINE":
        if (!node.entries?.length) return null;
        return (
          <section key={node.id} className="ed-section ed-timeline">
            <h2 id={heading?.anchorId}>{heading?.kind === "h2" ? heading.text : cleanTitle || "Dấu mốc lịch sử"}</h2>
            <ol>
              {node.entries.map((entry, i) => (
                <li key={i}>
                  <strong>{cleanTravelerDisplay(entry.label)}</strong>
                  <div><p>{cleanTravelerDisplay(entry.text)}</p>{entry.sourceIds.length > 0 && <span>{entry.sourceIds.map(sourceTitle).filter(Boolean).join(" · ")}</span>}</div>
                </li>
              ))}
            </ol>
          </section>
        );

      case "FACTS": {
        if (!hasEditorialFacts(data)) return null;
        const facts = [
          ["Khu vực", cleanFactArea],
          ["Loại hình", displayCategory],
          ["Thời gian tham quan", data.suggestedDurationMinutes ? formatSuggestedDuration(data.suggestedDurationMinutes) : ""],
        ].filter(([, value]) => value);
        return (
          <dl key={node.id} className="ed-facts" aria-label="Thông tin nhanh">
            {facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          </dl>
        );
      }

      case "VISIT_INFORMATION": return null;

      case "MAP":
        if (!hasEditorialCoordinates(data)) return null;
        return (
          <section key={node.id} className="ed-section ed-map ed-wide">
            <h2>{cleanTitle || "Vị trí"}</h2>
            <p className="ed-note">Tọa độ tham chiếu của điểm đến. Kiểm tra lối vào và đường đi trước khi di chuyển.</p>
            <DestinationDetailIframeMap destination={data} label={`Bản đồ tham chiếu ${data.name}`} />
          </section>
        );

      case "SOURCES": {
        const allowed = sources.filter(s => (node.sourceIds?.length ? node.sourceIds.includes(s.id) : true));
        if (!allowed.length) return null;
        return (
          <section key={node.id} className="ed-sources">
            <h2>{cleanTitle || "Nguồn tham khảo"}</h2>
            <ol>
              {allowed.map(source => {
                const title = cleanDocumentSourceTitle(source.title) || source.title;
                return <li key={source.id}>{source.url ? <a href={source.url} target="_blank" rel="noopener noreferrer">{title}</a> : title}</li>;
              })}
            </ol>
          </section>
        );
      }

      default:
        return null;
    }
  };

  const toc = projection.toc;
  return (
    <article className="ed" lang="vi" data-generative-version="2">
      {heroSections.map(renderNode)}
      {summarySlot && <div className="ed-body"><div className="ed-wide">{summarySlot}</div></div>}
      {bodySections.length > 0 && (
        <div className="ed-body">
          {toc.length >= 2 && (
            <nav className="ed-toc" aria-label="Mục lục bài viết">
              <p>Trong bài viết</p>
              <ol>{toc.map(item => <li key={item.id}><a href={`#${item.id}`}>{item.title}</a></li>)}</ol>
            </nav>
          )}
          {bodySections.map(renderNode)}
        </div>
      )}
    </article>
  );
}
