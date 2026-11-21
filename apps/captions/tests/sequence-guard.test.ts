import { describe, expect, it } from "vitest";
import {
  acceptSequence,
  createSequenceCounter,
  createSequenceGuard,
  INITIAL_SEQUENCE,
} from "../src/protocol/sequence-guard";

describe("acceptSequence (protocol v1)", () => {
  it("accepts any first seq, then only greater ones (gaps allowed)", () => {
    const first = acceptSequence(INITIAL_SEQUENCE, 3);
    expect(first).toEqual({ accepted: true, state: { last: 3 } });
    const gap = acceptSequence(first.state, 7);
    expect(gap).toEqual({ accepted: true, state: { last: 7 } });
  });

  it("rejects duplicates and out-of-order numbers and returns the unchanged state", () => {
    const state = { last: 5 };
    const duplicate = acceptSequence(state, 5);
    expect(duplicate).toEqual({ accepted: false, rejection: "duplicate", state });
    expect(duplicate.state).toBe(state);
    const older = acceptSequence(state, 4);
    expect(older).toEqual({ accepted: false, rejection: "out_of_order", state });
    expect(older.state).toBe(state);
  });
});

describe("createSequenceGuard / createSequenceCounter", () => {
  it("records accepted numbers only", () => {
    const guard = createSequenceGuard();
    expect(guard.check(0)).toBeNull();
    expect(guard.check(1)).toBeNull();
    expect(guard.check(1)).toBe("duplicate");
    expect(guard.check(0)).toBe("out_of_order");
    expect(guard.last).toBe(1);
    expect(guard.check(2)).toBeNull();
  });

  it("counts from zero", () => {
    const next = createSequenceCounter();
    expect([next(), next(), next()]).toEqual([0, 1, 2]);
  });
});
