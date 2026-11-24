import { useEffect, useRef, useState, type ReactElement } from "react";
import { ErrorMessage, StatusMessage } from "@accessibility/ui";
import type { ExtractionMode } from "../extraction/contract";
import type { DocumentChoice } from "../protocol/runtime-messages";
import { blockElementId } from "./block-dom";
import { extractionFailureText, openFailureText, type ReaderPageState } from "./open-request";
import { PreferencesPanel } from "./preferences-panel";
import type { ReaderPreferenceStore } from "./reader-preferences";
import { documentOutline, ReadingSurface } from "./reading-surface";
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

export function ReaderApp({ state, preferenceStore }: ReaderAppProps): ReactElement {
  const heading = useRef<HTMLHeadingElement>(null);
  const [chosen, setChosen] = useState<ExtractionMode | null>(null);
  const preferences = useReaderPreferences(preferenceStore);
  const view = toView(state, chosen);
  const title = viewTitle(view);
  const viewKey = view.kind === "document" ? `document:${view.choice.document.id}` : view.kind;
  // The document's own title heading block (if any) is the page h1, so it keeps its block ID.
  const titleBlockId = view.kind === "document" ? documentOutline(view.choice.document).titleBlockId : null;

  useEffect(() => {
    document.title = pageTitle(title);
  }, [title]);

  // Opening a view places focus on its heading (accessibility steering).
  useEffect(() => {
    heading.current?.focus();
  }, [viewKey]);

  const status = view.kind === "placeholder" ? view.status : view.kind === "document" ? documentStatus(view.choice) : view.kind === "choose" ? "Reader found your selection and the page's article." : "";
  const error = view.kind === "placeholder" ? view.error : view.kind === "extraction-failed" ? view.error : null;

  return (
    <div className="reader-page">
      <a className="reader-skip-link" href={`#${MAIN_CONTENT_ID}`}>
        Skip to main content
      </a>
      <header className="reader-header reader-column">
        <h1
          ref={heading}
          tabIndex={-1}
          {...(titleBlockId === null ? {} : { id: blockElementId(titleBlockId), "data-block-id": titleBlockId })}
        >
          Reader: {title}
        </h1>
        <StatusMessage>{status}</StatusMessage>
        {/* One alert region for view and preference-storage failures, so each is announced once. */}
        <ErrorMessage message={[error, preferences.storageMessage].filter((text) => text !== null).join(" ") || null} />
        <PreferencesPanel key={preferences.revision} state={preferences} />
      </header>
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="reader-main reader-column">
        {view.kind === "placeholder" ? <p>Reader shows the lesson you open here as a focused, adjustable reading view.</p> : null}
        {view.kind === "choose" ? <ChoiceView choices={view.choices} onChoose={setChosen} /> : null}
        {view.kind === "document" ? (
          <ReadingSurface document={view.choice.document} originLabel={view.choice.mode === "selection" ? "Your selection" : "Whole article"} />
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
