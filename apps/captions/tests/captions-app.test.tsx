// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AccessView } from "../src/access/access-state";
import { CaptionsApp, type CaptionsAppProps } from "../src/captions/captions-app";
import { DEFAULT_CAPTION_PREFERENCES, type CaptionPreferences } from "../src/captions/preferences-model";
import { createCaptionPreferencesStore, type CaptionPreferencesStore } from "../src/captions/preferences-store";
import type { SessionSnapshot } from "../src/protocol/runtime-messages";
import type { CaptionSegment, TranscriptEntry } from "../src/transcript/transcript-reducer";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const READY: AccessView = { status: "ready", expiresAt: Date.now() + 3_600_000 };
const caption = (id: string, startSeconds: number, endSeconds: number, text = `Caption ${id}.`): TranscriptEntry => ({
  kind: "caption",
  id: `s:caption:${id}`,
  segmentId: id,
  revision: 1,
  text,
  range: { startSeconds, endSeconds },
});
const gap: TranscriptEntry = {
  kind: "gap",
  id: "s:gap:20-24",
  text: "Audio unavailable from 0:20 to 0:24",
  range: { startSeconds: 20, endSeconds: 24 },
  reasons: ["buffer_overflow"],
};
const interim = (text: string): CaptionSegment => ({ segmentId: "live", revision: 2, text, range: { startSeconds: 70, endSeconds: 72 } });

const stoppedSnapshot: SessionSnapshot = {
  state: { phase: "stopped", reason: null },
  transcript: { sessionId: null, interim: [], entries: [], omittedEntryCount: 0 },
};
const streaming = (entries: readonly TranscriptEntry[], live: readonly CaptionSegment[] = []): SessionSnapshot => ({
  state: { phase: "streaming", sessionId: "s", tabId: 1 },
  transcript: { sessionId: "s", interim: live, entries, omittedEntryCount: 0 },
});

function memoryStore(initial?: CaptionPreferences): CaptionPreferencesStore & { saved: CaptionPreferences[] } {
  const items = new Map<string, unknown>(initial === undefined ? [] : [["captions.preferences", initial]]);
  const saved: CaptionPreferences[] = [];
  const store = createCaptionPreferencesStore({
    get: (key) => Promise.resolve(items.has(key) ? { [key]: items.get(key) } : {}),
    set: (next) => {
      for (const [key, value] of Object.entries(next)) {
        items.set(key, value);
        saved.push(value as CaptionPreferences);
      }
      return Promise.resolve();
    },
  });
  return Object.assign(store, { saved });
}

async function renderApp(overrides: Partial<CaptionsAppProps> = {}) {
  const props: CaptionsAppProps = {
    snapshot: stoppedSnapshot,
    access: READY,
    preferencesStore: memoryStore(),
    onSubmitAccessCode: vi.fn(),
    onStart: vi.fn(() => Promise.resolve()),
    onStop: vi.fn(),
    systemReducedMotion: false,
    ...overrides,
  };
  const view = render(<CaptionsApp {...props} />);
  await act(async () => {}); // let the preferences load settle
  return { ...view, props, rerenderWith: (next: Partial<CaptionsAppProps>) => view.rerender(<CaptionsApp {...props} {...next} />) };
}

async function expectNoAxeViolations(): Promise<void> {
  const results = await axe.run(document.body, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
    // jsdom computes no layout or colours; caption pair contrast is checked in caption-preferences.test.ts.
    rules: { "color-contrast": { enabled: false } },
  });
  expect(results.violations.map((violation) => `${violation.id}: ${violation.help}`)).toEqual([]);
}

/** True when `element` or an ancestor would announce its changes. */
function insideLiveRegion(element: Element): boolean {
  for (let node: Element | null = element; node !== null; node = node.parentElement) {
    const live = node.getAttribute("aria-live");
    if (live !== null) return live !== "off";
    if (["log", "status", "alert"].includes(node.getAttribute("role") ?? "")) return true;
  }
  return false;
}

describe("Captions side panel (C-1, C-6, C-11)", () => {
  it("has no axe violations and focuses the application heading when stopped", async () => {
    await renderApp();
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: "Captions" }));
    expect(screen.getByText(/^Stopped\./)).toBeTruthy();
    const recover = screen.getByRole("button", { name: "Recover missed moment" });
    expect(recover.getAttribute("aria-disabled")).toBe("true");
    expect(recover.getAttribute("aria-describedby")).toBeTruthy();
    await expectNoAxeViolations();
  });

  it("leads with the session and the caption stage, and keeps secondary sections closed (Task 15.d)", async () => {
    const { rerenderWith } = await renderApp();
    const header = screen.getByRole("banner");
    expect(within(header).getByRole("heading", { level: 1, name: "Captions" })).toBeTruthy();
    expect(within(header).getByText("Off").textContent).toBe("Session: Off");
    expect(screen.getByText("Captions will appear here after you choose Start captions.")).toBeTruthy();
    // The disclosure is visible before the first Start, next to the consent checkbox.
    const session = screen.getByRole("region", { name: "Session" });
    expect(within(session).getByRole("heading", { name: "Before you start" })).toBeTruthy();
    expect(within(session).getByText(/does not save a raw recording/u)).toBeTruthy();
    // Stopped: Start is the dominant (primary) action; Stop is unavailable and secondary.
    const start = screen.getByRole("button", { name: "Start captions" });
    const stop = screen.getByRole("button", { name: "Stop captions" });
    expect(start.className).toContain("a11y-button--primary");
    expect(stop.className).toContain("a11y-button--secondary");
    expect(stop.getAttribute("aria-disabled")).toBe("true");
    for (const name of ["Saved transcripts", "Caption display"]) {
      const region = screen.getByRole("region", { name });
      const details = region.querySelector("details");
      expect(details?.open).toBe(false);
      expect(details?.querySelector("summary h2")?.textContent).toBe(name);
    }

    rerenderWith({ snapshot: streaming([]) });
    expect(within(header).getByText("Live").textContent).toBe("Session: Live");
    expect(screen.getByText("Listening…")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Stop captions" }).className).toContain("a11y-button--danger");
    expect(screen.getByRole("button", { name: "Start captions" }).getAttribute("aria-disabled")).toBe("true");
    await expectNoAxeViolations();
  });

  it("keeps the existing Start rules: access first, then consent, then start", async () => {
    const onStart = vi.fn(() => Promise.resolve());
    const { rerenderWith } = await renderApp({ access: { status: "none", reason: null }, onStart });
    fireEvent.click(screen.getByRole("button", { name: "Start captions" }));
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Access code" }));
    rerenderWith({ access: READY, onStart });
    fireEvent.click(screen.getByRole("button", { name: "Start captions" }));
    const consent = screen.getByRole("checkbox", { name: /audio will be sent/ });
    expect(document.activeElement).toBe(consent);
    expect(onStart).not.toHaveBeenCalled();
    fireEvent.click(consent);
    fireEvent.click(screen.getByRole("button", { name: "Start captions" }));
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it("asks consent before capture and keeps the waking session compact (Task 15.c)", async () => {
    const { rerenderWith } = await renderApp();
    expect(screen.getByRole("checkbox", { name: "I understand that this tab's audio will be sent to the caption service." })).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: /gateway/i })).toBeNull();
    rerenderWith({ snapshot: { ...stoppedSnapshot, state: { phase: "requesting", sessionId: "s", tabId: 1, waking: true } } });
    const session = screen.getByRole("region", { name: "Session" });
    expect(within(session).queryByRole("checkbox", { name: /audio will be sent/u })).toBeNull();
    expect(within(session).getByRole("status").textContent).toBe("Status: Starting the caption service. This can take up to a minute.");
    expect(screen.getByRole("button", { name: "Stop captions" }).getAttribute("aria-disabled")).toBe("false");
    await expectNoAxeViolations();
  });

  it("shows reconnecting and failed states in text", async () => {
    const { rerenderWith } = await renderApp({ snapshot: { ...streaming([]), state: { phase: "reconnecting", sessionId: "s", tabId: 1 } } });
    expect(screen.getByText(/^Reconnecting:/)).toBeTruthy();
    rerenderWith({
      snapshot: {
        ...streaming([]),
        state: { phase: "failed", sessionId: "s", tabId: 1, reason: { kind: "error", failure: { code: "socket_failed", diagnostic: "" } } },
      },
    });
    expect(screen.getByText(/^Captions stopped with an error/)).toBeTruthy();
    const alerts = screen.getAllByRole("alert").map((alert) => alert.textContent).join(" ");
    expect(alerts).toMatch(/could not open its connection to the caption service/);
  });

  it("shows provisional text distinctly without announcing it, while finals and gaps go to the log", async () => {
    const { container } = await renderApp({ snapshot: streaming([caption("a", 0, 4), gap], [interim("Welcome to")]) });
    const provisional = screen.getByText("Welcome to");
    expect(provisional.closest(".interim")?.textContent).toBe("Provisional: Welcome to");
    expect(insideLiveRegion(provisional)).toBe(false);
    expect(container.querySelector('[data-testid="provisional-announcer"]')).toBeNull();
    const log = screen.getByRole("log", { name: "Final captions" });
    expect(within(log).getByText("Caption a.")).toBeTruthy();
    expect(within(log).getByText(/Audio unavailable from 0:20 to 0:24/).textContent).toMatch(/^Gap: /);
    expect(document.activeElement?.tagName).toBe("H1");
    await expectNoAxeViolations();
  });

  it("announces provisional text politely only when the user opts in", async () => {
    await renderApp({
      snapshot: streaming([], [interim("Welcome to")]),
      preferencesStore: memoryStore({ ...DEFAULT_CAPTION_PREFERENCES, announceProvisional: true }),
    });
    const announcer = screen.getByTestId("provisional-announcer");
    expect(announcer.getAttribute("aria-live")).toBe("polite");
    expect(announcer.textContent).toBe("Provisional: Welcome to");
    expect((screen.getByRole("checkbox", { name: "Announce provisional captions" }) as HTMLInputElement).checked).toBe(true);
  });

  it("applies and saves a preference change while focus stays on the control", async () => {
    const store = memoryStore();
    const { container } = await renderApp({ preferencesStore: store });
    const colours = screen.getByRole("combobox", { name: "Caption colours" });
    colours.focus();
    fireEvent.change(colours, { target: { value: "yellow-on-black" } });
    await act(async () => {});
    expect(document.activeElement).toBe(colours);
    expect(store.saved.at(-1)?.colourPairId).toBe("yellow-on-black");
    const main = container.querySelector("main");
    expect(main?.style.getPropertyValue("--caption-fg")).toBe("#ffff00");
    const motion = screen.getByRole("checkbox", { name: "Reduce motion" });
    fireEvent.click(motion);
    await act(async () => {});
    expect(main?.getAttribute("data-reduce-motion")).toBe("true");
  });
});

describe("Caption access code field (C-3)", () => {
  const CODE = "invite-code-7";
  const NO_ACCESS: AccessView = { status: "none", reason: null };
  const accessField = (): HTMLInputElement => screen.getByRole("textbox", { name: "Access code" });
  const unlock = (): void => {
    fireEvent.click(screen.getByRole("button", { name: "Unlock captions" }));
  };
  const fieldErrorText = (): string | null => {
    const errorId = accessField().getAttribute("aria-describedby")?.split(" ").find((id) => id.endsWith("-error"));
    return errorId === undefined ? null : (document.getElementById(errorId)?.textContent ?? null);
  };

  it("keeps the typed code while it is checked and after a failure, so a retry is one Unlock activation", async () => {
    const onSubmitAccessCode = vi.fn();
    const { rerenderWith } = await renderApp({ access: NO_ACCESS, onSubmitAccessCode });
    fireEvent.change(accessField(), { target: { value: CODE } });
    unlock();
    expect(onSubmitAccessCode).toHaveBeenCalledExactlyOnceWith(CODE);
    expect(accessField().value).toBe(CODE);

    for (const [index, reason] of (["gateway_unreachable", "invalid_access_code"] as const).entries()) {
      rerenderWith({ access: { status: "exchanging" }, onSubmitAccessCode });
      expect(accessField().value).toBe(CODE);
      unlock(); // ignored while the code is being checked
      expect(onSubmitAccessCode).toHaveBeenCalledTimes(index + 1);

      rerenderWith({ access: { status: "none", reason }, onSubmitAccessCode });
      expect(accessField().value).toBe(CODE);
      expect(accessField().getAttribute("aria-invalid")).toBe("true");
      if (reason === "gateway_unreachable") expect(fieldErrorText()).toMatch(/wait a minute, then choose Unlock captions again/);

      unlock(); // the retry: no re-typing
      expect(onSubmitAccessCode).toHaveBeenCalledTimes(index + 2);
      expect(onSubmitAccessCode).toHaveBeenLastCalledWith(CODE);
      expect(accessField().value).toBe(CODE);
    }
  });

  it("says the caption service is starting while Unlock waits, keeps Unlock disabled and the code typed (Task 15.c)", async () => {
    const onSubmitAccessCode = vi.fn();
    const { rerenderWith } = await renderApp({ access: NO_ACCESS, onSubmitAccessCode });
    fireEvent.change(accessField(), { target: { value: CODE } });
    unlock();
    rerenderWith({ access: { status: "exchanging" }, onSubmitAccessCode });
    rerenderWith({ access: { status: "exchanging", waking: true }, onSubmitAccessCode });

    const region = screen.getByRole("region", { name: "Caption access" });
    const status = within(region).getByRole("status");
    expect(status.textContent).toBe("Starting the caption service. This can take up to a minute.");
    const button = screen.getByRole("button", { name: "Unlock captions" });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    unlock(); // ignored while the service starts
    expect(onSubmitAccessCode).toHaveBeenCalledTimes(1);
    expect(accessField().value).toBe(CODE);
    expect(fieldErrorText()).toBeNull();
    await expectNoAxeViolations();
  });

  it("clears the code when access becomes ready and then focuses the consent checkbox", async () => {
    const onSubmitAccessCode = vi.fn();
    const { rerenderWith } = await renderApp({ access: NO_ACCESS, onSubmitAccessCode });
    fireEvent.change(accessField(), { target: { value: CODE } });
    unlock();
    rerenderWith({ access: { status: "exchanging" }, onSubmitAccessCode });
    rerenderWith({ access: READY, onSubmitAccessCode });
    await act(async () => {});

    expect(screen.queryByRole("textbox", { name: "Access code" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("checkbox", { name: /audio will be sent/ }));

    // When access later lapses, the field returns empty: the code was not kept after ready.
    rerenderWith({ access: { status: "none", reason: "credential_expired" }, onSubmitAccessCode });
    expect(accessField().value).toBe("");
  });
});

describe("Missed-moment recovery (C-13)", () => {
  const initial = [caption("a", 0, 4), gap, caption("b", 30, 34), caption("c", 60, 66)];

  it("freezes the 45-second window, counts newer finals and returns focus to its trigger", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const onSelection = vi.fn();
    const { rerenderWith } = await renderApp({ snapshot: streaming(initial), onRecoverySelectionChange: onSelection });
    const recover = screen.getByRole("button", { name: "Recover missed moment" });
    expect(recover.getAttribute("aria-disabled")).toBe("false");
    fireEvent.click(recover);

    const heading = screen.getByRole("heading", { level: 3, name: /Missed moment/ });
    expect(document.activeElement).toBe(heading);
    expect(heading.textContent).toContain("0:21 to 1:06");
    const radios = screen.getAllByRole("radio");
    // Boundary 66 s: window [21, 66] holds the gap (ends 24), b and c, not a.
    expect(radios.map((radio) => (radio as HTMLInputElement).labels?.[0]?.textContent)).toEqual([
      "0:30–0:340:30 to 0:34 Caption b.",
      "1:00–1:061:00 to 1:06 Caption c.",
    ]);
    expect(screen.getByText(/Audio unavailable from 0:20 to 0:24/)).toBeTruthy();
    expect(screen.queryByText("Caption a.")).toBeNull();
    expect(screen.queryByRole("log")).toBeNull();
    const status = within(screen.getByRole("region", { name: /Missed moment/ })).getByRole("status");
    expect(status.querySelector(".recovery-count__value")?.textContent).toBe("0");
    expect(status.querySelector(".visually-hidden")?.textContent).toBe("No newer caption blocks yet.");

    // Live processing continues: a new final and new provisional text arrive.
    const later = [...initial, caption("d", 66, 70, "Brand new caption.")];
    rerenderWith({ snapshot: streaming(later, [interim("still talking")]), onRecoverySelectionChange: onSelection });
    expect(screen.getByText("still talking")).toBeTruthy();
    expect(screen.queryByText("Brand new caption.")).toBeNull();
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    expect(document.activeElement).toBe(heading);
    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(status.querySelector(".recovery-count__value")?.textContent).toBe("1");
    expect(status.querySelector(".visually-hidden")?.textContent).toBe("1 newer caption block is available.");

    fireEvent.click(radios[1] as HTMLElement);
    expect(onSelection).toHaveBeenLastCalledWith({
      sessionId: "s",
      entryId: "s:caption:c",
      segmentId: "c",
      range: { startSeconds: 60, endSeconds: 66 },
    });

    fireEvent.click(screen.getByRole("button", { name: "Return to live captions" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Recover missed moment" }));
    expect(within(screen.getByRole("log")).getByText("Brand new caption.")).toBeTruthy();
    expect(onSelection).toHaveBeenLastCalledWith(null);
  });

  it("scrolls the recovery heading into view instantly, also without reduced motion", async () => {
    // Regression (Task 14, Chrome 158): a smooth scroll lasted about 2.4 s; a provisional caption
    // above the view that changed height meanwhile left the focused heading above the panel.
    const scrollIntoView = vi.fn();
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    try {
      await renderApp({ snapshot: streaming(initial, [interim("still talking")]) });
      fireEvent.click(screen.getByRole("button", { name: "Recover missed moment" }));
      const heading = screen.getByRole("heading", { level: 3, name: /Missed moment/ });
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView.mock.contexts[0]).toBe(heading);
      expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "instant", block: "start" });
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });

  it("has no axe violations while recovery is open", async () => {
    await renderApp({ snapshot: streaming(initial, [interim("still talking")]) });
    fireEvent.click(screen.getByRole("button", { name: "Recover missed moment" }));
    await expectNoAxeViolations();
  });

  it("does nothing when activated without an active session and a finalized entry", async () => {
    await renderApp({ snapshot: { ...streaming(initial), state: { phase: "stopped", reason: null } } });
    fireEvent.click(screen.getByRole("button", { name: "Recover missed moment" }));
    expect(screen.queryByRole("heading", { name: /Missed moment/ })).toBeNull();
  });
});
