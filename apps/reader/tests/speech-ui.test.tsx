// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AccessibleDocument } from "@accessibility/core";
import axe from "axe-core";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ReaderPageState } from "../src/reader/open-request";
import { ReaderApp as ReaderAppWithStore } from "../src/reader/reader-app";
import { SPEECH_STORAGE_KEY } from "../src/reader/reader-preferences";
import type { SpeechSynthesisPort } from "../src/speech/speech-port";
import { voicePreferenceOf } from "../src/speech/voice-selection";
import { FakeSpeechPort, LOCAL_EN, LOCAL_EN_GB, NETWORK_EN } from "./support/fake-speech";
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
  { id: "article:4", kind: "paragraph", text: "Audio is captured, then captions appear.", source: WEB },
]);
const TRANSCRIPT = makeDocument("transcript", "Lecture transcript", [
  { id: "t:1", kind: "caption", text: "Welcome to the lecture.", source: { ...MEDIA, startSeconds: 0, endSeconds: 4 } },
  { id: "t:2", kind: "gap", text: "", source: { ...MEDIA, startSeconds: 4, endSeconds: 9 } },
  { id: "t:3", kind: "caption", text: "Today we study captions.", source: { ...MEDIA, startSeconds: 9, endSeconds: 12 } },
]);

function ReaderApp({ document: doc, port }: { readonly document: AccessibleDocument; readonly port: SpeechSynthesisPort | null }) {
  const [store] = useState(testPreferenceStore);
  const [library] = useState(() => testLibrary());
  const state: ReaderPageState = { status: "opened", sourceTabId: 1, content: { status: "ready", choices: [{ mode: "article", document: doc }] } };
  return <ReaderAppWithStore state={state} preferenceStore={store} library={library} speechPort={port} />;
}

const status = (): string => screen.getByRole("status").textContent ?? "";
const alertText = (): string => screen.getByRole("alert").textContent ?? "";
const button = (name: string): HTMLElement => screen.getByRole("button", { name });
const current = (): string[] => Array.from(document.querySelectorAll('[aria-current="true"]'), (element) => element.getAttribute("data-block-id") ?? "");
const voiceSelect = (): HTMLSelectElement => screen.getByRole("combobox", { name: "Voice" });
const description = (element: HTMLElement): string =>
  (element.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent ?? "")
    .join(" ");

describe("read-aloud controls (R-5, R-9)", () => {
  it("starts only on Play, highlights the spoken block without moving focus and announces state changes", async () => {
    const port = new FakeSpeechPort([LOCAL_EN, NETWORK_EN]);
    render(<ReaderApp document={ARTICLE} port={port} />);
    expect(screen.getByRole("heading", { level: 2, name: "Read aloud" })).toBeTruthy();
    expect(port.utterances).toEqual([]);
    expect(button("Pause").getAttribute("aria-disabled")).toBe("true");

    const play = button("Play");
    play.focus();
    fireEvent.click(play);
    expect(port.spoken).toEqual(["How Live Captions Work"]);
    expect(port.current?.request).toMatchObject({ voiceURI: LOCAL_EN.voiceURI, rate: 1 });
    expect(status()).toBe("Reading aloud.");
    expect(current()).toEqual(["article:1"]);

    act(() => port.finishCurrent());
    expect(current()).toEqual(["article:2"]);
    expect(document.activeElement).toBe(play);
    // Advancing is not announced; the state text shows where speech is.
    expect(status()).toBe("Reading aloud.");
    expect(screen.getByText("Reading block 2 of 4.")).toBeTruthy();

    const pause = button("Pause");
    pause.focus();
    fireEvent.click(pause);
    expect(status()).toBe("Paused.");
    expect(port.current).toBeUndefined();
    expect(document.activeElement).toBe(pause);
    fireEvent.click(button("Resume"));
    expect(status()).toBe("Resumed.");
    expect(port.spoken.at(-1)).toBe("Live captions turn speech into text.");

    // Next block while speaking restarts speech there.
    fireEvent.click(button("Next block"));
    expect(port.spoken.at(-1)).toBe("From sound to text");
    expect(current()).toEqual(["article:3"]);

    fireEvent.click(button("Stop"));
    expect(status()).toBe("Stopped.");
    expect(port.current).toBeUndefined();
    expect(screen.getByText("Stopped at block 3 of 4.")).toBeTruthy();
    // An unavailable control keeps focus and explains itself.
    const stop = button("Stop");
    expect(stop.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(stop);
    expect(status()).toBe("Speech is not playing.");
    await expectNoAxeViolations();
  });

  it("reads to the end of the document and announces it", () => {
    const port = new FakeSpeechPort();
    render(<ReaderApp document={ARTICLE} port={port} />);
    fireEvent.click(button("Next block"));
    fireEvent.click(button("Next block"));
    fireEvent.click(button("Next block"));
    fireEvent.click(button("Play"));
    expect(port.spoken).toEqual(["From sound to text"]);
    act(() => port.finishCurrent());
    act(() => port.finishCurrent());
    expect(status()).toBe("Finished reading the document.");
    expect(current()).toEqual(["article:4"]);
  });

  it("speaks caption blocks and announces gaps in imported transcripts", () => {
    const port = new FakeSpeechPort();
    render(<ReaderApp document={TRANSCRIPT} port={port} />);
    fireEvent.click(button("Play"));
    act(() => port.finishCurrent());
    act(() => port.finishCurrent());
    expect(port.spoken).toEqual(["Welcome to the lecture.", "Missing content from 0:04 to 0:09.", "Today we study captions."]);
  });

  it("shows engine errors in the alert region and recovers on Play", () => {
    const port = new FakeSpeechPort();
    render(<ReaderApp document={ARTICLE} port={port} />);
    fireEvent.click(button("Play"));
    act(() => port.current?.fail("synthesis-failed"));
    expect(alertText()).toMatch(/speech engine reported an error \(synthesis-failed\)/u);
    fireEvent.click(button("Play"));
    expect(alertText()).toBe("");
    expect(port.current?.request.text).toBe("How Live Captions Work");
  });

  it("says so when the browser has no speech synthesis", async () => {
    render(<ReaderApp document={ARTICLE} port={null} />);
    expect(screen.getByText("Reading aloud is not available in this browser.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Play" })).toBeNull();
    await expectNoAxeViolations();
  });
});

describe("speech lifecycle (R-5)", () => {
  it("cancels speech when the document changes, the page is hidden for closing, or Reader unmounts", () => {
    const port = new FakeSpeechPort();
    const view = render(<ReaderApp document={ARTICLE} port={port} />);
    fireEvent.click(button("Play"));
    view.rerender(<ReaderApp document={TRANSCRIPT} port={port} />);
    expect(port.cancelCount).toBe(1);
    expect(port.current).toBeUndefined();
    expect(screen.getByText("Not reading. Play starts at the current block.")).toBeTruthy();

    fireEvent.click(button("Play"));
    expect(port.current?.request.text).toBe("Welcome to the lecture.");
    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(port.cancelCount).toBe(2);
    expect(port.current).toBeUndefined();

    fireEvent.click(button("Play"));
    view.unmount();
    expect(port.cancelCount).toBe(3);
    expect(port.listenerCount).toBe(0);
  });
});

describe("speech preferences (R-5, R-6, R-10)", () => {
  it("persists speed and voice, applies them immediately and restores them", async () => {
    const port = new FakeSpeechPort([LOCAL_EN, LOCAL_EN_GB]);
    const first = render(<ReaderApp document={ARTICLE} port={port} />);
    fireEvent.click(button("Play"));
    fireEvent.change(screen.getByRole("combobox", { name: "Reading speed" }), { target: { value: "1.5" } });
    expect(status()).toBe("Reading speed 1.5×.");
    expect(port.current?.request).toMatchObject({ text: "How Live Captions Work", rate: 1.5 });
    fireEvent.change(voiceSelect(), { target: { value: LOCAL_EN_GB.voiceURI } });
    expect(status()).toBe("Voice changed to Local British.");
    expect(port.current?.request.voiceURI).toBe(LOCAL_EN_GB.voiceURI);
    await waitFor(async () => {
      const loaded = await testPreferenceStore().load();
      expect(loaded.preferences.speech).toEqual({ rate: 1.5, voice: voicePreferenceOf(LOCAL_EN_GB) });
    });
    first.unmount();

    render(<ReaderApp document={ARTICLE} port={new FakeSpeechPort([LOCAL_EN, LOCAL_EN_GB])} />);
    await waitFor(() => expect(voiceSelect().value).toBe(LOCAL_EN_GB.voiceURI));
    expect((screen.getByRole("combobox", { name: "Reading speed" }) as HTMLSelectElement).value).toBe("1.5");
  });

  it("falls back to a compatible on-device voice and tells the user", async () => {
    window.localStorage.setItem(SPEECH_STORAGE_KEY, JSON.stringify({ version: 1, rate: 1, voice: voicePreferenceOf(LOCAL_EN_GB) }));
    const port = new FakeSpeechPort([NETWORK_EN, LOCAL_EN]);
    render(<ReaderApp document={ARTICLE} port={port} />);
    const message = "Your saved voice “Local British” is not available. Reading with “Local English”, an on-device voice, instead.";
    await waitFor(() => expect(status()).toBe(message));
    expect(voiceSelect().value).toBe(LOCAL_EN.voiceURI);
    expect(description(voiceSelect())).toBe(message);
    fireEvent.click(button("Play"));
    expect(port.current?.request.voiceURI).toBe(LOCAL_EN.voiceURI);
    // The saved choice is kept, so it is used again when the voice returns.
    act(() => port.setVoices([NETWORK_EN, LOCAL_EN, LOCAL_EN_GB]));
    expect(voiceSelect().value).toBe(LOCAL_EN_GB.voiceURI);
    expect(port.current?.request.voiceURI).toBe(LOCAL_EN_GB.voiceURI);
  });

  it("never uses a network voice without an explicit choice and warns when one is chosen", async () => {
    const port = new FakeSpeechPort([]);
    render(<ReaderApp document={ARTICLE} port={port} />);
    expect(description(voiceSelect())).toBe("No voices are available yet. Your browser may still be loading them.");
    // Voices load asynchronously; only a network voice appears.
    act(() => port.setVoices([NETWORK_EN]));
    expect(voiceSelect().value).toBe("");
    expect(description(voiceSelect())).toMatch(/No on-device voice for this language is available\./u);
    fireEvent.click(button("Play"));
    expect(port.utterances).toEqual([]);
    expect(alertText()).toMatch(/Reading aloud needs a voice\./u);

    fireEvent.change(voiceSelect(), { target: { value: NETWORK_EN.voiceURI } });
    expect(status()).toBe("Voice changed to Network English. This network voice sends the text being read to an online speech service.");
    expect(description(voiceSelect())).toBe("This is a network voice: the text being read is sent to an online speech service.");
    fireEvent.click(button("Play"));
    expect(port.current?.request.voiceURI).toBe(NETWORK_EN.voiceURI);
    expect(alertText()).toBe("");
    await expectNoAxeViolations();
  });
});

describe("speech preference store (R-6)", () => {
  it("rejects invalid speech settings and reports an unreadable record without losing other preferences", async () => {
    const store = testPreferenceStore();
    expect(await store.saveSpeech({ rate: 2.5, voice: null })).toEqual({ ok: false, reason: "invalid" });
    expect(await store.saveSpeech({ rate: 0.5, voice: voicePreferenceOf(NETWORK_EN) })).toEqual({ ok: true });
    expect((await store.load()).preferences.speech).toEqual({ rate: 0.5, voice: voicePreferenceOf(NETWORK_EN) });
    expect(await store.saveContentWidth(40)).toEqual({ ok: true });
    window.localStorage.setItem(SPEECH_STORAGE_KEY, JSON.stringify({ version: 1, rate: "fast", voice: null }));
    const loaded = await store.load();
    expect(loaded.issues).toEqual(["speech_unreadable"]);
    expect(loaded.preferences).toMatchObject({ contentWidth: 40, speech: { rate: 1, voice: null } });
  });
});
