/**
 * Saved transcripts, transcript search and bookmarks (C-7, C-8, C-11).
 *
 * - The list shows every saved session (active, completed or interrupted) from the service
 *   worker's archive snapshot, with a native "Open transcript" button each.
 * - An opened transcript is a read-only view of the saved document: finalized captions and
 *   explicit gaps in chronological order, each with its capture time range. An active session is
 *   loaded as finalized at that moment; "Update transcript" loads newer captions. Search and
 *   bookmarks work on this view.
 * - Save problems are shown as a non-blocking polite status; capture is not affected.
 *
 * - Source navigation (Task 12, C-9): in the opened transcript of the live session that follows the
 *   demo video, each caption and search result has "Go to m:ss in video" (media-sourced blocks)
 *   or a disabled control with its explanation. Media-sourced blocks show their range as video
 *   time ("Video 0:12–0:19"); other blocks show capture time.
 *
 * - Export to Reader (Task 13): the opened transcript has "Export to Reader", which saves a
 *   transfer bundle file of the saved document (an active session as currently finalized).
 *
 * Focus: Open moves focus to the transcript heading once it has loaded; Close returns focus to
 * the Open button that opened it (or the section heading). Activating a search result or a
 * bookmark moves focus to that entry. Adding a bookmark opens an inline label form with focus in
 * its field; Cancel returns focus to the Bookmark button, Save moves it to the entry.
 */
import { buttonClassName, StatusMessage, TextField } from "@accessibility/ui";
import type { AccessibleDocument, Bookmark, DocumentBlock } from "@accessibility/core";
import { useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactElement, type ReactNode, type Ref } from "react";
import { formatCaptureTime } from "../transcript/transcript-reducer";
import { listIssueText, saveIssueText, type ArchiveView, type OpenedTranscript, type SavedSessionSummary } from "../transcript/archive-view";
import type { ArchiveNotice } from "./archive-requests";
import { blockRange, RangeLabel } from "./recovery-view";
import { TranscriptSearch } from "./transcript-search";
import { ExportControl } from "./export-control";
import type { ExportNotice } from "./export-requests";
import { SourceNavigationButton, sourceNavigationState, type NavigationAvailability, type SourceNavigationState } from "./source-navigation";

/** Navigation for the opened transcript whose ID is `documentId` (the live session's). */
export interface LibraryNavigation {
  readonly documentId: string;
  readonly availability: NavigationAvailability;
  readonly onNavigate: (blockId: string) => void;
  /** Result of the last navigation started from the library, for the polite status. */
  readonly status: string;
}

const NO_SAVED_MEDIA_TIME = "No video time: this caption was saved without a confirmed video time.";

/** Control state for a saved caption block: enabled only for a media-sourced block. */
export function blockNavigationState(block: DocumentBlock, availability: NavigationAvailability): SourceNavigationState {
  const { sourceType, startSeconds, endSeconds } = block.source;
  if (sourceType === "media" && startSeconds !== undefined && endSeconds !== undefined) {
    return sourceNavigationState({ status: "mapped", startSeconds, endSeconds }, availability);
  }
  const state = sourceNavigationState(undefined, availability);
  return availability === "available" && !state.enabled ? { ...state, explanation: NO_SAVED_MEDIA_TIME } : state;
}

export interface TranscriptLibraryProps {
  readonly archive: ArchiveView | null;
  readonly openDocumentId: string | null;
  readonly opened: OpenedTranscript | null;
  readonly notice: ArchiveNotice | null;
  readonly onOpen: (documentId: string) => void;
  readonly onClose: () => void;
  readonly onAddBookmark: (documentId: string, blockId: string, label: string | undefined) => void;
  readonly onRemoveBookmark: (documentId: string, bookmarkId: string) => void;
  /** Smooth scrolling is skipped when reduced motion is preferred. */
  readonly reducedMotion: boolean;
  readonly sourceNavigation?: LibraryNavigation | null;
  /** Exports the opened transcript to a Reader file (Task 13). No export control when omitted. */
  readonly onExport?: (documentId: string) => void;
  /** The latest export notice from this section. */
  readonly exportNotice?: Pick<ExportNotice, "severity" | "text"> | null;
  readonly onCopy?: () => void;
  readonly copyNotice?: string | null;
}

type FocusTarget =
  | { readonly kind: "heading"; readonly documentId: string }
  | { readonly kind: "open-button"; readonly documentId: string }
  | { readonly kind: "entry"; readonly blockId: string }
  | { readonly kind: "bookmark-button"; readonly blockId: string }
  | { readonly kind: "label-field" }
  | { readonly kind: "bookmarks-heading" };

export function TranscriptLibrary(props: TranscriptLibraryProps): ReactElement {
  const { archive, openDocumentId, opened, notice, onOpen, onClose, onAddBookmark, onRemoveBookmark, reducedMotion } = props;
  const sourceNavigation = props.sourceNavigation ?? null;
  const ids = useId();
  // Fallback focus target when the Open button is gone: the disclosure's summary (focusable).
  // The heading inside the summary has no tabindex: a focusable element nested in a summary is
  // nested interactive content.
  const summaryRef = useRef<HTMLElement>(null);
  const transcriptHeadingRef = useRef<HTMLHeadingElement>(null);
  const bookmarksHeadingRef = useRef<HTMLHeadingElement>(null);
  const labelFieldRef = useRef<HTMLInputElement>(null);
  const openButtons = useRef(new Map<string, HTMLButtonElement>());
  const entries = useRef(new Map<string, HTMLLIElement>());
  const bookmarkButtons = useRef(new Map<string, HTMLButtonElement>());
  const pendingFocus = useRef<FocusTarget | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [label, setLabel] = useState("");

  const shown = opened !== null && opened.document.id === openDocumentId ? opened : null;

  // Focus moves only in response to the user's own action, after the change has rendered.
  useLayoutEffect(() => {
    const target = pendingFocus.current;
    if (target === null) return;
    let element: HTMLElement | null | undefined = null;
    switch (target.kind) {
      case "heading":
        if (shown?.document.id !== target.documentId) return; // still loading
        element = transcriptHeadingRef.current;
        break;
      case "open-button":
        element = openButtons.current.get(target.documentId) ?? summaryRef.current;
        break;
      case "entry":
        element = entries.current.get(target.blockId);
        break;
      case "bookmark-button":
        element = bookmarkButtons.current.get(target.blockId) ?? entries.current.get(target.blockId);
        break;
      case "label-field":
        element = labelFieldRef.current;
        break;
      case "bookmarks-heading":
        element = bookmarksHeadingRef.current;
        break;
    }
    pendingFocus.current = null;
    if (element === null || element === undefined) return;
    element.focus({ preventScroll: true });
    if (typeof element.scrollIntoView === "function") {
      element.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "nearest" });
    }
  });

  const open = (documentId: string): void => {
    pendingFocus.current = { kind: "heading", documentId };
    setEditing(null);
    onOpen(documentId);
  };

  const close = (): void => {
    if (shown !== null) pendingFocus.current = { kind: "open-button", documentId: shown.document.id };
    setEditing(null);
    onClose();
  };

  const focusEntry = (blockId: string): void => {
    const element = entries.current.get(blockId);
    if (element === undefined) return;
    element.focus({ preventScroll: true });
    if (typeof element.scrollIntoView === "function") {
      element.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "nearest" });
    }
  };

  const startBookmark = (blockId: string): void => {
    setEditing(blockId);
    setLabel("");
    pendingFocus.current = { kind: "label-field" };
  };

  const cancelBookmark = (blockId: string): void => {
    setEditing(null);
    pendingFocus.current = { kind: "bookmark-button", blockId };
  };

  const saveBookmark = (event: FormEvent<HTMLFormElement>, blockId: string): void => {
    event.preventDefault();
    if (shown === null) return;
    const trimmed = label.trim();
    setEditing(null);
    pendingFocus.current = { kind: "entry", blockId };
    onAddBookmark(shown.document.id, blockId, trimmed === "" ? undefined : trimmed);
  };

  const removeFromEntry = (bookmark: Bookmark): void => {
    pendingFocus.current = { kind: "entry", blockId: bookmark.blockId };
    onRemoveBookmark(bookmark.documentId, bookmark.id);
  };

  const removeFromList = (bookmark: Bookmark): void => {
    pendingFocus.current = { kind: "bookmarks-heading" };
    onRemoveBookmark(bookmark.documentId, bookmark.id);
  };

  const sessions = archive?.sessions ?? [];
  const archiveStatus = [
    archive === null || archive.saveIssue === null ? "" : saveIssueText(archive.saveIssue),
    archive === null || archive.listIssue === null ? "" : listIssueText(archive.listIssue),
  ]
    .filter((text) => text !== "")
    .join(" ");

  return (
    <section aria-labelledby={`${ids}-heading`} className="library">
      <details className="a11y-disclosure">
        <summary ref={summaryRef}>
          <h2 id={`${ids}-heading`}>Saved transcripts</h2>
          {archive === null || sessions.length === 0 ? null : (
            <span className="a11y-badge">{sessions.length === 1 ? "1 saved" : `${String(sessions.length)} saved`}</span>
          )}
        </summary>
        <div className="a11y-disclosure__body">
          <p className="hint">
            Finalized captions and gaps are saved on this computer as they arrive. Provisional text and audio are never saved.
          </p>
          <StatusMessage className="save-issue">{archiveStatus}</StatusMessage>
          {archive === null ? (
            <p className="empty">Loading saved transcripts…</p>
          ) : sessions.length === 0 ? (
            <p className="empty">No saved transcripts yet.</p>
          ) : (
            <ul className="sessions">
              {sessions.map((session) => (
                <li key={session.documentId}>
                  <p id={`${ids}-${session.documentId}-title`} className="session-title">
                    {session.title}
                  </p>
                  <p className="hint">{sessionDetails(session)}</p>
                  <button
                    type="button"
                    className={buttonClassName("secondary", { size: "sm" })}
                    ref={(element) => {
                      if (element === null) openButtons.current.delete(session.documentId);
                      else openButtons.current.set(session.documentId, element);
                    }}
                    aria-describedby={`${ids}-${session.documentId}-title`}
                    onClick={() => open(session.documentId)}
                  >
                    Open transcript
                  </button>
                </li>
              ))}
            </ul>
          )}
          {archive !== null && archive.omittedSessionCount > 0 ? (
            <p className="info">{`${String(archive.omittedSessionCount)} older transcripts are saved but not listed.`}</p>
          ) : null}
          <StatusMessage>{notice?.severity === "info" ? notice.text : ""}</StatusMessage>
          {notice?.severity === "error" ? <p className="info error-text">{notice.text}</p> : null}
          {openDocumentId !== null && shown === null ? <p className="empty">Loading transcript…</p> : null}
          {shown === null ? null : (
            <OpenedTranscriptView
              transcript={shown}
              headingRef={transcriptHeadingRef}
              bookmarksHeadingRef={bookmarksHeadingRef}
              labelFieldRef={labelFieldRef}
              entries={entries.current}
              bookmarkButtons={bookmarkButtons.current}
              editing={editing}
              label={label}
              onLabelChange={setLabel}
              onClose={close}
              onRefresh={() => onOpen(shown.document.id)}
              onFocusEntry={focusEntry}
              onStartBookmark={startBookmark}
              onCancelBookmark={cancelBookmark}
              onSaveBookmark={saveBookmark}
              onRemoveFromEntry={removeFromEntry}
              onRemoveFromList={removeFromList}
              navigation={sourceNavigation?.documentId === shown.document.id ? sourceNavigation : null}
              onExport={props.onExport === undefined ? null : () => props.onExport?.(shown.document.id)}
              exportNotice={props.exportNotice ?? null}
              onCopy={props.onCopy ?? null}
              copyNotice={props.copyNotice ?? null}
            />
          )}
        </div>
      </details>
    </section>
  );
}

interface OpenedTranscriptViewProps {
  readonly transcript: OpenedTranscript;
  readonly headingRef: Ref<HTMLHeadingElement>;
  readonly bookmarksHeadingRef: Ref<HTMLHeadingElement>;
  readonly labelFieldRef: Ref<HTMLInputElement>;
  readonly entries: Map<string, HTMLLIElement>;
  readonly bookmarkButtons: Map<string, HTMLButtonElement>;
  readonly editing: string | null;
  readonly label: string;
  readonly onLabelChange: (label: string) => void;
  readonly onClose: () => void;
  readonly onRefresh: () => void;
  readonly onFocusEntry: (blockId: string) => void;
  readonly onStartBookmark: (blockId: string) => void;
  readonly onCancelBookmark: (blockId: string) => void;
  readonly onSaveBookmark: (event: FormEvent<HTMLFormElement>, blockId: string) => void;
  readonly onRemoveFromEntry: (bookmark: Bookmark) => void;
  readonly onRemoveFromList: (bookmark: Bookmark) => void;
  readonly navigation: LibraryNavigation | null;
  readonly onExport: (() => void) | null;
  readonly exportNotice: Pick<ExportNotice, "severity" | "text"> | null;
  readonly onCopy: (() => void) | null;
  readonly copyNotice: string | null;
}

function OpenedTranscriptView(props: OpenedTranscriptViewProps): ReactElement {
  const { transcript, editing, label } = props;
  const ids = useId();
  const { document, bookmarks, status } = transcript;
  const byBlock = groupBookmarks(bookmarks);
  const blocksById = new Map(document.blocks.map((block) => [block.id, block]));
  const navigation = props.navigation;
  const navigationFor = (block: DocumentBlock, idPrefix: string): ReactNode =>
    navigation === null || block.kind !== "caption" ? null : (
      <>
        {" "}
        <SourceNavigationButton
          id={`${ids}-${idPrefix}-${block.id}`}
          state={blockNavigationState(block, navigation.availability)}
          onNavigate={() => navigation.onNavigate(block.id)}
        />
      </>
    );

  return (
    <section aria-labelledby={`${ids}-heading`} className="opened">
      <h3 id={`${ids}-heading`} ref={props.headingRef} tabIndex={-1} className="a11y-focus-target">
        Transcript: {document.title}
      </h3>
      <p className={status === "interrupted" ? "info" : undefined}>{statusDescription(document, status)}</p>
      <div className="controls">
        <button type="button" className={buttonClassName("secondary", { size: "sm" })} onClick={props.onClose}>
          Close transcript
        </button>
        {status === "active" ? (
          <button type="button" className={buttonClassName("secondary", { size: "sm" })} onClick={props.onRefresh}>
            Update transcript
          </button>
        ) : null}
      </div>
      {props.onExport === null ? null : (
        <ExportControl
          id={`${ids}-export`}
          label="Export to Reader"
          disabledReason={document.blocks.length === 0 ? "There are no final captions or gaps to export." : null}
          onExport={props.onExport}
          notice={props.exportNotice}
          {...(props.onCopy === null ? {} : { onCopy: props.onCopy })}
          copyNotice={props.copyNotice}
        />
      )}
      {navigation === null ? null : <StatusMessage>{navigation.status}</StatusMessage>}
      <TranscriptSearch
        document={document}
        onActivate={props.onFocusEntry}
        renderAction={(blockId) => {
          const block = blocksById.get(blockId);
          return block === undefined ? null : navigationFor(block, "result");
        }}
      />
      <h4 id={`${ids}-bookmarks`} ref={props.bookmarksHeadingRef} tabIndex={-1} className="a11y-focus-target">
        Bookmarks
      </h4>
      {bookmarks.length === 0 ? (
        <p className="empty">No bookmarks. Choose Bookmark next to a final caption to add one.</p>
      ) : (
        <ul className="bookmarks" aria-labelledby={`${ids}-bookmarks`}>
          {bookmarks.map((bookmark) => {
            const block = blocksById.get(bookmark.blockId);
            const labels = block === undefined ? null : blockRange(block);
            return (
              <li key={bookmark.id}>
                {labels === null ? null : (
                  <>
                    <RangeLabel visible={labels.visible} spoken={labels.spoken} />{" "}
                  </>
                )}
                <span>{bookmark.label ?? block?.text ?? "Caption"}</span>
                <span className="controls">
                  <button type="button" className={buttonClassName("quiet", { size: "sm" })} onClick={() => props.onFocusEntry(bookmark.blockId)}>
                    Go to caption
                  </button>
                  <button type="button" className={buttonClassName("quiet", { size: "sm" })} onClick={() => props.onRemoveFromList(bookmark)}>
                    Remove bookmark
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <div className="caption-surface">
        <h4 id={`${ids}-entries`}>Captions and gaps</h4>
        {document.blocks.length === 0 ? <p className="empty">No final captions were saved in this transcript.</p> : null}
        <ol className="finals document-entries" aria-labelledby={`${ids}-entries`}>
          {document.blocks.map((block) => {
            const labels = blockRange(block);
            const range =
              labels === null ? null : (
                <>
                  <RangeLabel visible={labels.visible} spoken={labels.spoken} />{" "}
                </>
              );
            const register = (element: HTMLLIElement | null): void => {
              if (element === null) props.entries.delete(block.id);
              else props.entries.set(block.id, element);
            };
            if (block.kind !== "caption") {
              return (
                <li key={block.id} ref={register} tabIndex={-1} className={block.kind === "gap" ? "gap" : undefined}>
                  {range}
                  {block.kind === "gap" ? <strong>Gap: </strong> : null}
                  {block.text}
                  {block.kind === "gap" ? "." : null}
                </li>
              );
            }
            const marks = byBlock.get(block.id) ?? [];
            const spoken = labels?.spoken ?? "";
            return (
              <li key={block.id} ref={register} tabIndex={-1}>
                {range}
                {block.text}
                {navigationFor(block, "entry")}
                {marks.map((bookmark) => (
                  <p key={bookmark.id} className="bookmark-tag">
                    <strong>Bookmarked</strong>
                    {bookmark.label === undefined ? "" : `: ${bookmark.label}`}{" "}
                    <button
                      type="button"
                      className={buttonClassName("quiet", { size: "sm" })}
                      ref={(element) => {
                        if (element === null) props.bookmarkButtons.delete(block.id);
                        else props.bookmarkButtons.set(block.id, element);
                      }}
                      aria-label={`Remove bookmark at ${spoken}`}
                      onClick={() => props.onRemoveFromEntry(bookmark)}
                    >
                      Remove bookmark
                    </button>
                  </p>
                ))}
                {marks.length > 0 ? null : editing === block.id ? (
                  <form className="bookmark-form" onSubmit={(event) => props.onSaveBookmark(event, block.id)} noValidate>
                    <TextField
                      ref={props.labelFieldRef}
                      id={`${ids}-label`}
                      label="Bookmark label (optional)"
                      value={label}
                      maxLength={200}
                      autoComplete="off"
                      onChange={(event) => props.onLabelChange(event.currentTarget.value)}
                    />
                    <span className="controls">
                      <button type="submit" className={buttonClassName("primary", { size: "sm" })}>
                        Save bookmark
                      </button>
                      <button type="button" className={buttonClassName("secondary", { size: "sm" })} onClick={() => props.onCancelBookmark(block.id)}>
                        Cancel
                      </button>
                    </span>
                  </form>
                ) : (
                  <span className="controls">
                    <button
                      type="button"
                      className={buttonClassName("quiet", { size: "sm" })}
                      ref={(element) => {
                        if (element === null) props.bookmarkButtons.delete(block.id);
                        else props.bookmarkButtons.set(block.id, element);
                      }}
                      aria-label={`Bookmark caption at ${spoken}`}
                      onClick={() => props.onStartBookmark(block.id)}
                    >
                      Bookmark
                    </button>
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}


function groupBookmarks(bookmarks: readonly Bookmark[]): ReadonlyMap<string, readonly Bookmark[]> {
  const grouped = new Map<string, Bookmark[]>();
  for (const bookmark of bookmarks) {
    const list = grouped.get(bookmark.blockId) ?? [];
    list.push(bookmark);
    grouped.set(bookmark.blockId, list);
  }
  return grouped;
}

function plural(count: number, one: string, many: string): string {
  return count === 1 ? `1 ${one}` : `${String(count)} ${many}`;
}

export function sessionDetails(session: SavedSessionSummary): string {
  const counts = `${plural(session.captionCount, "caption", "captions")}, ${plural(session.gapCount, "gap", "gaps")}`;
  const updated = `saved ${new Date(session.updatedAt).toLocaleString()}`;
  switch (session.status) {
    case "active":
      return `In progress. ${counts}, ${updated}.`;
    case "completed":
      return `Completed. ${counts}, ${updated}.`;
    case "interrupted":
      return `Ended unexpectedly. ${counts}, ${updated}.`;
  }
}

function statusDescription(document: AccessibleDocument, status: OpenedTranscript["status"]): string {
  switch (status) {
    case "active":
      return "This session is still capturing. The transcript shows the captions finalized when it was loaded; choose Update transcript to load newer ones.";
    case "completed":
      return "Completed session. Read-only.";
    case "interrupted": {
      const last = document.blocks.reduce((latest, block) => Math.max(latest, block.source.endSeconds ?? 0), 0);
      return `Session ended unexpectedly: the browser or extension restarted while captions were being captured. Captions after ${formatCaptureTime(Math.ceil(last))} were not saved.`;
    }
  }
}
