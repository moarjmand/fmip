import { describe, expect, it } from 'vitest';
import { adminTime } from './admin-time';

describe('adminTime (T-2102)', () => {
  it('shows a stored time to the minute, in UTC', () => {
    expect(adminTime('2026-12-11T21:07:00.220Z')).toBe('2026-12-11 21:07 UTC');
  });

  it('converts an offset time to UTC', () => {
    expect(adminTime('2026-12-12T01:37:00+04:30')).toBe('2026-12-11 21:07 UTC');
  });

  it('shows a value that does not parse as it is', () => {
    expect(adminTime('unknown')).toBe('unknown');
  });
});
