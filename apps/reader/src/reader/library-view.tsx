/**
 * Saved documents (R-7): title, source host, save time and block count, most recently saved
 * first. Open and Delete are native buttons whose accessible names include the title. Delete asks
 * for confirmation inline (focus moves to the safe choice, Cancel returns focus to Delete); after
 * deletion focus moves to the next document's Open button, or to the page heading when the list
 * becomes empty (`onListEmptied`).
 */
import { useEffect, useRef, useState, type ReactElement } from "react";
import { buttonClassName } from "@accessibility/ui";
import type { SavedDocumentSummary } from "../storage/reader-library";

export const EMPTY_LIBRARY_TEXT = "No saved documents yet. Open a lesson with the Reader toolbar button, then choose Save document, or choose Import Captions transcript to add a transcript exported by Captions.";

const dateFormat = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });

export function formatSavedAt(iso: string): string {
  return dateFormat.format(new Date(iso));
}

export interface LibraryViewProps {
  /** `null` while loading or after a failed load (the failure is shown in the alert region). */
  readonly documents: readonly SavedDocumentSummary[] | null;
  readonly loading: boolean;
  readonly onOpen: (documentId: string) => void;
  /** Resolves `true` when the document was deleted. */
  readonly onDelete: (document: SavedDocumentSummary) => Promise<boolean>;
  /** Called after the last document was deleted, so the page can focus its heading. */
  readonly onListEmptied: () => void;
}

export function LibraryView({ documents, loading, onOpen, onDelete, onListEmptied }: LibraryViewProps): ReactElement {
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Focus requested for after the next render: an Open or Delete button of a document ID.
  const [focusTarget, setFocusTarget] = useState<{ readonly id: string; readonly control: "open" | "delete" | "cancel" } | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());

  useEffect(() => {
    if (focusTarget === null) return;
    buttons.current.get(`${focusTarget.control}:${focusTarget.id}`)?.focus();
    setFocusTarget(null);
  }, [focusTarget]);

  if (documents === null) {
    return (
      <div className="a11y-card reader-library-empty">
        <p className="a11y-empty">{loading ? "Loading saved documents…" : "Saved documents could not be listed."}</p>
      </div>
    );
  }
  if (documents.length === 0) {
    return (
      <div className="a11y-card reader-library-empty">
        <p className="a11y-empty">{EMPTY_LIBRARY_TEXT}</p>
      </div>
    );
  }

  const register = (key: string) => (element: HTMLButtonElement | null) => {
    if (element === null) buttons.current.delete(key);
    else buttons.current.set(key, element);
  };

  const confirmDelete = async (summary: SavedDocumentSummary, index: number): Promise<void> => {
    setBusy(true);
    const deleted = await onDelete(summary);
    setBusy(false);
    setConfirming(null);
    if (!deleted) {
      setFocusTarget({ id: summary.id, control: "delete" });
      return;
    }
    const next = documents[index + 1] ?? documents[index - 1];
    if (next === undefined) onListEmptied();
    else setFocusTarget({ id: next.id, control: "open" });
  };

  return (
    <>
      <p className="reader-library__count">
        {documents.length} saved {documents.length === 1 ? "document" : "documents"}, most recently saved first.
      </p>
      <ul className="reader-library" aria-label="Saved documents">
        {documents.map((summary, index) => {
          const titleId = `reader-library-title-${index}`;
          const questionId = `reader-library-question-${index}`;
          return (
            <li key={summary.id} className="a11y-card reader-library__item">
              <h2 id={titleId} className="reader-library__title">
                {summary.title}
              </h2>
              <p className="reader-library__meta">
                {summary.sourceHost === null ? null : <>From {summary.sourceHost}. </>}
                Saved <time dateTime={summary.savedAt}>{formatSavedAt(summary.savedAt)}</time>. {summary.blockCount}{" "}
                {summary.blockCount === 1 ? "block" : "blocks"}.
              </p>
              {confirming === summary.id ? (
                <div role="group" aria-labelledby={questionId} className="a11y-callout reader-library__actions reader-confirm">
                  <p id={questionId} className="reader-library__question">
                    Delete “{summary.title}” and its bookmarks? This cannot be undone.
                  </p>
                  <button type="button" className={buttonClassName("danger", { size: "sm" })} disabled={busy} onClick={() => void confirmDelete(summary, index)}>
                    Delete permanently
                  </button>
                  <button
                    type="button"
                    className={buttonClassName("secondary", { size: "sm" })}
                    ref={register(`cancel:${summary.id}`)}
                    disabled={busy}
                    onClick={() => {
                      setConfirming(null);
                      setFocusTarget({ id: summary.id, control: "delete" });
                    }}
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="reader-library__actions">
                  <button type="button" className={buttonClassName("primary", { size: "sm" })} ref={register(`open:${summary.id}`)} onClick={() => onOpen(summary.id)}>
                    Open<span className="visually-hidden"> {summary.title}</span>
                  </button>
                  <button
                    type="button"
                    className={buttonClassName("quiet", { size: "sm" })}
                    ref={register(`delete:${summary.id}`)}
                    onClick={() => {
                      setConfirming(summary.id);
                      setFocusTarget({ id: summary.id, control: "cancel" });
                    }}
                  >
                    Delete<span className="visually-hidden"> {summary.title}</span>
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
