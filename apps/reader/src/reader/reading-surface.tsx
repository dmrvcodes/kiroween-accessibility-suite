/**
 * Focused reading surface (R-3, R-9). Renders a validated `AccessibleDocument` as semantic HTML.
 *
 * - Block text is rendered as React text, never parsed as HTML.
 * - Every block element has the stable ID `blockElementId(block.id)` and `data-block-id`, used by
 *   the table of contents, bookmarks and speech highlight in later tasks.
 * - Heading hierarchy: the page `h1` is the document title. A leading level-1 heading block whose
 *   text equals the title is that `h1` (see `documentOutline`) and is not repeated. Other headings
 *   keep their level, shifted down by one only when the document has another level-1 heading, so
 *   no document heading competes with the page `h1` and relative structure is kept.
 * - Consecutive list items form one `ul`. The shared model has no ordered/unordered flag, so
 *   source numbering is not reproduced (documented limitation).
 * - Links open in a new tab (`rel="noopener noreferrer"`) because the Reader tab holds the only
 *   copy of an unsaved document and cannot be reloaded.
 */
import { Fragment, type ReactElement, type ReactNode } from "react";
import { normalizeText, type AccessibleDocument, type DocumentBlock, type SearchRange, type SourceType } from "@accessibility/core";
import { blockElementId, formatMediaTime } from "./block-dom";
import { HighlightedText } from "./highlighted-text";
import { isoDuration, sourceTime } from "./source-time";

export interface DocumentOutline {
  /** The block shown as the page `h1`, or `null` when the document has no title heading. */
  readonly titleBlockId: string | null;
  /** The rendered heading level (2–6) of a heading block that is not the title. */
  headingLevel(block: DocumentBlock): 2 | 3 | 4 | 5 | 6;
}

export function documentOutline(document: AccessibleDocument): DocumentOutline {
  const [first] = document.blocks;
  const titleBlockId =
    first !== undefined && first.kind === "heading" && first.level === 1 && normalizeText(first.text) === normalizeText(document.title)
      ? first.id
      : null;
  const shift = document.blocks.some((block) => block.kind === "heading" && block.level === 1 && block.id !== titleBlockId) ? 1 : 0;
  return {
    titleBlockId,
    // A heading without a level (for example from an import) is treated as a section heading.
    headingLevel: (block) => Math.min(Math.max((block.level ?? 2) + shift, 2), 6) as 2 | 3 | 4 | 5 | 6,
  };
}

const SOURCE_TYPE_LABELS: Readonly<Record<SourceType, string>> = {
  "web-page": "Web page",
  media: "Media recording",
  transcript: "Transcript",
};

export interface ReadingSurfaceProps {
  readonly document: AccessibleDocument;
  /** How the content was obtained, for example "Whole article". Omitted when unknown. */
  readonly originLabel?: string | undefined;
  /** The reading position's active block, marked with `aria-current="true"`. */
  readonly activeBlockId?: string | null | undefined;
  /** Search match ranges into `block.text`, by block ID, shown as `<mark>`. */
  readonly highlights?: ReadonlyMap<string, readonly SearchRange[]> | undefined;
}

interface BlockContext {
  readonly activeBlockId: string | null;
  readonly highlights: ReadonlyMap<string, readonly SearchRange[]>;
}

const NO_HIGHLIGHTS: ReadonlyMap<string, readonly SearchRange[]> = new Map();

export function ReadingSurface({ document: doc, originLabel, activeBlockId = null, highlights = NO_HIGHLIGHTS }: ReadingSurfaceProps): ReactElement {
  const outline = documentOutline(doc);
  const context: BlockContext = { activeBlockId, highlights };
  const groups: DocumentBlock[][] = [];
  for (const block of doc.blocks) {
    if (block.id === outline.titleBlockId) continue;
    const last = groups.at(-1);
    if (block.kind === "list-item" && last?.[0]?.kind === "list-item") last.push(block);
    else groups.push([block]);
  }
  return (
    <>
      <article className="reader-document" aria-label={doc.title}>
        {groups.map((group) => {
          const first = group[0];
          if (first === undefined) return null;
          if (first.kind === "list-item") {
            return (
              <ul key={first.id}>
                {group.map((block) => (
                  <li key={block.id} {...blockAttributes(block, context.activeBlockId)}>
                    <BlockText block={block} context={context} />
                    <TimeRange block={block} />
                    <BlockLinks block={block} />
                  </li>
                ))}
              </ul>
            );
          }
          return <Fragment key={first.id}>{renderBlock(first, outline, context)}</Fragment>;
        })}
      </article>
      <SourceInformation document={doc} originLabel={originLabel} />
    </>
  );
}

export interface BlockAttributes {
  readonly id: string;
  readonly "data-block-id": string;
  /** Focus target for navigation, never in the tab order. */
  readonly tabIndex: -1;
  readonly "aria-current"?: "true";
}

export function blockAttributes(block: DocumentBlock, activeBlockId: string | null = null): BlockAttributes {
  return { id: blockElementId(block.id), "data-block-id": block.id, tabIndex: -1, ...(block.id === activeBlockId ? { "aria-current": "true" as const } : {}) };
}

function BlockText({ block, context }: { readonly block: DocumentBlock; readonly context: BlockContext }): ReactElement {
  return <HighlightedText text={block.text} ranges={context.highlights.get(block.id)} />;
}

function renderBlock(block: DocumentBlock, outline: DocumentOutline, context: BlockContext): ReactNode {
  const attributes = blockAttributes(block, context.activeBlockId);
  const text = <BlockText block={block} context={context} />;
  switch (block.kind) {
    case "heading": {
      const Tag = `h${outline.headingLevel(block)}` as const;
      return (
        <>
          <Tag {...attributes}>{text}</Tag>
          <BlockLinks block={block} />
        </>
      );
    }
    case "quote":
      return (
        <blockquote {...attributes}>
          <p>{text}</p>
          <BlockLinks block={block} />
        </blockquote>
      );
    case "gap":
      // Known missing content stays visible in text, never silently omitted.
      return (
        <p className="reader-gap" {...attributes}>
          <strong>Missing content</strong>
          <TimeRange block={block} />
          {block.text.length > 0 ? <span className="reader-gap__reason">{text}</span> : null}
        </p>
      );
    case "caption":
      return (
        <p className="reader-caption" {...attributes}>
          <TimeRange block={block} />
          {text}
          <BlockLinks block={block} />
        </p>
      );
    case "paragraph":
    case "list-item":
      return (
        <>
          <p {...attributes}>
            {text}
            <TimeRange block={block} />
          </p>
          <BlockLinks block={block} />
        </>
      );
  }
}

/** Source time of a block, as text ("0:03 to 0:05"). Rendered only when the block has a range. */
function TimeRange({ block }: { readonly block: DocumentBlock }): ReactElement | null {
  const time = sourceTime(block);
  if (time === null) return null;
  // Visible text inside the block element, so it is read with the block and found by browsing.
  // The label names the time base, because capture and video seconds are not comparable.
  return (
    <span className="reader-time">
      {time.label}{" "}
      <time dateTime={isoDuration(time.startSeconds)}>{formatMediaTime(time.startSeconds)}</time> to{" "}
      <time dateTime={isoDuration(time.endSeconds)}>{formatMediaTime(time.endSeconds)}</time>
    </span>
  );
}

/** Source links of a block. `href` is an http(s) URL validated by the core document schema. */
function BlockLinks({ block }: { readonly block: DocumentBlock }): ReactElement | null {
  if (block.links === undefined || block.links.length === 0) return null;
  return (
    <p className="reader-links">
      Links:{" "}
      {block.links.map((link, index) => (
        <Fragment key={`${index}:${link.href}`}>
          {index > 0 ? ", " : null}
          <ExternalLink href={link.href}>{link.text}</ExternalLink>
        </Fragment>
      ))}
    </p>
  );
}

function ExternalLink({ href, children }: { readonly href: string; readonly children: ReactNode }): ReactElement {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
      <span className="visually-hidden"> (source link, opens in a new tab)</span>
    </a>
  );
}

function SourceInformation({ document: doc, originLabel }: ReadingSurfaceProps): ReactElement {
  const urls: string[] = [];
  const types: SourceType[] = [];
  for (const block of doc.blocks) {
    if (!urls.includes(block.source.sourceUrl)) urls.push(block.source.sourceUrl);
    if (!types.includes(block.source.sourceType)) types.push(block.source.sourceType);
  }
  return (
    <section className="reader-source" aria-labelledby="reader-source-heading">
      <h2 id="reader-source-heading">Source information</h2>
      <dl>
        <dt>{urls.length === 1 ? "Source address" : "Source addresses"}</dt>
        {urls.map((url) => (
          <dd key={url}>
            <ExternalLink href={url}>{url}</ExternalLink>
          </dd>
        ))}
        <dt>Source type</dt>
        <dd>{types.map((type) => SOURCE_TYPE_LABELS[type]).join(", ")}</dd>
        {originLabel === undefined ? null : (
          <>
            <dt>Content</dt>
            <dd>{originLabel}</dd>
          </>
        )}
        {types.includes("transcript") || types.includes("media") ? (
          <>
            <dt>Times</dt>
            {types.includes("transcript") ? <dd>Recording time counts from the start of the Captions recording.</dd> : null}
            {types.includes("media") ? <dd>Video time is the position in the source video.</dd> : null}
          </>
        ) : null}
        <dt>{types.includes("web-page") ? "Extracted" : "Created"}</dt>
        <dd>
          <time dateTime={doc.createdAt}>{formatDate(doc.createdAt)}</time>
        </dd>
      </dl>
    </section>
  );
}

const DATE_FORMAT = new Intl.DateTimeFormat("en", { dateStyle: "long", timeStyle: "short" });

function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : DATE_FORMAT.format(date);
}
