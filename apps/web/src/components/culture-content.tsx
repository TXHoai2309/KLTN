import React, { Fragment, type ReactNode } from "react";
import {
  parseRichContent,
  safeContentLink,
  type RichNode,
} from "@/modules/culture/culture-rich-content";
/** Places each extra block evenly between the article's top-level blocks (never before the first one). */
export function interleaveBlocks(blocks: ReactNode[], extra: readonly ReactNode[]): ReactNode[] {
  if (!extra.length || !blocks.length) return [...blocks, ...extra];
  const after = new Map<number, ReactNode[]>();
  extra.forEach((item, k) => {
    const index = Math.max(0, Math.min(blocks.length - 1, Math.floor(((k + 1) * blocks.length) / (extra.length + 1)) - 1));
    after.set(index, [...(after.get(index) ?? []), item]);
  });
  return blocks.flatMap((block, index) => [block, ...(after.get(index) ?? [])]);
}

export default function CultureContent({ content, interleave = [], className }: { content: string; interleave?: readonly ReactNode[]; className?: string }) {
  const doc = parseRichContent(content);
  function render(node: RichNode, key: number): ReactNode {
    const body = node.content?.map(render);
    if (node.type === "text") {
      let text: ReactNode = node.text;
      for (const mark of node.marks ?? []) {
        if (mark.type === "bold") text = <strong>{text}</strong>;
        if (mark.type === "italic") text = <em>{text}</em>;
        if (mark.type === "link" && safeContentLink(mark.attrs?.href))
          text = (
            <a href={mark.attrs.href} target="_blank" rel="noopener noreferrer">
              {text}
            </a>
          );
      }
      return <Fragment key={key}>{text}</Fragment>;
    }
    switch (node.type) {
      case "doc":
        return <Fragment key={key}>{body}</Fragment>;
      case "paragraph":
        return <p key={key}>{body ?? <br />}</p>;
      case "heading":
        return node.attrs?.level === 3 ? (
          <h3 key={key}>{body}</h3>
        ) : (
          <h2 key={key}>{body}</h2>
        );
      case "bulletList":
        return <ul key={key}>{body}</ul>;
      case "orderedList":
        return (
          <ol key={key} start={Number(node.attrs?.start ?? 1)}>
            {body}
          </ol>
        );
      case "listItem":
        return <li key={key}>{body}</li>;
      case "blockquote":
        return <blockquote key={key}>{body}</blockquote>;
      case "hardBreak":
        return <br key={key} />;
      default:
        return null;
    }
  }
  const blocks: ReactNode[] = doc
    ? (doc.content ?? []).map((node, index) => render(node, index))
    : content
        .replace(/\r\n?/g, "\n")
        .split(/\n{2,}/)
        .filter(Boolean)
        .map((paragraph, index) => <p key={index} style={{ whiteSpace: "pre-wrap" }}>{paragraph}</p>);
  return (
    <div className={className ? `culture-rich-content ${className}` : "culture-rich-content"}>
      {interleaveBlocks(blocks, interleave).map((block, index) => <Fragment key={`b${index}`}>{block}</Fragment>)}
    </div>
  );
}
