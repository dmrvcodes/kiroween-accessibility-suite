// @vitest-environment jsdom
// Export to Reader controls in the side panel (Task 13; C-10, C-11, C-13) and the file download.
import type { AccessibleDocument } from "@accessibility/core";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CaptionsApp, type CaptionsAppProps } from "../src/captions/captions-app";
import { downloadTextFile, DOWNLOAD_URL_LIFETIME_MS } from "../src/captions/download-file";
import type { ExportNotice } from "../src/captions/export-requests";
import { createCaptionPreferencesStore } from "../src/captions/preferences-store";
import type { SessionSnapshot } from "../src/protocol/runtime-messages";
import type { ArchiveView } from "../src/transcript/archive-view";
import type { TranscriptEntry } from "../src/transcript/transcript-reducer";

afterEach(() => cleanup());

const caption = (segmentId: string, startSeconds: number, endSeconds: number): TranscriptEntry => ({
  kind: "caption",
  id: `s:caption:${segmentId}`,
  segmentId,
  revision: 1,
  text: `Caption ${segmentId}.`,
  range: { startSeconds, endSeconds },
});
const entries = [caption("seg-1", 0, 4), caption("seg-2", 30, 34), caption("c1:seg-2", 60, 66)];
const streaming: SessionSnapshot = {
  state: { phase: "streaming", sessionId: "s", tabId: 1 },
  transcript: { sessionId: "s", interim: [{ segmentId: "c1:seg-3", revision: 0, text: "Still talking", range: { startSeconds: 66, endSeconds: 68 } }], entries, omittedEntryCount: 0 },
};
const stopped: SessionSnapshot = {
  state: { phase: "stopped", reason: null },
  transcript: { sessionId: null, interim: [], entries: [], omittedEntryCount: 0 },
};

const savedDocument: AccessibleDocument = {
  schemaVersion: 1,
  id: "captions-session:old",
  title: "Captions — Lesson — 2026-11-25 09:30 UTC",
  createdAt: "2026-11-25T09:30:00.000Z",
  updatedAt: "2026-11-25T09:40:00.000Z",
  blocks: [
    {
      id: "old:caption:seg-1",
      kind: "caption",
      text: "Saved caption.",
      source: { sourceUrl: "https://lessons.example/", sourceType: "transcript", startSeconds: 0, endSeconds: 2 },
    },
  ],
};
const archive: ArchiveView = {
  sessions: [
    {
      documentId: savedDocument.id,
      title: savedDocument.title,
      createdAt: savedDocument.createdAt,
      updatedAt: savedDocument.updatedAt,
      captionCount: 1,
      gapCount: 0,
      lastEndSeconds: 2,
      status: "completed",
    },
  ],
  omittedSessionCount: 0,
  saveIssue: null,
  listIssue: null,
};

const preferencesStore = createCaptionPreferencesStore({ get: () => Promise.resolve({}), set: () => Promise.resolve() });

async function renderApp(overrides: Partial<CaptionsAppProps> = {}, withExport = true) {
  const onExport = vi.fn();
  const props: CaptionsAppProps = {
    snapshot: streaming,
    access: { status: "ready", expiresAt: Date.now() + 3_600_000 },
    preferencesStore,
    onSubmitAccessCode: vi.fn(),
    onStart: vi.fn(() => Promise.resolve()),
    onStop: vi.fn(),
    systemReducedMotion: true,
    archive,
    ...(withExport ? { onExport } : {}),
    ...overrides,
  };
  const view = render(<CaptionsApp {...props} />);
  await act(async () => {});
  return { ...view, onExport, rerenderWith: (next: Partial<CaptionsAppProps>) => view.rerender(<CaptionsApp {...props} {...next} />) };
}

async function expectNoAxeViolations(): Promise<void> {
  const results = await axe.run(document.body, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
    // jsdom computes no layout or colours.
    rules: { "color-contrast": { enabled: false } },
  });
  expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
}

/** The status and alert regions that belong to an export button. */
function regionsOf(button: HTMLElement): { status: HTMLElement; alert: HTMLElement } {
  const container = button.closest(".export");
  if (!(container instanceof HTMLElement)) throw new Error("export control container missing");
  return { status: within(container).getByRole("status"), alert: within(container).getByRole("alert") };
}

const info = (origin: ExportNotice["origin"], text: string): ExportNotice => ({ origin, severity: "info", text });

describe("Export to Reader controls (C-10, C-11, C-13)", () => {
  it("exports the live session with a native button, keeps focus and announces the result next to it", async () => {
    const { onExport, rerenderWith } = await renderApp();
    const button = screen.getByRole("button", { name: "Export transcript to Reader" });
    expect(button.getAttribute("aria-disabled")).toBe("false");
    button.focus();
    fireEvent.click(button);
    expect(onExport).toHaveBeenCalledWith({ origin: "live", documentId: "captions-session:s" });
    expect(document.activeElement).toBe(button);
    rerenderWith({ exportNotice: info("live", "Exported “captions-2026-11-25-lesson.kiro.json” to your downloads.") });
    const regions = regionsOf(screen.getByRole("button", { name: "Export transcript to Reader" }));
    expect(regions.status.textContent).toBe("Exported “captions-2026-11-25-lesson.kiro.json” to your downloads.");
    expect(regions.alert.textContent).toBe("");
    rerenderWith({ exportNotice: { origin: "live", severity: "error", text: "This transcript is larger than 5 MB." } });
    expect(regions.alert.textContent).toBe("This transcript is larger than 5 MB.");
    expect(regions.status.textContent).toBe("");
    expect(document.activeElement).toBe(button);
    await expectNoAxeViolations();
  });

  it("offers the Reader handoff after export without moving focus", async () => {
    const onCopy = vi.fn();
    const { rerenderWith } = await renderApp({ onCopy, copyableExport: null });
    expect(screen.queryByRole("button", { name: "Copy for Reader" })).toBeNull();
    rerenderWith({ copyableExport: { origin: "live", documentId: "captions-session:s" }, copyNotice: null });
    const copy = screen.getByRole("button", { name: "Copy for Reader" });
    copy.focus();
    fireEvent.click(copy);
    expect(onCopy).toHaveBeenCalledOnce();
    rerenderWith({ copyableExport: { origin: "live", documentId: "captions-session:s" }, copyNotice: "Transcript copied. Open Reader and choose Paste Captions transcript." });
    expect(regionsOf(copy).status.textContent).toContain("Open Reader and choose Paste Captions transcript");
    expect(document.activeElement).toBe(copy);
    rerenderWith({ copyableExport: { origin: "live", documentId: "captions-session:older" } });
    expect(screen.queryByRole("button", { name: "Copy for Reader" })).toBeNull();
    await expectNoAxeViolations();
  });

  it("is disabled with an explanation when there is no session transcript", async () => {
    const { onExport } = await renderApp({ snapshot: stopped });
    const button = screen.getByRole("button", { name: "Export transcript to Reader" });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(button.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
      "Available when the current or last session has at least one final caption or gap.",
    );
    fireEvent.click(button);
    expect(onExport).not.toHaveBeenCalled();
  });

  it("exports the selected recovery caption as the resume target, including a namespaced segment", async () => {
    const { onExport, rerenderWith } = await renderApp();
    fireEvent.click(screen.getByRole("button", { name: "Recover missed moment" }));
    const button = screen.getByRole("button", { name: "Export selected moment to Reader" });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(button.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Choose a caption in this window first.");
    fireEvent.click(button);
    expect(onExport).not.toHaveBeenCalled();
    const radio = screen.getByRole("radio", { name: /Caption c1:seg-2\./u });
    fireEvent.click(radio);
    expect(button.getAttribute("aria-disabled")).toBe("false");
    button.focus();
    fireEvent.click(button);
    expect(onExport).toHaveBeenCalledWith({ origin: "recovery", documentId: "captions-session:s", resumeBlockId: "s:caption:c1:seg-2" });
    expect(document.activeElement).toBe(button);
    rerenderWith({ exportNotice: info("recovery", "Exported. Reader will offer to continue from the caption you selected.") });
    expect(regionsOf(button).status.textContent).toBe("Exported. Reader will offer to continue from the caption you selected.");
    // The notice belongs to the recovery view only.
    expect(screen.getAllByText("Exported. Reader will offer to continue from the caption you selected.")).toHaveLength(1);
    await expectNoAxeViolations();
  });

  it("exports an opened saved transcript and disables export for an empty one", async () => {
    const opened = { document: savedDocument, bookmarks: [], status: "completed" as const };
    const onCopy = vi.fn();
    const { onExport, rerenderWith } = await renderApp({
      snapshot: stopped,
      library: { openDocumentId: savedDocument.id, opened, notice: null },
      onCopy,
    });
    const button = screen.getByRole("button", { name: "Export to Reader" });
    fireEvent.click(button);
    expect(onExport).toHaveBeenCalledWith({ origin: "library", documentId: savedDocument.id });
    rerenderWith({ copyableExport: { origin: "library", documentId: savedDocument.id } });
    fireEvent.click(screen.getByRole("button", { name: "Copy for Reader" }));
    expect(onCopy).toHaveBeenCalledOnce();
    rerenderWith({
      snapshot: stopped,
      library: { openDocumentId: savedDocument.id, opened, notice: null },
      exportNotice: { origin: "library", severity: "error", text: "This transcript is no longer saved on this computer." },
    });
    expect(regionsOf(button).alert.textContent).toBe("This transcript is no longer saved on this computer.");
    await expectNoAxeViolations();
    const empty = { ...opened, document: { ...savedDocument, blocks: [] } };
    rerenderWith({ snapshot: stopped, library: { openDocumentId: savedDocument.id, opened: empty, notice: null }, exportNotice: null });
    const disabled = screen.getByRole("button", { name: "Export to Reader" });
    expect(disabled.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(disabled);
    expect(onExport).toHaveBeenCalledTimes(1);
  });

  it("shows no export controls when the panel has no export handler", async () => {
    await renderApp({}, false);
    expect(screen.queryByRole("button", { name: /Export/u })).toBeNull();
  });
});

describe("downloadTextFile", () => {
  it("saves UTF-8 JSON through a temporary download link and revokes the URL later", async () => {
    const blobs: Blob[] = [];
    const revoked: string[] = [];
    const timers: (() => void)[] = [];
    const clicks: { download: string; href: string; inDocument: boolean }[] = [];
    const onClick = (event: MouseEvent): void => {
      const anchor = event.target as HTMLAnchorElement;
      clicks.push({ download: anchor.download, href: anchor.getAttribute("href") ?? "", inDocument: document.body.contains(anchor) });
      event.preventDefault(); // jsdom has no navigation
    };
    document.addEventListener("click", onClick);
    try {
      downloadTextFile('{"text":"Photosynthèse"}', "captions-2026-11-25-lesson.kiro.json", "application/json", {
        document,
        createObjectURL: (blob) => {
          blobs.push(blob);
          return "blob:captions/1";
        },
        revokeObjectURL: (url) => revoked.push(url),
        setTimeout: (callback, delayMs) => {
          expect(delayMs).toBe(DOWNLOAD_URL_LIFETIME_MS);
          timers.push(callback);
        },
      });
    } finally {
      document.removeEventListener("click", onClick);
    }
    expect(clicks).toEqual([{ download: "captions-2026-11-25-lesson.kiro.json", href: "blob:captions/1", inDocument: true }]);
    expect(document.querySelector("a[download]")).toBeNull();
    expect(blobs[0]?.type).toBe("application/json;charset=utf-8");
    // Compared as plain arrays: jsdom and Node have different Uint8Array realms.
    expect(Array.from(new Uint8Array(await blobs[0]!.arrayBuffer()))).toEqual(Array.from(new TextEncoder().encode('{"text":"Photosynthèse"}')));
    expect(revoked).toEqual([]);
    timers.forEach((callback) => callback());
    expect(revoked).toEqual(["blob:captions/1"]);
  });

  it("revokes the URL and rethrows when the link cannot be used", () => {
    const revoked: string[] = [];
    const broken = { createElement: () => { throw new Error("no DOM"); } } as unknown as Document;
    expect(() =>
      downloadTextFile("{}", "captions-2026-11-25-x.kiro.json", "application/json", {
        document: broken,
        createObjectURL: () => "blob:captions/2",
        revokeObjectURL: (url) => revoked.push(url),
        setTimeout: () => undefined,
      }),
    ).toThrow("no DOM");
    expect(revoked).toEqual(["blob:captions/2"]);
  });
});
