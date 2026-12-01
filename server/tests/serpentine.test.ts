import { describe, it, expect } from 'vitest';
import { sortSerpentine } from '../src/reports/attendancePdf.js';

describe('sortSerpentine', () => {
  it('orders odd rows ascending and even rows descending by bench and chair', () => {
    const input = [
      { row: 1, bench: 2, chair: 1 },
      { row: 1, bench: 1, chair: 2 },
      { row: 1, bench: 1, chair: 1 },
      { row: 2, bench: 1, chair: 1 },
      { row: 2, bench: 2, chair: 2 },
    ];

    const sorted = sortSerpentine(input);
    expect(sorted).toEqual([
      { row: 1, bench: 1, chair: 1 },
      { row: 1, bench: 1, chair: 2 },
      { row: 1, bench: 2, chair: 1 },
      { row: 2, bench: 2, chair: 2 },
      { row: 2, bench: 1, chair: 1 },
    ]);
  });
});
