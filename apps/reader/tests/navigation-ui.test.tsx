// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { AccessibleDocument } from "@accessibility/core";
import axe from "axe-core";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { blockElementId } from "../src/reader/block-dom";
import type { ReaderPageState } from "../src/reader/open-request";
import { ReaderApp as ReaderAppWithStore } from "../src/reader/reader-app";
import { resetReaderStorage, testLibrary, testPreferenceStore } from "./support/preference-store";

beforeEach(() => {
  document.documentElement.lang = "en";
});
afterEach(async () => {
  cleanup();
  await resetReaderStorage();
});

async function expectNoAxeViolations(): Promise<void> {
  const results = await axe.run(document.documentElement, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] },
    // jsdom computes no layout or colours; token contrast is checked in @accessibility/ui.
    rules: { "color-contrast": { enabled: false } },
  });
  expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
}

const WEB = { sourceUrl: "https://lesson.example/article", sourceType: "web-page" } as const;
const MEDIA = { sourceUrl: "https://lesson.example/video", sourceType: "media" } as const;

function makeDocument(id: string, title: string, blocks: AccessibleDocument["blocks"]): AccessibleDocument {
  return { schemaVersion: 1, id, title, createdAt: "2026-11-24T08:00:00.000Z", updatedAt: "2026-11-24T08:00:00.000Z", blocks };
}

const ARTICLE = makeDocument("article", "How Live Captions Work", [
  { id: "article:1", kind: "heading", level: 1, text: "How Live Captions Work", source: WEB },
  { id: "article:2", kind: "paragraph", text: "Live captions turn speech into text.", source: WEB },
  { id: "article:3", kind: "heading", level: 2, text: "From sound to text", source: WEB },
  { id: "article:4", kind: "paragraph", text: "Audio is captured, then captions appear. Captions can be corrected.", source: WEB },
  { id: "article:5", kind: "heading", level: 3, text: "Corrections", source: WEB },
  { id: "article:6", kind: "list-item", text: "Final captions replace interim text.", source: WEB },
]);

const TRANSCRIPT = makeDocument("transcript", "Lecture transcript", [
  { id: "t:1", kind: "caption", text: "Welcome to the lecture.", source: { ...MEDIA, startSeconds: 0, endSeconds: 4 } },
  { id: "t:2", kind: "caption", text: "Today we study captions.", source: { ...MEDIA, startSeconds: 62, endSeconds: 66 } },
]);

function ReaderApp({ document: doc }: { readonly document: AccessibleDocument }) {
  const [store] = useState(testPreferenceStore);
  const [library] = useState(() => testLibrary());
  const state: ReaderPageState = { status: "opened", sourceTabId: 1, content: { status: "ready", choices: [{ mode: "article", document: doc }] } };
  return <ReaderAppWithStore state={state} preferenceStore={store} library={library} />;
}

const status = (): HTMLElement => screen.getByRole("status");
const block = (id: string): HTMLElement | null => document.getElementById(blockElementId(id));
const current = (): string[] => Array.from(document.querySelectorAll('[aria-current="true"]'), (element) => element.getAttribute("data-block-id") ?? "");

describe("table of contents navigation (R-4, R-9)", () => {
  it("lists headings as nested links and moves position and focus to a heading with a polite announcement", async () => {
    render(<ReaderApp document={ARTICLE} />);
    const nav = screen.getByRole("navigation", { name: "Table of contents" });
    const top = nav.querySelector("ol") as HTMLElement;
    expect(within(top).getAllByRole("link").map((link) => link.textContent)).toEqual(["From sound to text", "Corrections"]);
    const link = within(nav).getByRole("link", { name: "Corrections" });
    expect(link.closest("ol")).not.toBe(top);
    expect(link.getAttribute("href")).toBe(`#${blockElementId("article:5")}`);
    link.focus();
    fireEvent.click(link);
    const heading = screen.getByRole("heading", { level: 3, name: "Corrections" });
    expect(document.activeElement).toBe(heading);
    expect(heading.getAttribute("tabindex")).toBe("-1");
    expect(current()).toEqual(["article:5"]);
    expect(status().getAttribute("aria-live")).toBe("polite");
    expect(status().textContent).toBe("Moved to: Corrections");
    // No trap: Tab order is unchanged, the heading is not a tab stop.
    expect(document.querySelectorAll('[data-block-id][tabindex="0"]')).toHaveLength(0);
    await expectNoAxeViolations();
  });

  it("renders no table of contents without headings", () => {
    render(<ReaderApp document={TRANSCRIPT} />);
    expect(screen.queryByRole("navigation", { name: "Table of contents" })).toBeNull();
  });
});

describe("previous/next block navigation (R-4)", () => {
  it("updates the active block, keeps focus on the button and explains unavailable directions", async () => {
    render(<ReaderApp document={ARTICLE} />);
    const previous = screen.getByRole("button", { name: "Previous block" });
    const next = screen.getByRole("button", { name: "Next block" });
    expect(previous.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(previous.getAttribute("aria-describedby") ?? "")?.textContent).toBe("No current block yet. Next block starts at the beginning.");
    next.focus();
    fireEvent.click(next);
    // The first block is the title heading shown as the page h1.
    expect(current()).toEqual(["article:1"]);
    expect(screen.getByRole("heading", { level: 1 }).getAttribute("aria-current")).toBe("true");
    fireEvent.click(next);
    expect(current()).toEqual(["article:2"]);
    expect(document.activeElement).toBe(next);
    expect(status().textContent).toBe("Block 2 of 6: Live captions turn speech into text.");
    for (let step = 0; step < 10; step += 1) fireEvent.click(next);
    expect(current()).toEqual(["article:6"]);
    expect(next.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(next.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Block 6 of 6. This is the last block.");
    expect(status().textContent).toBe("This is the last block.");
    expect(document.activeElement).toBe(next);
    fireEvent.click(previous);
    expect(current()).toEqual(["article:5"]);
    expect(previous.hasAttribute("aria-disabled")).toBe(false);
    await expectNoAxeViolations();
  });

  it("keeps presentation preferences while moving", () => {
    render(<ReaderApp document={ARTICLE} />);
    fireEvent.click(screen.getByText("Reading preferences"));
    fireEvent.change(screen.getByRole("combobox", { name: "Theme" }), { target: { value: "high-contrast" } });
    fireEvent.click(screen.getByRole("button", { name: "Next block" }));
    fireEvent.click(screen.getByRole("button", { name: "Next block" }));
    expect(document.documentElement.getAttribute("data-theme")).toBe("high-contrast");
    expect(current()).toEqual(["article:2"]);
  });
});

describe("document search (R-4, R-9)", () => {
  it("announces the count, lists highlighted results in document order and opens a result", async () => {
    render(<ReaderApp document={ARTICLE} />);
    const search = screen.getByRole("search", { name: "Search this document" });
    const input = within(search).getByRole("searchbox", { name: "Search text" });
    fireEvent.change(input, { target: { value: "  Captions " } });
    fireEvent.submit(input);
    expect(status().textContent).toBe("4 results for “Captions”.");
    expect(document.activeElement).not.toBe(block("article:4"));
    const results = within(search).getAllByRole("link");
    expect(results.map((link) => link.textContent)).toEqual([
      "How Live Captions Work",
      "Live captions turn speech into text.",
      "Audio is captured, then captions appear. Captions can be corrected.",
      "Final captions replace interim text.",
    ]);
    expect(Array.from(results[2]?.querySelectorAll("mark") ?? [], (mark) => mark.textContent)).toEqual(["captions", "Captions"]);
    fireEvent.click(results[2] as HTMLElement);
    const target = block("article:4");
    expect(document.activeElement).toBe(target);
    expect(current()).toEqual(["article:4"]);
    expect(Array.from(target?.querySelectorAll("mark") ?? [], (mark) => mark.textContent)).toEqual(["captions", "Captions"]);
    expect(target?.textContent).toBe("Audio is captured, then captions appear. Captions can be corrected.");
    expect(status().textContent).toBe("Moved to result 3 of 4.");
    await expectNoAxeViolations();
  });

  it("does not search an empty query and reports no results", () => {
    render(<ReaderApp document={ARTICLE} />);
    const input = screen.getByRole("searchbox", { name: "Search text" });
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(status().textContent).toBe("Enter text to search for.");
    expect(within(screen.getByRole("search")).queryAllByRole("link")).toHaveLength(0);
    fireEvent.change(input, { target: { value: "zebra" } });
    fireEvent.submit(input);
    expect(status().textContent).toBe("No results for “zebra”.");
    expect(document.querySelectorAll("mark")).toHaveLength(0);
  });

  it("shows source time ranges for caption results", async () => {
    render(<ReaderApp document={TRANSCRIPT} />);
    const input = screen.getByRole("searchbox", { name: "Search text" });
    fireEvent.change(input, { target: { value: "captions" } });
    fireEvent.submit(input);
    const [result] = within(screen.getByRole("search")).getAllByRole("link");
    expect(result?.textContent).toBe("Source time 1:02 to 1:06Today we study captions.");
    fireEvent.click(result as HTMLElement);
    expect(document.activeElement).toBe(block("t:2"));
    await expectNoAxeViolations();
  });
});
