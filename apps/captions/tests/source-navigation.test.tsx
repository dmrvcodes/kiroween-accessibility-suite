// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AccessibleDocument } from "@accessibility/core";
import { CaptionsApp, type CaptionsAppProps } from "../src/captions/captions-app";
import { createCaptionPreferencesStore } from "../src/captions/preferences-store";
import { TranscriptLibrary } from "../src/captions/transcript-library";
import type { MediaMapping } from "../src/media/time-mapping";
import type { SessionSnapshot } from "../src/protocol/runtime-messages";
import type { TranscriptEntry } from "../src/transcript/transcript-reducer";

afterEach(() => cleanup());

const caption = (id: string, start: number, end: number, media?: MediaMapping): TranscriptEntry => ({
  kind: "caption",
  id: `s:caption:${id}`,
  segmentId: id,
  revision: 0,
  text: `Caption ${id}.`,
  range: { startSeconds: start, endSeconds: end },
  ...(media === undefined ? {} : { media }),
});

const snapshot = (
  entries: readonly TranscriptEntry[],
  status: "none" | "observing" | "unavailable" | "detached",
  phase: "streaming" | "stopped" = "streaming",
): SessionSnapshot => ({
  state: phase === "streaming" ? { phase, sessionId: "s", tabId: 1 } : { phase, reason: { kind: "user_stop" } },
  transcript: { sessionId: "s", interim: [], entries, omittedEntryCount: 0 },
  media: { status },
});

const store = createCaptionPreferencesStore({ get: () => Promise.resolve({}), set: () => Promise.resolve() });

async function renderApp(overrides: Partial<CaptionsAppProps>) {
  const props: CaptionsAppProps = {
    snapshot: null,
    access: { status: "ready", expiresAt: Date.now() + 3_600_000 },
    preferencesStore: store,
    onSubmitAccessCode: vi.fn(),
    onStart: vi.fn(() => Promise.resolve()),
    onStop: vi.fn(),
    onNavigateToSource: vi.fn(),
    systemReducedMotion: false,
    ...overrides,
  };
  const view = render(<CaptionsApp {...props} />);
  await act(async () => {});
  return { ...view, props };
}

async function expectNoAxeViolations(): Promise<void> {
  const results = await axe.run(document.body, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
    rules: { "color-contrast": { enabled: false } }, // jsdom has no layout or colours
  });
  expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
}

const mapped: MediaMapping = { status: "mapped", startSeconds: 11.6, endSeconds: 13.6 };
const paused: MediaMapping = { status: "unmapped", reason: "paused" };

describe("source navigation controls (C-9, C-11, C-13)", () => {
  it("offers Go to m:ss in video for a mapped caption, keeps focus and explains a disabled one", async () => {
    const { props, rerender } = await renderApp({
      snapshot: snapshot([caption("seg-1", 2, 4, mapped), caption("seg-2", 4, 7, paused)], "observing"),
    });
    const go = screen.getByRole("button", { name: "Go to 0:11 in video" });
    go.focus();
    fireEvent.click(go);
    expect(props.onNavigateToSource).toHaveBeenCalledWith("s", "s:caption:seg-1", "live");
    expect(document.activeElement).toBe(go);

    const disabled = screen.getByRole("button", { name: "Go to video time" });
    expect(disabled.getAttribute("aria-disabled")).toBe("true");
    const explanation = document.getElementById(disabled.getAttribute("aria-describedby") ?? "");
    expect(explanation?.textContent).toBe("No video time: the video was paused, loading or stopped during this caption.");
    fireEvent.click(disabled);
    expect(props.onNavigateToSource).toHaveBeenCalledTimes(1);

    rerender(<CaptionsApp {...props} navigationNotice={{ origin: "live", text: "Moved the video to 0:11." }} />);
    expect(screen.getAllByRole("status").some((status) => status.textContent === "Moved the video to 0:11.")).toBe(true);
    await expectNoAxeViolations();
  });

  it("shows no navigation controls without supported media and disables them when the session is not live", async () => {
    const { rerender, props } = await renderApp({ snapshot: snapshot([caption("seg-1", 2, 4)], "none") });
    expect(screen.queryByRole("button", { name: /video/ })).toBeNull();
    rerender(<CaptionsApp {...props} snapshot={snapshot([caption("seg-1", 2, 4, mapped)], "observing", "stopped")} />);
    const disabled = screen.getByRole("button", { name: "Go to video time" });
    expect(document.getElementById(disabled.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
      "Video navigation works only while Captions is capturing the demo page.",
    );
    rerender(<CaptionsApp {...props} snapshot={snapshot([caption("seg-1", 2, 4)], "unavailable")} />);
    expect(screen.getByText(/did not find exactly one demo video/)).toBeTruthy();
  });

  it("recovery offers only the first mapped caption, or a disabled explanation", async () => {
    const entries = [caption("seg-1", 2, 4, paused), caption("seg-2", 5, 7, mapped), caption("seg-3", 8, 9, { ...mapped, startSeconds: 20 })];
    const { props } = await renderApp({ snapshot: snapshot(entries, "observing") });
    fireEvent.click(screen.getByRole("button", { name: "Recover missed moment" }));
    const recovery = screen.getByRole("region", { name: /Missed moment/ });
    const go = within(recovery).getByRole("button", { name: "Go to first mapped caption at 0:11 in video" });
    fireEvent.click(go);
    expect(props.onNavigateToSource).toHaveBeenCalledWith("s", "s:caption:seg-2", "recovery");
    expect(within(recovery).queryAllByRole("button", { name: /^Go to/ })).toHaveLength(1);
    await expectNoAxeViolations();

    cleanup();
    await renderApp({ snapshot: snapshot([caption("seg-1", 2, 4, paused)], "observing") });
    fireEvent.click(screen.getByRole("button", { name: "Recover missed moment" }));
    const none = within(screen.getByRole("region", { name: /Missed moment/ })).getByRole("button", { name: "Go to video time" });
    expect(document.getElementById(none.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
      "None of the captions in this window has a confirmed video time.",
    );
  });

  it("navigates from the opened live transcript and from search results using media-sourced blocks", async () => {
    const source = "http://127.0.0.1:5173/";
    const document_: AccessibleDocument = {
      schemaVersion: 1,
      id: "captions-session:s",
      title: "Captions — Demo",
      createdAt: "2026-11-25T00:00:00.000Z",
      updatedAt: "2026-11-25T00:00:00.000Z",
      blocks: [
        { id: "s:caption:seg-1", kind: "caption", text: "Light travels.", source: { sourceUrl: source, sourceType: "media", startSeconds: 11.6, endSeconds: 13.6 } },
        { id: "s:caption:seg-2", kind: "caption", text: "Light bends.", source: { sourceUrl: source, sourceType: "transcript", startSeconds: 4, endSeconds: 7 } },
      ],
    };
    const onNavigate = vi.fn();
    render(
      <TranscriptLibrary
        archive={{ sessions: [], omittedSessionCount: 0, saveIssue: null, listIssue: null }}
        openDocumentId={document_.id}
        opened={{ document: document_, bookmarks: [], status: "active" }}
        notice={null}
        onOpen={vi.fn()}
        onClose={vi.fn()}
        onAddBookmark={vi.fn()}
        onRemoveBookmark={vi.fn()}
        reducedMotion
        sourceNavigation={{ documentId: document_.id, availability: "available", onNavigate, status: "" }}
      />,
    );
    expect(screen.getByText("Video 0:11–0:14")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Go to 0:11 in video" }));
    expect(onNavigate).toHaveBeenCalledWith("s:caption:seg-1");
    const disabled = screen.getByRole("button", { name: "Go to video time" });
    expect(document.getElementById(disabled.getAttribute("aria-describedby") ?? "")?.textContent).toContain("without a confirmed video time");

    fireEvent.change(screen.getByLabelText(/Words to find/), { target: { value: "light" } });
    fireEvent.submit(screen.getByRole("search"));
    const results = screen.getByRole("list", { name: "Search results" });
    fireEvent.click(within(results).getByRole("button", { name: "Go to 0:11 in video" }));
    expect(onNavigate).toHaveBeenCalledTimes(2);
    await expectNoAxeViolations();
  });
});
