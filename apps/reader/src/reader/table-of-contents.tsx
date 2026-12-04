/**
 * Table of contents (R-4). Entries are the document's heading blocks, except the title block shown
 * as the page `h1`, at the level the reading surface renders them (`documentOutline`). An entry is
 * nested under the nearest preceding entry with a lower level.
 */
import type { MouseEvent, ReactElement } from "react";
import type { AccessibleDocument } from "@accessibility/core";
import { blockElementId } from "./block-dom";
import { documentOutline } from "./reading-surface";

export interface TableOfContentsEntry {
  readonly blockId: string;
  readonly text: string;
  /** Rendered heading level, 2–6. */
  readonly level: number;
  readonly children: readonly TableOfContentsEntry[];
}

export function buildTableOfContents(document: AccessibleDocument): readonly TableOfContentsEntry[] {
  const outline = documentOutline(document);
  interface Draft {
    readonly blockId: string;
    readonly text: string;
    readonly level: number;
    readonly children: Draft[];
  }
  const roots: Draft[] = [];
  const stack: Draft[] = [];
  for (const block of document.blocks) {
    if (block.kind !== "heading" || block.id === outline.titleBlockId) continue;
    const entry: Draft = { blockId: block.id, text: block.text, level: outline.headingLevel(block), children: [] };
    while (stack.length > 0 && (stack.at(-1)?.level ?? 0) >= entry.level) stack.pop();
    (stack.at(-1)?.children ?? roots).push(entry);
    stack.push(entry);
  }
  return roots;
}

export interface TableOfContentsProps {
  readonly entries: readonly TableOfContentsEntry[];
  readonly onNavigate: (entry: TableOfContentsEntry) => void;
}

/** A `nav` landmark with nested ordered lists of links to the headings. Renders nothing when empty. */
export function TableOfContents({ entries, onNavigate }: TableOfContentsProps): ReactElement | null {
  if (entries.length === 0) return null;
  return (
    <nav className="reader-toc reader-tool" aria-labelledby="reader-toc-heading">
      <h2 id="reader-toc-heading">Table of contents</h2>
      <EntryList entries={entries} onNavigate={onNavigate} />
    </nav>
  );
}

function EntryList({ entries, onNavigate }: TableOfContentsProps): ReactElement {
  return (
    <ol>
      {entries.map((entry) => (
        <li key={entry.blockId}>
          <a
            href={`#${blockElementId(entry.blockId)}`}
            onClick={(event: MouseEvent<HTMLAnchorElement>) => {
              // Reader moves focus itself, so the URL hash and history stay unchanged.
              event.preventDefault();
              onNavigate(entry);
            }}
          >
            {entry.text}
          </a>
          {entry.children.length > 0 ? <EntryList entries={entry.children} onNavigate={onNavigate} /> : null}
        </li>
      ))}
    </ol>
  );
}
