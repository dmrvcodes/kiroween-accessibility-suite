/**
 * Document search (R-4, R-9) over core `searchDocument`. Results are links in document order whose
 * excerpts mark the matches; caption results show their source time. The page announces the
 * result count in its status region and, on activation, moves position and focus to the block.
 */
import { useId, useState, type FormEvent, type ReactElement } from "react";
import { buttonClassName } from "@accessibility/ui";
import { searchDocument, type AccessibleDocument, type BlockSearchHit, type DocumentSearchResult } from "@accessibility/core";
import { blockElementId, formatMediaTime } from "./block-dom";
import { sourceTime } from "./source-time";
import { HighlightedText } from "./highlighted-text";

export const SEARCH_RESULT_LIMIT = 100;
export const EMPTY_QUERY_MESSAGE = "Enter text to search for.";

/** A submitted search: the core result and the query as typed (trimmed) for messages. */
export interface SubmittedSearch {
  readonly result: DocumentSearchResult;
  readonly text: string;
}

/** Runs a search. An empty query (after normalization) reads no blocks. */
export function submitSearch(document: AccessibleDocument, query: string): SubmittedSearch {
  return { result: searchDocument(document, query, { limit: SEARCH_RESULT_LIMIT }), text: query.trim() };
}

export function searchSummary({ result, text }: SubmittedSearch): string {
  if (result.query === "") return EMPTY_QUERY_MESSAGE;
  const count = result.hits.length;
  if (count === 0) return `No results for “${text}”.`;
  if (result.truncated) return `More than ${count} results for “${text}”. Showing the first ${count}.`;
  return `${count} ${count === 1 ? "result" : "results"} for “${text}”.`;
}

export interface DocumentSearchProps {
  readonly document: AccessibleDocument;
  readonly search: SubmittedSearch | null;
  readonly onSearch: (search: SubmittedSearch) => void;
  readonly onOpenResult: (hit: BlockSearchHit, index: number) => void;
}

export function DocumentSearch({ document: doc, search, onSearch, onOpenResult }: DocumentSearchProps): ReactElement {
  const [query, setQuery] = useState(search?.text ?? "");
  const inputId = useId();
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    onSearch(submitSearch(doc, query));
  };
  return (
    <div role="search" className="reader-search reader-tool" aria-labelledby="reader-search-heading">
      <h2 id="reader-search-heading">Search this document</h2>
      <form onSubmit={submit}>
        <label htmlFor={inputId}>Search text</label>
        <div className="reader-search__row">
          <input id={inputId} type="search" value={query} onChange={(event) => setQuery(event.currentTarget.value)} />
          <button type="submit" className={buttonClassName("secondary", { size: "sm" })}>
            Search
          </button>
        </div>
      </form>
      {search === null ? null : (
        <>
          <p className="reader-search__summary">{searchSummary(search)}</p>
          {search.result.hits.length > 0 ? (
            <ol className="reader-search__results" aria-label="Search results">
              {search.result.hits.map((hit, index) => (
                <li key={hit.blockId}>
                  <a
                    href={`#${blockElementId(hit.blockId)}`}
                    onClick={(event) => {
                      event.preventDefault();
                      onOpenResult(hit, index);
                    }}
                  >
                    <HitTime document={doc} blockId={hit.blockId} />
                    {hit.excerpt.truncatedStart ? "…" : null}
                    <HighlightedText text={hit.excerpt.text} ranges={hit.excerpt.highlights} />
                    {hit.excerpt.truncatedEnd ? "…" : null}
                  </a>
                </li>
              ))}
            </ol>
          ) : null}
        </>
      )}
    </div>
  );
}

/** Source time of a result's block, labelled with its time base like the block itself. */
function HitTime({ document: doc, blockId }: { readonly document: AccessibleDocument; readonly blockId: string }): ReactElement | null {
  const block = doc.blocks.find((candidate) => candidate.id === blockId);
  const time = block === undefined ? null : sourceTime(block);
  if (time === null) return null;
  return (
    <span className="reader-time">
      {time.label} {formatMediaTime(time.startSeconds)} to {formatMediaTime(time.endSeconds)}
    </span>
  );
}
