import { describe, expect, it } from 'vitest';
import { describePreview, parseRecomputeArgs, summarise } from './recompute-ratings';

describe('recompute-ratings CLI (T-2127)', () => {
  it('takes exactly one of --dry-run or --apply', () => {
    expect(parseRecomputeArgs(['--dry-run'])).toEqual({ mode: 'dry-run' });
    expect(parseRecomputeArgs(['--apply'])).toEqual({ mode: 'apply' });
    expect(parseRecomputeArgs([])).toHaveProperty('error');
    expect(parseRecomputeArgs(['--dry-run', '--apply'])).toHaveProperty('error');
    expect(parseRecomputeArgs(['--dry-run', '--all'])).toEqual({
      error: 'Unknown argument: --all',
    });
  });

  it('prints one tab-separated row per member and a summary that counts moves and writes', () => {
    const moved = {
      before: { rating: 61.2, formulaVersion: 'performance-rating@1.0.0' },
      after: { rating: 55.7, formulaVersion: 'performance-rating@2.0.0' },
      writes: true,
    };
    const same = {
      before: { rating: 48, formulaVersion: 'performance-rating@1.0.0' },
      after: { rating: 48, formulaVersion: 'performance-rating@2.0.0' },
      writes: true,
    };
    const fresh = { before: null, after: { rating: 30, formulaVersion: 'x' }, writes: true };
    const voidOnly = { before: null, after: null, writes: false };
    expect(describePreview('u1', moved)).toBe(
      'u1\t61.2\tperformance-rating@1.0.0\t55.7\t-5.5\twrites',
    );
    expect(describePreview('u2', voidOnly)).toBe('u2\t-\t-\t-\t-\tunchanged');
    expect(summarise([moved, same, fresh, voidOnly])).toBe(
      'dry run: 4 member(s); 1 rating(s) would move; 3 snapshot(s) would be written; nothing written.',
    );
  });
});
