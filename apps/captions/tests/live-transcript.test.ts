import { describe, expect, it } from "vitest";
import { newTranscript, reduceTranscript, type TranscriptEvent } from "../src/transcript/live-transcript";

const range = { startSeconds: 0, endSeconds: 1 };
const ev = (type: "interim" | "final", segmentId: string, revision: number, text: string, sessionId = "s"): TranscriptEvent => ({
  type,
  sessionId,
  segmentId,
  revision,
  text,
  range,
});

describe("reduceTranscript (C-4)", () => {
  it("shows interim text, replaces it with newer revisions, then finalizes once", () => {
    let t = newTranscript("s");
    t = reduceTranscript(t, ev("interim", "1", 0, "Hel"));
    expect(t.interim.map((s) => s.text)).toEqual(["Hel"]);
    t = reduceTranscript(t, ev("interim", "1", 1, "Hello"));
    expect(t.interim.map((s) => s.text)).toEqual(["Hello"]);
    t = reduceTranscript(t, ev("final", "1", 2, "Hello."));
    expect(t.interim).toEqual([]);
    expect(t.finals.map((s) => s.text)).toEqual(["Hello."]);
  });

  it("ignores older and equal interim revisions", () => {
    const t = reduceTranscript(newTranscript("s"), ev("interim", "1", 3, "newest"));
    expect(reduceTranscript(t, ev("interim", "1", 2, "older"))).toBe(t);
    expect(reduceTranscript(t, ev("interim", "1", 3, "same"))).toBe(t);
    expect(reduceTranscript(t, ev("final", "1", 1, "stale final"))).toBe(t);
  });

  it("ignores duplicate finals and later interims for a finalized segment", () => {
    const t = reduceTranscript(newTranscript("s"), ev("final", "1", 0, "Done."));
    expect(reduceTranscript(t, ev("final", "1", 0, "Done."))).toBe(t);
    expect(reduceTranscript(t, ev("final", "1", 5, "Changed."))).toBe(t);
    expect(reduceTranscript(t, ev("interim", "1", 9, "Reverted"))).toBe(t);
  });

  it("treats an empty final as a retraction of provisional text, not a finalized segment", () => {
    let t = reduceTranscript(newTranscript("s"), ev("interim", "1", 0, "uh"));
    t = reduceTranscript(t, ev("final", "1", 1, ""));
    expect(t.interim).toEqual([]);
    expect(t.finals).toEqual([]);
  });

  it("ignores events from another session", () => {
    const t = newTranscript("new");
    expect(reduceTranscript(t, ev("interim", "1", 0, "old", "old"))).toBe(t);
  });
});
