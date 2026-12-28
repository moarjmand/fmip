import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RobotsDeskStore } from './internal/robots-desk-store';
import type { RobotsStore } from './internal/robots-store';
import { RobotsDeskService } from './robots-desk.service';

const robot = (name: string) => ({
  id: `id-${name}`,
  name,
  username: `agent-${name}`,
  display_name: name,
  acting: true,
  shown: true,
  rule: { version: 2, en: 'Rule.', fa: 'قاعده.', since: '2026-12-29T00:00:00.000Z' },
  record: {
    picked: 9,
    passed: 1,
    missed: 2,
    settled: 7,
    void: 1,
    outcome_right: 4,
    score_right: 1,
  },
  last_answer_at: null,
  switched_at: '2026-12-29T00:00:00.000Z',
  last_change: { action: 'shown', by: 'an_admin', at: '2026-12-29T00:00:00.000Z', reason: 'why' },
});

/** T-2366: what anybody may ask for is counted once a minute, and hiding is not kept waiting. */
describe('the robots a visitor is told of', () => {
  let names: string[] = [];
  const robots = vi.fn(async () => names.map(robot));
  // The specs run with it off (vitest.config.mts).
  beforeEach(() => vi.stubEnv('API_READ_CACHE', 'on'));
  const service = () =>
    new RobotsDeskService(
      {
        shownOnes: async () => names.map((name) => ({ id: name, username: `agent-${name}` })),
        robots,
      } as unknown as RobotsDeskStore,
      {} as RobotsStore,
    );
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    robots.mockClear();
  });

  it('counts nothing while none is shown', async () => {
    names = [];
    expect(await service().shown()).toEqual([]);
    expect(robots).not.toHaveBeenCalled();
  });

  it('counts once a minute, and once more as soon as one is hidden', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    names = ['coin', 'wall'];
    const desk = service();
    const usernames = async () => (await desk.shown()).map(({ username }) => username);
    expect(await usernames()).toEqual(['agent-coin', 'agent-wall']);
    await usernames();
    expect(robots).toHaveBeenCalledTimes(1);

    names = ['wall'];
    expect(await usernames()).toEqual(['agent-wall']);
    expect(robots).toHaveBeenCalledTimes(2);

    vi.setSystemTime(Date.now() + 61_000);
    await usernames();
    expect(robots).toHaveBeenCalledTimes(3);
    // Never one that is hidden, not even to leave it out.
    expect(robots.mock.calls.every((call: unknown[]) => call[1] === true)).toBe(true);
  });

  it('says nothing of who changed a robot, or of what the team alone counts', async () => {
    names = ['wall'];
    expect(await service().shown()).toEqual([
      {
        username: 'agent-wall',
        acting: true,
        rule: { version: 2, en: 'Rule.', fa: 'قاعده.', since: '2026-12-29T00:00:00.000Z' },
        record: { settled: 7, outcome_right: 4, score_right: 1, passed: 1 },
      },
    ]);
  });
});
