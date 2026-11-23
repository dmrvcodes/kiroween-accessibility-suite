import { validateDocument } from "@accessibility/core";
import { transcriptGapEventSchema, type TranscriptGapReason } from "@accessibility/core/speech-protocol";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  MAX_INTERIM_SEGMENTS,
  captionBlockId,
  formatCaptureTime,
  newTranscript,
  reduceAll,
  reduceTranscript,
  toAccessibleDocument,
  toTranscriptView,
  transcriptEntries,
  type TranscriptEvent,
  type TranscriptGapEvent,
  type TranscriptInput,
  type TranscriptState,
} from "../src/transcript/transcript-reducer";

const range = { startSeconds: 0, endSeconds: 1 };
const ev = (type: "interim" | "final", segmentId: string, revision: number, text: string, sessionId = "s"): TranscriptEvent => ({
  type,
  sessionId,
  segmentId,
  revision,
  text,
  range,
});
const gap = (startSeconds: number, endSeconds: number, reason: TranscriptGapReason = "buffer_overflow"): TranscriptGapEvent => ({
  type: "gap",
  sessionId: "s",
  range: { startSeconds, endSeconds },
  reason,
});
const step = (state: TranscriptState, event: TranscriptInput): TranscriptState => reduceTranscript(state, event).state;
const clock = { now: () => new Date("2026-11-24T10:00:00.000Z") };
const docOptions = { title: "Lesson captions", sourceUrl: "https://demo.example/lesson", clock };

describe("reduceTranscript segments (C-4)", () => {
  it("shows interim text, replaces it with newer revisions, then finalizes once", () => {
    let t = newTranscript("s");
    t = step(t, ev("interim", "1", 0, "Hel"));
    expect(t.interim.map((s) => s.text)).toEqual(["Hel"]);
    t = step(t, ev("interim", "1", 1, "Hello"));
    expect(t.interim.map((s) => s.text)).toEqual(["Hello"]);
    t = step(t, ev("final", "1", 2, "Hello."));
    expect(t.interim).toEqual([]);
    expect(t.finals.map((s) => s.text)).toEqual(["Hello."]);
  });

  it("ignores older and equal interim revisions", () => {
    const t = step(newTranscript("s"), ev("interim", "1", 3, "newest"));
    expect(reduceTranscript(t, ev("interim", "1", 2, "older"))).toEqual({ state: t, outcome: { kind: "ignored", reason: "stale_revision" } });
    expect(reduceTranscript(t, ev("interim", "1", 3, "same")).outcome).toEqual({ kind: "ignored", reason: "duplicate" });
    expect(reduceTranscript(t, ev("final", "1", 1, "stale final")).state).toBe(t);
  });

  it("ignores duplicate finals and delayed interims for a finalized segment", () => {
    const t = step(newTranscript("s"), ev("final", "1", 2, "Done."));
    expect(reduceTranscript(t, ev("final", "1", 2, "Done."))).toEqual({ state: t, outcome: { kind: "ignored", reason: "duplicate" } });
    expect(reduceTranscript(t, ev("final", "1", 2, "  Done. "))).toMatchObject({ state: t, outcome: { kind: "ignored" } });
    expect(reduceTranscript(t, ev("interim", "1", 0, "Do"))).toEqual({ state: t, outcome: { kind: "ignored", reason: "after_final" } });
  });

  it("counts conflicting text after finalization without changing accepted text", () => {
    const t = step(newTranscript("s"), ev("final", "1", 2, "Done."));
    const changed = reduceTranscript(t, ev("final", "1", 2, "Changed."));
    expect(changed.outcome).toEqual({ kind: "conflict", segmentId: "1" });
    expect(changed.state.finals).toBe(t.finals);
    expect(changed.state.conflicts).toBe(1);
    const newer = reduceTranscript(changed.state, ev("interim", "1", 9, "Reverted"));
    expect(newer.outcome).toEqual({ kind: "conflict", segmentId: "1" });
    expect(newer.state.conflicts).toBe(2);
    expect(newer.state.interim).toEqual([]);
  });

  it("treats an empty final as a terminal retraction of provisional text, not a finalized segment", () => {
    let t = step(newTranscript("s"), ev("interim", "1", 0, "uh"));
    t = step(t, ev("final", "1", 1, " "));
    expect(t.interim).toEqual([]);
    expect(t.finals).toEqual([]);
    expect(reduceTranscript(t, ev("interim", "1", 0, "uh")).outcome).toEqual({ kind: "ignored", reason: "after_final" });
    expect(reduceTranscript(t, ev("final", "1", 1, "")).outcome).toEqual({ kind: "ignored", reason: "duplicate" });
  });

  it("ignores events from another session", () => {
    const t = newTranscript("new");
    expect(reduceTranscript(t, ev("interim", "1", 0, "old", "old"))).toEqual({
      state: t,
      outcome: { kind: "ignored", reason: "other_session" },
    });
  });

  it("orders finals by capture start regardless of arrival and bounds provisional segments", () => {
    const at = (id: string, start: number): TranscriptEvent => ({ ...ev("final", id, 0, `text ${id}`), range: { startSeconds: start, endSeconds: start + 1 } });
    const t = reduceAll(newTranscript("s"), [at("seg-3", 4), at("seg-1", 0), at("seg-2", 2)]);
    expect(t.finals.map((s) => s.segmentId)).toEqual(["seg-1", "seg-2", "seg-3"]);

    const interims = Array.from({ length: MAX_INTERIM_SEGMENTS + 3 }, (_, i): TranscriptEvent => ({
      ...ev("interim", `seg-${i}`, 0, "x"),
      range: { startSeconds: i, endSeconds: i + 1 },
    }));
    const bounded = reduceAll(newTranscript("s"), interims);
    expect(bounded.interim).toHaveLength(MAX_INTERIM_SEGMENTS);
    expect(bounded.interim[0]?.segmentId).toBe("seg-3"); // the earliest provisional segments are dropped
  });
});

describe("reduceTranscript gaps (C-5, C-7)", () => {
  it("merges overlapping and touching gaps into their union with combined reasons", () => {
    const t = reduceAll(newTranscript("s"), [gap(5, 6), gap(1, 2), gap(1.5, 3, "connection_lost"), gap(3, 4), gap(10, 11)]);
    expect(t.gaps).toEqual([
      { range: { startSeconds: 1, endSeconds: 4 }, reasons: ["buffer_overflow", "connection_lost"] },
      { range: { startSeconds: 5, endSeconds: 6 }, reasons: ["buffer_overflow"] },
      { range: { startSeconds: 10, endSeconds: 11 }, reasons: ["buffer_overflow"] },
    ]);
  });

  it("ignores empty and already covered gaps", () => {
    const t = step(newTranscript("s"), gap(1, 4));
    expect(reduceTranscript(t, gap(2, 2)).outcome).toEqual({ kind: "ignored", reason: "empty_gap" });
    expect(reduceTranscript(t, gap(2, 3))).toEqual({ state: t, outcome: { kind: "ignored", reason: "duplicate" } });
    expect(reduceTranscript(t, gap(2, 3, "connection_lost")).outcome).toEqual({ kind: "applied" });
  });

  it("is a validated protocol event", () => {
    expect(transcriptGapEventSchema.safeParse(gap(1, 2)).success).toBe(true);
    expect(transcriptGapEventSchema.safeParse({ ...gap(1, 2), reason: "unknown" }).success).toBe(false);
  });

  it("interleaves gaps and captions chronologically with readable gap text", () => {
    const caption: TranscriptEvent = { ...ev("final", "seg-1", 0, "Later."), range: { startSeconds: 20, endSeconds: 21 } };
    const t = reduceAll(newTranscript("s"), [caption, gap(12.4, 18.2)]);
    expect(transcriptEntries(t).map((entry) => [entry.kind, entry.text])).toEqual([
      ["gap", "Audio unavailable from 0:12 to 0:19"],
      ["caption", "Later."],
    ]);
    expect(formatCaptureTime(3725)).toBe("1:02:05");
  });
});

describe("toTranscriptView", () => {
  it("caps entries to the most recent ones and counts the omitted ones", () => {
    const events = Array.from({ length: 5 }, (_, i): TranscriptEvent => ({
      ...ev("final", `seg-${i}`, 0, `t${i}`),
      range: { startSeconds: i, endSeconds: i + 1 },
    }));
    const view = toTranscriptView(reduceAll(newTranscript("s"), events), 2);
    expect(view.entries.map((entry) => entry.text)).toEqual(["t3", "t4"]);
    expect(view.omittedEntryCount).toBe(3);
    expect(toTranscriptView(null)).toEqual({ sessionId: null, interim: [], entries: [], omittedEntryCount: 0 });
  });
});

describe("toAccessibleDocument (C-7)", () => {
  it("creates caption and gap blocks with derived IDs, transcript sources and capture ranges", () => {
    const t = reduceAll(newTranscript("s"), [ev("interim", "seg-2", 0, "provisional"), ev("final", "seg-1", 0, "Hello."), gap(1, 2)]);
    const result = toAccessibleDocument(t, docOptions);
    expect(result).toEqual({
      ok: true,
      value: {
        schemaVersion: 1,
        id: "captions-session:s",
        title: "Lesson captions",
        createdAt: "2026-11-24T10:00:00.000Z",
        updatedAt: "2026-11-24T10:00:00.000Z",
        blocks: [
          {
            id: "s:caption:seg-1",
            kind: "caption",
            text: "Hello.",
            source: { sourceUrl: "https://demo.example/lesson", sourceType: "transcript", startSeconds: 0, endSeconds: 1 },
          },
          {
            id: "s:gap:1-2",
            kind: "gap",
            text: "Audio unavailable from 0:01 to 0:02",
            source: { sourceUrl: "https://demo.example/lesson", sourceType: "transcript", startSeconds: 1, endSeconds: 2 },
          },
        ],
      },
    });
  });

  it("returns a typed validation error for a non-http source URL", () => {
    const t = step(newTranscript("s"), ev("final", "seg-1", 0, "Hello."));
    const result = toAccessibleDocument(t, { ...docOptions, sourceUrl: "chrome://newtab" });
    expect(result.ok).toBe(false);
  });
});

// ---- Property-based tests ---------------------------------------------------------------

interface SegmentPlan {
  readonly interims: readonly string[];
  readonly final: string | null; // null: still provisional; "": retraction
  readonly start: number;
  readonly duration: number;
}

const wordArb = fc.constantFrom("alpha", "beta", "gamma", "delta", "lesson", "today");
const textArb = fc.array(wordArb, { minLength: 1, maxLength: 4 }).map((words) => words.join(" "));
const segmentPlanArb: fc.Arbitrary<SegmentPlan> = fc.record({
  interims: fc.array(textArb, { maxLength: 3 }),
  final: fc.oneof({ weight: 6, arbitrary: textArb }, { weight: 1, arbitrary: fc.constant("") }, { weight: 1, arbitrary: fc.constant(null) }),
  start: fc.integer({ min: 0, max: 600_000 }).map((ms) => ms / 1000),
  duration: fc.integer({ min: 0, max: 5_000 }).map((ms) => ms / 1000),
});
const gapArb: fc.Arbitrary<TranscriptGapEvent> = fc
  .record({
    start: fc.integer({ min: 0, max: 600_000 }),
    duration: fc.integer({ min: 0, max: 10_000 }),
    reason: fc.constantFrom<TranscriptGapReason>("buffer_overflow", "connection_lost", "provider_unavailable"),
  })
  .map(({ start, duration, reason }) => gap(start / 1000, (start + duration) / 1000, reason));

/** The canonical stream a well-behaved gateway would send: per segment, interims then the final. */
function canonicalStream(plans: readonly SegmentPlan[], gaps: readonly TranscriptGapEvent[]): readonly TranscriptInput[] {
  const events: TranscriptInput[] = [];
  plans.forEach((plan, index) => {
    const segmentId = `seg-${index + 1}`;
    const segmentRange = { startSeconds: plan.start, endSeconds: plan.start + plan.duration };
    plan.interims.forEach((text, revision) => events.push({ ...ev("interim", segmentId, revision, text), range: segmentRange }));
    if (plan.final !== null) events.push({ ...ev("final", segmentId, plan.interims.length, plan.final), range: segmentRange });
  });
  return [...events, ...gaps];
}

/** Any delivery: duplicates of some events, then an arbitrary permutation (reordering and delay). */
const scenarioArb = fc
  .record({
    plans: fc.array(segmentPlanArb, { maxLength: MAX_INTERIM_SEGMENTS }),
    gaps: fc.array(gapArb, { maxLength: 6 }),
  })
  .chain(({ plans, gaps }) => {
    const canonical = canonicalStream(plans, gaps);
    return fc
      .record({
        duplicates: fc.array(fc.nat({ max: Math.max(0, canonical.length - 1) }), { maxLength: canonical.length === 0 ? 0 : 10 }),
        keys: fc.array(fc.double({ min: 0, max: 1, noNaN: true }), {
          minLength: canonical.length + 10,
          maxLength: canonical.length + 10,
        }),
      })
      .map(({ duplicates, keys }) => {
        const withDuplicates = [...canonical, ...duplicates.flatMap((index) => (canonical[index] === undefined ? [] : [canonical[index]]))];
        const delivered = withDuplicates
          .map((event, index) => ({ event, key: keys[index] ?? 0, index }))
          .sort((a, b) => a.key - b.key || a.index - b.index)
          .map(({ event }) => event);
        return { plans, canonical, delivered };
      });
  });

describe("transcript reduction properties (C-4, C-5, C-7)", () => {
  it("Property: any reordered, duplicated or delayed delivery reduces to the canonical transcript", () => {
    // **Validates: Requirements C-4, C-5, C-7**
    fc.assert(
      fc.property(scenarioArb, ({ canonical, delivered }) => {
        const expected = reduceAll(newTranscript("s"), canonical);
        const actual = reduceAll(newTranscript("s"), delivered);
        expect(transcriptEntries(actual)).toEqual(transcriptEntries(expected));
        expect(actual.interim).toEqual(expected.interim);
        expect(actual.conflicts).toBe(0);
      }),
      { numRuns: 300 },
    );
  });

  it("Property: each non-empty final appears exactly once and finalized text never reverts", () => {
    // **Validates: Requirements C-4, C-7**
    fc.assert(
      fc.property(scenarioArb, ({ plans, delivered }) => {
        const accepted = new Map<string, string>();
        let state = newTranscript("s");
        for (const event of delivered) {
          state = step(state, event);
          for (const segment of state.finals) {
            const previous = accepted.get(segment.segmentId);
            if (previous !== undefined) expect(segment.text).toBe(previous);
            accepted.set(segment.segmentId, segment.text);
          }
          for (const id of accepted.keys()) expect(state.finals.some((segment) => segment.segmentId === id)).toBe(true);
        }
        const ids = state.finals.map((segment) => segment.segmentId);
        expect(new Set(ids).size).toBe(ids.length);
        const expectedFinals = plans.flatMap((plan, index) => (plan.final === null || plan.final === "" ? [] : [`seg-${index + 1}`]));
        expect([...ids].sort()).toEqual([...expectedFinals].sort());
        expect(state.interim.every((segment) => !state.closed.has(segment.segmentId))).toBe(true);
      }),
      { numRuns: 300 },
    );
  });

  it("Property: entries are chronological and gaps are disjoint with positive duration", () => {
    // **Validates: Requirements C-5, C-7**
    fc.assert(
      fc.property(scenarioArb, ({ delivered }) => {
        const state = reduceAll(newTranscript("s"), delivered);
        const entries = transcriptEntries(state);
        for (let i = 1; i < entries.length; i += 1) {
          expect((entries[i - 1]?.range.startSeconds ?? 0) <= (entries[i]?.range.startSeconds ?? 0)).toBe(true);
        }
        state.gaps.forEach((current, i) => {
          expect(current.range.endSeconds).toBeGreaterThan(current.range.startSeconds);
          const next = state.gaps[i + 1];
          if (next !== undefined) expect(next.range.startSeconds).toBeGreaterThan(current.range.endSeconds);
        });
      }),
      { numRuns: 200 },
    );
  });

  it("Property: document conversion validates, is pure, excludes provisional text and keeps finalized block IDs", () => {
    // **Validates: Requirements C-7**
    fc.assert(
      fc.property(scenarioArb, fc.nat(), ({ delivered }, cut) => {
        const prefix = delivered.slice(0, delivered.length === 0 ? 0 : cut % (delivered.length + 1));
        const early = reduceAll(newTranscript("s"), prefix);
        const late = reduceAll(early, delivered.slice(prefix.length));

        const first = toAccessibleDocument(early, docOptions);
        const again = toAccessibleDocument(early, docOptions);
        if (!first.ok || !again.ok) throw new Error("conversion failed");
        expect(again.value).toEqual(first.value);
        expect(validateDocument(first.value)).toEqual({ ok: true, value: first.value });
        expect(first.value.blocks).toHaveLength(transcriptEntries(early).length);
        const interimOnly = early.interim.map((segment) => captionBlockId("s", segment.segmentId));
        expect(first.value.blocks.some((block) => interimOnly.includes(block.id))).toBe(false);

        const updated = toAccessibleDocument(late, { ...docOptions, previous: first.value });
        if (!updated.ok) throw new Error("update failed");
        expect(updated.value.id).toBe(first.value.id);
        expect(updated.value.createdAt).toBe(first.value.createdAt);
        for (const block of first.value.blocks.filter((candidate) => candidate.kind === "caption")) {
          expect(updated.value.blocks.find((candidate) => candidate.id === block.id)).toEqual(block);
        }
      }),
      { numRuns: 200 },
    );
  });
});
