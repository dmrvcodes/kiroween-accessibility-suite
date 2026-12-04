import assert from "node:assert/strict";
import { test } from "node:test";
import { countErrors, words } from "./word-error-rate.ts";

test("normalizes case and punctuation without changing spoken numbers", () => {
  assert.deepEqual(words("Three coins, then FIVE!"), ["three", "coins", "then", "five"]);
});

test("counts a substitution, deletion and insertion at word level", () => {
  assert.deepEqual(countErrors(words("one two three"), words("one too three")), { cost: 1, substitutions: 1, deletions: 0, insertions: 0 });
  assert.deepEqual(countErrors(words("one two three"), words("one three")), { cost: 1, substitutions: 0, deletions: 1, insertions: 0 });
  assert.deepEqual(countErrors(words("one two three"), words("one two extra three")), { cost: 1, substitutions: 0, deletions: 0, insertions: 1 });
});

test("exact and empty transcripts have the expected denominator behavior", () => {
  assert.equal(countErrors(words("a b c"), words("a b c")).cost, 0);
  assert.deepEqual(countErrors(words("a b c"), []), { cost: 3, substitutions: 0, deletions: 3, insertions: 0 });
});
