import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConsoleLang } from './console-lang';

/**
 * What the analytics page's forms send, and what each answer says (T-2335).
 * The API's own specs prove the rules; none of these can change a post.
 */
const consoleCall = vi.fn();
const revalidatePath = vi.fn();
const lang = vi.hoisted(() => ({ now: 'en' as ConsoleLang }));
vi.mock('./console-api', () => ({ consoleCall: (...args: unknown[]) => consoleCall(...args) }));
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => revalidatePath(...args) }));
vi.mock('./console-t-server', async () => {
  const { CONSOLE_T } = await import('./console-lang');
  return { consoleT: async () => CONSOLE_T[lang.now] };
});

const actions = await import('./social-insights-actions');

const BEFORE = { error: null, done: null };
function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}
const ok = (data: unknown = null) => ({ ok: true, status: 200, data, setCookie: null });
const refused = (status: number, error: unknown = null) => ({
  ok: false,
  status,
  error,
  setCookie: null,
});

beforeEach(() => {
  consoleCall.mockReset();
  revalidatePath.mockReset();
  lang.now = 'en';
});

describe('the forms of the analytics page (T-2335, D-602)', () => {
  it('sends a mark as it was chosen, and takes back only the caller’s own', async () => {
    consoleCall.mockResolvedValue(ok());
    const mark = form({ post: 'a/b', verdict: 'good', about: 'angle', note: '  It says who.  ' });
    expect(await actions.markSocialPost(BEFORE, mark)).toEqual({
      error: null,
      done: 'Your mark is saved.',
    });
    expect(consoleCall).toHaveBeenLastCalledWith('social/insights/posts/a%2Fb/mark', {
      method: 'PUT',
      body: { verdict: 'good', about: 'angle', note: 'It says who.' },
    });
    expect(revalidatePath).toHaveBeenCalledWith('/console', 'layout');
    await actions.unmarkSocialPost(BEFORE, form({ post: 'p' }));
    expect(consoleCall).toHaveBeenLastCalledWith('social/insights/posts/p/mark', {
      method: 'DELETE',
      body: undefined,
    });
  });

  it('reads a number typed on either keyboard, and sends nothing that is no number', async () => {
    consoleCall.mockResolvedValue(ok());
    const count = (followers: string) =>
      actions.countSocialFollowers(
        BEFORE,
        form({ network: 'instagram', day: '2026-12-27', followers }),
      );
    for (const typed of ['1250', '۱۲۵۰', '١٢٥٠', '1,250', '۱٬۲۵۰', ' 1 250 ']) {
      expect((await count(typed)).error, typed).toBeNull();
      expect(consoleCall).toHaveBeenLastCalledWith('social/insights/followers', {
        method: 'PUT',
        body: { network: 'instagram', day: '2026-12-27', followers: 1250 },
      });
    }
    consoleCall.mockClear();
    for (const typed of ['', '1.2k', '-5', '12.5', '12,5', '1,25', '1,2500', 'many']) {
      expect((await count(typed)).error, typed).toBe('Write the number in full.');
    }
    expect(consoleCall).not.toHaveBeenCalled();
  });

  it('deletes the counts only when the box is ticked, and says how many went', async () => {
    const reason = 'The agreement ends.';
    expect((await actions.deleteSocialReadings(BEFORE, form({ reason }))).error).toBe(
      'Tick the box first to delete them.',
    );
    expect(consoleCall).not.toHaveBeenCalled();
    consoleCall.mockResolvedValue(ok({ readings: 412 }));
    expect(await actions.deleteSocialReadings(BEFORE, form({ reason, sure: 'yes' }))).toEqual({
      error: null,
      done: '412 readings deleted, and reading is off.',
    });
    expect(consoleCall).toHaveBeenCalledWith('social/insights/delete', {
      method: 'POST',
      body: { reason },
    });
  });

  it('never says that nothing was deleted when no answer came', async () => {
    const sure = form({ reason: 'The agreement ends.', sure: 'yes' });
    for (const status of [0, 500, 502, 503]) {
      consoleCall.mockResolvedValue(refused(status));
      const { error } = await actions.deleteSocialReadings(BEFORE, sure);
      expect(error, String(status)).toContain('it may or may not be done');
    }
    consoleCall.mockResolvedValue(refused(404));
    expect((await actions.deleteSocialReadings(BEFORE, sure)).error).toBe(
      'Nothing was deleted; try again.',
    );
  });

  it('turns reading on or off with its reason', async () => {
    consoleCall.mockResolvedValue(ok());
    const turn = (on: string) =>
      actions.setSocialReading(BEFORE, form({ on, reason: 'To see how they do.' }));
    expect((await turn('true')).done).toContain('Reading is on');
    expect(consoleCall).toHaveBeenLastCalledWith('social/insights/reading', {
      method: 'POST',
      body: { on: true, reason: 'To see how they do.' },
    });
    expect((await turn('false')).done).toBe('Reading is off.');
  });

  it('says what is wrong in words, in the reader’s language, and never the API’s own', async () => {
    const start = () => actions.startSocialExperiment(BEFORE, form({ network: 'x' }));
    const said: [unknown, string, string][] = [
      [
        refused(400, { message: 'The experiment is refused.', fields: { from: 'A day.' } }),
        'First day: from tomorrow to 30 days ahead.',
        'روز شروع: از فردا تا ۳۰ روز دیگر.',
      ],
      [
        refused(409, { message: 'This network has an experiment that is not ended yet.' }),
        'This network has an open experiment; write down its conclusion first.',
        'این شبکه یک آزمایش باز دارد؛ اول نتیجه‌ی آن را بنویسید.',
      ],
      [
        refused(429),
        'This hour’s limit is reached; try again next hour.',
        'در این ساعت به سقف رسید؛ ساعت بعد دوباره امتحان کنید.',
      ],
      [
        refused(401),
        'You are signed out of the console; sign in again.',
        'ورود شما به کنسول تمام شده؛ دوباره وارد شوید.',
      ],
      [
        refused(0),
        'No answer came from the server, so it may or may not be done; open the page again to see.',
        'از سرور پاسخی نیامد و معلوم نیست انجام شد یا نه؛ صفحه را دوباره باز کنید و ببینید.',
      ],
      [
        refused(400, { message: 'constructor' }),
        'It was not saved; try again.',
        'ذخیره نشد؛ دوباره امتحان کنید.',
      ],
    ];
    for (const [answer, en, fa] of said) {
      consoleCall.mockResolvedValue(answer);
      lang.now = 'en';
      expect(await start()).toEqual({ error: en, done: null });
      lang.now = 'fa';
      expect(await start()).toEqual({ error: fa, done: null });
    }
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('ends an experiment with its conclusion', async () => {
    consoleCall.mockResolvedValue(ok());
    const end = form({ experiment: 'e1', conclusion: 'Clips it is.' });
    expect((await actions.endSocialExperiment(BEFORE, end)).done).toBe('The experiment is ended.');
    expect(consoleCall).toHaveBeenCalledWith('social/insights/experiments/e1/end', {
      method: 'POST',
      body: { conclusion: 'Clips it is.' },
    });
  });
});
