import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import type { AccessibleDocument, BlockSearchHit, SearchRange } from "@accessibility/core";
import { ErrorMessage, StatusMessage } from "@accessibility/ui";
import type { ExtractionMode } from "../extraction/contract";
import type { DocumentChoice } from "../protocol/runtime-messages";
import { blockElementId, revealBlock } from "./block-dom";
import { BlockNavigation } from "./block-navigation";
import { DocumentSearch, searchSummary, type SubmittedSearch } from "./document-search";
import { extractionFailureText, openFailureText, type ReaderPageState } from "./open-request";
import { PreferencesPanel } from "./preferences-panel";
import type { SpeechSynthesisPort } from "../speech/speech-port";
import { SpeechControls, speechFailureText } from "./speech-controls";
import { useSpeech } from "./use-speech";
import type { ReaderPreferenceStore } from "./reader-preferences";
import { activeBlockIndex, createReadingPosition, moveToBlock, stepPosition, type ReadingPosition, type StepDirection } from "./reading-position";
import { documentOutline, ReadingSurface } from "./reading-surface";
import { buildTableOfContents, TableOfContents, type TableOfContentsEntry } from "./table-of-contents";
import { useReaderPreferences } from "./use-reader-preferences";

/** Title when no document is open (loading, opened directly or a failed handshake). */
export const PLACEHOLDER_DOCUMENT_TITLE = "No document yet";
export const CHOICE_TITLE = "Choose what to read";
export const EXTRACTION_FAILED_TITLE = "Could not open the page";

export function pageTitle(documentTitle: string): string {
  return `${documentTitle} – Reader`;
}

export interface ReaderAppProps {
  readonly state: ReaderPageState;
  readonly preferenceStore: ReaderPreferenceStore;
  /** Browser speech engine; `null` or omitted when speech synthesis is unavailable. */
  readonly speechPort?: SpeechSynthesisPort | null;
}

export const MAIN_CONTENT_ID = "reader-main";

type View =
  | { readonly kind: "placeholder"; readonly status: string; readonly error: string | null }
  | { readonly kind: "extraction-failed"; readonly error: string }
  | { readonly kind: "choose"; readonly choices: readonly DocumentChoice[] }
  | { readonly kind: "document"; readonly choice: DocumentChoice };

function placeholderStatus(state: ReaderPageState): string {
  switch (state.status) {
    case "loading":
      return "Opening Reader…";
    case "direct":
      return "Reader was opened directly. Use the Reader toolbar button on a lesson page to start.";
    case "opened":
    case "failed":
      return "";
  }
}

function toView(state: ReaderPageState, chosen: ExtractionMode | null): View {
  if (state.status === "failed") return { kind: "placeholder", status: "", error: openFailureText(state.failure) };
  if (state.status !== "opened") return { kind: "placeholder", status: placeholderStatus(state), error: null };
  const { content } = state;
  if (content.status === "failed") return { kind: "extraction-failed", error: extractionFailureText(content.error) };
  const picked = content.choices.find((choice) => choice.mode === chosen);
  if (picked !== undefined) return { kind: "document", choice: picked };
  const [only] = content.choices;
  if (content.choices.length === 1 && only !== undefined) return { kind: "document", choice: only };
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
      return view.choice.document.title;
  }
}

function documentStatus(choice: DocumentChoice): string {
  const count = choice.document.blocks.length;
  const source = choice.mode === "selection" ? "your selection" : "the page's article";
  return `Opened a document from ${source} with ${count} ${count === 1 ? "block" : "blocks"}.`;
}
const ANNOUNCED_TEXT_LENGTH = 80;
/** Short block context for announcements: the start of the block text. */
function blockSummary(document: AccessibleDocument, blockId: string): string {
  const text = document.blocks.find((block) => block.id === blockId)?.text.trim() ?? "";
  return text.length > ANNOUNCED_TEXT_LENGTH ? `${text.slice(0, ANNOUNCED_TEXT_LENGTH).trimEnd()}…` : text;
}

export function ReaderApp({ state, preferenceStore, speechPort = null }: ReaderAppProps): ReactElement {
  const heading = useRef<HTMLHeadingElement>(null);
  const [chosen, setChosen] = useState<ExtractionMode | null>(null);
  const preferences = useReaderPreferences(preferenceStore);
  const view = toView(state, chosen);
  const title = viewTitle(view);
  const viewKey = view.kind === "document" ? `document:${view.choice.document.id}` : view.kind;
  // The document's own title heading block (if any) is the page h1, so it keeps its block ID.
  const titleBlockId = view.kind === "document" ? documentOutline(view.choice.document).titleBlockId : null;
  const doc = view.kind === "document" ? view.choice.document : null;
  // Navigation state belongs to one document; a different document starts fresh.
  const [storedPosition, setPosition] = useState<ReadingPosition | null>(null);
  const position = doc === null ? null : storedPosition?.documentId === doc.id ? storedPosition : createReadingPosition(doc);
  const [storedSearch, setSearch] = useState<SubmittedSearch | null>(null);
  const search = doc !== null && storedSearch?.result.documentId === doc.id ? storedSearch : null;
  const [announcement, setAnnouncement] = useState<{ readonly viewKey: string; readonly text: string } | null>(null);
  const announce = (text: string): void => setAnnouncement({ viewKey, text });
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

  useEffect(() => {
    document.title = pageTitle(title);
  }, [title]);

  // Opening a view places focus on its heading (accessibility steering).
  useEffect(() => {
    heading.current?.focus();
  }, [viewKey]);

  const baseStatus = view.kind === "placeholder" ? view.status : view.kind === "document" ? documentStatus(view.choice) : view.kind === "choose" ? "Reader found your selection and the page's article." : "";
  const status = announcement?.viewKey === viewKey ? announcement.text : baseStatus;
  const viewError = view.kind === "placeholder" ? view.error : view.kind === "extraction-failed" ? view.error : null;
  const speechError = speech.snapshot.failure === null ? null : speechFailureText(speech.snapshot.failure);

  return (
    <div className="reader-page">
      <a className="reader-skip-link" href={`#${MAIN_CONTENT_ID}`}>
        Skip to main content
      </a>
      <header className="reader-header reader-column">
        <h1
          ref={heading}
          tabIndex={-1}
          {...(titleBlockId === null
            ? {}
            : { id: blockElementId(titleBlockId), "data-block-id": titleBlockId, ...(position?.activeBlockId === titleBlockId ? { "aria-current": "true" as const } : {}) })}
        >
          Reader: {title}
        </h1>
        <StatusMessage>{status}</StatusMessage>
        {/* One alert region for view, speech and preference-storage failures, so each is announced once. */}
        <ErrorMessage message={[viewError, speechError, preferences.storageMessage].filter((text) => text !== null).join(" ") || null} />
        <PreferencesPanel key={preferences.revision} state={preferences} />
      </header>
      {doc !== null && position !== null ? (
        <div className="reader-tools reader-column">
          <SpeechControls
            speech={speech}
            position={position}
            preferences={preferences.preferences.speech}
            onChangePreferences={preferences.changeSpeech}
            announce={announce}
          />
          <BlockNavigation position={position} onStep={step} onUnavailable={announce} />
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
          <TableOfContents entries={tableOfContents} onNavigate={openHeading} />
        </div>
      ) : null}
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="reader-main reader-column">
        {view.kind === "placeholder" ? <p>Reader shows the lesson you open here as a focused, adjustable reading view.</p> : null}
        {view.kind === "choose" ? <ChoiceView choices={view.choices} onChoose={setChosen} /> : null}
        {view.kind === "document" ? (
          <ReadingSurface
            document={view.choice.document}
            originLabel={view.choice.mode === "selection" ? "Your selection" : "Whole article"}
            activeBlockId={position?.activeBlockId ?? null}
            highlights={highlights}
          />
        ) : null}
      </main>
    </div>
  );
}

function ChoiceView({ choices, onChoose }: { readonly choices: readonly DocumentChoice[]; readonly onChoose: (mode: ExtractionMode) => void }): ReactElement {
  return (
    <>
      <p>You selected text on the page. Read only your selection, or the whole article?</p>
      <div className="reader-choices">
        {choices.map((choice) => (
          <button key={choice.mode} type="button" onClick={() => onChoose(choice.mode)}>
            {choice.mode === "selection" ? "Use selection" : "Use whole article"}
          </button>
        ))}
      </div>
    </>
  );
}
