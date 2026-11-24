import { Fragment, type ReactElement } from "react";
import type { SearchRange } from "@accessibility/core";

/**
 * `text` with each range wrapped in `<mark>`. Ranges are UTF-16 offsets from core search (sorted,
 * non-overlapping); out-of-order or out-of-bounds parts are skipped. Text stays React text.
 */
export function HighlightedText({ text, ranges }: { readonly text: string; readonly ranges?: readonly SearchRange[] | undefined }): ReactElement {
  if (ranges === undefined || ranges.length === 0) return <>{text}</>;
  const parts: ReactElement[] = [];
  let cursor = 0;
  for (const range of ranges) {
    const start = Math.max(range.start, cursor);
    const end = Math.min(range.end, text.length);
    if (end <= start) continue;
    if (start > cursor) parts.push(<Fragment key={`t${cursor}`}>{text.slice(cursor, start)}</Fragment>);
    parts.push(<mark key={`m${start}`}>{text.slice(start, end)}</mark>);
    cursor = end;
  }
  if (cursor < text.length) parts.push(<Fragment key={`t${cursor}`}>{text.slice(cursor)}</Fragment>);
  return <>{parts}</>;
}
