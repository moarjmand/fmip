import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runPractice } from './console-practice-actions';

/** What a press of «اجرا» sends and draws again (T-2504, D-662). */

const state = vi.hoisted(() => ({
  asked: [] as { path: string; init: unknown }[],
  drawn: [] as unknown[][],
  answer: {} as unknown,
}));
vi.mock('next/cache', () => ({ revalidatePath: (...of: unknown[]) => state.drawn.push(of) }));
vi.mock('./console-t-server', async () => {
  const { CONSOLE_T } = await import('./console-lang');
  return { consoleT: async () => CONSOLE_T.en };
});
vi.mock('./console-api', () => ({
  consoleCall: async (path: string, init: unknown) => {
    state.asked.push({ path, init });
    return state.answer;
  },
}));

const REQUEST = { dials: { strength: 100 }, competitions: null, periods: null, note: null };

beforeEach(() => {
  state.asked = [];
  state.drawn = [];
});

describe('one press of the practice page', () => {
  it('asks once, and draws the list again with the run in it', async () => {
    state.answer = { ok: true, status: 201, data: { number: 7 }, setCookie: null };
    expect(await runPractice(REQUEST)).toMatchObject({ run: { number: 7 }, known: false });
    expect(state.asked).toEqual([
      { path: 'practice/runs', init: { method: 'POST', body: REQUEST } },
    ]);
    expect(state.drawn).toEqual([['/console', 'layout']]);
  });

  it('draws nothing again after a failure: with the API down that is the sign-in page', async () => {
    for (const status of [0, 500, 503, 409]) {
      state.answer = { ok: false, status, error: null, setCookie: null };
      const asked = await runPractice(REQUEST);
      expect(asked.run, String(status)).toBeNull();
      expect(asked.error, String(status)).not.toBeNull();
    }
    expect(state.drawn).toEqual([]);
  });
});
