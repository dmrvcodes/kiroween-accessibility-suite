/**
 * Transcript search (C-8, C-11). Runs core `searchDocument` in the panel on the opened document,
 * so the runtime protocol needs no search message.
 *
 * - A native search form; the query is applied on submit (Enter or the Search button), so the
 *   result count is announced once per search instead of on every keystroke.
 * - Finalized caption blocks only; gaps are included only when the user ticks "Include gaps".
 * - Results are in chronological (document) order, each a native button showing the capture
 *   time range and an excerpt with `<mark>` highlights taken from the original text ranges.
 * - The count goes to a polite `role="status"` without moving focus. Activating a result asks
 *   the transcript view to move focus to that entry.
 * - `renderAction` adds a control next to a result (source navigation, Task 12); it is a sibling
 *   of the result button, never nested in it.
 */
import { buttonClassName, CheckboxField, StatusMessage, TextField } from "@accessibility/ui";
import { searchDocument, type AccessibleDocument, type BlockSearchHit, type SearchExcerpt } from "@accessibility/core";
import { useId, useMemo, useState, type FormEvent, type ReactElement, type ReactNode } from "react";
import { blockRange, RangeLabel, rangeLabels } from "./recovery-view";

/** Results rendered at once; the status says when more exist. */
export const SEARCH_RESULT_LIMIT = 100;

export interface TranscriptSearchProps {
  readonly document: AccessibleDocument;
  readonly onActivate: (blockId: string) => void;
  readonly renderAction?: (blockId: string) => ReactNode;
}

interface SubmittedQuery {
  readonly text: string;
  readonly includeGaps: boolean;
}

export function TranscriptSearch({ document, onActivate, renderAction }: TranscriptSearchProps): ReactElement {
  const ids = useId();
  const [query, setQuery] = useState("");
  const [includeGaps, setIncludeGaps] = useState(false);
  const [submitted, setSubmitted] = useState<SubmittedQuery | null>(null);

  // Recomputed when the opened document is refreshed, so an active session's results stay current.
  const result = useMemo(
    () =>
      submitted === null
        ? null
        : searchDocument(document, submitted.text, { includeGaps: submitted.includeGaps, limit: SEARCH_RESULT_LIMIT }),
    [document, submitted],
  );

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setSubmitted({ text: query, includeGaps });
  };

  return (
    <div className="search">
      <form role="search" aria-labelledby={`${ids}-label`} onSubmit={handleSubmit} noValidate>
        <h4 id={`${ids}-label`}>Search this transcript</h4>
        <TextField
          id={`${ids}-query`}
          type="search"
          label="Words to find"
          description="Finds finalized captions. Matching ignores letter case."
          value={query}
          autoComplete="off"
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
        <CheckboxField
          id={`${ids}-gaps`}
          label="Include gaps (missing audio) in results"
          checked={includeGaps}
          onChange={(event) => setIncludeGaps(event.currentTarget.checked)}
        />
        <button type="submit" className={buttonClassName("secondary")}>
          Search
        </button>
      </form>
      <StatusMessage>{result === null ? "" : resultText(result.hits.length, result.truncated, submitted?.text ?? "")}</StatusMessage>
      {result === null || result.hits.length === 0 ? null : (
        <ol className="search-results" aria-label="Search results">
          {result.hits.map((hit) => (
            <li key={hit.blockId}>
              <button type="button" className={buttonClassName("secondary", { block: true, className: "result" })} onClick={() => onActivate(hit.blockId)}>
                <HitRange hit={hit} document={document} />
                {hit.kind === "gap" ? <strong>Gap: </strong> : null}
                <Excerpt excerpt={hit.excerpt} />
              </button>
              {renderAction?.(hit.blockId)}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function resultText(count: number, truncated: boolean, query: string): string {
  const shown = query.trim();
  if (shown === "") return "Enter words to search for.";
  if (count === 0) return `No finalized captions match “${shown}”.`;
  const base = count === 1 ? `1 result for “${shown}”.` : `${String(count)} results for “${shown}”.`;
  return truncated ? `${base} Only the first ${String(count)} are shown; refine the search to see others.` : base;
}

function HitRange({ hit, document }: { readonly hit: BlockSearchHit; readonly document: AccessibleDocument }): ReactElement | null {
  if (hit.timeRange === undefined) return null;
  const block = document.blocks.find((candidate) => candidate.id === hit.blockId);
  const labels = block === undefined ? rangeLabels(hit.timeRange) : (blockRange(block) ?? rangeLabels(hit.timeRange));
  return (
    <>
      <RangeLabel visible={labels.visible} spoken={labels.spoken} />{" "}
    </>
  );
}

/** Excerpt of the original block text with highlighted matches and ellipses for cut edges. */
function Excerpt({ excerpt }: { readonly excerpt: SearchExcerpt }): ReactElement {
  const parts: ReactNode[] = [];
  let cursor = 0;
  excerpt.highlights.forEach((range, index) => {
    if (range.start > cursor) parts.push(excerpt.text.slice(cursor, range.start));
    parts.push(<mark key={index}>{excerpt.text.slice(range.start, range.end)}</mark>);
    cursor = range.end;
  });
  if (cursor < excerpt.text.length) parts.push(excerpt.text.slice(cursor));
  return (
    <span className="excerpt">
      {excerpt.truncatedStart ? "… " : null}
      {parts}
      {excerpt.truncatedEnd ? " …" : null}
    </span>
  );
}
