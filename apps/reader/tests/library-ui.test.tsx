// @vitest-environment jsdom
// Saved documents and bookmarks in the Reader page (R-7, R-9) over real fake-indexeddb storage.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ApplicationStorage } from "@accessibility/browser";
import type { AccessibleDocument } from "@accessibility/core";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { blockElementId } from "../src/reader/block-dom";
import { BOOKMARK_UNAVAILABLE_MESSAGE, UNSAVED_BOOKMARK_MESSAGE } from "../src/reader/bookmarks-panel";
import { EMPTY_LIBRARY_TEXT } from "../src/reader/library-view";
import { resolveOpenRequest, type ReaderPageState } from "../src/reader/open-request";
import { ReaderApp, SAVED_MISSING_MESSAGE } from "../src/reader/reader-app";
import { resetReaderStorage, testLibrary, testPreferenceStore, testStorage } from "./support/preference-store";

beforeEach(() => {
  document.documentElement.lang = "en";
  window.history.replaceState(null, "", "/reader.html?request=00000000-0000-4000-8000-000000000000");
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

const SOURCE = { sourceUrl: "https://lesson.example/article", sourceType: "web-page" } as const;

function makeDocument(id: string, title: string): AccessibleDocument {
  return {
    schemaVersion: 1,
    id,
    title,
    createdAt: "2026-11-24T08:00:00.000Z",
    updatedAt: "2026-11-24T08:00:00.000Z",
    blocks: [
      { id: `${id}:1`, kind: "heading", level: 1, text: title, source: SOURCE },
      { id: `${id}:2`, kind: "paragraph", text: "Live captions turn speech into text.", source: SOURCE },
      { id: `${id}:3`, kind: "paragraph", text: "Final captions replace interim text.", source: SOURCE },
    ],
  };
}

const ARTICLE = makeDocument("article", "How Live Captions Work");

function extracted(doc: AccessibleDocument): ReaderPageState {
  return { status: "opened", sourceTabId: 1, content: { status: "ready", choices: [{ mode: "article", document: doc }] } };
}

/** Renders Reader as a new page would: fresh database connections for preferences and library. */
function renderReader(state: ReaderPageState, storage: ApplicationStorage = testStorage()) {
  return render(<ReaderApp state={state} preferenceStore={testPreferenceStore(storage)} library={testLibrary(storage)} />);
}

/** Accessible name of a button with visually hidden context; jsdom drops the space before the hidden part. */
function withHidden(visible: string, hidden: string): RegExp {
  const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp(`^${escape(visible)} ?${escape(hidden)}$`, "u");
}
const status = (): HTMLElement => screen.getByRole("status");
const alert = (): HTMLElement => screen.getByRole("alert");
const saveButton = (): HTMLElement => screen.getByRole("button", { name: "Save document" });
const bookmarkButton = (): HTMLElement => screen.getByRole("button", { name: "Bookmark current block" });
const h1 = (name: string): HTMLElement => screen.getByRole("heading", { level: 1, name: `Reader: ${name}` });

async function saveOpenDocument(): Promise<void> {
  fireEvent.click(saveButton());
  await screen.findByText("Saved in Reader.");
}

describe("saving and reopening documents (R-7)", () => {
  it("saves the extracted document, announces it and makes a reload reopen it from IndexedDB", async () => {
    renderReader(extracted(ARTICLE));
    expect(saveButton().getAttribute("aria-disabled")).toBeNull();
    saveButton().focus();
    await saveOpenDocument();
    expect(status().textContent).toBe("Saved “How Live Captions Work” in Reader. Reloading this tab or choosing Saved documents reopens it.");
    // Focus stays on the button; it keeps its name and is described as saved.
    expect(document.activeElement).toBe(saveButton());
    expect(saveButton().getAttribute("aria-describedby")).toBe("reader-saved-note");
    expect(document.getElementById("reader-saved-note")?.textContent).toBe("Saved in Reader.");
    expect(window.location.search).toBe("?document=article");
    fireEvent.click(saveButton());
    expect(status().textContent).toBe("This document is already saved in Reader.");

    // Reload: a new page resolves the URL and a fresh connection loads the saved document.
    cleanup();
    const state = await resolveOpenRequest(window.location.search, () => Promise.reject(new Error("no request")));
    expect(state).toEqual({ status: "saved", documentId: "article" });
    renderReader(state);
    const heading = await screen.findByRole("heading", { level: 1, name: "Reader: How Live Captions Work" });
    expect(document.activeElement).toBe(heading);
    await waitFor(() => expect(document.title).toBe("How Live Captions Work – Reader"));
    expect(status().textContent).toBe("Opened a saved document with 3 blocks.");
    expect(document.getElementById(blockElementId("article:2"))?.textContent).toBe("Live captions turn speech into text.");
    expect(saveButton().getAttribute("aria-disabled")).toBe("true");
    await expectNoAxeViolations();
  });

  it("reports a missing saved document as a recoverable error and offers the saved-documents list", async () => {
    renderReader({ status: "saved", documentId: "deleted-document" });
    await screen.findByRole("heading", { level: 1, name: "Reader: Saved document not found" });
    expect(alert().textContent).toBe(SAVED_MISSING_MESSAGE);
    expect(document.querySelector("article")).toBeNull();
    await expectNoAxeViolations();
    fireEvent.click(screen.getByRole("button", { name: "Saved documents" }));
    await screen.findByText(EMPTY_LIBRARY_TEXT);
    expect(document.activeElement).toBe(h1("Saved documents"));
    expect(alert().textContent).toBe("");
    expect(window.location.search).toBe("");
  });

  it("lists saved documents most recent first and opens one", async () => {
    const seed = testLibrary();
    await seed.saveDocument(makeDocument("older", "Older lesson"));
    await seed.saveDocument(makeDocument("newer", "Newer lesson"));
    renderReader({ status: "direct" });
    const list = await screen.findByRole("list", { name: "Saved documents" });
    expect(document.activeElement).toBe(h1("Saved documents"));
    expect(within(list).getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual(["Newer lesson", "Older lesson"]);
    const [first] = within(list).getAllByRole("listitem");
    expect(first?.textContent).toMatch(/From lesson\.example\. Saved .*2026.*\. 3 blocks\./);
    expect(first?.querySelector("time")?.getAttribute("dateTime")).toMatch(/^2026-11-24T09:00:0\dZ$|^2026-11-24T09:00:0\d\.000Z$/);
    await expectNoAxeViolations();

    fireEvent.click(within(list).getByRole("button", { name: withHidden("Open", "Older lesson") }));
    await screen.findByRole("heading", { level: 1, name: "Reader: Older lesson" });
    expect(window.location.search).toBe("?document=older");
    expect(status().textContent).toBe("Opened a saved document with 3 blocks.");
  });

  it("confirms deletion with predictable focus and announces it", async () => {
    const seed = testLibrary();
    await seed.saveDocument(makeDocument("older", "Older lesson"));
    await seed.saveDocument(makeDocument("newer", "Newer lesson"));
    renderReader({ status: "direct" });
    await screen.findByRole("list", { name: "Saved documents" });

    fireEvent.click(screen.getByRole("button", { name: withHidden("Delete", "Newer lesson") }));
    const group = screen.getByRole("group", { name: "Delete “Newer lesson” and its bookmarks? This cannot be undone." });
    expect(document.activeElement).toBe(within(group).getByRole("button", { name: "Cancel" }));
    await expectNoAxeViolations();
    fireEvent.click(within(group).getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: withHidden("Delete", "Newer lesson") }));

    fireEvent.click(screen.getByRole("button", { name: withHidden("Delete", "Newer lesson") }));
    fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));
    await waitFor(() => expect(screen.queryByRole("heading", { level: 2, name: "Newer lesson" })).toBeNull());
    expect(status().textContent).toBe("Deleted “Newer lesson” and its bookmarks.");
    // Focus moves in an effect after the list re-renders; on a slow runner that is a later tick.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: withHidden("Open", "Older lesson") })));

    fireEvent.click(screen.getByRole("button", { name: withHidden("Delete", "Older lesson") }));
    fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));
    await screen.findByText(EMPTY_LIBRARY_TEXT);
    await waitFor(() => expect(document.activeElement).toBe(h1("Saved documents")));
    const remaining = await testLibrary().listDocuments();
    expect(remaining).toEqual({ ok: true, value: [] });
  });

  it("shows a full storage in the alert region with guidance and keeps the unsaved document open", async () => {
    const storage = testStorage();
    storage.database.documents.hook("creating", () => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    });
    renderReader(extracted(ARTICLE), storage);
    fireEvent.click(saveButton());
    await waitFor(() => expect(alert().textContent).toMatch(/could not save this document because browser storage is full\. The document is still open here\./));
    expect(document.getElementById(blockElementId("article:2"))?.textContent).toBe("Live captions turn speech into text.");
    expect(saveButton().getAttribute("aria-disabled")).toBeNull();
    expect(window.location.search).toBe("?request=00000000-0000-4000-8000-000000000000");
  });
});

describe("bookmarks (R-7)", () => {
  it("explains that an unsaved document cannot be bookmarked", async () => {
    renderReader(extracted(ARTICLE));
    expect(bookmarkButton().getAttribute("aria-disabled")).toBe("true");
    expect(bookmarkButton().getAttribute("aria-describedby")).toBe("reader-bookmark-reason");
    expect(document.getElementById("reader-bookmark-reason")?.textContent).toBe(UNSAVED_BOOKMARK_MESSAGE);
    fireEvent.click(bookmarkButton());
    expect(status().textContent).toBe(UNSAVED_BOOKMARK_MESSAGE);
    await expectNoAxeViolations();
  });

  it("bookmarks the active block, restores bookmarks after a restart, opens and deletes them", async () => {
    renderReader(extracted(ARTICLE));
    await saveOpenDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next block" }));
    fireEvent.click(screen.getByRole("button", { name: "Next block" }));
    const label = screen.getByRole("textbox", { name: "Bookmark label (optional)" });
    fireEvent.change(label, { target: { value: "  Key idea " } });
    fireEvent.click(bookmarkButton());
    await screen.findByRole("button", { name: "Key idea" });
    expect(status().textContent).toBe("Bookmarked block 2 of 3: Key idea");
    expect((label as HTMLInputElement).value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Next block" }));
    fireEvent.click(bookmarkButton());
    await screen.findByRole("button", { name: "Final captions replace interim text." });

    // Restart: a new page on a fresh connection opens the saved document by URL.
    cleanup();
    renderReader(await resolveOpenRequest(window.location.search, () => Promise.reject(new Error("no request"))));
    const list = await screen.findByRole("list", { name: "Bookmarks in this document" });
    expect(within(list).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Key idea Block 2 of 3. Delete bookmark: Key idea",
      "Final captions replace interim text. Block 3 of 3. Delete bookmark: Final captions replace interim text.",
    ]);
    await expectNoAxeViolations();

    fireEvent.click(within(list).getByRole("button", { name: "Key idea" }));
    const target = document.getElementById(blockElementId("article:2"));
    expect(document.activeElement).toBe(target);
    expect(target?.getAttribute("aria-current")).toBe("true");
    expect(status().textContent).toBe("Moved to bookmark: Key idea");

    fireEvent.click(within(list).getByRole("button", { name: withHidden("Delete", "bookmark: Key idea") }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Key idea" })).toBeNull());
    expect(status().textContent).toBe("Deleted bookmark: Key idea");
    // Focus moves in an effect after the list update, which can render first under load.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Final captions replace interim text." })));
    fireEvent.click(screen.getByRole("button", { name: withHidden("Delete", "bookmark: Final captions replace interim text.") }));
    await screen.findByText("No bookmarks in this document yet.");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: "Bookmarks" })));
    const stored = await testLibrary().listBookmarks("article");
    expect(stored).toEqual({ ok: true, value: [] });
  });

  it("asks for a shorter label and links the error to the field", async () => {
    renderReader(extracted(ARTICLE));
    await saveOpenDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next block" }));
    const label = screen.getByRole("textbox", { name: "Bookmark label (optional)" });
    fireEvent.change(label, { target: { value: "x".repeat(201) } });
    fireEvent.click(bookmarkButton());
    await waitFor(() => expect(label.getAttribute("aria-invalid")).toBe("true"));
    expect(document.activeElement).toBe(label);
    const errorId = label.getAttribute("aria-describedby")?.split(" ").at(-1) ?? "";
    expect(document.getElementById(errorId)?.textContent).toBe("Use at most 200 characters for the label.");
  });

  it("reports that the source block is unavailable for a bookmark whose block is gone", async () => {
    const storage = testStorage();
    await testLibrary(storage).saveDocument(ARTICLE);
    // A record written outside the repository (for example by an older version) on a removed block.
    await storage.database.bookmarks.put({ id: "stale", documentId: "article", blockId: "article:99", createdAt: "2026-11-24T08:30:00.000Z", label: "Old note" });
    renderReader({ status: "saved", documentId: "article" }, storage);
    const open = await screen.findByRole("button", { name: "Old note" });
    expect(open.closest("li")?.textContent).toContain("Source block unavailable.");
    open.focus();
    fireEvent.click(open);
    expect(alert().textContent).toBe(BOOKMARK_UNAVAILABLE_MESSAGE);
    expect(document.activeElement).toBe(open);
    expect(document.querySelectorAll('[aria-current="true"]')).toHaveLength(0);
  });

  it("deleting the open document removes its bookmarks and leaves it open as unsaved", async () => {
    renderReader(extracted(ARTICLE));
    await saveOpenDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next block" }));
    fireEvent.click(bookmarkButton());
    await screen.findByRole("button", { name: "How Live Captions Work" });

    fireEvent.click(screen.getByRole("button", { name: "Saved documents" }));
    await screen.findByRole("list", { name: "Saved documents" });
    expect(window.location.search).toBe("");
    fireEvent.click(screen.getByRole("button", { name: withHidden("Delete", "How Live Captions Work") }));
    fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));
    await screen.findByText(EMPTY_LIBRARY_TEXT);

    fireEvent.click(screen.getByRole("button", { name: "Back to: How Live Captions Work" }));
    expect(document.activeElement).toBe(h1("How Live Captions Work"));
    expect(saveButton().getAttribute("aria-disabled")).toBeNull();
    expect(screen.queryByRole("list", { name: "Bookmarks in this document" })).toBeNull();
    expect(document.getElementById("reader-bookmark-reason")?.textContent).toBe(UNSAVED_BOOKMARK_MESSAGE);
    expect(await testLibrary().listBookmarks("article")).toEqual({ ok: true, value: [] });

    await saveOpenDocument();
    await screen.findByText("No bookmarks in this document yet.");
  });
});
