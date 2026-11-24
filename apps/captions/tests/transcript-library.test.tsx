// @vitest-environment jsdom
import type { AccessibleDocument, Bookmark } from "@accessibility/core";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ArchiveNotice } from "../src/captions/archive-requests";
import { TranscriptLibrary, type TranscriptLibraryProps } from "../src/captions/transcript-library";
import type { ArchiveView, OpenedTranscript } from "../src/transcript/archive-view";

afterEach(() => cleanup());

const block = (id: string, kind: "caption" | "gap", text: string, startSeconds: number, endSeconds: number) => ({
  id,
  kind,
  text,
  source: { sourceUrl: "https://lessons.example/", sourceType: "transcript" as const, startSeconds, endSeconds },
});

const document: AccessibleDocument = {
  schemaVersion: 1,
  id: "captions-session:s1",
  title: "Captions — Photosynthesis — 2026-11-25 09:30 UTC",
  createdAt: "2026-11-25T09:30:00.000Z",
  updatedAt: "2026-11-25T09:40:00.000Z",
  blocks: [
    block("s1:caption:seg-1", "caption", "Light energy reaches the leaf.", 0, 4),
    block("s1:gap:4-9", "gap", "Audio unavailable from 0:04 to 0:09", 4, 9),
    block("s1:caption:seg-2", "caption", "The LIGHT reactions make ATP.", 9, 14),
    block("s1:caption:seg-3", "caption", "Carbon dioxide is fixed.", 14, 20),
  ],
};

const archive: ArchiveView = {
  sessions: [
    {
      documentId: document.id,
      title: document.title,
      createdAt: document.createdAt,
      updatedAt: document.updatedAt,
      captionCount: 3,
      gapCount: 1,
      lastEndSeconds: 20,
      status: "completed",
    },
  ],
  omittedSessionCount: 0,
  saveIssue: null,
  listIssue: null,
};

function renderLibrary(overrides: Partial<TranscriptLibraryProps> = {}) {
  const props: TranscriptLibraryProps = {
    archive,
    openDocumentId: null,
    opened: null,
    notice: null,
    onOpen: vi.fn(),
    onClose: vi.fn(),
    onAddBookmark: vi.fn(),
    onRemoveBookmark: vi.fn(),
    reducedMotion: true,
    ...overrides,
  };
  const view = render(
    <main>
      <h1>Captions</h1>
      <TranscriptLibrary {...props} />
    </main>,
  );
  return {
    ...view,
    props,
    update: (next: Partial<TranscriptLibraryProps>) =>
      view.rerender(
        <main>
          <h1>Captions</h1>
          <TranscriptLibrary {...props} {...next} />
        </main>,
      ),
  };
}

const opened = (bookmarks: readonly Bookmark[] = [], status: OpenedTranscript["status"] = "completed"): OpenedTranscript => ({
  document,
  bookmarks,
  status,
});

async function expectNoAxeViolations(): Promise<void> {
  const results = await axe.run(globalThis.document.body, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
    rules: { "color-contrast": { enabled: false } },
  });
  expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
}

function search(query: string): void {
  fireEvent.change(screen.getByRole("searchbox", { name: "Words to find" }), { target: { value: query } });
  fireEvent.submit(screen.getByRole("search"));
}

describe("saved transcript list and opened view (C-7, C-11)", () => {
  it("opens a saved transcript, moves focus to its heading and returns focus to the trigger on close", async () => {
    const view = renderLibrary();
    await expectNoAxeViolations();
    const openButton = screen.getByRole("button", { name: "Open transcript" });
    const describedBy = openButton.getAttribute("aria-describedby") ?? "";
    expect(globalThis.document.getElementById(describedBy)?.textContent).toBe(document.title);
    fireEvent.click(openButton);
    expect(view.props.onOpen).toHaveBeenCalledWith(document.id);
    view.update({ openDocumentId: document.id });
    expect(screen.getByText("Loading transcript…")).toBeTruthy();
    view.update({ openDocumentId: document.id, opened: opened() });
    const heading = screen.getByRole("heading", { name: `Transcript: ${document.title}` });
    expect(globalThis.document.activeElement).toBe(heading);
    // Finalized captions and the explicit gap, chronological, each with its time range.
    const items = within(screen.getByRole("list", { name: "Captions and gaps" })).getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining("0:00 to 0:04 Light energy reaches the leaf."),
      expect.stringContaining("Gap: Audio unavailable from 0:04 to 0:09."),
      expect.stringContaining("The LIGHT reactions make ATP."),
      expect.stringContaining("Carbon dioxide is fixed."),
    ]);
    await expectNoAxeViolations();

    fireEvent.click(screen.getByRole("button", { name: "Close transcript" }));
    expect(view.props.onClose).toHaveBeenCalled();
    view.update({ openDocumentId: null, opened: null });
    expect(globalThis.document.activeElement).toBe(screen.getByRole("button", { name: "Open transcript" }));
  });

  it("shows a save failure as non-blocking polite status text and explains interrupted sessions", () => {
    renderLibrary({
      archive: { ...archive, saveIssue: "storage_quota_exceeded", sessions: [{ ...archive.sessions[0]!, status: "interrupted" }] },
      openDocumentId: document.id,
      opened: opened([], "interrupted"),
    });
    const statuses = screen.getAllByRole("status").map((status) => status.textContent);
    expect(statuses).toContain(
      "The transcript could not be saved because browser storage is full. Captions continue. Free browser storage to keep this transcript.",
    );
    expect(screen.getByText(/^Ended unexpectedly\./u)).toBeTruthy();
    expect(screen.getByText(/Captions after 0:20 were not saved\./u)).toBeTruthy();
  });
});

describe("transcript search (C-8, C-11)", () => {
  it("announces the result count politely, highlights matches and focuses the activated entry", async () => {
    renderLibrary({ openDocumentId: document.id, opened: opened() });
    const searchbox = screen.getByRole("searchbox", { name: "Words to find" });
    searchbox.focus();
    search("light");
    // Focus stays in the search field; the count is a polite status.
    expect(globalThis.document.activeElement).toBe(searchbox);
    const status = screen.getAllByRole("status").find((element) => element.textContent?.includes("results"));
    expect(status?.textContent).toBe("2 results for “light”.");
    const results = within(screen.getByRole("list", { name: "Search results" })).getAllByRole("button");
    expect(results.map((button) => button.textContent)).toEqual([
      "0:00–0:040:00 to 0:04 Light energy reaches the leaf.",
      "0:09–0:140:09 to 0:14 The LIGHT reactions make ATP.",
    ]);
    // Highlights use the original text, including its case.
    expect(results.map((button) => [...button.querySelectorAll("mark")].map((mark) => mark.textContent))).toEqual([["Light"], ["LIGHT"]]);
    await expectNoAxeViolations();

    fireEvent.click(results[1]!);
    const entry = within(screen.getByRole("list", { name: "Captions and gaps" })).getAllByRole("listitem")[2];
    expect(globalThis.document.activeElement).toBe(entry);
  });

  it("excludes gaps unless the user includes them, and reports no matches", () => {
    renderLibrary({ openDocumentId: document.id, opened: opened() });
    search("audio unavailable");
    expect(screen.getByText("No finalized captions match “audio unavailable”.")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "Include gaps (missing audio) in results" }));
    fireEvent.submit(screen.getByRole("search"));
    expect(screen.getByText("1 result for “audio unavailable”.")).toBeTruthy();
    expect(within(screen.getByRole("list", { name: "Search results" })).getByRole("button").textContent).toContain("Gap: ");
  });

  it("recomputes results when an active transcript is updated", () => {
    const view = renderLibrary({ openDocumentId: document.id, opened: opened([], "active") });
    search("oxygen");
    expect(screen.getByText("No finalized captions match “oxygen”.")).toBeTruthy();
    const updated: AccessibleDocument = {
      ...document,
      blocks: [...document.blocks, block("s1:caption:seg-4", "caption", "Oxygen is released.", 20, 24)],
    };
    view.update({ openDocumentId: document.id, opened: { document: updated, bookmarks: [], status: "active" } });
    expect(screen.getByText("1 result for “oxygen”.")).toBeTruthy();
  });
});

describe("bookmarks on finalized captions (C-8, C-11)", () => {
  it("offers Bookmark only on captions, collects an optional label and keeps focus predictable", () => {
    const view = renderLibrary({ openDocumentId: document.id, opened: opened() });
    const entries = within(screen.getByRole("list", { name: "Captions and gaps" })).getAllByRole("listitem");
    expect(within(entries[1]!).queryByRole("button")).toBeNull(); // the gap cannot be bookmarked
    const trigger = screen.getByRole("button", { name: "Bookmark caption at 0:09 to 0:14" });

    fireEvent.click(trigger);
    const label = screen.getByRole("textbox", { name: "Bookmark label (optional)" });
    expect(globalThis.document.activeElement).toBe(label);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(globalThis.document.activeElement).toBe(screen.getByRole("button", { name: "Bookmark caption at 0:09 to 0:14" }));

    fireEvent.click(screen.getByRole("button", { name: "Bookmark caption at 0:09 to 0:14" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Bookmark label (optional)" }), { target: { value: "  ATP  " } });
    fireEvent.submit(screen.getByRole("textbox", { name: "Bookmark label (optional)" }).closest("form")!);
    expect(view.props.onAddBookmark).toHaveBeenCalledWith(document.id, "s1:caption:seg-2", "ATP");
    expect(globalThis.document.activeElement).toBe(entries[2]);

    const saved: Bookmark = { id: "b1", documentId: document.id, blockId: "s1:caption:seg-2", createdAt: "2026-11-25T09:41:00.000Z", label: "ATP" };
    const notice: ArchiveNotice = { severity: "info", text: "Bookmark added." };
    view.update({ openDocumentId: document.id, opened: opened([saved]), notice });
    expect(screen.getAllByRole("status").map((status) => status.textContent)).toContain("Bookmark added.");
    expect(within(entries[2]!).getByText("Bookmarked")).toBeTruthy();
    const list = screen.getByRole("list", { name: "Bookmarks" });
    fireEvent.click(within(list).getByRole("button", { name: "Go to caption" }));
    expect(globalThis.document.activeElement).toBe(entries[2]);
    fireEvent.click(within(list).getByRole("button", { name: "Remove bookmark" }));
    expect(view.props.onRemoveBookmark).toHaveBeenCalledWith(document.id, "b1");
  });

  it("renders the opened transcript without axe violations while a bookmark form is open", async () => {
    renderLibrary({ openDocumentId: document.id, opened: opened() });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Bookmark caption at 0:00 to 0:04" }));
    });
    await expectNoAxeViolations();
  });
});
