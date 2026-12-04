// @vitest-environment jsdom
// Importing a Captions transcript in the Reader page (R-8, R-9, SF-10) over real fake-indexeddb storage.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ApplicationStorage } from "@accessibility/browser";
import type { AccessibleDocument, TransferBundleV1 } from "@accessibility/core";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_IMPORT_FILE_BYTES } from "../src/import/bundle-file";
import { blockElementId } from "../src/reader/block-dom";
import { IMPORT_BUTTON_NAME, IMPORT_HINT } from "../src/reader/import-control";
import type { ReaderPageState } from "../src/reader/open-request";
import { ReaderApp } from "../src/reader/reader-app";
import { FakeSpeechPort } from "./support/fake-speech";
import { bundleJson, CAPTION_BLOCKS, captionsBundle, captionsDocument, CAPTIONS_DOCUMENT_ID, CAPTIONS_PREFERENCES } from "./support/captions-bundle";
import { resetReaderStorage, testLibrary, testPreferenceStore, testStorage } from "./support/preference-store";

beforeEach(() => {
  document.documentElement.lang = "en";
  window.history.replaceState(null, "", "/reader.html");
});
afterEach(async () => {
  Reflect.deleteProperty(navigator, "clipboard");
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

const TITLE = captionsDocument().title;
const READER_PROFILE = { fontScale: 1.25, lineHeight: 1.6, theme: "high-contrast", reduceMotion: false } as const;

function renderReader(state: ReaderPageState = { status: "direct" }, storage: ApplicationStorage = testStorage(), port: FakeSpeechPort | null = null) {
  return render(<ReaderApp state={state} preferenceStore={testPreferenceStore(storage)} library={testLibrary(storage)} speechPort={port} />);
}

const status = (): string => screen.getByRole("status").textContent ?? "";
const alertText = (): string => screen.getByRole("alert").textContent ?? "";
const importButton = (): HTMLElement => screen.getByRole("button", { name: IMPORT_BUTTON_NAME });
const fileInput = (): HTMLInputElement => {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (input === null) throw new Error("No file input.");
  return input;
};
const current = (): string[] => Array.from(document.querySelectorAll('[aria-current="true"]'), (element) => element.getAttribute("data-block-id") ?? "");

function jsonFile(text: string, name = "transcript.json"): File {
  return new File([text], name, { type: "application/json" });
}

function choose(file: File): void {
  fireEvent.change(fileInput(), { target: { files: [file] } });
}

async function importFile(file: File): Promise<void> {
  choose(file);
  await screen.findByRole("heading", { level: 1, name: `Reader: ${TITLE}` });
}

/** Everything a user could read back from Reader's database. */
async function readableState(storage: ApplicationStorage) {
  const documents = await storage.documents.list();
  if (!documents.ok) throw new Error("list failed");
  const bookmarks = await Promise.all(documents.value.map((doc) => storage.bookmarks.listByDocument(doc.id)));
  return { documents: documents.value, bookmarks, preferences: await storage.preferences.get(), metadata: await storage.database.metadata.toArray() };
}

/** A saved article with a bookmark and a Reader preference profile, as existing local data. */
async function seedExistingData(storage: ApplicationStorage): Promise<AccessibleDocument> {
  const source = { sourceUrl: "https://lesson.example/article", sourceType: "web-page" } as const;
  const article: AccessibleDocument = {
    schemaVersion: 1,
    id: "article",
    title: "How Live Captions Work",
    createdAt: "2026-11-24T08:00:00.000Z",
    updatedAt: "2026-11-24T08:00:00.000Z",
    blocks: [{ id: "article:1", kind: "paragraph", text: "Live captions turn speech into text.", source }],
  };
  expect((await storage.documents.put(article)).ok).toBe(true);
  expect((await storage.bookmarks.put({ id: "local-bookmark", documentId: "article", blockId: "article:1", createdAt: "2026-11-24T08:05:00.000Z" })).ok).toBe(true);
  expect((await storage.preferences.save(READER_PROFILE)).ok).toBe(true);
  return article;
}

const reversedBundle = (): TransferBundleV1 => {
  const bundle = captionsBundle();
  return { ...bundle, document: { ...bundle.document, blocks: [...bundle.document.blocks].reverse() } };
};

describe("importing a Captions transcript (R-8, SF-10)", () => {
  it("offers a labelled JSON file picker in the saved-documents view and the header", async () => {
    renderReader();
    await screen.findByText(/No saved documents yet/u);
    const button = importButton();
    expect(button.getAttribute("aria-describedby")).toBe("reader-import-hint");
    expect(document.getElementById("reader-import-hint")?.textContent).toBe(IMPORT_HINT);
    expect(IMPORT_HINT).toContain("up to 5 MB");
    expect(fileInput().accept).toBe("application/json,.json");
    expect(fileInput().tabIndex).toBe(-1);
    await expectNoAxeViolations();
  });

  it("pastes a validated Captions bundle and opens its resume point", async () => {
    const readText = vi.fn().mockResolvedValue(bundleJson());
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { readText } });
    renderReader();
    const paste = screen.getByRole("button", { name: "Paste Captions transcript" });
    fireEvent.click(paste);
    expect(readText).toHaveBeenCalledOnce();
    expect(await screen.findByRole("heading", { level: 1, name: `Reader: ${TITLE}` })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Resume point" })).toBeTruthy();
    await expectNoAxeViolations();
  });

  it("rejects unrelated clipboard content without changing saved documents", async () => {
    const storage = testStorage();
    await seedExistingData(storage);
    const before = await readableState(storage);
    const readText = vi.fn().mockResolvedValue("some unrelated copied text");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { readText } });
    renderReader({ status: "direct" }, storage);
    fireEvent.click(screen.getByRole("button", { name: "Paste Captions transcript" }));
    await waitFor(() => expect(alertText()).toMatch(/not a JSON file/u));
    expect(await readableState(storage)).toEqual(before);
  });

  it("imports, renders captions chronologically with discoverable time ranges, and offers the resume point without moving focus", async () => {
    const storage = testStorage();
    await seedExistingData(storage);
    const port = new FakeSpeechPort();
    renderReader({ status: "direct" }, storage, port);
    await screen.findByText(/1 saved document/u);
    importButton().focus();
    await importFile(jsonFile(bundleJson(reversedBundle())));

    const heading = screen.getByRole("heading", { level: 1, name: `Reader: ${TITLE}` });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(status()).toBe(
      `Imported “${TITLE}” from Captions with 4 blocks and 1 bookmark. It is saved in Reader; your Reader preferences were kept. A resume point is available: Block 4 of 4, Recording time 0:12 to 0:15. Choose the Continue button to go there.`,
    );
    expect(window.location.search).toBe(`?document=${encodeURIComponent(CAPTIONS_DOCUMENT_ID)}`);

    // Chronological order (the file listed the blocks backwards), with IDs kept.
    const article = screen.getByRole("article", { name: TITLE });
    expect(Array.from(article.querySelectorAll("[data-block-id]"), (element) => element.getAttribute("data-block-id"))).toEqual(CAPTION_BLOCKS.map((block) => block.id));
    // Time ranges are text inside each block, with machine-readable <time> elements.
    const caption = document.getElementById(blockElementId("s1:caption:seg-2"));
    expect(caption?.textContent).toBe("Recording time 0:07 to 0:09Plants turn light into chemical energy.");
    expect(Array.from(caption?.querySelectorAll("time") ?? [], (time) => time.dateTime)).toEqual(["PT7.2S", "PT9.8S"]);
    expect(document.getElementById(blockElementId("s1:gap:3-7"))?.textContent).toBe("Missing contentRecording time 0:03 to 0:07Audio unavailable from 0:03 to 0:07");
    const source = screen.getByRole("region", { name: "Source information" });
    expect(within(source).getByText("Transcript")).toBeTruthy();
    expect(within(source).getByText("Imported from Captions")).toBeTruthy();
    expect(within(source).getByText("Recording time counts from the start of the Captions recording.")).toBeTruthy();
    expect(within(source).getByRole("link", { name: /^http:\/\/127\.0\.0\.1:5173\// })).toBeTruthy();

    // The resume point is offered, not applied: no active block and focus stays on the heading.
    const resume = screen.getByRole("region", { name: "Resume point" });
    const action = within(resume).getByRole("button", { name: "Continue from 0:12: Chlorophyll absorbs red and blue light." });
    expect(document.getElementById(action.getAttribute("aria-describedby") ?? "")?.textContent).toBe(
      "The transcript marks where to continue reading. Block 4 of 4, Recording time 0:12 to 0:15.",
    );
    expect(current()).toEqual([]);
    expect(document.activeElement).toBe(heading);
    // The imported bookmark is listed.
    expect(screen.getByRole("button", { name: "Energy" })).toBeTruthy();
    await expectNoAxeViolations();

    // Continue moves position and focus to the block and announces its time range.
    fireEvent.click(action);
    const target = document.getElementById(blockElementId("s1:caption:seg-3"));
    expect(document.activeElement).toBe(target);
    expect(current()).toEqual(["s1:caption:seg-3"]);
    expect(status()).toBe("Moved to the resume point. Block 4 of 4, Recording time 0:12 to 0:15. Chlorophyll absorbs red and blue light.");
    // Play then reads from the resume point with the usual speech controls.
    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    expect(port.spoken).toEqual(["Chlorophyll absorbs red and blue light."]);

    // Bundle preferences were not applied; existing data is still there.
    expect(await storage.preferences.get()).toEqual({ ok: true, value: READER_PROFILE });
    const state = await readableState(storage);
    expect(state.documents.map((doc) => doc.id).sort()).toEqual(["article", CAPTIONS_DOCUMENT_ID]);
    expect(CAPTIONS_PREFERENCES.theme).not.toBe(READER_PROFILE.theme);
  });

  it("still offers the resume point after a reload of the imported document", async () => {
    const storage = testStorage();
    renderReader({ status: "direct" }, storage);
    await importFile(jsonFile(bundleJson()));
    cleanup();
    renderReader({ status: "saved", documentId: CAPTIONS_DOCUMENT_ID }, testStorage());
    const action = await screen.findByRole("button", { name: /^Continue from 0:12: /u });
    expect(current()).toEqual([]);
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1, name: `Reader: ${TITLE}` }));
    fireEvent.click(action);
    expect(document.activeElement).toBe(document.getElementById(blockElementId("s1:caption:seg-3")));
  });

  it("shows no resume point when the bundle has none", async () => {
    const { resumeTarget: _none, ...withoutResume } = captionsBundle();
    renderReader();
    await importFile(jsonFile(bundleJson(withoutResume)));
    expect(status()).not.toContain("resume point");
    expect(screen.queryByRole("region", { name: "Resume point" })).toBeNull();
  });
});

describe("rejected imports leave existing data unchanged (R-8)", () => {
  const bundle = JSON.parse(bundleJson()) as Record<string, unknown>;
  const tampered = structuredClone(bundle) as { document: { blocks: { id: string }[] } };
  tampered.document.blocks[1]!.id = tampered.document.blocks[0]!.id;
  const cases: readonly { readonly name: string; readonly file: () => File; readonly message: RegExp }[] = [
    { name: "an oversized file", file: () => new File([new Uint8Array(MAX_IMPORT_FILE_BYTES + 1)], "big.json"), message: /Reader imports files up to 5 MB, so it did not read it\./u },
    { name: "invalid JSON", file: () => jsonFile("{ not json"), message: /it is not a JSON file\./u },
    { name: "a future version", file: () => jsonFile(JSON.stringify({ ...bundle, schemaVersion: 2 })), message: /made by a newer version of Captions or Reader \(format version 2\)/u },
    { name: "a tampered bundle", file: () => jsonFile(JSON.stringify(tampered)), message: /not a valid Captions transcript \(problem at document\.blocks(\[\d+\])?(\.id)?\)/u },
    {
      name: "a broken resume target",
      file: () => jsonFile(JSON.stringify({ ...bundle, resumeTarget: { blockId: "s1:caption:nowhere" } })),
      message: /refers to a part of the transcript that is not in the file \(at resumeTarget\.blockId\)/u,
    },
  ];

  for (const { name, file, message } of cases) {
    it(`reports ${name} in the alert region without writing`, async () => {
      const storage = testStorage();
      await seedExistingData(storage);
      const before = await readableState(storage);
      renderReader({ status: "direct" }, storage);
      await screen.findByText(/1 saved document/u);
      importButton().focus();
      choose(file());
      await waitFor(() => expect(alertText()).toMatch(message));
      expect(alertText()).toContain("Nothing was imported and your saved documents are unchanged.");
      expect(document.activeElement).toBe(importButton());
      expect(await readableState(storage)).toEqual(before);
      await expectNoAxeViolations();
    });
  }

  it("rejects a bookmark ID owned by another saved document without writing", async () => {
    const storage = testStorage();
    await seedExistingData(storage);
    expect((await storage.bookmarks.put({ id: "captions-bookmark-1", documentId: "article", blockId: "article:1", createdAt: "2026-11-24T08:06:00.000Z" })).ok).toBe(true);
    const before = await readableState(storage);
    renderReader({ status: "direct" }, storage);
    await screen.findByText(/1 saved document/u);
    choose(jsonFile(bundleJson()));
    await waitFor(() => expect(alertText()).toContain("already used by a bookmark of another saved document"));
    expect(await readableState(storage)).toEqual(before);
  });
});

describe("importing a transcript that is already saved", () => {
  async function importTwice(storage: ApplicationStorage): Promise<void> {
    renderReader({ status: "direct" }, storage);
    await importFile(jsonFile(bundleJson()));
    const revised = captionsBundle(captionsDocument({ title: "Captions — Revised lesson", updatedAt: "2026-11-24T09:30:00.000Z" }));
    importButton().focus();
    choose(jsonFile(bundleJson(revised)));
    await screen.findByRole("group", { name: /is already saved in Reader\. Replace the saved copy/u });
  }

  it("asks first; Cancel keeps the saved copy and returns focus to the import button", async () => {
    const storage = testStorage();
    await importTwice(storage);
    const before = await readableState(storage);
    const group = screen.getByRole("group", { name: /is already saved/u });
    expect(within(group).getByText(new RegExp(`^“${TITLE}” is already saved in Reader\\.`, "u"))).toBeTruthy();
    const cancel = within(group).getByRole("button", { name: "Cancel import" });
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    expect(importButton().getAttribute("aria-disabled")).toBe("true");
    await expectNoAxeViolations();
    fireEvent.click(cancel);
    expect(screen.queryByRole("group", { name: /is already saved/u })).toBeNull();
    expect(document.activeElement).toBe(importButton());
    expect(status()).toBe("Import cancelled. The saved copy is unchanged.");
    expect(await readableState(storage)).toEqual(before);
  });

  it("Replace saved copy stores the new version, keeps block IDs and focuses the heading", async () => {
    const storage = testStorage();
    await importTwice(storage);
    fireEvent.click(screen.getByRole("button", { name: "Replace saved copy" }));
    const heading = await screen.findByRole("heading", { level: 1, name: "Reader: Captions — Revised lesson" });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    const saved = await storage.documents.get(CAPTIONS_DOCUMENT_ID);
    expect(saved.ok && saved.value?.title).toBe("Captions — Revised lesson");
    expect(saved.ok && saved.value?.blocks.map((block) => block.id)).toEqual(CAPTION_BLOCKS.map((block) => block.id));
    expect(await storage.bookmarks.listByDocument(CAPTIONS_DOCUMENT_ID)).toMatchObject({ ok: true, value: [{ id: "captions-bookmark-1" }] });
  });
});
