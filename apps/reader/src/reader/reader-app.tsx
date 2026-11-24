import { useEffect, useRef, type ReactElement } from "react";
import { ErrorMessage, StatusMessage } from "@accessibility/ui";
import { openFailureText, type ReaderPageState } from "./open-request";

/** No document can be opened yet (extraction is Task 3); the title names the placeholder. */
export const PLACEHOLDER_DOCUMENT_TITLE = "No document yet";

export function pageTitle(documentTitle: string): string {
  return `${documentTitle} – Reader`;
}

export interface ReaderAppProps {
  readonly state: ReaderPageState;
}

function statusText(state: ReaderPageState): string {
  switch (state.status) {
    case "loading":
      return "Opening Reader…";
    case "direct":
      return "Reader was opened directly. Use the Reader toolbar button on a lesson page to start.";
    case "opened":
      return state.sourceTabId === null ? "Opened from the toolbar button." : `Opened from tab ${state.sourceTabId}.`;
    case "failed":
      return "";
  }
}

export function ReaderApp({ state }: ReaderAppProps): ReactElement {
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    document.title = pageTitle(PLACEHOLDER_DOCUMENT_TITLE);
  }, []);

  // Opening the view places focus on its heading (accessibility steering).
  useEffect(() => {
    heading.current?.focus();
  }, []);

  return (
    <main className="reader">
      <h1 ref={heading} tabIndex={-1}>
        Reader: {PLACEHOLDER_DOCUMENT_TITLE}
      </h1>
      <StatusMessage>{statusText(state)}</StatusMessage>
      <ErrorMessage message={state.status === "failed" ? openFailureText(state.failure) : null} />
      <p>
        Reader will show the lesson you open here as a focused, adjustable reading view. Opening a page&apos;s content
        is not available yet.
      </p>
    </main>
  );
}
