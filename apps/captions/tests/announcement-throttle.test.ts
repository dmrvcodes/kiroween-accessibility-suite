import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  INITIAL_ANNOUNCEMENT_STATE,
  reduceAnnouncement,
  type AnnouncementInput,
  type AnnouncementState,
} from "../src/captions/announcement-throttle";

const INTERVAL = 2_000;

function run(inputs: readonly AnnouncementInput[]): { readonly state: AnnouncementState; readonly announced: { text: string; at: number }[] } {
  let state = INITIAL_ANNOUNCEMENT_STATE;
  const announced: { text: string; at: number }[] = [];
  for (const input of inputs) {
    const step = reduceAnnouncement(state, input, INTERVAL);
    state = step.state;
    if (step.announce !== null) announced.push({ text: step.announce, at: input.at });
  }
  return { state, announced };
}

describe("reduceAnnouncement (C-11)", () => {
  it("announces the first update at once and the latest pending one when the interval ends", () => {
    const first = reduceAnnouncement(INITIAL_ANNOUNCEMENT_STATE, { kind: "update", text: "Welcome", at: 0 }, INTERVAL);
    expect(first.announce).toBe("Welcome");
    const second = reduceAnnouncement(first.state, { kind: "update", text: "Welcome to", at: 500 }, INTERVAL);
    expect(second.announce).toBeNull();
    expect(second.wakeAt).toBe(2_000);
    const third = reduceAnnouncement(second.state, { kind: "update", text: "Welcome to the", at: 900 }, INTERVAL);
    expect(reduceAnnouncement(third.state, { kind: "tick", at: 1_999 }, INTERVAL).announce).toBeNull();
    expect(reduceAnnouncement(third.state, { kind: "tick", at: 2_000 }, INTERVAL).announce).toBe("Welcome to the");
  });

  it("drops pending provisional text when a caption becomes final", () => {
    const { announced } = run([
      { kind: "update", text: "Welcome", at: 0 },
      { kind: "update", text: "Welcome to", at: 500 },
      { kind: "supersede", at: 800 },
      { kind: "update", text: "", at: 800 },
      { kind: "tick", at: 2_000 },
    ]);
    expect(announced).toEqual([{ text: "Welcome", at: 0 }]);
  });

  it("waits a full interval after a final before announcing new provisional text", () => {
    const { announced } = run([
      { kind: "update", text: "One", at: 0 },
      { kind: "supersede", at: 3_000 },
      { kind: "update", text: "Two", at: 3_100 },
      { kind: "tick", at: 4_999 },
      { kind: "tick", at: 5_000 },
    ]);
    expect(announced).toEqual([
      { text: "One", at: 0 },
      { text: "Two", at: 5_000 },
    ]);
  });

  it("does not repeat the text it last announced", () => {
    const { announced } = run([
      { kind: "update", text: "Same", at: 0 },
      { kind: "update", text: "Same", at: 5_000 },
    ]);
    expect(announced).toHaveLength(1);
  });

  // Property: never more than one announcement per interval, every announcement is a value that
  // was supplied, and nothing pending at a supersede is announced afterwards.
  it("announces at most once per interval and never announces superseded text", () => {
    const inputArb = fc.array(
      fc.oneof(
        fc.record({ kind: fc.constant("update" as const), text: fc.constantFrom("", "a", "ab", "abc", "b"), delta: fc.integer({ min: 0, max: 3_000 }) }),
        fc.record({ kind: fc.constant("supersede" as const), delta: fc.integer({ min: 0, max: 3_000 }) }),
        fc.record({ kind: fc.constant("tick" as const), delta: fc.integer({ min: 0, max: 3_000 }) }),
      ),
      { maxLength: 60 },
    );
    fc.assert(
      fc.property(inputArb, (specs) => {
        let at = 0;
        const inputs: AnnouncementInput[] = specs.map((spec) => {
          at += spec.delta;
          return spec.kind === "update" ? { kind: "update", text: spec.text, at } : { kind: spec.kind, at };
        });
        let state = INITIAL_ANNOUNCEMENT_STATE;
        let lastAt: number | null = null;
        let lastSupersedeAt: number | null = null;
        const supplied = new Map<string, number>(); // text -> latest time it was supplied
        for (const input of inputs) {
          const step = reduceAnnouncement(state, input, INTERVAL);
          if (input.kind === "update") supplied.set(input.text, input.at);
          if (input.kind === "supersede") lastSupersedeAt = input.at;
          if (step.announce !== null) {
            expect(step.announce).not.toBe("");
            expect(supplied.has(step.announce)).toBe(true);
            if (lastAt !== null) expect(input.at - lastAt).toBeGreaterThanOrEqual(INTERVAL);
            if (lastSupersedeAt !== null) {
              expect(supplied.get(step.announce) ?? -1).toBeGreaterThanOrEqual(lastSupersedeAt);
              expect(input.at - lastSupersedeAt).toBeGreaterThanOrEqual(INTERVAL);
            }
            lastAt = input.at;
          }
          state = step.state;
        }
      }),
    );
  });
});
