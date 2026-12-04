/**
 * Block bookmarks (R-7) of the open document. "Bookmark current block" acts on the reading
 * position's active block and needs a saved document; when it does not apply it stays focusable
 * with `aria-disabled="true"`, is described by the reason and announces it on activation (the
 * same pattern as block navigation). Each bookmark opens with a native button named after its
 * label or block excerpt; a bookmark whose block is not in the document is marked unavailable.
 */
import { useEffect, useRef, useState, type FormEvent, type ReactElement } from "react";
import { BOOKMARK_LABEL_MAX_LENGTH, resolveBookmark, type AccessibleDocument, type Bookmark } from "@accessibility/core";
import { buttonClassName, TextField } from "@accessibility/ui";
import type { ReadingPosition } from "./reading-position";

export const UNSAVED_BOOKMARK_MESSAGE = "Save this document first. Bookmarks are kept only for saved documents.";
export const NO_ACTIVE_BLOCK_MESSAGE = "Move to a block first with Next block, the table of contents or search.";
export const BOOKMARK_UNAVAILABLE_MESSAGE = "The source block for this bookmark is unavailable. It is not in this version of the document.";

const EXCERPT_LENGTH = 60;

function excerpt(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > EXCERPT_LENGTH ? `${trimmed.slice(0, EXCERPT_LENGTH).trimEnd()}…` : trimmed;
}

/** The name a bookmark is listed and announced with: its label, else the start of its block. */
export function bookmarkName(document: AccessibleDocument, bookmark: Bookmark): string {
  if (bookmark.label !== undefined) return bookmark.label;
  const resolved = resolveBookmark(document, bookmark);
  return resolved.ok ? excerpt(resolved.value.block.text) : "Unavailable block";
}

export type CreateBookmarkOutcome = { readonly ok: true } | { readonly ok: false; readonly labelError: string | null };

export interface BookmarksPanelProps {
  readonly document: AccessibleDocument;
  readonly saved: boolean;
  readonly position: ReadingPosition;
  /** `null` while loading or after a failed load. */
  readonly bookmarks: readonly Bookmark[] | null;
  readonly onCreate: (label: string) => Promise<CreateBookmarkOutcome>;
  readonly onOpen: (bookmark: Bookmark) => void;
  /** Resolves `true` when the bookmark was deleted. */
  readonly onDelete: (bookmark: Bookmark) => Promise<boolean>;
  readonly onUnavailable: (message: string) => void;
}

const HEADING_ID = "reader-bookmarks-heading";
const REASON_ID = "reader-bookmark-reason";

export function BookmarksPanel({ document: doc, saved, position, bookmarks, onCreate, onOpen, onDelete, onUnavailable }: BookmarksPanelProps): ReactElement {
  const [label, setLabel] = useState("");
  const [labelError, setLabelError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const labelInput = useRef<HTMLInputElement>(null);
  const openButtons = useRef(new Map<string, HTMLButtonElement>());
  const [focusAfterDelete, setFocusAfterDelete] = useState<string | "heading" | null>(null);

  useEffect(() => {
    if (focusAfterDelete === null) return;
    (focusAfterDelete === "heading" ? heading.current : openButtons.current.get(focusAfterDelete))?.focus();
    setFocusAfterDelete(null);
  }, [focusAfterDelete]);

  const reason = !saved ? UNSAVED_BOOKMARK_MESSAGE : position.activeBlockId === null ? NO_ACTIVE_BLOCK_MESSAGE : null;

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (reason !== null) {
      onUnavailable(reason);
      return;
    }
    if (busy) return;
    setBusy(true);
    const outcome = await onCreate(label);
    setBusy(false);
    if (outcome.ok) {
      setLabel("");
      setLabelError(null);
    } else if (outcome.labelError !== null) {
      setLabelError(outcome.labelError);
      labelInput.current?.focus();
    }
  };

  const remove = async (bookmark: Bookmark, index: number): Promise<void> => {
    const list = bookmarks ?? [];
    if (!(await onDelete(bookmark))) return;
    const next = list[index + 1] ?? list[index - 1];
    setFocusAfterDelete(next === undefined ? "heading" : next.id);
  };

  return (
    <section className="reader-bookmarks reader-tool" aria-labelledby={HEADING_ID}>
      <h2 id={HEADING_ID} ref={heading} tabIndex={-1} className="reader-focus-heading">
        Bookmarks
      </h2>
      <form onSubmit={(event) => void submit(event)}>
        <TextField
          ref={labelInput}
          label="Bookmark label (optional)"
          description={`Up to ${BOOKMARK_LABEL_MAX_LENGTH} characters. Without a label the bookmark shows the start of the block.`}
          error={labelError}
          value={label}
          onChange={(event) => {
            setLabel(event.currentTarget.value);
            setLabelError(null);
          }}
        />
        <button
          type="submit"
          className={buttonClassName("secondary", { size: "sm" })}
          aria-disabled={reason === null && !busy ? undefined : "true"}
          aria-describedby={reason === null ? undefined : REASON_ID}
        >
          Bookmark current block
        </button>
        {reason === null ? null : (
          <p id={REASON_ID} className="reader-bookmarks__reason">
            {reason}
          </p>
        )}
      </form>
      {!saved ? null : bookmarks === null ? (
        <p className="a11y-empty">Bookmarks could not be listed.</p>
      ) : bookmarks.length === 0 ? (
        <p className="a11y-empty">No bookmarks in this document yet.</p>
      ) : (
        <ol className="reader-bookmarks__list" aria-label="Bookmarks in this document">
          {bookmarks.map((bookmark, index) => {
            const name = bookmarkName(doc, bookmark);
            const resolved = resolveBookmark(doc, bookmark);
            return (
              <li key={bookmark.id}>
                <button
                  type="button"
                  className={buttonClassName("quiet", { size: "sm", className: "reader-bookmarks__open" })}
                  ref={(element) => {
                    if (element === null) openButtons.current.delete(bookmark.id);
                    else openButtons.current.set(bookmark.id, element);
                  }}
                  onClick={() => onOpen(bookmark)}
                >
                  {name}
                </button>{" "}
                <span className="reader-bookmarks__where">
                  {resolved.ok ? `Block ${resolved.value.blockIndex + 1} of ${doc.blocks.length}.` : "Source block unavailable."}
                </span>{" "}
                <button type="button" className={buttonClassName("quiet", { size: "sm" })} onClick={() => void remove(bookmark, index)}>
                  Delete<span className="visually-hidden"> bookmark: {name}</span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
