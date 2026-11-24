import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  RECOVERY_WINDOW_SECONDS,
  countNewerCaptions,
  newerCaptionsText,
  openRecovery,
  recoveryBoundary,
  recoveryItemsFromDocument,
  selectRecoveryWindow,
} from "../src/captions/recovery-window";
import {
  newTranscript,
  reduceAll,
  toAccessibleDocument,
  transcriptEntries,
  type TranscriptEntry,
  type TranscriptInput,
  type TranscriptView,
} from "../src/transcript/transcript-reducer";

const caption = (id: string, startSeconds: number, endSeconds: number): TranscriptEntry => ({
  kind: "caption",
  id: `s:caption:${id}`,
  segmentId: id,
  revision: 0,
  text: `text ${id}`,
  range: { startSeconds, endSeconds },
});
const gap = (startSeconds: number, endSeconds: number): TranscriptEntry => ({
  kind: "gap",
  id: `s:gap:${String(startSeconds)}-${String(endSeconds)}`,
  text: "Audio unavailable",
  range: { startSeconds, endSeconds },
  reasons: ["buffer_overflow"],
});
const view = (entries: readonly TranscriptEntry[]): TranscriptView => ({
  sessionId: "s",
  interim: [{ segmentId: "live", revision: 3, text: "provisional words", range: { startSeconds: 999, endSeconds: 1000 } }],
  entries,
  omittedEntryCount: 0,
});
const overlaps = (entry: TranscriptEntry, boundary: number, windowSeconds: number): boolean =>
  entry.range.startSeconds <= boundary && entry.range.endSeconds >= boundary - windowSeconds;
const isChronological = (entries: readonly TranscriptEntry[]): boolean =>
  entries.every((entry, i) => i === 0 || (entries[i - 1] as TranscriptEntry).range.startSeconds <= entry.range.startSeconds);

/** Entries with unique IDs, quarter-second ranges in [0, 300] s, durations 0–12 s. */
const entriesArb = fc
  .array(
    fc.record({
      kind: fc.constantFrom("caption", "gap"),
      start: fc.integer({ min: 0, max: 1200 }),
      duration: fc.integer({ min: 0, max: 48 }),
    }),
    { maxLength: 40 },
  )
  .map((specs) =>
    specs.map((spec, i) =>
      spec.kind === "caption"
        ? caption(`seg-${String(i)}`, spec.start / 4, (spec.start + spec.duration) / 4)
        : { ...gap(spec.start / 4, (spec.start + spec.duration) / 4), id: `s:gap:${String(i)}` },
    ),
  );

const entriesWithPermutationArb = entriesArb.chain((entries) =>
  fc.tuple(fc.constant(entries), fc.shuffledSubarray(entries, { minLength: entries.length, maxLength: entries.length })),
);

describe("selectRecoveryWindow (C-13)", () => {
  it("uses the latest finalized end, including gaps, as the boundary", () => {
    expect(recoveryBoundary([])).toBeNull();
    expect(recoveryBoundary([caption("a", 0, 4), gap(4, 9), caption("b", 5, 7)])).toBe(9);
  });

  it("includes entries that touch either end of the closed window and excludes the rest", () => {
    const boundary = 100;
    const lower = boundary - RECOVERY_WINDOW_SECONDS; // 55
    const entries = [
      caption("before", 40, 54.99),
      caption("touch-lower", 50, lower),
      gap(52, 58),
      caption("inside", 60, 62),
      caption("touch-upper", boundary, boundary),
      caption("after", 100.01, 103),
    ];
    expect(selectRecoveryWindow(entries, boundary).map((entry) => entry.id)).toEqual([
      "s:caption:touch-lower",
      "s:gap:52-58",
      "s:caption:inside",
      "s:caption:touch-upper",
    ]);
  });

  it("orders a gap before a caption with the same range", () => {
    const entries = [caption("a", 10, 12), gap(10, 12)];
    expect(selectRecoveryWindow(entries, 12).map((entry) => entry.kind)).toEqual(["gap", "caption"]);
  });

  it("snapshots finalized entries only, never provisional text", () => {
    const snapshot = openRecovery(view([caption("a", 0, 3), gap(3, 5)]));
    expect(snapshot?.boundarySeconds).toBe(5);
    expect(snapshot?.startSeconds).toBe(0);
    expect(snapshot?.entries.map((entry) => entry.text)).not.toContain("provisional words");
    expect(openRecovery(view([]))).toBeNull();
  });

  it("counts captions that arrived after activation, including a delayed final inside the window", () => {
    const snapshot = openRecovery(view([caption("a", 0, 3), caption("b", 3, 6)]));
    if (snapshot === null) throw new Error("expected a snapshot");
    const later = [caption("a", 0, 3), caption("late", 1, 2), caption("b", 3, 6), gap(6, 8), caption("c", 8, 9)];
    expect(countNewerCaptions(snapshot, later)).toBe(2);
    expect(newerCaptionsText(0)).toBe("No newer caption blocks yet.");
    expect(newerCaptionsText(1)).toBe("1 newer caption block is available.");
    expect(newerCaptionsText(3)).toBe("3 newer caption blocks are available.");
  });

  // Property: the window is exactly the overlapping finalized entries (captions and gaps), in
  // chronological order, independent of input order.
  it("selects exactly the overlapping entries, chronologically, for any input order", () => {
    fc.assert(
      fc.property(entriesWithPermutationArb, fc.integer({ min: 0, max: 1300 }), ([entries, shuffled], b) => {
        const boundary = b / 4;
        const selected = selectRecoveryWindow(entries, boundary);
        expect(selectRecoveryWindow(shuffled, boundary)).toEqual(selected);
        expect(selected.every((entry) => overlaps(entry, boundary, RECOVERY_WINDOW_SECONDS))).toBe(true);
        expect(new Set(selected.map((entry) => entry.id))).toEqual(
          new Set(entries.filter((entry) => overlaps(entry, boundary, RECOVERY_WINDOW_SECONDS)).map((entry) => entry.id)),
        );
        expect(isChronological(selected)).toBe(true);
        const gapsInWindow = entries.filter((entry) => entry.kind === "gap" && overlaps(entry, boundary, RECOVERY_WINDOW_SECONDS));
        for (const g of gapsInWindow) expect(selected).toContainEqual(g);
      }),
    );
  });

  // Property: contents are fixed at activation. Entries finalized later never enter the frozen
  // window, the snapshot is unchanged, and each later caption is counted once as newer.
  it("keeps the activation window fixed while later entries arrive", () => {
    fc.assert(
      fc.property(entriesArb.filter((entries) => entries.length > 0), entriesArb, (initial, laterSpecs) => {
        const snapshot = openRecovery(view(initial));
        if (snapshot === null) throw new Error("expected a snapshot");
        const frozen = structuredClone(snapshot.entries);
        expect(snapshot.boundarySeconds).toBe(Math.max(...initial.map((entry) => entry.range.endSeconds)));
        const later = laterSpecs.map((entry) => ({
          ...entry,
          id: `later:${entry.id}`,
          range: {
            startSeconds: snapshot.boundarySeconds + 0.25 + entry.range.startSeconds,
            endSeconds: snapshot.boundarySeconds + 0.25 + entry.range.endSeconds,
          },
        }));
        const current = [...initial, ...later];
        expect(snapshot.entries).toEqual(frozen);
        expect(selectRecoveryWindow(current, snapshot.boundarySeconds)).toEqual(snapshot.entries);
        expect(countNewerCaptions(snapshot, current)).toBe(later.filter((entry) => entry.kind === "caption").length);
        // The latest-ending entry always appears, so an opened window is never empty.
        expect(snapshot.entries.length).toBeGreaterThan(0);
      }),
    );
  });

  // Property (Task 11): recovery over the saved document is the same query as over the live
  // transcript. For any finalized captions, gaps and provisional text, and any boundary, the
  // document conversion yields the same window (IDs, kinds, order), explicit gaps included and
  // provisional text never.
  it("gives the same window from the shared document as from the live transcript", () => {
    const inputArb = fc.oneof(
      fc.record({ kind: fc.constant("final" as const), start: fc.integer({ min: 0, max: 800 }), duration: fc.integer({ min: 1, max: 40 }) }),
      fc.record({ kind: fc.constant("interim" as const), start: fc.integer({ min: 0, max: 800 }), duration: fc.integer({ min: 1, max: 40 }) }),
      fc.record({ kind: fc.constant("gap" as const), start: fc.integer({ min: 0, max: 800 }), duration: fc.integer({ min: 1, max: 40 }) }),
    );
    fc.assert(
      fc.property(fc.array(inputArb, { maxLength: 30 }), fc.integer({ min: 0, max: 900 }), (specs, b) => {
        const inputs = specs.map((spec, i): TranscriptInput => {
          const range = { startSeconds: spec.start / 4, endSeconds: (spec.start + spec.duration) / 4 };
          return spec.kind === "gap"
            ? { type: "gap", sessionId: "s", range, reason: "buffer_overflow" }
            : { type: spec.kind, sessionId: "s", segmentId: `seg-${String(i)}`, revision: 0, text: `words ${String(i)}`, range };
        });
        const state = reduceAll(newTranscript("s"), inputs);
        const document = toAccessibleDocument(state, {
          title: "Captions — test",
          sourceUrl: "https://lessons.example/",
          clock: { now: () => new Date("2026-11-25T10:00:00.000Z") },
        });
        if (!document.ok) throw new Error("conversion must succeed");
        const boundary = b / 4;
        const live = selectRecoveryWindow(transcriptEntries(state), boundary).map((entry) => [entry.id, entry.kind, entry.range]);
        const saved = selectRecoveryWindow(recoveryItemsFromDocument(document.value), boundary).map((item) => [item.id, item.kind, item.range]);
        expect(saved).toEqual(live);
        const interimIds = new Set(state.interim.map((segment) => `s:caption:${segment.segmentId}`));
        expect(saved.some(([id]) => interimIds.has(id as string))).toBe(false);
      }),
    );
  });
});
