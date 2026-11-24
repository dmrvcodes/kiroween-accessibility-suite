// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { themes, type AccessibleDocument, type Theme } from "@accessibility/core";
import axe from "axe-core";
import fc from "fast-check";
import { JSDOM } from "jsdom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { extractTab } from "../src/background/extract-tab";
import { extractFromWindow } from "../src/extraction/extract-page";
import type { DomWindow } from "../src/extraction/sanitize-content";
import { blockElementId, formatMediaTime } from "../src/reader/block-dom";
import type { ReaderPageState } from "../src/reader/open-request";
import { MAIN_CONTENT_ID, ReaderApp } from "../src/reader/reader-app";
import { contentWidthRange, LAYOUT_STORAGE_KEY, validateContentWidth, type ReaderPreferenceStore } from "../src/reader/reader-preferences";
import { LOAD_FAILED_MESSAGE } from "../src/reader/use-reader-preferences";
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
    // jsdom computes no layout or colours; theme contrast is checked in @accessibility/ui contrast tests.
    rules: { "color-contrast": { enabled: false } },
  });
  expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
}

const WEB = { sourceUrl: "https://lesson.example/article", sourceType: "web-page" } as const;
const MEDIA = { sourceUrl: "https://lesson.example/video", sourceType: "media" } as const;

function makeDocument(title: string, blocks: AccessibleDocument["blocks"]): AccessibleDocument {
  return { schemaVersion: 1, id: "doc", title, createdAt: "2026-11-24T08:00:00.000Z", updatedAt: "2026-11-24T08:00:00.000Z", blocks };
}

const LESSON = makeDocument("Captions lesson", [
  { id: "doc:1", kind: "heading", level: 1, text: "Captions lesson", source: WEB },
  { id: "doc:2", kind: "paragraph", text: "Intro paragraph.", source: WEB },
  { id: "doc:3", kind: "heading", level: 2, text: "Steps", source: WEB },
  { id: "doc:4", kind: "list-item", text: "Capture.", source: WEB },
  { id: "doc:5", kind: "list-item", text: "Stream.", source: WEB },
  { id: "doc:6", kind: "heading", level: 3, text: "Detail", source: WEB },
  { id: "doc:7", kind: "list-item", text: "Separate list.", source: WEB },
  { id: "doc:8", kind: "quote", text: "<img src=x onerror=alert(1)> quoted", source: WEB },
  { id: "doc:9", kind: "paragraph", text: "See the spec.", links: [{ text: "spec", href: "https://www.w3.org/TR/WCAG22/" }], source: WEB },
  { id: "doc:10", kind: "caption", text: "Spoken words.", source: { ...MEDIA, startSeconds: 3.4, endSeconds: 65 } },
  { id: "doc:11", kind: "gap", text: "Connection lost", source: { ...MEDIA, startSeconds: 65, endSeconds: 70 } },
]);

function openedWith(document: AccessibleDocument): ReaderPageState {
  return { status: "opened", sourceTabId: 1, content: { status: "ready", choices: [{ mode: "article", document }] } };
}

function renderReader(state: ReaderPageState, store: ReaderPreferenceStore = testPreferenceStore()) {
  return render(<ReaderApp state={state} preferenceStore={store} library={testLibrary()} />);
}

// jsdom replaces the global URL class, which node:fs rejects, so pass a path string.
function readRepoFile(relative: string): string {
  return readFileSync(fileURLToPath(new URL(relative, import.meta.url).href), "utf8");
}

const root = (): HTMLElement => document.documentElement;

describe("reading surface (R-3, R-9)", () => {
  it("renders a semantic document with one main landmark, stable block IDs and safe links", async () => {
    renderReader(openedWith(LESSON));
    expect(document.title).toBe("Captions lesson – Reader");
    const main = screen.getByRole("main");
    expect(main.id).toBe(MAIN_CONTENT_ID);
    expect(screen.getByRole("link", { name: "Skip to main content" }).getAttribute("href")).toBe(`#${MAIN_CONTENT_ID}`);

    // The title heading block is the page h1; other headings keep their hierarchy.
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.textContent).toBe("Reader: Captions lesson");
    expect(h1.getAttribute("data-block-id")).toBe("doc:1");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 2, name: "Steps" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 3, name: "Detail" })).toBeTruthy();

    // Consecutive list items form one list; a heading in between starts a new list.
    const lists = within(main).getAllByRole("list").filter((list) => list.closest("article") !== null);
    expect(lists.map((list) => within(list).getAllByRole("listitem").map((item) => item.textContent))).toEqual([["Capture.", "Stream."], ["Separate list."]]);

    // Every block has exactly one element with its stable ID.
    for (const block of LESSON.blocks) {
      const elements = document.querySelectorAll(`#${blockElementId(block.id)}`);
      expect(elements).toHaveLength(1);
      expect(elements[0]?.getAttribute("data-block-id")).toBe(block.id);
    }

    // Text is never parsed as HTML.
    const quote = document.getElementById(blockElementId("doc:8"));
    expect(quote?.tagName).toBe("BLOCKQUOTE");
    expect(quote?.textContent).toBe("<img src=x onerror=alert(1)> quoted");
    expect(document.querySelector("img")).toBeNull();

    for (const link of document.querySelectorAll("a[target]")) {
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
      expect(link.getAttribute("href")).toMatch(/^https:\/\//);
    }

    // Caption and gap blocks expose their source time as text; gaps stay visible.
    expect(document.getElementById(blockElementId("doc:10"))?.textContent).toBe("Source time 0:03 to 1:05Spoken words.");
    expect(document.getElementById(blockElementId("doc:11"))?.textContent).toBe("Missing contentSource time 1:05 to 1:10Connection lost");

    // Source information.
    const source = screen.getByRole("region", { name: "Source information" });
    expect(within(source).getByRole("link", { name: /^https:\/\/lesson\.example\/article/ }).getAttribute("href")).toBe("https://lesson.example/article");
    expect(within(source).getByRole("link", { name: /^https:\/\/lesson\.example\/video/ })).toBeTruthy();
    expect(within(source).getByText("Web page, Media recording")).toBeTruthy();
    expect(within(source).getByText("Whole article")).toBeTruthy();
    expect(source.querySelector("time")?.getAttribute("dateTime")).toBe("2026-11-24T08:00:00.000Z");

    expect(screen.getByRole("status").textContent).toBe("Opened a document from the page's article with 11 blocks.");
    await expectNoAxeViolations();
  });

  it("shifts headings below the page h1 when the document has its own level-1 headings", () => {
    renderReader(
      openedWith(
        makeDocument("Selection", [
          { id: "s:1", kind: "heading", level: 1, text: "Part one", source: WEB },
          { id: "s:2", kind: "heading", level: 2, text: "Section", source: WEB },
          { id: "s:3", kind: "heading", level: 6, text: "Deep", source: WEB },
        ]),
      ),
    );
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Reader: Selection");
    expect(screen.getByRole("heading", { level: 2, name: "Part one" }).id).toBe(blockElementId("s:1"));
    expect(screen.getByRole("heading", { level: 3, name: "Section" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 6, name: "Deep" })).toBeTruthy();
  });

  it("renders the controlled demo article with its heading hierarchy and no axe violations", async () => {
    const demoUrl = "http://127.0.0.1:5173/article.html";
    const html = readRepoFile("../../demo/article.html");
    const win = new JSDOM(html, { url: demoUrl }).window as unknown as DomWindow;
    let next = 0;
    const content = await extractTab(
      { id: 1, url: demoUrl },
      {
        runExtraction: () => Promise.resolve(structuredClone(extractFromWindow(win))),
        newDocumentId: () => `demo-${++next}`,
        clock: { now: () => new Date("2026-11-24T08:00:00.000Z") },
        report: () => undefined,
      },
    );
    renderReader({ status: "opened", sourceTabId: 1, content });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Reader: How Live Captions Work");
    const levels = Array.from(screen.getByRole("article").querySelectorAll("h2, h3, h4, h5, h6"), (heading) => Number(heading.tagName[1]));
    expect(levels.length).toBeGreaterThan(0);
    // No level is skipped going down (h2 -> h4 would break the outline).
    levels.reduce((previous, level) => {
      expect(level).toBeLessThanOrEqual(previous + 1);
      return level;
    }, 1);
    expect(screen.getByRole("article").querySelectorAll("ul > li").length).toBe(8);
    await expectNoAxeViolations();
  });
});

describe("reading preferences (R-3, R-6, R-9)", () => {
  async function openPanel(): Promise<void> {
    // Wait for the stored profile to load (the panel is re-keyed once) before interacting.
    await waitFor(() => expect(screen.getByRole("spinbutton", { name: "Text size (%)" })).toBeTruthy());
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByText("Reading preferences"));
  }

  it("applies each control immediately to the page and keeps focus on the control", async () => {
    renderReader(openedWith(LESSON));
    await openPanel();
    expect(root().getAttribute("data-theme")).toBe("light");
    expect(root().style.getPropertyValue("--reader-content-width")).toBe("70ch");

    const textSize = screen.getByRole("spinbutton", { name: "Text size (%)" });
    textSize.focus();
    fireEvent.change(textSize, { target: { value: "150" } });
    expect(root().style.getPropertyValue("--a11y-font-scale")).toBe("1.5");
    expect(document.activeElement).toBe(textSize);

    fireEvent.change(screen.getByRole("spinbutton", { name: "Line spacing" }), { target: { value: "2" } });
    expect(root().style.getPropertyValue("--a11y-line-height")).toBe("2");

    const width = screen.getByRole("spinbutton", { name: "Maximum line length (characters)" });
    width.focus();
    fireEvent.change(width, { target: { value: "45" } });
    expect(root().style.getPropertyValue("--reader-content-width")).toBe("45ch");
    expect(document.activeElement).toBe(width);

    const theme = screen.getByRole("combobox", { name: "Theme" });
    theme.focus();
    fireEvent.change(theme, { target: { value: "high-contrast" } });
    expect(root().getAttribute("data-theme")).toBe("high-contrast");
    expect(document.activeElement).toBe(theme);

    fireEvent.click(screen.getByRole("checkbox", { name: "Reduce motion" }));
    expect(root().getAttribute("data-reduce-motion")).toBe("true");
  });

  it("rejects an invalid value with an associated error and keeps the applied profile", async () => {
    renderReader(openedWith(LESSON));
    await openPanel();
    const textSize = screen.getByRole("spinbutton", { name: "Text size (%)" });
    fireEvent.change(textSize, { target: { value: "500" } });
    expect(textSize.getAttribute("aria-invalid")).toBe("true");
    const describedBy = textSize.getAttribute("aria-describedby")?.split(" ") ?? [];
    const messages = describedBy.map((id) => document.getElementById(id)?.textContent);
    expect(messages).toContain("Enter a text size from 80% to 300%.");
    expect(root().style.getPropertyValue("--a11y-font-scale")).toBe("1");

    const width = screen.getByRole("spinbutton", { name: "Maximum line length (characters)" });
    fireEvent.change(width, { target: { value: "" } });
    expect(width.getAttribute("aria-invalid")).toBe("true");
    expect(root().style.getPropertyValue("--reader-content-width")).toBe("70ch");

    fireEvent.change(textSize, { target: { value: "120" } });
    expect(textSize.getAttribute("aria-invalid")).toBeNull();
    expect(root().style.getPropertyValue("--a11y-font-scale")).toBe("1.2");
  });

  it("persists changes and restores them when Reader opens again", async () => {
    const first = renderReader(openedWith(LESSON));
    await openPanel();
    fireEvent.change(screen.getByRole("spinbutton", { name: "Text size (%)" }), { target: { value: "200" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Theme" }), { target: { value: "dark" } });
    fireEvent.change(screen.getByRole("spinbutton", { name: "Maximum line length (characters)" }), { target: { value: "40" } });
    // Saves are asynchronous; wait until a fresh store reads them back.
    await waitFor(async () => {
      const loaded = await testPreferenceStore().load();
      expect(loaded.preferences).toEqual({ visual: { fontScale: 2, lineHeight: 1.5, theme: "dark", reduceMotion: false }, contentWidth: 40, speech: { rate: 1, voice: null } });
    });
    first.unmount();
    expect(root().hasAttribute("data-theme")).toBe(false);

    renderReader(openedWith(LESSON), testPreferenceStore());
    await waitFor(() => expect(root().getAttribute("data-theme")).toBe("dark"));
    expect(root().style.getPropertyValue("--a11y-font-scale")).toBe("2");
    expect(root().style.getPropertyValue("--reader-content-width")).toBe("40ch");
    expect((screen.getByRole("spinbutton", { name: "Text size (%)" }) as HTMLInputElement).value).toBe("200");
    expect((screen.getByRole("combobox", { name: "Theme" }) as HTMLSelectElement).value).toBe("dark");
    expect(screen.getByRole("alert").textContent).toBe("");
  });

  it("falls back to defaults and reports an unreadable stored layout", async () => {
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify({ version: 1, contentWidth: 500 }));
    renderReader(openedWith(LESSON));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe(LOAD_FAILED_MESSAGE));
    expect(root().style.getPropertyValue("--reader-content-width")).toBe("70ch");
  });

  it.each(themes)("has no axe violations in the %s theme with the panel open", async (theme: Theme) => {
    const store = testPreferenceStore();
    expect((await store.saveVisual({ fontScale: 1.5, lineHeight: 1.8, theme, reduceMotion: false })).ok).toBe(true);
    renderReader(openedWith(LESSON), store);
    await waitFor(() => expect(root().getAttribute("data-theme")).toBe(theme));
    fireEvent.click(screen.getByText("Reading preferences"));
    await expectNoAxeViolations();
  });
});

describe("block DOM helpers and content width", () => {
  it("derives distinct, selector-safe element IDs from block IDs", () => {
    expect(blockElementId("article:1")).toBe("block-article_3a_1");
    expect(blockElementId("a:1")).not.toBe(blockElementId("a_3a_1"));
    fc.assert(
      fc.property(fc.string(), fc.string(), (a, b) => {
        expect(blockElementId(a)).toMatch(/^block-[A-Za-z0-9_-]*$/);
        if (a !== b) expect(blockElementId(a)).not.toBe(blockElementId(b));
      }),
    );
  });

  it("formats media time", () => {
    expect(formatMediaTime(0)).toBe("0:00");
    expect(formatMediaTime(65.9)).toBe("1:05");
    expect(formatMediaTime(3723)).toBe("1:02:03");
  });

  it("accepts exactly the whole numbers in the content width range", () => {
    fc.assert(
      fc.property(fc.oneof(fc.integer({ min: 0, max: 200 }), fc.double()), (value) => {
        const inRange = Number.isInteger(value) && value >= contentWidthRange.min && value <= contentWidthRange.max;
        expect(validateContentWidth(value).ok).toBe(inRange);
      }),
    );
  });
});

describe("reflow-safe styles (R-3)", () => {
  // jsdom has no layout engine, so 400% zoom cannot be measured here. This only guards the
  // stylesheet against absolute lengths that would stop text from reflowing.
  it("uses relative units only, apart from the 1px visually-hidden pattern", () => {
    const css = readRepoFile("../entrypoints/reader/style.css").replace(/\/\*[\s\S]*?\*\//gu, "");
    expect(css.match(/-?\d*\.?\d+(pt|cm|mm|in|pc)\b/gu)).toBeNull();
    expect(css.match(/-?\d*\.?\d+px\b/gu)?.every((value) => value === "1px" || value === "-1px") ?? true).toBe(true);
    expect(css).toMatch(/overflow-wrap:\s*anywhere/u);
  });
});
