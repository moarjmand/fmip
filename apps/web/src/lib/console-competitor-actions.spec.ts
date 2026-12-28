import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  editCompetitorPage,
  removeCompetitorPicture,
  requestFromNote,
  saveCompetitor,
} from './console-competitor-actions';

/** What the forms of the page of competitors really send (T-2376 to T-2378, D-620). */

const state = vi.hoisted(() => ({
  asked: [] as { path: string; init: { method: string; body?: unknown } }[],
  answer: { ok: true, status: 200, data: { id: 'x' } } as unknown,
}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('./console-t-server', async () => {
  const { CONSOLE_T } = await import('./console-lang');
  return { consoleT: async () => CONSOLE_T.fa };
});
vi.mock('./console-api', () => ({
  consoleCall: async (path: string, init: { method: string; body?: unknown }) => {
    state.asked.push({ path, init });
    return state.answer;
  },
}));

const NOTHING = { error: null, done: null };
const form = (fields: Record<string, string>): FormData => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

beforeEach(() => {
  state.asked = [];
  state.answer = { ok: true, status: 200, data: { id: 'x' } };
});

describe('the forms of the page of competitors', () => {
  it('send only what was changed, so an old open form undoes nobody’s work', async () => {
    // Opened while the page took pictures; since then somebody made it a link alone.
    const was = { url: 'https://a.example/', topic: 'home', label: '', mode: 'by_hand' };
    await editCompetitorPage(
      NOTHING,
      form({
        id: 'p',
        was: JSON.stringify({ ...was, terms_note: '' }),
        url: was.url,
        topic: was.topic,
        label: 'صفحه‌ی اول',
        pictures: 'on',
        terms_note: '',
      }),
    );
    expect(state.asked[0]).toEqual({
      path: 'competitor-pages/p',
      init: { method: 'PATCH', body: { label: 'صفحه‌ی اول' } },
    });
  });

  it('send all of a new one', async () => {
    await saveCompetitor(NOTHING, form({ name: 'Rival', field: 'scores' }));
    expect(state.asked[0]?.init).toEqual({
      method: 'POST',
      body: { name: 'Rival', name_fa: '', field: 'scores', summary: '', main: false },
    });
  });

  it('name the picture that was taken away', async () => {
    const said = await removeCompetitorPicture(
      NOTHING,
      form({ id: 'a', seen_on: '2026-11-20', device: 'phone', reason: 'چهره' }),
    );
    expect(said.done).toBe('عکس ۲۹ آبان، گوشی برداشته شد.');
  });

  it('make a request of an idea in one call, and say when it is one already', async () => {
    expect((await requestFromNote('n', 'رقیب یکم، صفحه‌ی اول')).done).toBe('به درخواست‌ها رفت.');
    expect(state.asked).toEqual([
      {
        path: 'competitor-notes/n/request',
        init: { method: 'POST', body: { seen: 'رقیب یکم، صفحه‌ی اول' } },
      },
    ]);
    state.answer = {
      ok: false,
      status: 409,
      error: { error: 'conflict', message: 'This idea is a request already.' },
    };
    expect(await requestFromNote('n', 'x')).toMatchObject({
      error: 'این ایده پیش از این درخواست شده است.',
      done: null,
    });
  });
});
