import { normalizeText, type AccessibleDocument } from "@accessibility/core";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { chunkText, MAX_UTTERANCE_LENGTH } from "../src/speech/chunk-text";
import { SpeechController, type SpeechSettings, type SpeechSnapshot, type SpeechStatus } from "../src/speech/speech-controller";
import { speakableBlocks, type SpeakableBlock } from "../src/speech/speakable-blocks";
import { resolveVoice, voicePreferenceOf } from "../src/speech/voice-selection";
import { FakeSpeechPort, LOCAL_EN, LOCAL_EN_GB, LOCAL_FR, NETWORK_EN, voice } from "./support/fake-speech";

describe("chunkText (long utterances)", () => {
  it("keeps short text whole and splits long text at sentence ends", () => {
    expect(chunkText("  One   sentence.\n")).toEqual(["One sentence."]);
    expect(chunkText("")).toEqual([]);
    const first = `${"a".repeat(30)} first.`;
    const second = `“${"b".repeat(30)} second?”`;
    expect(chunkText(`${first} ${second} Third.`, 50)).toEqual([first, `${second} Third.`]);
  });

  it("splits an overlong sentence at word boundaries and never splits a word", () => {
    const word = "x".repeat(25);
    expect(chunkText(`${word} ${word} ${word}.`, 60)).toEqual([`${word} ${word}`, `${word}.`]);
    expect(chunkText(`Short. ${"y".repeat(80)} end`, 30)).toEqual(["Short.", "y".repeat(80), "end"]);
  });

  it("property: chunks rejoin to the normalized text and respect the limit unless one word is longer", () => {
    const token = fc.oneof(
      fc.stringMatching(/^[A-Za-z]{1,12}$/u),
      fc.constantFrom(".", "!", "?", "…", "”", ")", "Mr.", "e.g.", "3.14", "\u00a0", "\t", "\n"),
      fc.stringMatching(/^[a-z]{30,70}$/u),
    );
    const text = fc.array(fc.tuple(token, fc.constantFrom(" ", "  ", "", "\n")), { maxLength: 80 }).map((parts) => parts.map(([t, s]) => t + s).join(""));
    fc.assert(
      fc.property(text, fc.integer({ min: 20, max: MAX_UTTERANCE_LENGTH }), (input, limit) => {
        const chunks = chunkText(input, limit);
        expect(chunks.join(" ")).toBe(normalizeText(input));
        for (const chunk of chunks) {
          expect(chunk).not.toBe("");
          expect(chunk.length <= limit || !chunk.includes(" ")).toBe(true);
        }
      }),
      { numRuns: 400 },
    );
  });
});

const MEDIA = { sourceUrl: "https://lesson.example/video", sourceType: "media" } as const;
const WEB = { sourceUrl: "https://lesson.example/article", sourceType: "web-page" } as const;

describe("speakableBlocks", () => {
  it("speaks caption blocks like article blocks and announces gaps with their time range", () => {
    const doc: AccessibleDocument = {
      schemaVersion: 1,
      id: "t",
      title: "Transcript",
      createdAt: "2026-11-24T08:00:00.000Z",
      updatedAt: "2026-11-24T08:00:00.000Z",
      blocks: [
        { id: "t:1", kind: "caption", text: "Welcome  to the lecture.", source: { ...MEDIA, startSeconds: 0, endSeconds: 4 } },
        { id: "t:2", kind: "gap", text: "", source: { ...MEDIA, startSeconds: 4, endSeconds: 62 } },
        { id: "t:3", kind: "gap", text: "network", source: WEB },
        { id: "t:4", kind: "paragraph", text: "x ".repeat(150), source: WEB },
      ],
    };
    const blocks = speakableBlocks(doc);
    expect(blocks.map((block) => block.blockId)).toEqual(["t:1", "t:2", "t:3", "t:4"]);
    expect(blocks[0]?.chunks).toEqual(["Welcome to the lecture."]);
    expect(blocks[1]?.chunks).toEqual(["Missing content from 0:04 to 1:02."]);
    expect(blocks[2]?.chunks).toEqual(["Missing content."]);
    expect(blocks[3]?.chunks.length).toBe(2);
  });
});

describe("resolveVoice (R-5, R-10)", () => {
  it("uses the saved voice, even a network voice the user chose", () => {
    expect(resolveVoice([LOCAL_EN, NETWORK_EN], voicePreferenceOf(NETWORK_EN), "en")).toEqual({ kind: "preferred", voice: NETWORK_EN });
    // A changed voiceURI still matches by name and language.
    const renamed = { ...LOCAL_EN_GB, voiceURI: "new-uri" };
    expect(resolveVoice([LOCAL_EN, renamed], voicePreferenceOf(LOCAL_EN_GB), "en")).toEqual({ kind: "preferred", voice: renamed });
  });

  it("falls back to a compatible on-device voice for a missing saved voice", () => {
    const missing = voicePreferenceOf(voice({ voiceURI: "gone", name: "Gone", lang: "en-GB" }));
    const otherGb = voice({ voiceURI: "gb-2", lang: "en-GB" });
    expect(resolveVoice([NETWORK_EN, LOCAL_EN, otherGb, LOCAL_EN_GB], missing, "en")).toEqual({ kind: "fallback", voice: otherGb, missing });
    expect(resolveVoice([NETWORK_EN, LOCAL_FR, LOCAL_EN], missing, "en")).toEqual({ kind: "fallback", voice: LOCAL_EN, missing });
    // A saved French voice falls back to the document language when no French voice is left.
    expect(resolveVoice([LOCAL_EN], voicePreferenceOf(voice({ voiceURI: "fr-gone", lang: "fr-FR" })), "en").kind).toBe("fallback");
  });

  it("never selects a network voice automatically", () => {
    expect(resolveVoice([NETWORK_EN], null, "en")).toEqual({ kind: "needs-choice", missing: null });
    expect(resolveVoice([NETWORK_EN, LOCAL_FR], voicePreferenceOf(LOCAL_EN), "en")).toEqual({ kind: "needs-choice", missing: voicePreferenceOf(LOCAL_EN) });
    expect(resolveVoice([NETWORK_EN, LOCAL_EN_GB, LOCAL_EN], null, "en")).toEqual({ kind: "automatic", voice: LOCAL_EN });
    expect(resolveVoice([], null, "en")).toEqual({ kind: "none", missing: null });
  });
});

const BLOCKS: readonly SpeakableBlock[] = [
  { blockId: "b1", chunks: ["One."] },
  { blockId: "b2", chunks: ["Two a.", "Two b."] },
  { blockId: "b3", chunks: ["Three."] },
];
const SETTINGS: SpeechSettings = { voice: LOCAL_EN, rate: 1, lang: "en" };

function setup(settings: SpeechSettings = SETTINGS) {
  const port = new FakeSpeechPort();
  const changes: SpeechSnapshot[] = [];
  const moves: string[] = [];
  const controller = new SpeechController(port, settings, { onChange: (snapshot) => changes.push(snapshot), onBlock: (id) => moves.push(id) });
  controller.load(BLOCKS);
  return { port, controller, changes, moves };
}

type Setup = ReturnType<typeof setup>;
const reach: Readonly<Record<SpeechStatus, (s: Setup) => void>> = {
  idle: ({ controller }) => controller.moveTo("b2"),
  speaking: ({ controller }) => controller.play("b2"),
  paused: ({ controller }) => {
    controller.play("b2");
    controller.pause();
  },
  ended: ({ controller, port }) => {
    controller.play("b3");
    port.finishCurrent();
  },
  error: ({ controller, port }) => {
    controller.play("b2");
    port.current?.fail("synthesis-failed");
  },
};

describe("SpeechController transitions (R-5)", () => {
  // [from, action, expected status, expected block, utterance text spoken by the action or null]
  const table: readonly [SpeechStatus, string, SpeechStatus, string | null, string | null][] = [
    ["idle", "play", "speaking", "b2", "Two a."],
    ["idle", "pause", "idle", "b2", null],
    ["idle", "resume", "idle", "b2", null],
    ["idle", "stop", "idle", "b2", null],
    ["idle", "next", "idle", "b3", null],
    ["speaking", "play", "speaking", "b2", null],
    ["speaking", "pause", "paused", "b2", null],
    ["speaking", "resume", "speaking", "b2", null],
    ["speaking", "stop", "idle", "b2", null],
    ["speaking", "next", "speaking", "b3", "Three."],
    ["speaking", "previous", "speaking", "b1", "One."],
    ["paused", "play", "speaking", "b2", "Two a."],
    ["paused", "resume", "speaking", "b2", "Two a."],
    ["paused", "pause", "paused", "b2", null],
    ["paused", "stop", "idle", "b2", null],
    ["paused", "next", "paused", "b3", null],
    ["ended", "play", "speaking", "b1", "One."],
    ["ended", "stop", "idle", "b3", null],
    ["ended", "previous", "idle", "b2", null],
    ["error", "play", "speaking", "b2", "Two a."],
    ["error", "stop", "idle", "b2", null],
    ["error", "pause", "error", "b2", null],
  ];
  it.each(table)("%s + %s -> %s at %s", (from, action, status, blockId, spoken) => {
    const s = setup();
    reach[from](s);
    expect(s.controller.snapshot.status).toBe(from);
    const before = s.port.utterances.length;
    const current = s.controller.snapshot.blockId;
    const index = BLOCKS.findIndex((block) => block.blockId === current);
    const actions: Record<string, () => void> = {
      play: () => s.controller.play(current),
      pause: () => s.controller.pause(),
      resume: () => s.controller.resume(),
      stop: () => s.controller.stop(),
      next: () => s.controller.moveTo(BLOCKS[index + 1]?.blockId ?? ""),
      previous: () => s.controller.moveTo(BLOCKS[index - 1]?.blockId ?? ""),
    };
    actions[action]?.();
    expect(s.controller.snapshot).toMatchObject({ status, blockId });
    expect(s.port.utterances.slice(before).map((u) => u.request.text)).toEqual(spoken === null ? [] : [spoken]);
    // At most one utterance is ever live.
    expect(s.port.utterances.filter((u) => u.state === "speaking").length).toBe(status === "speaking" ? 1 : 0);
  });

  it("speaks every chunk and block in order, reports block moves and ends at the last block", () => {
    const { controller, port, moves, changes } = setup({ ...SETTINGS, rate: 1.5 });
    controller.play(null);
    for (let i = 0; i < 3; i += 1) port.finishCurrent();
    expect(controller.snapshot.status).toBe("speaking");
    port.finishCurrent();
    expect(port.spoken).toEqual(["One.", "Two a.", "Two b.", "Three."]);
    expect(port.utterances.every((u) => u.request.rate === 1.5 && u.request.voiceURI === LOCAL_EN.voiceURI)).toBe(true);
    expect(moves).toEqual(["b1", "b2", "b3"]);
    expect(controller.snapshot).toEqual({ status: "ended", blockId: "b3", failure: null });
    expect(changes.at(-1)?.status).toBe("ended");
  });

  it("reports missing voice and empty documents as errors without speaking", () => {
    const noVoice = setup({ ...SETTINGS, voice: null });
    noVoice.controller.play(null);
    expect(noVoice.controller.snapshot).toMatchObject({ status: "error", failure: { kind: "no_voice" } });
    expect(noVoice.port.utterances).toEqual([]);
    const empty = setup();
    empty.controller.load([]);
    empty.controller.play(null);
    expect(empty.controller.snapshot.failure).toEqual({ kind: "no_content" });
  });

  it("restarts the current chunk when voice or rate change while speaking", () => {
    const { controller, port } = setup();
    controller.play("b2");
    port.finishCurrent();
    controller.configure({ ...SETTINGS, rate: 2 });
    expect(port.current?.request).toMatchObject({ text: "Two b.", rate: 2 });
    controller.configure({ ...SETTINGS, rate: 2, voice: LOCAL_EN_GB });
    expect(port.current?.request).toMatchObject({ text: "Two b.", voiceURI: LOCAL_EN_GB.voiceURI, lang: "en-GB" });
    controller.configure({ ...SETTINGS, voice: null });
    expect(controller.snapshot).toMatchObject({ status: "error", failure: { kind: "no_voice" } });
    expect(port.current).toBeUndefined();
  });

  it("cancels on document load and dispose, then ignores everything", () => {
    const { controller, port, changes } = setup();
    controller.play("b1");
    controller.load(BLOCKS.slice(1));
    expect(port.cancelCount).toBe(1);
    expect(controller.snapshot).toEqual({ status: "idle", blockId: null, failure: null });
    controller.play(null);
    expect(port.current?.request.text).toBe("Two a.");
    controller.dispose();
    expect(port.cancelCount).toBe(2);
    const count = changes.length;
    controller.play(null);
    port.utterances.at(-1)?.end();
    expect(changes.length).toBe(count);
    expect(port.utterances.length).toBe(2);
  });
});

describe("stale utterance callbacks", () => {
  it("ignores end and error from utterances cancelled by pause, stop, moves or a newer play", () => {
    const { controller, port, moves } = setup();
    controller.play("b1");
    const first = port.utterances[0];
    controller.pause();
    // Chrome-style: cancel reported `interrupted` synchronously and may still fire `end` later.
    expect(first?.state).toBe("cancelled");
    first?.end();
    first?.fail("canceled");
    expect(controller.snapshot).toMatchObject({ status: "paused", blockId: "b1", failure: null });

    controller.resume();
    const resumed = port.utterances[1];
    controller.moveTo("b3");
    resumed?.end();
    expect(controller.snapshot).toMatchObject({ status: "speaking", blockId: "b3" });
    expect(port.spoken).toEqual(["One.", "One.", "Three."]);

    controller.stop();
    controller.play("b2");
    port.utterances[2]?.end();
    port.utterances[2]?.fail("interrupted");
    expect(controller.snapshot).toMatchObject({ status: "speaking", blockId: "b2", failure: null });
    expect(port.spoken).toEqual(["One.", "One.", "Three.", "Two a."]);
    expect(moves).toEqual(["b1", "b2"]);
  });

  it("ignores a late end from an utterance that already failed, and from one after the document ended", () => {
    const { controller, port } = setup();
    controller.play("b3");
    const failing = port.current;
    failing?.fail("synthesis-failed");
    failing?.end();
    expect(controller.snapshot).toEqual({ status: "error", blockId: "b3", failure: { kind: "engine_error", code: "synthesis-failed" } });
    controller.play("b3");
    const last = port.current;
    last?.end();
    last?.end();
    expect(controller.snapshot.status).toBe("ended");
    expect(port.utterances.length).toBe(2);
  });

  it("property: random actions and late callbacks never leave more than one live utterance or advance from a stale one", () => {
    const step = fc.oneof(
      fc.constantFrom("play", "pause", "resume", "stop", "finish", "fail"),
      fc.record({ stale: fc.nat(30), kind: fc.constantFrom("end", "error") }),
      fc.record({ move: fc.constantFrom("b1", "b2", "b3") }),
    );
    fc.assert(
      fc.property(fc.array(step, { maxLength: 40 }), (steps) => {
        const { controller, port } = setup();
        for (const action of steps) {
          const before = controller.snapshot;
          const count = port.utterances.length;
          if (typeof action === "string") {
            if (action === "play") controller.play(before.blockId);
            else if (action === "pause") controller.pause();
            else if (action === "resume") controller.resume();
            else if (action === "stop") controller.stop();
            else if (action === "finish") port.current?.end();
            else port.current?.fail("synthesis-failed");
          } else if ("move" in action) controller.moveTo(action.move);
          else {
            const target = port.utterances[action.stale];
            if (target !== undefined && target.state !== "speaking") {
              if (action.kind === "end") target.end();
              else target.fail("interrupted");
              // A callback from a retired utterance changes nothing.
              expect(controller.snapshot).toEqual(before);
              expect(port.utterances.length).toBe(count);
            }
          }
          const live = port.utterances.filter((u) => u.state === "speaking").length;
          expect(live).toBe(controller.snapshot.status === "speaking" ? 1 : 0);
        }
      }),
      { numRuns: 300 },
    );
  });
});
