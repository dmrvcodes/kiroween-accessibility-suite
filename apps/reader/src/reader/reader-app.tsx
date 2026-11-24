import { Fragment, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import type { AccessibleDocument, DocumentBlock } from "@accessibility/core";
import { ErrorMessage, StatusMessage } from "@accessibility/ui";
import type { ExtractionMode } from "../extraction/contract";
import type { DocumentChoice } from "../protocol/runtime-messages";
import { extractionFailureText, openFailureText, type ReaderPageState } from "./open-request";

/** Title when no document is open (loading, opened directly or a failed handshake). */
export const PLACEHOLDER_DOCUMENT_TITLE = "No document yet";
export const CHOICE_TITLE = "Choose what to read";
export const EXTRACTION_FAILED_TITLE = "Could not open the page";

export function pageTitle(documentTitle: string): string {
  return `${documentTitle} – Reader`;
}

export interface ReaderAppProps {
  readonly state: ReaderPageState;
}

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

export function ReaderApp({ state }: ReaderAppProps): ReactElement {
  const heading = useRef<HTMLHeadingElement>(null);
  const [chosen, setChosen] = useState<ExtractionMode | null>(null);
  const view = toView(state, chosen);
  const title = viewTitle(view);
  const viewKey = view.kind === "document" ? `document:${view.choice.document.id}` : view.kind;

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
    <main className="reader">
      <h1 ref={heading} tabIndex={-1}>
        Reader: {title}
      </h1>
      <StatusMessage>{status}</StatusMessage>
      <ErrorMessage message={error} />
      {view.kind === "placeholder" ? (
        <p>Reader shows the lesson you open here as a focused, adjustable reading view.</p>
      ) : null}
      {view.kind === "choose" ? <ChoiceView choices={view.choices} onChoose={setChosen} /> : null}
      {view.kind === "document" ? <PlainDocument document={view.choice.document} /> : null}
    </main>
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

/**
 * Minimal plain-text rendering (the full reading surface is Task 4). Block text is rendered as
 * React text, never as HTML. Document headings are shifted one level below the page's `h1`.
 */
function PlainDocument({ document: doc }: { readonly document: AccessibleDocument }): ReactElement {
  const groups: DocumentBlock[][] = [];
  for (const block of doc.blocks) {
    const last = groups.at(-1);
    if (block.kind === "list-item" && last?.[0]?.kind === "list-item") last.push(block);
    else groups.push([block]);
  }
  return (
    <article className="reader-document" aria-label={doc.title}>
      {groups.map((group) => {
        const first = group[0];
        if (first === undefined) return null;
        if (first.kind === "list-item") {
          return (
            <ul key={first.id}>
              {group.map((block) => (
                <li key={block.id} data-block-id={block.id}>
                  {block.text}
                  <BlockLinks block={block} />
                </li>
              ))}
            </ul>
          );
        }
        return <Fragment key={first.id}>{renderBlock(first)}</Fragment>;
      })}
    </article>
  );
}

function renderBlock(block: DocumentBlock): ReactNode {
  switch (block.kind) {
    case "heading": {
      const level = Math.min((block.level ?? 1) + 1, 6);
      const Tag = `h${level}` as "h2" | "h3" | "h4" | "h5" | "h6";
      return (
        <>
          <Tag data-block-id={block.id}>{block.text}</Tag>
          <BlockLinks block={block} />
        </>
      );
    }
    case "quote":
      return (
        <blockquote data-block-id={block.id}>
          <p>{block.text}</p>
          <BlockLinks block={block} />
        </blockquote>
      );
    default:
      return (
        <>
          <p data-block-id={block.id}>{block.text}</p>
          <BlockLinks block={block} />
        </>
      );
  }
}

/** Source links of a block. `href` is an http(s) URL validated by the core document schema. */
function BlockLinks({ block }: { readonly block: DocumentBlock }): ReactElement | null {
  if (block.links === undefined || block.links.length === 0) return null;
  return (
    <p className="reader-links">
      Links:{" "}
      {block.links.map((link, index) => (
        <Fragment key={`${index}:${link.href}`}>
          {index > 0 ? ", " : null}
          <a href={link.href} target="_blank" rel="noopener noreferrer">
            {link.text}
            <span className="visually-hidden"> (source link, opens in a new tab)</span>
          </a>
        </Fragment>
      ))}
    </p>
  );
}
