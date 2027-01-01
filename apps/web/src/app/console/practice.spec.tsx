import { renderToReadableStream, renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PracticeResponse } from '@fmip/contracts';
import { CONSOLE_T, type ConsoleLang } from '@/lib/console-lang';
import { EDITION, NO_EDITION, practiceAnswer, row, runOf } from './practice.fixture';
import { PracticeCompare } from './practice-compare';
import { PracticeDesk, dialOf } from './practice-dials';
import { PracticeAnswerBlock, PracticeDetails, PracticeLines, scaleOf } from './practice-result';
import { PracticeRuns } from './practice-runs';
import {
  FAMILY_WORDS,
  PRACTICE_GROUPS,
  comparable,
  confidenceWords,
  dialsWords,
  periodWords,
  pointsOf,
  readyDials,
  refusalOf,
  sameDials,
} from './practice-words';

/** The practice page of the forecast model, every state of it (T-2504, D-662). */
const now = vi.hoisted(() => ({
  lang: 'en' as ConsoleLang,
  answer: null as unknown,
  runs: new Map<string, unknown>(),
  older: (_before: number): unknown => null,
}));
vi.mock('#console-t', async () => {
  const { CONSOLE_T: made } = await import('@/lib/console-lang');
  return { useT: () => made[now.lang], useWordedNow: () => true };
});
vi.mock('@/lib/console-t-server', async () => {
  const { CONSOLE_T: made } = await import('@/lib/console-lang');
  return { consoleT: async () => made[now.lang] };
});
vi.mock('@/lib/console-base', () => ({
  consoleBase: async () => '/agents',
  consoleUrl: async (path: string) => `/agents${path}`,
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('@/lib/console-practice', () => ({
  consolePractice: async () => now.answer,
  consolePracticeRun: async (id: string) =>
    now.runs.has(id)
      ? { ok: true, status: 200, data: now.runs.get(id), setCookie: null }
      : { ok: false, status: 404, error: null, setCookie: null },
  consolePracticeRuns: async (before: number) => now.older(before),
}));
vi.mock('@/lib/console-practice-actions', () => ({ runPractice: vi.fn() }));

const KEYS = Object.keys(FAMILY_WORDS);
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\u200e/g, '')
    .replace(/\s+/g, ' ');
const ok = (data: PracticeResponse) => ({ ok: true, status: 200, data, setCookie: null });
/** A page's own links are async components, which a static render does not wait for. */
const drawn = async (node: React.ReactNode): Promise<string> => {
  const stream = await renderToReadableStream(node);
  await stream.allReady;
  return (await new Response(stream).text()).replaceAll('<!-- -->', '');
};
const page = async (answer: unknown, query: Record<string, string> = {}) => {
  now.answer = answer;
  const { default: Page } = await import('./(app)/practice/page');
  return drawn(await Page({ searchParams: Promise.resolve(query) }));
};
const desk = (over: Partial<PracticeResponse> = {}, opened?: Record<string, number>) =>
  renderToStaticMarkup(
    <PracticeDesk edition={EDITION} page={practiceAnswer(over)} opened={opened} />,
  );

beforeEach(() => {
  now.lang = 'en';
  now.runs.clear();
});

describe('the practice page', () => {
  it('says that there is no table yet, with no dial to turn', async () => {
    const html = await page(ok(NO_EDITION));
    expect(text(html)).toContain('No table yet');
    expect(html).not.toContain('type="range"');
    expect(html).not.toContain('<button');
  });

  it('does not take an unread page for an empty one', async () => {
    const html = await page({ ok: false, status: 0, error: null, setCookie: null });
    expect(html).toContain('role="alert"');
    expect(text(html)).toContain('not that it is empty');
  });

  it('opens with the table’s days, a dial a kind of data, and the fixed lines', async () => {
    const html = await page(ok(practiceAnswer()));
    expect(text(html)).toContain('3,400 matches from 1 July 2024 to 30 June 2026, in 3 leagues');
    expect(html.match(/type="range"/g)).toHaveLength(23);
    expect(text(html)).toContain('Earlier runs are at the foot of this page.');
    expect(text(html)).toContain('Strength alone The line every run is held to. 3,400 36.7%');
    expect(text(html)).toContain('Not there yet: the site model’s method');
  });

  it('shows the ten kinds that spoke and folds the rest, each under its heading', () => {
    const html = desk();
    const [open, folded] = html.split('<details')!;
    expect(open!.match(/type="range"/g)).toHaveLength(10);
    expect(text(open!)).not.toContain('Head to head');
    expect(text(folded!)).toContain('13 more, which added nothing clear beside team strength');
    expect(text(folded!)).toContain('Head to head');
    for (const family of Object.values(FAMILY_WORDS))
      expect(PRACTICE_GROUPS).toContain(family.group);
  });

  it('labels both controls of a dial, and keeps strength at fifty or more', () => {
    const html = desk();
    const ranges = [...html.matchAll(/<input[^>]*type="range"[^>]*>/g)].map((one) => one[0]);
    for (const range of ranges) {
      const id = /\bid="([^"]+)"/.exec(range)![1]!;
      expect(html).toContain(`for="${id}"`);
    }
    // One scale for all of them; strength's own stops at fifty, and says so.
    expect(ranges.every((range) => range.includes('min="0"'))).toBe(true);
    expect(text(html)).toContain('so it does not go under 50.');
    expect(html).toContain('aria-label="Shots, dial"');
  });

  it('has nothing to run on a line of comparison, and says what to do', () => {
    const button = (html: string) =>
      /<button[^>]*aria-describedby="practice-why"[^>]*>/.exec(html)![0];
    expect(button(desk())).toContain('disabled=""');
    expect(text(desk())).toContain('Change a dial to run.');
    expect(text(desk({}, readyDials('strength', KEYS)))).toContain('Raise a dial to run.');
    const own = desk({}, { ...readyDials('machine', KEYS), shots: 50 });
    expect(button(own)).not.toContain('disabled=""');
    expect(text(own)).toContain('This will be run 7 , over 3,400 matches.');
    expect(text(own)).toContain('the gain must be at least 1 point and 3.2 times its error');
  });

  it('is not a form, so that a key in a number never counts a run', () => {
    expect(desk()).not.toContain('<form');
    expect(desk().match(/<button/g)).toHaveLength(
      desk().match(/<button[^>]*type="button"/g)!.length,
    );
  });
});

describe('a run’s result', () => {
  const block = (...of: Parameters<typeof runOf>) =>
    text(renderToStaticMarkup(<PracticeAnswerBlock run={runOf(...of)} known={false} />));

  it('puts the word first, then the points, their range and the matches', () => {
    expect(block('better')).toMatch(
      /Run 7 ▲ Better than strength alone .*\+5\.5 points between \+3\.1 and \+7\.9 Better .*−1\.7 points between −3\.8 and \+0\.4 No difference seen Over 3,400 matches in 96 weeks/,
    );
    expect(block('worse')).toContain('▼ Worse than strength alone');
    expect(block('no_difference')).toContain('＝ No difference seen');
  });

  it('gives no word to too few matches, and says how many it takes', () => {
    const words = block('too_few');
    expect(words).toContain('Too few matches for an answer');
    expect(words).toContain('at least 2,500 matches in 40 weeks');
    expect(words).not.toContain('Better');
  });

  it('says when the same question had been asked', () => {
    const html = renderToStaticMarkup(<PracticeAnswerBlock run={runOf('better')} known />);
    expect(text(html)).toContain('it was not counted again');
  });

  it('draws both ranges on one scale that holds them', () => {
    const { comparisons } = runOf('better');
    expect(scaleOf(comparisons)).toBeCloseTo(7.9);
    expect(scaleOf([{ ...comparisons[0]!, gain: 0, low: 0, high: 0 }])).toBe(2);
  });

  it('shows each kind’s real part with its dial, and what was left out', () => {
    const html = text(
      renderToStaticMarkup(<PracticeDetails run={runOf('better')} edition={EDITION} />),
    );
    expect(html).toContain('Team strength 70% 100 0%');
    expect(html).toContain('Shots 7.5% 150 1%');
    expect(html).toContain('1 more were at zero and left out.');
    expect(html).toContain('Jul to Dec 2024 +4.0 850');
    expect(html).toContain('2 of 3 above zero; see them all');
    expect(html).toContain('Super League Greece');
    expect(html).toContain('Super League Switzerland');
  });

  it('sets prices beside the run on just the matches that have one', () => {
    const html = text(renderToStaticMarkup(<PracticeLines lines={runOf('better').lines} run />));
    expect(html).toMatch(/Bookmakers’ prices .* 2,900 38\.0% 37\.0%/);
  });
});

describe('every run, kept (T-2505)', () => {
  const list = (runs = [row(7), row(6)], older: string | null = null) =>
    renderToStaticMarkup(
      <PracticeRuns base="/agents" runs={runs} edition={EDITION} older={older} />,
    );

  it('lists the poor ones with the good, each with the word of its own number', () => {
    const html = list([
      row(3, { gain: -6.2, answer: 'worse', note: 'Just a guess' }),
      row(2, { competitions: [EDITION.competitions[0]!.id], periods: ['2026-H1'], matches: 400 }),
      row(1, { edition: 2, gain: 0.4, answer: 'no_difference' }),
    ]);
    const said = text(html);
    expect(said).toMatch(/Run 3 .*Worse −6\.2/);
    expect(said).toContain('Just a guess');
    expect(said).toContain('1 league, 1 half-year · 400 matches');
    expect(said).toMatch(/all leagues, table 2/);
    expect(html).toContain(`href="/agents/practice/runs/${row(3).id}"`);
    expect(html.match(/type="checkbox"/g)).toHaveLength(3);
    expect(html).toContain('aria-label="Choose run 3 to compare"');
    expect(said).toContain('Tick two to 4 runs');
  });

  it('says so when there is none, and links the older ones when there are more', () => {
    expect(text(list([]))).toContain('No run yet.');
    expect(list(undefined, '/practice?before=6')).toContain('href="/agents/practice?before=6"');
    expect(list()).not.toContain('before=');
  });

  it('keeps runs of other tables or other matches apart', () => {
    const t = CONSOLE_T.en;
    const [a, b] = [EDITION.competitions[0]!.id, EDITION.competitions[1]!.id];
    expect(comparable([row(1), row(2)], t)).toBeNull();
    expect(
      comparable([row(1, { competitions: [a, b] }), row(2, { competitions: [b, a] })], t),
    ).toBeNull();
    expect(comparable([row(1), row(2, { edition: 2 })], t)).toContain('not of one table');
    expect(comparable([row(1), row(2, { periods: ['2026-H1'] })], t)).toContain('same matches');
    expect(comparable([row(1), row(2), row(3, { competitions: [a] })], t)).toContain(
      'same matches',
    );
  });

  it('sets runs side by side with only the dials that differ', () => {
    const one = runOf('better', { number: 4 });
    const two = runOf('worse', { number: 9, dials: { ...one.dials, shots: 25 } });
    const html = renderToStaticMarkup(<PracticeCompare runs={[one, two]} />);
    const said = text(html);
    expect(said).toContain('over the same 3,400 matches');
    expect(said).toMatch(/Shots 150 25/);
    const all = { ...one, dials: readyDials('strength', KEYS) };
    const most = { ...two, dials: Object.fromEntries(KEYS.map((key) => [key, 150])) };
    const every = text(renderToStaticMarkup(<PracticeCompare runs={[all, most]} />));
    expect(every).toMatch(/The dials that differ Team strength 100 150 /);
    expect(every).not.toContain('The other');
    expect(said).not.toContain('Corners');
    expect(said).toContain('The other 22 dials are the same');
    expect(said).toMatch(/Against strength alone \+5\.5 Better .* −6\.2 Worse/);
  });
});

describe('the addresses of a run (T-2505)', () => {
  const comparing = async (r: string) => {
    const { default: Page } = await import('./(app)/practice/compare/page');
    return text(await drawn(await Page({ searchParams: Promise.resolve({ r }) })));
  };

  it('opens one with its question, its answer and a way on from its dials', async () => {
    now.answer = ok(practiceAnswer());
    now.runs.set(row(7).id, runOf('better', { note: 'With more shots' }));
    const { default: Page, generateMetadata } = await import('./(app)/practice/runs/[id]/page');
    const titled = async (id: string) =>
      (await generateMetadata({ params: Promise.resolve({ id }) })).title;
    expect(await titled(row(7).id)).toBe('Run 7 · Forecast model practice');
    expect(await titled('none')).toBe('Forecast model practice');
    const html = await drawn(await Page({ params: Promise.resolve({ id: row(7).id }) }));
    expect(html).toContain('<h1');
    expect(text(html)).toContain('With more shots');
    expect(text(html)).toContain('Shots 150; without Form; the rest at 100');
    expect(text(html)).toContain('at least 1 point and 3.2 times the error');
    expect(html).toContain(`href="/agents/practice?from=${row(7).id}"`);
    await expect(Page({ params: Promise.resolve({ id: 'none' }) })).rejects.toThrow('not found');
  });

  it('puts the dials of the run one came from on the page', async () => {
    now.runs.set(row(7).id, runOf('better'));
    const from = await page(ok(practiceAnswer()), { from: row(7).id });
    expect(from).toMatch(
      /aria-label="Shots, dial"[^>]*value="150"|value="150"[^>]*aria-label="Shots, dial"/,
    );
    const missing = await page(ok(practiceAnswer()), { from: 'none' });
    expect(missing).not.toContain('value="150"');
  });

  it('does not take an unread older page for the end of the list', async () => {
    now.older = () => ({ ok: false, status: 0, error: null, setCookie: null });
    const html = await page(ok(practiceAnswer({ runs: [row(7)] })), { before: '5' });
    expect(text(html)).toContain('The older runs could not be read');
    now.older = (before) => ok({ runs: [row(before - 1)], before: null } as never);
    expect(text(await page(ok(practiceAnswer({ runs: [row(7)] })), { before: '5' }))).toContain(
      'Run 4',
    );
  });

  it('compares from the address, oldest first, and refuses one run or a mixed pair', async () => {
    now.runs.set(row(7).id, runOf('better'));
    now.runs.set(row(3).id, runOf('worse', { ...row(3), gain: -6.2, answer: 'worse' }));
    now.runs.set(row(2).id, runOf('better', { ...row(2), periods: ['2026-H1'] }));
    expect(await comparing(`${row(7).id},${row(3).id}`)).toMatch(/Run 3 .*Run 7/);
    expect(await comparing(row(7).id)).toContain('This needs two to 4 runs');
    expect(await comparing(`${row(7).id},gone`)).toContain('all of them read');
    expect(await comparing(`${row(7).id},${row(2).id}`)).toContain('not of the same matches');
  });
});

describe('the page’s words', () => {
  const t = CONSOLE_T.en;
  it('puts a typed number on the nearest step a dial may have', () => {
    expect(dialOf('52', 'shots')).toBe(50);
    expect(dialOf('400', 'shots')).toBe(150);
    expect(dialOf('-3', 'shots')).toBe(0);
    expect(dialOf('', 'strength')).toBe(50);
    expect(dialOf('10', 'strength')).toBe(50);
    expect(dialOf('x', 'shots')).toBe(0);
    expect(dialOf('۱۲۵', 'shots')).toBe(125);
  });

  it('calls a run by what differs from the machine', () => {
    expect(dialsWords(readyDials('machine', KEYS), t)).toBe('all at 100');
    expect(dialsWords(readyDials('strength', KEYS), t)).toBe('Team strength 100');
    expect(dialsWords({ ...readyDials('machine', KEYS), shots: 150, form: 0 }, t)).toBe(
      'Shots 150; without Form; the rest at 100',
    );
    expect(dialsWords(readyDials('most', KEYS), t)).toBe('Team strength 100; the rest at 150');
    const low = { ...Object.fromEntries(KEYS.map((key) => [key, 50])), strength: 150 };
    expect(dialsWords(low, t)).toBe('Team strength 150; the rest at 50');
    const some = { shots: 100, h2h: 0, strength: 100 };
    expect(dialsWords(some, t)).toBe('Team strength 100, Shots 100');
    expect(sameDials({ a: 1 }, { a: 1, b: 2 })).toBe(false);
  });

  it('writes points, half-years and sureness in both languages', () => {
    expect(pointsOf(-0.04, t)).toBe('\u200e0.0');
    expect(pointsOf(4.46, CONSOLE_T.fa)).toBe('\u200e+۴٫۵');
    expect(periodWords('2025-H1', CONSOLE_T.fa)).toBe('ژانویه تا ژوئن ۲۰۲۵');
    expect(confidenceWords(0.91, CONSOLE_T.fa)).toBe(
      'این پیش‌بینی‌ها حدود ۹٪ بیش از حد مطمئن بودند.',
    );
    expect(confidenceWords(1.005, t)).toContain('about as sure');
    expect(confidenceWords(1.2, t)).toContain('less sure');
  });

  it('has words for every refusal of a run', () => {
    for (const message of [
      'There is no table of past matches yet.',
      'This is the machine’s own setting: it is on the page and is not a run.',
      'This is team strength alone: it is on the page and is not a run.',
      'This choice has the matches of less than two weeks: no error can be told from them.',
      'That is the most runs an hour allows.',
      'A note is one line of up to 200 characters.',
      'Sign in to the console.',
    ])
      expect(refusalOf(message, CONSOLE_T.fa), message).toMatch(/[\u0600-\u06ff]/);
    expect(refusalOf('Something else.', t)).toBeUndefined();
  });
});
