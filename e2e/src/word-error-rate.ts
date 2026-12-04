/** Word-level edit counts used by the single-pass speech evaluation. */
export function words(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9]+/gu) ?? [];
}

export interface Errors {
  readonly cost: number;
  readonly substitutions: number;
  readonly deletions: number;
  readonly insertions: number;
}

export function countErrors(reference: readonly string[], result: readonly string[]): Errors {
  const table: Errors[][] = Array.from({ length: reference.length + 1 }, () => []);
  for (let i = 0; i <= reference.length; i++) {
    for (let j = 0; j <= result.length; j++) {
      if (i === 0) { table[i]![j] = { cost: j, substitutions: 0, deletions: 0, insertions: j }; continue; }
      if (j === 0) { table[i]![j] = { cost: i, substitutions: 0, deletions: i, insertions: 0 }; continue; }
      const diagonal = table[i - 1]![j - 1]!;
      if (reference[i - 1] === result[j - 1]) { table[i]![j] = diagonal; continue; }
      const above = table[i - 1]![j]!;
      const left = table[i]![j - 1]!;
      const candidates: Errors[] = [
        { ...diagonal, cost: diagonal.cost + 1, substitutions: diagonal.substitutions + 1 },
        { ...above, cost: above.cost + 1, deletions: above.deletions + 1 },
        { ...left, cost: left.cost + 1, insertions: left.insertions + 1 },
      ];
      table[i]![j] = candidates.reduce((best, candidate) => candidate.cost < best.cost ? candidate : best);
    }
  }
  return table[reference.length]![result.length]!;
}
