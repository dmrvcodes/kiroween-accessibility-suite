// @vitest-environment jsdom
// Cross-application check (Captions Task 13; C-10, SF-10, R-8): the golden file that Captions'
// real export path produces (`fixtures/captions-export.kiro.json`, compared byte for byte by
// apps/captions/tests/transcript-export.test.ts) imports through Reader's real file import.
// Reader never imports Captions code; the file is the only contract between them.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseBundleText } from "../src/import/bundle-file";
import { blockElementId } from "../src/reader/block-dom";
import { ReaderApp } from "../src/reader/reader-app";
import { resetReaderStorage, testLibrary, testPreferenceStore, testStorage } from "./support/preference-store";

// A path string: jsdom replaces the global URL class, which node:fs rejects.
const readGolden = (): string => readFileSync(join(import.meta.dirname, "../../../fixtures/captions-export.kiro.json"), "utf8");
const TITLE = "Captions — Demo lesson — 2026-11-24 09:00 UTC";
const BLOCK_IDS = ["session-1:caption:seg-1", "session-1:gap:3-7", "session-1:caption:seg-2", "session-1:caption:c1:seg-1"];

beforeEach(() => {
  document.documentElement.lang = "en";
  window.history.replaceState(null, "", "/reader.html");
});
afterEach(async () => {
  cleanup();
  await resetReaderStorage();
});

describe("importing the Captions export golden file (C-10, SF-10)", () => {
  it("validates as a Captions bundle with its resume target", () => {
    const parsed = parseBundleText(readGolden());
    if (!parsed.ok) throw new Error(`golden file rejected: ${parsed.error.kind}`);
    expect(parsed.bundle.sourceApp).toBe("captions");
    expect(parsed.bundle.document.blocks.map((block) => block.id)).toEqual(BLOCK_IDS);
    expect(parsed.bundle.resumeTarget).toEqual({ blockId: "session-1:caption:c1:seg-1" });
  });

  it("renders blocks in order with time ranges, lists the bookmark and offers the resume point", async () => {
    const storage = testStorage();
    render(<ReaderApp state={{ status: "direct" }} preferenceStore={testPreferenceStore(storage)} library={testLibrary(storage)} speechPort={null} />);
    await screen.findByText(/No saved documents yet/u);
    const input = document.querySelector<HTMLInputElement>('input[type="file"]');
    if (input === null) throw new Error("No file input.");
    fireEvent.change(input, { target: { files: [new File([readGolden()], "captions-2026-11-24-demo-lesson.kiro.json", { type: "application/json" })] } });
    const heading = await screen.findByRole("heading", { level: 1, name: `Reader: ${TITLE}` });
    await waitFor(() => expect(document.activeElement).toBe(heading));

    const article = screen.getByRole("article", { name: TITLE });
    expect(Array.from(article.querySelectorAll("[data-block-id]"), (element) => element.getAttribute("data-block-id"))).toEqual(BLOCK_IDS);
    expect(document.getElementById(blockElementId("session-1:caption:seg-2"))?.textContent).toBe(
      "Recording time 0:07 to 0:09Plants turn light into chemical energy.",
    );
    expect(document.getElementById(blockElementId("session-1:gap:3-7"))?.textContent).toBe(
      "Missing contentRecording time 0:03 to 0:07Audio unavailable from 0:03 to 0:07",
    );
    expect(await screen.findByRole("button", { name: "Energy" })).toBeTruthy();

    const resume = screen.getByRole("region", { name: "Resume point" });
    const action = within(resume).getByRole("button", { name: "Continue from 0:12: Chlorophyll absorbs red and blue light." });
    expect(document.getElementById(action.getAttribute("aria-describedby") ?? "")?.textContent).toContain(
      "Block 4 of 4, Recording time 0:12 to 0:15.",
    );
    fireEvent.click(action);
    expect(document.activeElement).toBe(document.getElementById(blockElementId("session-1:caption:c1:seg-1")));
  });
});
