import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PracticeResponse } from '@fmip/contracts';
import { CONSOLE_T, type ConsoleLang } from '@/lib/console-lang';
import { judged, practiceAnswer, row, runOf, setting } from './practice.fixture';
import { PracticeFreeze } from './practice-freeze';
import { PracticePlaces } from './practice-places';
import { PracticeRuns } from './practice-runs';
import { refusalOf } from './practice-words';

/** The five places of settings that matches to come judge (T-2509, D-662). */
const now = vi.hoisted(() => ({ lang: 'en' as ConsoleLang, answer: null as unknown }));
vi.mock('#console-t', async () => {
  const { CONSOLE_T: made } = await import('@/lib/console-lang');
  return { useT: () => made[now.lang], useWordedNow: () => true };
});
vi.mock('@/lib/console-t-server', async () => {
  const { CONSOLE_T: made } = await import('@/lib/console-lang');
  return { consoleT: async () => made[now.lang] };
});
const called = vi.hoisted(() => ({ with: [] as unknown[][], fresh: 0 }));
vi.mock('@/lib/console-api', () => ({
  consoleCall: async (...of: unknown[]) => {
    called.with.push(of);
    return now.answer;
  },
}));
vi.mock('next/cache', () => ({
  revalidatePath: () => {
    called.fresh += 1;
  },
}));

const text = (html: string) =>
  html
    .replaceAll('<!-- -->', '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\u200e/g, '')
    .replace(/\s+/g, ' ');
const places = (...of: PracticeResponse['places']) => [
  ...of,
  ...Array.from({ length: 5 - of.length }, () => null),
];
const drawn = (over: Partial<PracticeResponse> = {}) => {
  const { places: five, ended } = practiceAnswer(over);
  return renderToStaticMarkup(<PracticePlaces base="/agents" places={five} ended={ended} />);
};
const freeze = (over: Partial<PracticeResponse> = {}, run = runOf('better')) =>
  renderToStaticMarkup(<PracticeFreeze base="/agents" run={run} page={practiceAnswer(over)} />);

beforeEach(() => {
  now.lang = 'en';
  called.with = [];
  called.fresh = 0;
});

describe('the five places', () => {
  it('say that they are free, and where a setting is frozen from', () => {
    expect(text(drawn())).toContain(
      'All 5 places are free. To freeze a setting, open one of the runs below.',
    );
    expect(drawn()).not.toContain('<form');
  });

  it('show for each what is counted, missed, last recorded and when it ends', () => {
    const html = drawn({ places: places(setting(1)) });
    expect(text(html)).toContain('Counted 120 of 1,000 matches Missed 3 matches Last forecast');
    expect(text(html)).toContain('Day of the verdict About 18 March');
    expect(html).toContain('aria-valuemax="1000" aria-valuenow="120"');
    expect(html).toContain('style="inline-size:12%"');
    expect(html).toContain(`href="/agents/practice/runs/${setting(1).run.id}"`);
    expect(text(html)).toContain('4 of 5 places free.');
    expect(text(html)).not.toMatch(/Late:/);
  });

  it('never tell how a setting is doing before its verdict, though its run has a word', () => {
    const html = text(drawn({ places: places(setting(1)) }));
    expect(html).not.toMatch(/Better|Worse|points|\+5\.5/);
    expect(html).toContain('Until then nothing says whether it is doing well or badly');
  });

  it('say that a forecast is late, and what it costs', () => {
    const html = drawn({ places: places(setting(1, { coverage: 'delayed' })) });
    expect(html).toContain('role="status"');
    expect(text(html)).toContain('Late: at least one match of the next six hours');
  });

  it('invent no time, no count and no day that there is not', () => {
    const html = text(
      drawn({
        places: places(
          setting(1, {
            counted: 0,
            missed: 0,
            last_updated_at: null,
            coverage: 'not_supplied',
            expected_on: null,
          }),
        ),
      }),
    );
    expect(html).toContain('Counted 0 of 1,000 matches Missed None Last forecast None yet');
    expect(html).toContain('Not known yet: too few matches are scheduled');
  });

  it('can each be stopped for a reason, and say that it is for good', () => {
    const html = drawn({ places: places(setting(1), setting(2)) });
    expect(html.match(/<form/g)).toHaveLength(2);
    expect(html).toContain(`name="setting" value="${setting(2).id}"`);
    expect(html.match(/<textarea[^>]*required=""/g)).toHaveLength(2);
    expect(text(html)).toContain('it gets no verdict and cannot go on again');
  });

  it('keep the ones that ended, with who stopped them and why', () => {
    const html = drawn({
      ended: [
        setting(1, {
          ended_at: '2027-02-10T09:00:00.000Z',
          ended_by: 'mamali',
          ended_why: 'Two alike',
        }),
      ],
    });
    expect(text(html)).toContain('Stopped (1)');
    expect(text(html)).toMatch(/Stopped by mamali , .*, after 120 of 1,000 matches: Two alike/);
    expect(html).not.toContain('<form');
  });

  it('set a Persian name apart on the English page, and a Latin one on the Persian', () => {
    expect(drawn({ places: places(setting(1)) })).toContain('<bdi dir="rtl">شوت بیشتر، بدون فرم');
    now.lang = 'fa';
    const html = drawn({ places: places(setting(1, { name: 'Shots up' })) });
    expect(html).toContain('<bdi dir="ltr">Shots up</bdi>');
    expect(text(html)).toContain('۱۲۰ از ۱٬۰۰۰ بازی');
  });
});

describe('freezing a run', () => {
  it('says what a thousand matches can and cannot see, before it is asked', () => {
    const html = freeze();
    expect(text(html)).toContain(
      '1,000 matches show only a large difference reliably, from about 16 points.',
    );
    expect(text(html)).toContain('is seen about 15 times in 100');
    expect(text(html)).toContain('“no difference seen” is the likeliest answer');
    expect(html.indexOf('likeliest')).toBeLessThan(html.indexOf('<form'));
    expect(html).toContain(`name="run" value="${runOf('better').id}"`);
    expect(html).toContain('maxLength="60"');
  });

  it('says that the sixth is judged more strictly', () => {
    const html = text(freeze({ next_level: 0.0083 }));
    expect(html).toContain('is seen fewer than 15 times in 100');
    expect(html).toContain('a large difference reliably, from more than 16 points.');
    expect(html).toContain('The first five settings are frozen: this one is judged more strictly');
  });

  it('has no form where there is nothing to freeze, and says why', () => {
    const run = runOf('better');
    const all = [1, 2, 3, 4, 5].map((place) => setting(place, { name: `Name ${String(place)}` }));
    for (const [html, says] of [
      [freeze({ places: places(setting(2, { run })) }), 'Frozen in place 2:'],
      [freeze({}, runOf('better', { edition: 2 })), 'This run is of older data.'],
      [freeze({}, runOf('better', { periods: ['2025-H1'] })), 'Only a run on every league'],
      [freeze({}, runOf('better', { competitions: [] })), 'Only a run on every league'],
      [freeze({ places: all }), 'The five places are taken: Name 1 , Name 2'],
    ] as const) {
      expect(text(html)).toContain(says);
      expect(html).not.toContain('<form');
      expect(html).toContain('href="/agents/practice#practice-places"');
    }
  });

  it('marks a frozen run in the list', () => {
    const html = (frozen: boolean) =>
      text(
        renderToStaticMarkup(
          <PracticeRuns base="" runs={[row(7, { frozen })]} edition={null} older={null} />,
        ),
      );
    expect(html(true)).toContain('Frozen');
    expect(html(false)).not.toContain('Frozen');
  });
});

describe('the two presses', () => {
  const form = (of: Record<string, string>) => {
    const made = new FormData();
    for (const [name, value] of Object.entries(of)) made.set(name, value);
    return made;
  };
  const NONE = { error: null, done: null };
  const refused = (status: number, message: string) => ({
    ok: false,
    status,
    error: { error: 'conflict', message },
    setCookie: null,
  });

  it('send what was typed, and draw the page again once it is done', async () => {
    const { freezePractice, stopPractice } = await import('@/lib/console-practice-actions');
    now.answer = { ok: true, status: 201, data: {}, setCookie: null };
    expect(await freezePractice(NONE, form({ run: 'r', name: 'Shots', reason: 'To see' }))).toEqual(
      { error: null, done: 'Frozen.' },
    );
    expect(await stopPractice(NONE, form({ setting: 's/1', reason: 'Enough' }))).toEqual({
      error: null,
      done: 'Stopped.',
    });
    expect(called.with).toEqual([
      [
        'practice/settings',
        { method: 'POST', body: { run_id: 'r', name: 'Shots', reason: 'To see' } },
      ],
      ['practice/settings/s%2F1/stop', { method: 'POST', body: { reason: 'Enough' } }],
    ]);
    expect(called.fresh).toBe(2);
  });

  it('word a refusal, and say of no answer that nobody knows', async () => {
    const { freezePractice } = await import('@/lib/console-practice-actions');
    now.answer = refused(409, 'The five places are taken. Stop one first.');
    expect((await freezePractice(NONE, form({}))).error).toBe(
      'The five places are taken. Stop one first.',
    );
    for (const status of [0, 502]) {
      now.answer = refused(status, 'Bad gateway');
      expect((await freezePractice(NONE, form({}))).error).toContain('it may have been done');
    }
    expect(called.fresh).toBe(0);
  });

  it('have words for every refusal of the API', () => {
    const api = join(import.meta.dirname, '../../../../api/src/modules');
    const said = (file: string, part: RegExp) =>
      [
        ...part
          .exec(readFileSync(join(api, file), 'utf8').replaceAll('\r\n', '\n'))![0]
          .matchAll(/['`]([A-Z][^'`]*\.)['`]/g),
      ].map((found) => found[1]!.replace(/\$\{\w+_M(?:AX|IN)\}/g, '3'));
    const refusals = [
      ...said('practice/internal/settings.ts', /SETTING_REFUSED = \{.*?\n\}/s),
      ...said('practice/internal/practice-rules.ts', /function checkFreeze.*?\n\}/s),
      ...said('practice/internal/practice-answers.ts', /export const absent.*/s),
      ...said('practice/practice-settings.controller.ts', /export class .*/s),
      ...said('console-acting/console-reasons.ts', /function reasonOf.*?\n\}/s),
      // The page sends a run's own id.
    ].filter((message) => message !== 'Say which run is to be frozen.');
    expect(refusals).toHaveLength(14);
    for (const message of refusals)
      expect(refusalOf(message, CONSOLE_T.fa), message).toMatch(/[\u0600-\u06ff]/);
    const t = CONSOLE_T.en;
    expect(refusalOf('A name is one line, with no hidden or direction character.', t)).toContain(
      'hidden character',
    );
  });

  it('tell a verdict by its word, the word over the machine’s setting, and what it is from', () => {
    const html = drawn({ ended: [judged(1, 'better')] });
    const said = text(html);
    expect(said).toContain('Judged by matches to come');
    expect(said).toContain('▲ Better than strength alone');
    expect(said).toContain('Against the machine’s setting: no difference seen');
    expect(said).toContain('Over 1,012 matches on 46 days, up to');
    expect(said).toContain(
      '4 matches put off, broken off, awarded or without a result in time, and left out.',
    );
    expect(said).toContain('9 matches had no forecast in time and are not in it.');
    // It stands in view, and is none of the stopped ones.
    expect(said).not.toContain('Stopped (');
    expect(said).not.toContain('verdict');
    expect(html.indexOf('Better than')).toBeLessThan(html.indexOf('<details'));
  });

  it('call a better one a candidate, and offer nothing to press', () => {
    const html = drawn({ ended: [judged(1, 'better')] });
    expect(text(html)).toContain('It makes this setting a candidate, and no more');
    expect(text(html)).toContain('and then your yes');
    expect(text(html)).toContain(
      'Chance alone makes each of these two answers a better or a worse',
    );
    expect(html).not.toMatch(/<(button|form|input)/);
    for (const answer of ['worse', 'no_difference'] as const)
      expect(text(drawn({ ended: [judged(1, answer)] }))).not.toContain('candidate');
  });

  it('call none a candidate that the machine’s setting beat', () => {
    const { comparisons } = judged(1, 'better').verdict!;
    const against = (answer: 'better' | 'worse') =>
      comparisons.map((one) => (one.against === 'machine' ? { ...one, answer } : one));
    const behind = text(drawn({ ended: [judged(1, 'better', { comparisons: against('worse') })] }));
    expect(behind).toContain('if anything here is a candidate it is the machine’s setting');
    expect(behind).not.toContain('It makes this setting a candidate');
    expect(
      text(drawn({ ended: [judged(1, 'better', { comparisons: against('better') })] })),
    ).toContain('It makes this setting a candidate');
  });

  it('say which difference was not seen, and what chance does, when only the machine’s was', () => {
    const { comparisons } = judged(1, 'no_difference').verdict!;
    const worse = comparisons.map((one) =>
      one.against === 'machine' ? { ...one, answer: 'worse' as const } : one,
    );
    const said = text(drawn({ ended: [judged(1, 'no_difference', { comparisons: worse })] }));
    expect(said).toContain('Its difference from strength alone was not large enough');
    expect(said).toContain('Chance alone');
    expect(text(drawn({ ended: [judged(1, 'no_difference')] }))).not.toContain('Chance alone');
  });

  it('say of a gain under a point that it is too small to matter', () => {
    const { comparisons } = judged(1, 'better').verdict!;
    const [first, second] = comparisons;
    const little = [{ ...first!, gain: 0.2, low: 0.01, high: 0.4 }, second!];
    const small = 'too small to matter';
    expect(text(drawn({ ended: [judged(1, 'better', { comparisons: little })] }))).toContain(small);
    expect(text(drawn({ ended: [judged(1, 'better')] }))).not.toContain(small);
  });

  it('say that no difference seen is not that there is none', () => {
    const said = text(drawn({ ended: [judged(1, 'no_difference')] }));
    expect(said).toContain('＝ No difference seen');
    expect(said).toContain('which is not that there is none');
  });

  it('warn where a tenth or more of its matches were missed, and say nothing of none', () => {
    const care = 'read the answer with care';
    expect(text(drawn({ ended: [judged(1, 'worse', { missed: 180 })] }))).toContain(care);
    expect(text(drawn({ ended: [judged(1, 'worse', { missed: 100 })] }))).not.toContain(care);
    const none = text(drawn({ ended: [judged(1, 'worse', { missed: 0, left_out: 0 })] }));
    expect(none).not.toContain('in time');
    expect(none).not.toContain('left out');
  });

  it('set the site’s own forecast beside a verdict, or say that there was none', () => {
    const html = text(drawn({ ended: [judged(1, 'better')] }));
    expect(html).toContain('This setting');
    expect(html).toMatch(/The site’s published forecast.*?640/);
    const { lines } = judged(1, 'better').verdict!;
    const without = lines.map((line) =>
      line.line === 'published'
        ? { ...line, coverage: 'not_supplied' as const, matches: 0, loss: null, own_loss: null }
        : line,
    );
    const none = text(drawn({ ended: [judged(1, 'better', { lines: without })] }));
    expect(none).toContain('had no published forecast of any of these matches');
    expect(none).not.toContain('What the site had said');
  });
});
