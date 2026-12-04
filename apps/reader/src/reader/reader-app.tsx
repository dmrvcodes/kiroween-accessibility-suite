import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import {
  APP_DISPLAY_NAMES,
  BOOKMARK_LABEL_MAX_LENGTH,
  resolveBookmark,
  type AccessibleDocument,
  type AppId,
  type BlockSearchHit,
  type Bookmark,
  type SearchRange,
  type TransferBundleV1,
} from "@accessibility/core";
import { buttonClassName, ErrorMessage, StatusMessage } from "@accessibility/ui";
import type { ExtractionMode } from "../extraction/contract";
import { importFileErrorText, readBundleFile } from "../import/bundle-file";
import type { DocumentChoice } from "../protocol/runtime-messages";
import { libraryFailureText, type LibraryFailure, type ReaderLibrary, type SavedDocumentSummary } from "../storage/reader-library";
import { blockElementId, revealBlock } from "./block-dom";
import { BlockNavigation } from "./block-navigation";
import { BOOKMARK_UNAVAILABLE_MESSAGE, BookmarksPanel, bookmarkName, type CreateBookmarkOutcome } from "./bookmarks-panel";
import { DocumentSearch, searchSummary, type SubmittedSearch } from "./document-search";
import { LibraryView } from "./library-view";
import { ImportControl } from "./import-control";
import { extractionFailureText, openFailureText, readerSearch, type ReaderPageState } from "./open-request";
import { PreferencesPanel } from "./preferences-panel";
import type { SpeechSynthesisPort } from "../speech/speech-port";
import { SpeechControls, speechFailureText } from "./speech-controls";
import { useSpeech } from "./use-speech";
import type { ReaderPreferenceStore } from "./reader-preferences";
import { activeBlockIndex, createReadingPosition, moveToBlock, stepPosition, type ReadingPosition, type StepDirection } from "./reading-position";
import { documentOutline, ReadingSurface } from "./reading-surface";
import { ResumePoint, resumeLocationText } from "./resume-point";
import { buildTableOfContents, TableOfContents, type TableOfContentsEntry } from "./table-of-contents";
import { useReaderPreferences } from "./use-reader-preferences";
import { ReaderMark } from "./reader-icons";

/** A check mark next to "Saved in Reader." (decorative; the text carries the meaning). */
function SavedIcon(): ReactElement {
  return (
    <svg className="a11y-badge__icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d="M3 8.5 6.5 12 13 4.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Title when no document is open (loading, opened directly or a failed handshake). */
export const PLACEHOLDER_DOCUMENT_TITLE = "No document yet";
export const CHOICE_TITLE = "Choose what to read";
export const EXTRACTION_FAILED_TITLE = "Could not open the page";
export const LIBRARY_TITLE = "Saved documents";
export const SAVED_LOADING_TITLE = "Opening saved document";
export const SAVED_MISSING_TITLE = "Saved document not found";
export const SAVED_MISSING_MESSAGE =
  "Reader has no saved document at this address. It may have been deleted. Choose Saved documents to see what is saved, or open the lesson again with the Reader toolbar button.";
export const DOCUMENT_GONE_MESSAGE = "This document is no longer saved in Reader. The list has been refreshed.";
export const ALREADY_SAVED_MESSAGE = "This document is already saved in Reader.";
export const DIRECT_STATUS = "Reader was opened directly. Use the Reader toolbar button on a lesson page to start.";

export function pageTitle(documentTitle: string): string {
  return `${documentTitle} – Reader`;
}

export interface ReaderAppProps {
  readonly state: ReaderPageState;
  readonly preferenceStore: ReaderPreferenceStore;
  /** Saved documents and bookmarks in Reader's IndexedDB database. */
  readonly library: ReaderLibrary;
  /** Browser speech engine; `null` or omitted when speech synthesis is unavailable. */
  readonly speechPort?: SpeechSynthesisPort | null;
}

export const MAIN_CONTENT_ID = "reader-main";

/** Where an open document came from: an extraction mode, Reader's saved documents or an imported file. */
type Origin = ExtractionMode | "saved" | "imported";

interface OpenDocument {
  readonly document: AccessibleDocument;
  readonly origin: Origin;
  /** The application that exported an imported document. */
  readonly sourceApp?: AppId;
}

/** A valid file whose document is already saved, waiting for "Replace saved copy" or "Cancel import". */
interface PendingReplace {
  readonly bundle: TransferBundleV1;
  readonly savedTitle: string;
}

type ResumeState = { readonly documentId: string; readonly blockId: string | null };

type View =
  | { readonly kind: "placeholder"; readonly status: string; readonly error: string | null }
  | { readonly kind: "extraction-failed"; readonly error: string }
  | { readonly kind: "choose"; readonly choices: readonly DocumentChoice[] }
  | { readonly kind: "document"; readonly open: OpenDocument }
  | { readonly kind: "library"; readonly direct: boolean }
  | { readonly kind: "saved-loading" }
  | { readonly kind: "saved-missing"; readonly error: string };

/** What the user navigated to inside this page; `initial` follows the page state. */
type Screen = { readonly kind: "initial" } | { readonly kind: "library" } | { readonly kind: "document"; readonly open: OpenDocument };

type SavedLoad =
  | { readonly documentId: string; readonly status: "ready"; readonly document: AccessibleDocument }
  | { readonly documentId: string; readonly status: "missing" }
  | { readonly documentId: string; readonly status: "failed"; readonly failure: LibraryFailure };

type LibraryList = { readonly status: "loading" } | { readonly status: "ready"; readonly documents: readonly SavedDocumentSummary[] } | { readonly status: "failed" };

type BookmarkList = { readonly documentId: string; readonly bookmarks: readonly Bookmark[] | null };

function initialView(state: ReaderPageState, chosen: ExtractionMode | null, savedLoad: SavedLoad | null): View {
  switch (state.status) {
    case "loading":
      return { kind: "placeholder", status: "Opening Reader…", error: null };
    case "failed":
      return { kind: "placeholder", status: "", error: openFailureText(state.failure) };
    case "direct":
      return { kind: "library", direct: true };
    case "saved": {
      if (savedLoad === null || savedLoad.documentId !== state.documentId) return { kind: "saved-loading" };
      if (savedLoad.status === "ready") return { kind: "document", open: { document: savedLoad.document, origin: "saved" } };
      return { kind: "saved-missing", error: savedLoad.status === "missing" ? SAVED_MISSING_MESSAGE : libraryFailureText(savedLoad.failure) };
    }
    case "opened":
      break;
  }
  const { content } = state;
  if (content.status === "failed") return { kind: "extraction-failed", error: extractionFailureText(content.error) };
  const picked = content.choices.find((choice) => choice.mode === chosen);
  if (picked !== undefined) return { kind: "document", open: { document: picked.document, origin: picked.mode } };
  const [only] = content.choices;
  if (content.choices.length === 1 && only !== undefined) return { kind: "document", open: { document: only.document, origin: only.mode } };
  return { kind: "choose", choices: content.choices };
}

function viewTitle(view: View): string {
  switch (view.kind) {
    case "placeholder":
      return PLACEHOLDER_DOCUMENT_TITLE;
    case "extraction-failed":
      return EXTRACTION_FAILED_TITLE;
    case "choose":
      return CHOICE_TITLE;
    case "document":
      return view.open.document.title;
    case "library":
      return LIBRARY_TITLE;
    case "saved-loading":
      return SAVED_LOADING_TITLE;
    case "saved-missing":
      return SAVED_MISSING_TITLE;
  }
}

function blockCount(document: AccessibleDocument): string {
  const count = document.blocks.length;
  return `${count} ${count === 1 ? "block" : "blocks"}`;
}

function documentStatus({ document, origin }: OpenDocument): string {
  if (origin === "saved") return `Opened a saved document with ${blockCount(document)}.`;
  if (origin === "imported") return `Imported a document with ${blockCount(document)}.`;
  const source = origin === "selection" ? "your selection" : "the page's article";
  return `Opened a document from ${source} with ${blockCount(document)}.`;
}

function baseStatus(view: View): string {
  switch (view.kind) {
    case "placeholder":
      return view.status;
    case "document":
      return documentStatus(view.open);
    case "choose":
      return "Reader found your selection and the page's article.";
    case "library":
      return view.direct ? DIRECT_STATUS : "";
    case "saved-loading":
      return "Opening the saved document…";
    case "extraction-failed":
    case "saved-missing":
      return "";
  }
}

const ANNOUNCED_TEXT_LENGTH = 80;

/** Short block context for announcements: the start of the block text. */
function blockSummary(document: AccessibleDocument, blockId: string): string {
  const text = document.blocks.find((block) => block.id === blockId)?.text.trim() ?? "";
  return text.length > ANNOUNCED_TEXT_LENGTH ? `${text.slice(0, ANNOUNCED_TEXT_LENGTH).trimEnd()}…` : text;
}

/** Makes a reload of this tab reopen the saved document (`?document=<id>`) or the saved-documents list. */
function replaceLocation(documentId: string | null): void {
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${readerSearch(documentId)}`);
}

export function ReaderApp({ state, preferenceStore, library, speechPort = null }: ReaderAppProps): ReactElement {
  const heading = useRef<HTMLHeadingElement>(null);
  const [chosen, setChosen] = useState<ExtractionMode | null>(null);
  const [screen, setScreen] = useState<Screen>({ kind: "initial" });
  // The document that was open before the user went to the saved-documents list.
  const [returnTo, setReturnTo] = useState<OpenDocument | null>(null);
  const [savedLoad, setSavedLoad] = useState<SavedLoad | null>(null);
  const [savedIds, setSavedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [saving, setSaving] = useState(false);
  const [libraryList, setLibraryList] = useState<LibraryList>({ status: "loading" });
  const [libraryRevision, setLibraryRevision] = useState(0);
  const [bookmarkList, setBookmarkList] = useState<BookmarkList | null>(null);
  const [bookmarkRevision, setBookmarkRevision] = useState(0);
  const preferences = useReaderPreferences(preferenceStore);
  const importButton = useRef<HTMLButtonElement>(null);
  const [importing, setImporting] = useState(false);
  const [pendingReplace, setPendingReplace] = useState<PendingReplace | null>(null);
  const [resume, setResume] = useState<ResumeState | null>(null);
  // Bumped to focus the page heading again when an import replaces the open document in place.
  const [headingFocusRequest, setHeadingFocusRequest] = useState(0);

  const view: View =
    screen.kind === "initial" ? initialView(state, chosen, savedLoad) : screen.kind === "library" ? { kind: "library", direct: false } : { kind: "document", open: screen.open };
  const title = viewTitle(view);
  const viewKey = view.kind === "document" ? `document:${view.open.document.id}` : view.kind;
  const doc = view.kind === "document" ? view.open.document : null;
  const docSaved = doc !== null && savedIds.has(doc.id);
  // The document's own title heading block (if any) is the page h1, so it keeps its block ID.
  const titleBlockId = doc === null ? null : documentOutline(doc).titleBlockId;

  // Navigation state belongs to one document; a different document starts fresh.
  const [storedPosition, setPosition] = useState<ReadingPosition | null>(null);
  const position = doc === null ? null : storedPosition?.documentId === doc.id ? storedPosition : createReadingPosition(doc);
  const [storedSearch, setSearch] = useState<SubmittedSearch | null>(null);
  const search = doc !== null && storedSearch?.result.documentId === doc.id ? storedSearch : null;
  const [announcement, setAnnouncement] = useState<{ readonly viewKey: string; readonly text: string } | null>(null);
  const announce = (text: string): void => setAnnouncement({ viewKey, text });
  // Library failures, shown in the alert region of the view they happened in.
  const [libraryError, setLibraryError] = useState<{ readonly viewKey: string; readonly text: string } | null>(null);
  const reportLibrary = (text: string | null): void => setLibraryError(text === null ? null : { viewKey, text });

  // `?document=<id>`: load the saved document (reload or browser restart, R-7).
  const savedDocumentId = state.status === "saved" ? state.documentId : null;
  useEffect(() => {
    if (savedDocumentId === null) return undefined;
    let active = true;
    void library.getDocument(savedDocumentId).then((result) => {
      if (!active) return;
      if (!result.ok) setSavedLoad({ documentId: savedDocumentId, status: "failed", failure: result.failure });
      else if (result.value === undefined) setSavedLoad({ documentId: savedDocumentId, status: "missing" });
      else {
        const loaded = result.value;
        setSavedIds((ids) => new Set(ids).add(loaded.id));
        setSavedLoad({ documentId: savedDocumentId, status: "ready", document: loaded });
      }
    });
    return () => {
      active = false;
    };
  }, [library, savedDocumentId]);

  const showingLibrary = view.kind === "library";
  useEffect(() => {
    if (!showingLibrary) return undefined;
    let active = true;
    void library.listDocuments().then((result) => {
      if (!active) return;
      if (result.ok) {
        setLibraryList({ status: "ready", documents: result.value });
        setSavedIds((ids) => {
          const next = new Set(ids);
          for (const summary of result.value) next.add(summary.id);
          return next;
        });
      } else {
        setLibraryList({ status: "failed" });
        setLibraryError({ viewKey: "library", text: libraryFailureText(result.failure) });
      }
    });
    return () => {
      active = false;
    };
  }, [library, showingLibrary, libraryRevision]);

  const bookmarkDocumentId = docSaved ? doc.id : null;
  useEffect(() => {
    if (bookmarkDocumentId === null) return undefined;
    let active = true;
    void library.listBookmarks(bookmarkDocumentId).then((result) => {
      if (!active) return;
      setBookmarkList({ documentId: bookmarkDocumentId, bookmarks: result.ok ? result.value : null });
      if (!result.ok) setLibraryError({ viewKey: `document:${bookmarkDocumentId}`, text: libraryFailureText(result.failure) });
    });
    return () => {
      active = false;
    };
  }, [library, bookmarkDocumentId, bookmarkRevision]);
  const bookmarks = bookmarkList !== null && bookmarkList.documentId === bookmarkDocumentId ? bookmarkList.bookmarks : [];

  // The resume target recorded by the last import of a saved document (SF-10), also after a reload.
  useEffect(() => {
    if (bookmarkDocumentId === null) return undefined;
    let active = true;
    void library.getResumeTarget(bookmarkDocumentId).then((result) => {
      if (!active) return;
      setResume({ documentId: bookmarkDocumentId, blockId: result.ok ? (result.value?.blockId ?? null) : null });
      if (!result.ok) setLibraryError({ viewKey: `document:${bookmarkDocumentId}`, text: libraryFailureText(result.failure) });
    });
    return () => {
      active = false;
    };
  }, [library, bookmarkDocumentId]);
  const resumeBlock = doc !== null && docSaved && resume?.documentId === doc.id && resume.blockId !== null ? doc.blocks.find((block) => block.id === resume.blockId) : undefined;

  // Speech moves the active block by itself: highlight and scroll to it, never move focus (R-5).
  const followSpeech = useCallback(
    (blockId: string): void => {
      if (doc === null) return;
      setPosition((current) => moveToBlock(current?.documentId === doc.id ? current : createReadingPosition(doc), blockId));
      revealBlock(blockId, { focus: false });
    },
    [doc],
  );
  const speech = useSpeech({ port: speechPort, document: doc, preferences: preferences.preferences.speech, onBlock: followSpeech, announce });
  const tableOfContents = useMemo(() => (doc === null ? [] : buildTableOfContents(doc)), [doc]);
  const highlights = useMemo(() => new Map<string, readonly SearchRange[]>(search?.result.hits.map((hit) => [hit.blockId, hit.ranges]) ?? []), [search]);

  const moveTo = (current: ReadingPosition, next: ReadingPosition, focus: boolean, message: string): void => {
    if (next.activeBlockId === null) return;
    if (next !== current) setPosition(next);
    revealBlock(next.activeBlockId, { focus });
    speech.follow(next.activeBlockId);
    announce(message);
  };
  const openHeading = (entry: TableOfContentsEntry): void => {
    if (position !== null) moveTo(position, moveToBlock(position, entry.blockId), true, `Moved to: ${entry.text}`);
  };
  const openResult = (hit: BlockSearchHit, index: number): void => {
    if (position === null || search === null) return;
    moveTo(position, moveToBlock(position, hit.blockId), true, `Moved to result ${index + 1} of ${search.result.hits.length}.`);
  };
  const step = (direction: StepDirection): void => {
    if (position === null || doc === null) return;
    const next = stepPosition(position, direction);
    // Focus stays on the button; the active block is announced instead.
    const index = activeBlockIndex(next);
    if (next.activeBlockId !== null && index !== null) moveTo(position, next, false, `Block ${index + 1} of ${next.blockIds.length}: ${blockSummary(doc, next.activeBlockId)}`);
  };

  // Documents (R-7). The open document object is never replaced on save, so speech, position and
  // search continue, and a failed save leaves it open unchanged.
  const saveDocument = async (): Promise<void> => {
    if (doc === null) return;
    if (docSaved) {
      announce(ALREADY_SAVED_MESSAGE);
      return;
    }
    if (saving) return;
    setSaving(true);
    const result = await library.saveDocument(doc);
    setSaving(false);
    if (!result.ok) {
      reportLibrary(libraryFailureText(result.failure));
      return;
    }
    setSavedIds((ids) => new Set(ids).add(doc.id));
    reportLibrary(null);
    replaceLocation(doc.id);
    announce(`Saved “${doc.title}” in Reader. Reloading this tab or choosing Saved documents reopens it.`);
  };

  const showLibrary = (): void => {
    if (view.kind === "document") setReturnTo(view.open);
    setScreen({ kind: "library" });
    setLibraryRevision((value) => value + 1);
    replaceLocation(null);
  };

  const backToDocument = (): void => {
    if (returnTo === null) return;
    setScreen({ kind: "document", open: returnTo });
    replaceLocation(savedIds.has(returnTo.document.id) ? returnTo.document.id : null);
    setReturnTo(null);
  };

  const openSaved = async (documentId: string): Promise<void> => {
    const result = await library.getDocument(documentId);
    if (!result.ok) {
      reportLibrary(libraryFailureText(result.failure));
      return;
    }
    if (result.value === undefined) {
      reportLibrary(DOCUMENT_GONE_MESSAGE);
      setLibraryRevision((value) => value + 1);
      return;
    }
    const opened = result.value;
    setSavedIds((ids) => new Set(ids).add(opened.id));
    setScreen({ kind: "document", open: { document: opened, origin: "saved" } });
    setReturnTo(null);
    replaceLocation(opened.id);
  };

  const deleteSaved = async (summary: SavedDocumentSummary): Promise<boolean> => {
    const result = await library.deleteDocument(summary.id);
    if (!result.ok) {
      reportLibrary(libraryFailureText(result.failure));
      return false;
    }
    // Bookmarks are removed with the document. A document still open in this tab stays in memory
    // as unsaved, so it can be saved again (without its old bookmarks).
    setSavedIds((ids) => {
      const next = new Set(ids);
      next.delete(summary.id);
      return next;
    });
    reportLibrary(null);
    setLibraryList((list) => (list.status === "ready" ? { status: "ready", documents: list.documents.filter((item) => item.id !== summary.id) } : list));
    setLibraryRevision((value) => value + 1);
    announce(`Deleted “${summary.title}” and its bookmarks.`);
    return true;
  };

  // Bookmarks (R-7).
  const createBookmark = async (label: string): Promise<CreateBookmarkOutcome> => {
    const blockId = position?.activeBlockId ?? null;
    if (doc === null || blockId === null) return { ok: false, labelError: null };
    const result = await library.addBookmark(doc, blockId, label);
    if (!result.ok) {
      const { error } = result.failure;
      if (error.kind === "ValidationError" && error.path[0] === "label") {
        return { ok: false, labelError: `Use at most ${BOOKMARK_LABEL_MAX_LENGTH} characters for the label.` };
      }
      reportLibrary(libraryFailureText(result.failure));
      return { ok: false, labelError: null };
    }
    reportLibrary(null);
    setBookmarkRevision((value) => value + 1);
    const index = doc.blocks.findIndex((block) => block.id === blockId);
    announce(`Bookmarked block ${index + 1} of ${doc.blocks.length}: ${bookmarkName(doc, result.value)}`);
    return { ok: true };
  };

  const openBookmark = (bookmark: Bookmark): void => {
    if (doc === null || position === null) return;
    if (!resolveBookmark(doc, bookmark).ok) {
      reportLibrary(BOOKMARK_UNAVAILABLE_MESSAGE);
      return;
    }
    reportLibrary(null);
    moveTo(position, moveToBlock(position, bookmark.blockId), true, `Moved to bookmark: ${bookmarkName(doc, bookmark)}`);
  };

  const deleteBookmark = async (bookmark: Bookmark): Promise<boolean> => {
    if (doc === null) return false;
    const result = await library.deleteBookmark(bookmark.id);
    if (!result.ok) {
      reportLibrary(libraryFailureText(result.failure));
      return false;
    }
    reportLibrary(null);
    setBookmarkList((list) => (list === null || list.bookmarks === null ? list : { ...list, bookmarks: list.bookmarks.filter((item) => item.id !== bookmark.id) }));
    setBookmarkRevision((value) => value + 1);
    announce(`Deleted bookmark: ${bookmarkName(doc, bookmark)}`);
    return true;
  };

  // Import (R-8). The whole file is validated before anything is written; a failure leaves every
  // saved document, bookmark and preference unchanged and is reported in the alert region.
  const acceptImport = async (bundle: TransferBundleV1): Promise<void> => {
    const existing = await library.getDocument(bundle.document.id);
    if (!existing.ok) {
      setImporting(false);
      reportLibrary(libraryFailureText(existing.failure));
      return;
    }
    if (existing.value !== undefined) {
      setImporting(false);
      reportLibrary(null);
      setPendingReplace({ bundle, savedTitle: existing.value.title });
      return;
    }
    await importBundle(bundle);
  };

  const chooseImportFile = async (file: File): Promise<void> => {
    if (importing) return;
    setImporting(true);
    const read = await readBundleFile(file);
    if (!read.ok) {
      setImporting(false);
      reportLibrary(importFileErrorText(read.error));
      return;
    }
    await acceptImport(read.bundle);
  };

  const pasteTranscript = async (): Promise<void> => {
    if (importing) return;
    setImporting(true);
    try {
      const text = await navigator.clipboard.readText();
      const read = await readBundleFile(new Blob([text], { type: "application/json" }));
      if (!read.ok) {
        setImporting(false);
        reportLibrary(importFileErrorText(read.error));
        return;
      }
      await acceptImport(read.bundle);
    } catch {
      setImporting(false);
      reportLibrary("Could not read the clipboard. Copy the transcript in Captions, then try again, or import the downloaded file.");
    }
  };

  const importBundle = async (bundle: TransferBundleV1): Promise<void> => {
    setImporting(true);
    const result = await library.importBundle(bundle);
    setImporting(false);
    setPendingReplace(null);
    if (!result.ok) {
      reportLibrary(libraryFailureText(result.failure));
      importButton.current?.focus();
      return;
    }
    const { document: imported, bookmarkCount, removedBookmarkIds, resumeTarget } = result.value;
    const open: OpenDocument = { document: imported, origin: "imported", sourceApp: bundle.sourceApp };
    const importedKey = `document:${imported.id}`;
    setSavedIds((ids) => new Set(ids).add(imported.id));
    setScreen({ kind: "document", open });
    setReturnTo(null);
    setPosition(null);
    setSearch(null);
    setResume({ documentId: imported.id, blockId: resumeTarget?.blockId ?? null });
    setBookmarkRevision((value) => value + 1);
    setLibraryError(null);
    setHeadingFocusRequest((value) => value + 1);
    replaceLocation(imported.id);
    const target = resumeTarget === undefined ? undefined : imported.blocks.find((block) => block.id === resumeTarget.blockId);
    const parts = [
      `Imported “${imported.title}” from ${APP_DISPLAY_NAMES[bundle.sourceApp]} with ${blockCount(imported)} and ${bookmarkCount} ${bookmarkCount === 1 ? "bookmark" : "bookmarks"}. It is saved in Reader; your Reader preferences were kept.`,
      removedBookmarkIds.length === 0
        ? null
        : `${removedBookmarkIds.length} earlier ${removedBookmarkIds.length === 1 ? "bookmark was" : "bookmarks were"} removed because ${removedBookmarkIds.length === 1 ? "its part is" : "their parts are"} not in this transcript.`,
      target === undefined ? null : `A resume point is available: ${resumeLocationText(imported, target)} Choose the Continue button to go there.`,
    ];
    setAnnouncement({ viewKey: importedKey, text: parts.filter((part) => part !== null).join(" ") });
  };

  const cancelImport = (): void => {
    setPendingReplace(null);
    importButton.current?.focus();
    announce("Import cancelled. The saved copy is unchanged.");
  };

  const continueFromResume = (blockId: string): void => {
    if (doc === null || position === null) return;
    const block = doc.blocks.find((candidate) => candidate.id === blockId);
    if (block === undefined) return;
    moveTo(position, moveToBlock(position, blockId), true, `Moved to the resume point. ${resumeLocationText(doc, block)} ${blockSummary(doc, blockId)}`);
  };

  useEffect(() => {
    document.title = pageTitle(title);
  }, [title]);

  // Opening a view places focus on its heading (accessibility steering).
  useEffect(() => {
    heading.current?.focus();
  }, [viewKey, headingFocusRequest]);

  const status = announcement?.viewKey === viewKey ? announcement.text : baseStatus(view);
  const viewError = view.kind === "placeholder" || view.kind === "extraction-failed" || view.kind === "saved-missing" ? view.error : null;
  const speechError = speech.snapshot.failure === null ? null : speechFailureText(speech.snapshot.failure);
  const storageError = libraryError?.viewKey === viewKey ? libraryError.text : null;
  const SAVED_NOTE_ID = "reader-saved-note";

  return (
    <div className="reader-page">
      <a className="reader-skip-link" href={`#${MAIN_CONTENT_ID}`}>
        Skip to main content
      </a>
      {/* App bar: which app and document this is, the document actions and the status strip. */}
      <header className="reader-appbar">
        <div className="reader-appbar__inner">
          <div className="reader-appbar__row">
            <h1
              ref={heading}
              tabIndex={-1}
              className="reader-title"
              {...(titleBlockId === null
                ? {}
                : { id: blockElementId(titleBlockId), "data-block-id": titleBlockId, ...(position?.activeBlockId === titleBlockId ? { "aria-current": "true" as const } : {}) })}
            >
              {/* "Reader:" stays one inline run, so the accessible name is exactly "Reader: <title>". */}
              <span className="reader-title__app">
                <ReaderMark />
                <span>
                  Reader<span className="reader-title__colon">:</span>
                </span>
              </span>{" "}
              <span className="reader-title__doc">{title}</span>
            </h1>
            <div className="reader-actions">
              {doc !== null ? (
                <div className="reader-actions__save">
                  <button
                    type="button"
                    className={buttonClassName("secondary", { size: "sm" })}
                    aria-disabled={docSaved || saving ? "true" : undefined}
                    aria-describedby={docSaved ? SAVED_NOTE_ID : undefined}
                    onClick={() => void saveDocument()}
                  >
                    Save document
                  </button>
                  {docSaved ? (
                    <p id={SAVED_NOTE_ID} className="a11y-badge a11y-badge--success reader-actions__note">
                      <SavedIcon />
                      Saved in Reader.
                    </p>
                  ) : null}
                </div>
              ) : null}
              <ImportControl
                busy={importing}
                replaceTitle={pendingReplace?.savedTitle ?? null}
                onFile={(file) => void chooseImportFile(file)}
                onPaste={() => void pasteTranscript()}
                onReplace={() => {
                  if (pendingReplace !== null) void importBundle(pendingReplace.bundle);
                }}
                onCancel={cancelImport}
                triggerRef={importButton}
              />
              {view.kind === "library" ? (
                returnTo === null ? null : (
                  <button type="button" className={buttonClassName("quiet", { size: "sm" })} onClick={backToDocument}>
                    Back to: {returnTo.document.title}
                  </button>
                )
              ) : (
                <button type="button" className={buttonClassName("quiet", { size: "sm" })} onClick={showLibrary}>
                  Saved documents
                </button>
              )}
            </div>
          </div>
          <div className="reader-appbar__status">
            <StatusMessage>{status}</StatusMessage>
            {/* One alert region for view, speech, storage and preference failures, so each is announced once. */}
            <ErrorMessage message={[viewError, speechError, storageError, preferences.storageMessage].filter((text) => text !== null).join(" ") || null} />
          </div>
          <PreferencesPanel key={preferences.revision} state={preferences} />
        </div>
      </header>
      {/*
        Document layout, in DOM and visual order: resume point, Read aloud player, document, tools.
        On wide viewports the tools form a side column (style.css); nothing is positioned over the text.
      */}
      <div className={doc !== null && position !== null ? "reader-layout reader-layout--document" : "reader-layout"}>
        {doc !== null && position !== null ? (
          <>
            {resumeBlock === undefined ? null : <ResumePoint document={doc} block={resumeBlock} onContinue={continueFromResume} />}
            <SpeechControls
              speech={speech}
              position={position}
              preferences={preferences.preferences.speech}
              onChangePreferences={preferences.changeSpeech}
              announce={announce}
            >
              <BlockNavigation position={position} onStep={step} onUnavailable={announce} />
            </SpeechControls>
          </>
        ) : null}
        <main id={MAIN_CONTENT_ID} tabIndex={-1} className="reader-main">
          {view.kind === "placeholder" || view.kind === "saved-loading" ? (
            <div className="a11y-card reader-intro">
              <p>Reader shows the lesson you open here as a focused, adjustable reading view.</p>
            </div>
          ) : null}
          {view.kind === "choose" ? <ChoiceView choices={view.choices} onChoose={setChosen} /> : null}
          {view.kind === "library" ? (
            <LibraryView
              documents={libraryList.status === "ready" ? libraryList.documents : null}
              loading={libraryList.status === "loading"}
              onOpen={(documentId) => void openSaved(documentId)}
              onDelete={deleteSaved}
              onListEmptied={() => heading.current?.focus()}
            />
          ) : null}
          {view.kind === "document" ? (
            <ReadingSurface
              document={view.open.document}
              originLabel={originLabel(view.open)}
              activeBlockId={position?.activeBlockId ?? null}
              highlights={highlights}
            />
          ) : null}
        </main>
        {doc !== null && position !== null ? (
          <div className="reader-sidebar">
            <TableOfContents entries={tableOfContents} onNavigate={openHeading} />
            <DocumentSearch
              key={doc.id}
              document={doc}
              search={search}
              onSearch={(submitted) => {
                setSearch(submitted);
                announce(searchSummary(submitted));
              }}
              onOpenResult={openResult}
            />
            <BookmarksPanel
              key={`bookmarks:${doc.id}`}
              document={doc}
              saved={docSaved}
              position={position}
              bookmarks={bookmarks}
              onCreate={createBookmark}
              onOpen={openBookmark}
              onDelete={deleteBookmark}
              onUnavailable={announce}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function originLabel({ origin, sourceApp }: OpenDocument): string | undefined {
  switch (origin) {
    case "saved":
      return undefined;
    case "imported":
      return `Imported from ${APP_DISPLAY_NAMES[sourceApp ?? "captions"]}`;
    case "selection":
      return "Your selection";
    case "article":
      return "Whole article";
  }
}

function ChoiceView({ choices, onChoose }: { readonly choices: readonly DocumentChoice[]; readonly onChoose: (mode: ExtractionMode) => void }): ReactElement {
  return (
    <div className="a11y-card reader-intro">
      <p>You selected text on the page. Read only your selection, or the whole article?</p>
      <div className="a11y-toolbar reader-choices">
        {choices.map((choice) => (
          <button
            key={choice.mode}
            type="button"
            className={buttonClassName(choice.mode === "selection" ? "primary" : "secondary")}
            onClick={() => onChoose(choice.mode)}
          >
            {choice.mode === "selection" ? "Use selection" : "Use whole article"}
          </button>
        ))}
      </div>
    </div>
  );
}
