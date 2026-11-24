// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { AccessibleDocument } from "@accessibility/core";
import axe from "axe-core";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { ReaderApp as ReaderAppWithStore, type ReaderAppProps } from "../src/reader/reader-app";
import type { ReaderPageState } from "../src/reader/open-request";
import { resetReaderStorage, testLibrary, testPreferenceStore } from "./support/preference-store";

afterEach(async () => {
  cleanup();
  await resetReaderStorage();
});

// These tests cover views; preferences are covered in reading-surface.test.tsx.
function ReaderApp({ state }: Pick<ReaderAppProps, "state">) {
  const [store] = useState(testPreferenceStore);
  const [library] = useState(() => testLibrary());
  return <ReaderAppWithStore state={state} preferenceStore={store} library={library} />;
}

async function expectNoAxeViolations(): Promise<void> {
  const results = await axe.run(document.documentElement, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] },
    // jsdom computes no layout or colours; token contrast is checked in @accessibility/ui.
    rules: { "color-contrast": { enabled: false } },
  });
  expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
}

const SOURCE = { sourceUrl: "https://lesson.example/article", sourceType: "web-page" } as const;

function makeDocument(id: string, title: string, blocks: AccessibleDocument["blocks"]): AccessibleDocument {
  return { schemaVersion: 1, id, title, createdAt: "2026-11-24T08:00:00.000Z", updatedAt: "2026-11-24T08:00:00.000Z", blocks };
}

const ARTICLE = makeDocument("article", "How Live Captions Work", [
  { id: "article:1", kind: "heading", level: 1, text: "How Live Captions Work", source: SOURCE },
  { id: "article:2", kind: "paragraph", text: "Live captions turn speech into text.", source: SOURCE },
  { id: "article:3", kind: "heading", level: 2, text: "From sound to text", source: SOURCE },
  { id: "article:4", kind: "list-item", text: "Capture audio.", source: SOURCE },
  { id: "article:5", kind: "list-item", text: "Stream frames.", source: SOURCE },
  { id: "article:6", kind: "quote", text: "<b>Marked</b> captions are trusted.", source: SOURCE },
  {
    id: "article:7",
    kind: "paragraph",
    text: "Read the WCAG 2.2 specification.",
    links: [{ text: "WCAG 2.2 specification", href: "https://www.w3.org/TR/WCAG22/" }],
    source: SOURCE,
  },
]);
const SELECTION = makeDocument("selection", "Selection from How Live Captions Work", [
  { id: "selection:1", kind: "list-item", text: "Capture audio.", source: SOURCE },
]);

function opened(content: Extract<ReaderPageState, { status: "opened" }>["content"]): ReaderPageState {
  return { status: "opened", sourceTabId: 42, content };
}

const STATES: readonly [ReaderPageState, string][] = [
  [{ status: "loading" }, "Opening Reader…"],
  [{ status: "direct" }, "Reader was opened directly. Use the Reader toolbar button on a lesson page to start."],
  [opened({ status: "ready", choices: [{ mode: "article", document: ARTICLE }] }), "Opened a document from the page's article with 7 blocks."],
  [opened({ status: "ready", choices: [{ mode: "selection", document: SELECTION }] }), "Opened a document from your selection with 1 block."],
];

describe("ReaderApp", () => {
  it("identifies Reader and an extracted document, focuses the heading and renders blocks as text", async () => {
    document.documentElement.lang = "en";
    render(<ReaderApp state={opened({ status: "ready", choices: [{ mode: "article", document: ARTICLE }] })} />);
    expect(document.title).toBe("How Live Captions Work – Reader");
    expect(screen.getAllByRole("main")).toHaveLength(1);
    const heading = screen.getByRole("heading", { level: 1, name: "Reader: How Live Captions Work" });
    expect(document.activeElement).toBe(heading);
    // The title heading block is the page h1 and is not repeated; the level-2 heading stays h2.
    expect(heading.id).toBe("block-article_3a_1");
    expect(screen.queryByRole("heading", { level: 2, name: "How Live Captions Work" })).toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: "From sound to text" })).toBeTruthy();
    expect(within(screen.getByRole("main")).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["Capture audio.", "Stream frames."]);
    // Block text is never parsed as HTML.
    expect(document.querySelector("blockquote")?.textContent).toBe("<b>Marked</b> captions are trusted.");
    expect(document.querySelector("blockquote b")).toBeNull();
    // jsdom's name computation drops the space before the hidden span; browsers keep it.
    const link = screen.getByRole("link", { name: /^WCAG 2\.2 specification ?\(source link, opens in a new tab\)$/ });
    expect(link.getAttribute("href")).toBe("https://www.w3.org/TR/WCAG22/");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.getByRole("alert").textContent).toBe("");
    await expectNoAxeViolations();
  });

  it("offers the selection or the whole article and opens the chosen one", async () => {
    document.documentElement.lang = "en";
    render(
      <ReaderApp
        state={opened({ status: "ready", choices: [{ mode: "selection", document: SELECTION }, { mode: "article", document: ARTICLE }] })}
      />,
    );
    expect(document.title).toBe("Choose what to read – Reader");
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Reader: Choose what to read" }));
    expect(screen.getByRole("status").textContent).toBe("Reader found your selection and the page's article.");
    await expectNoAxeViolations();
    fireEvent.click(screen.getByRole("button", { name: "Use selection" }));
    expect(document.title).toBe("Selection from How Live Captions Work – Reader");
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Reader: Selection from How Live Captions Work" }));
    expect(screen.getByRole("status").textContent).toBe("Opened a document from your selection with 1 block.");
    expect(screen.queryByRole("button", { name: "Use whole article" })).toBeNull();
  });

  it.each(STATES)("announces %j politely", (state, text) => {
    render(<ReaderApp state={state} />);
    const status = screen.getByRole("status");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.textContent).toBe(text);
  });

  it("shows a typed handshake failure in the alert region with guidance", async () => {
    document.documentElement.lang = "en";
    render(<ReaderApp state={{ status: "failed", failure: "unknown_request" }} />);
    expect(document.title).toBe("No document yet – Reader");
    expect(screen.getByRole("alert").textContent).toMatch(/no longer available.*Reader toolbar button again\./);
    expect(screen.getByRole("status").textContent).toBe("");
    await expectNoAxeViolations();
  });

  it("shows an extraction failure as a recoverable error without a document", async () => {
    document.documentElement.lang = "en";
    render(<ReaderApp state={opened({ status: "failed", error: "no_readable_content" })} />);
    expect(document.title).toBe("Could not open the page – Reader");
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Reader: Could not open the page" }));
    expect(screen.getByRole("alert").textContent).toMatch(/no readable text.*Select the text/);
    expect(document.querySelector("article")).toBeNull();
    await expectNoAxeViolations();
  });
});
