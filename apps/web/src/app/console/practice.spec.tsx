import { renderToReadableStream, renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PracticeResponse } from '@fmip/contracts';
import { CONSOLE_T, type ConsoleLang } from '@/lib/console-lang';
import { EDITION, NO_EDITION, practiceAnswer, row, runOf } from './practice.fixture';
import { PracticeCompare } from './practice-compare';
import {
  afterPress,
  askedOf,
  dialOf,
  isOf,
  matchesOf,
  noAnswer,
  requestOf,
  whyNot,
} from './practice-ask';
import { PracticeDesk } from './practice-dials';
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
vi.mock('@/lib/console-practice-actions', () => ({
  runPractice: vi.fn(),
  freezePractice: vi.fn(),
  stopPractice: vi.fn(),
}));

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
    expect(text(html)).toContain('No practice data yet');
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
    expect(text(html)).toContain('3,400 matches in 3 leagues, from 1 July 2024 to 30 June 2026');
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
    expect(text(folded!)).toContain('13 more (all at 100, and counted)');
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
    expect(text(own)).toContain(
      'the gain must be at least 1 point and too large to be luck (now 3.2 times its error)',
    );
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
      /Run 7 ▲ Better than strength alone Against the machine’s setting: no difference seen .*\+5\.5 points between \+3\.1 and \+7\.9 Better .*−1\.7 points between −3\.8 and \+0\.4 No difference seen worse zero better Above zero is a better forecast\. To compare: strength alone is about 68 points ahead of knowing nothing\. Over 3,400 matches in 96 weeks/,
    );
    expect(block('worse')).toContain('▼ Worse than strength alone');
    expect(block('no_difference')).toContain('＝ No difference seen');
  });

  it('keeps green and red for a verdict', () => {
    const strips = (answer: 'better' | 'worse' | 'no_difference' | 'too_few') =>
      renderToStaticMarkup(<PracticeAnswerBlock run={runOf(answer)} known={false} />).match(
        /-translate-y-1\/2 rounded-pill (bg-[a-z]+)/g,
      )![0];
    expect(strips('better')).toContain('bg-model');
    expect(strips('worse')).toContain('bg-danger');
    expect(strips('no_difference')).toContain('bg-fg');
    expect(strips('too_few')).toContain('bg-fg');
  });

  it('gives no word to too few matches, and says how many it takes', () => {
    const words = block('too_few');
    expect(words).toContain('Too few matches for an answer');
    expect(words).toContain('at least 2,500 matches in 40 weeks');
    expect(words).not.toContain('Better');
    // How sure a few matches were is no figure worth a sentence.
    expect(words).not.toContain('The chances this setting gave');
  });

  it('says when the same question had been asked', () => {
    const html = renderToStaticMarkup(<PracticeAnswerBlock run={runOf('better')} known />);
    expect(text(html)).toContain('it was not counted again');
  });

  it('draws both ranges on one scale that holds them', () => {
    const { comparisons } = runOf('better');
    expect(scaleOf([{ ...comparisons[0]!, gain: -17, low: -20.5, high: -13 }])).toBe(20.5);
    // A small gain is drawn small: ten points a side at the least.
    expect(scaleOf(comparisons)).toBe(10);
    const thin = runOf('better', { by_period: [{ period: '2026-H1', gain: 0.5, matches: 400 }] });
    const bars = renderToStaticMarkup(<PracticeDetails run={thin} edition={EDITION} />);
    expect(bars).toContain('inset-inline-start:50%;inline-size:2.5%');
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
    expect(html).toContain('Compare only the figures of one row');
    expect(html).toContain('Your run');
    expect(html).not.toContain('got into the data');
  });

  it('before any run sets the machine beside each way, on the matches that way has', () => {
    const html = text(
      renderToStaticMarkup(<PracticeLines lines={practiceAnswer().lines} run={false} />),
    );
    expect(html).toContain('Way Matches That way The machine ');
    expect(html).toMatch(/Bookmakers’ prices .* 2,900 38\.0% 37\.0%/);
    expect(html).toContain('Compare only the figures of one row');
    expect(html).not.toContain('Your run');
  });

  it('calls a run that beat the prices a fault to look for, and few prices few', () => {
    const with_ = (change: object) =>
      text(
        renderToStaticMarkup(
          <PracticeLines
            lines={runOf('better').lines.map((line) =>
              line.line === 'prices' ? { ...line, ...change } : line,
            )}
            run
          />,
        ),
      );
    expect(with_({ loss: 0.97, own_loss: 0.96 })).toContain('got into the data');
    expect(with_({ loss: 0.97, own_loss: 0.96, matches: 400 })).not.toContain('got into the data');
    const few = with_({ loss: null, own_loss: null, matches: 120, coverage: 'not_supplied' });
    expect(few).toContain('Too few of these matches have a bookmaker’s price.');
    expect(few).not.toMatch(/Not there yet: [^.]*prices/);
  });

  it('does not call a league of an older version of the data by its id', () => {
    const part = { competition: 'c0ffee00-0000-4000-8000-000000000000', gain: 1, matches: 400 };
    const html = renderToStaticMarkup(
      <PracticeDetails run={runOf('better', { by_competition: [part] })} edition={EDITION} />,
    );
    expect(html).not.toContain('c0ffee00');
    expect(text(html)).toContain('A league the newest data has not');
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
    expect(said).toMatch(/all leagues, data version 2/);
    expect(html).toContain(`href="/agents/practice/runs/${row(3).id}"`);
    expect(html.match(/type="checkbox"/g)).toHaveLength(3);
    expect(html).toContain('aria-label="Choose run 3 to compare"');
    expect(said).toContain('Tick two to 4 runs');
  });

  it('says so when there is none, and links the older ones when there are more', () => {
    expect(text(list([]))).toContain('No run yet.');
    expect(list(undefined, '/practice?before=6')).toContain('href="/agents/practice?before=6"');
    expect(list()).not.toContain('before=');
    expect(list()).not.toContain('Newest runs');
    const back = (runs: ReturnType<typeof row>[]) =>
      renderToStaticMarkup(
        <PracticeRuns
          base="/agents"
          runs={runs}
          edition={EDITION}
          older={null}
          newest="/practice"
        />,
      );
    expect(back([row(2)])).toContain('href="/agents/practice"');
    expect(text(back([]))).toContain('There is no older run than that. Newest runs');
  });

  it('keeps runs of other tables or other matches apart', () => {
    const t = CONSOLE_T.en;
    const [a, b] = [EDITION.competitions[0]!.id, EDITION.competitions[1]!.id];
    expect(comparable([row(1), row(2)], t)).toBeNull();
    expect(
      comparable([row(1, { competitions: [a, b] }), row(2, { competitions: [b, a] })], t),
    ).toBeNull();
    expect(comparable([row(1), row(2, { edition: 2 })], t)).toContain(
      'not of one version of the data',
    );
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
    expect(said).toContain('For “better”, times the error 3.2 3.2');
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
    expect(text(html)).toContain(
      'For “better” at this number: at least 1 point and 3.2 times the error.',
    );
    expect(html).toContain(`href="/agents/practice?from=${row(7).id}"`);
    await expect(Page({ params: Promise.resolve({ id: 'none' }) })).rejects.toThrow('not found');
  });

  it('puts the dials of the run one came from on the page', async () => {
    now.runs.set(row(7).id, runOf('better'));
    const from = await page(ok(practiceAnswer()), { from: row(7).id });
    expect(from).toMatch(
      /aria-label="Shots, dial"[^>]*value="150"|value="150"[^>]*aria-label="Shots, dial"/,
    );
    expect(from).not.toContain('could not be read');
    const missing = await page(ok(practiceAnswer()), { from: 'none' });
    expect(missing).not.toContain('value="150"');
    expect(text(missing)).toContain('The run you came from could not be read');
    expect(text(await page(ok(practiceAnswer())))).not.toContain('could not be read');
  });

  it('keeps the run one came from through the older pages of the list', async () => {
    now.runs.set(row(7).id, runOf('better'));
    now.older = (before) => ok({ runs: [row(before - 1)], before: before - 1 } as never);
    const answer = ok(practiceAnswer({ runs: [row(7)] }));
    const first = await page(answer, { from: row(7).id });
    expect(first).toContain(`/practice?from=${row(7).id}&amp;before=7"`);
    const second = await page(answer, { from: row(7).id, before: '7' });
    expect(second).toContain(`/practice?from=${row(7).id}&amp;before=6"`);
    expect(second).toContain(`/practice?from=${row(7).id}"`);
    const plain = await page(answer, { before: '7' });
    expect(plain).toContain('/practice?before=6"');
    expect(plain).toContain('/practice"');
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

describe('one press (T-2504)', () => {
  const t = CONSOLE_T.en;
  const all = {
    dials: { ...readyDials('machine', KEYS), shots: 130 },
    leagues: new Set(EDITION.competitions.map((one) => one.id)),
    periods: new Set(EDITION.periods),
    note: '',
  };
  const league = EDITION.competitions[1]!.id;
  const one = { ...all, leagues: new Set([league]), periods: new Set([EDITION.periods[0]!]) };

  it('asks for all of them by naming none, and for some by their names', () => {
    expect(requestOf(all, EDITION)).toEqual({
      dials: all.dials,
      competitions: null,
      periods: null,
      note: null,
    });
    expect(requestOf({ ...one, note: ' why ' }, EDITION)).toMatchObject({
      competitions: [league],
      periods: [EDITION.periods[0]],
      note: ' why ',
    });
    expect(matchesOf(all, EDITION)).toBe(EDITION.matches);
    expect(matchesOf(one, EDITION)).toBe(EDITION.counts[1]![0]);
  });

  it('refuses the two lines of comparison over everything alone, and a choice of nothing', () => {
    const machine = readyDials('machine', KEYS);
    expect(whyNot(all, EDITION, t)).toBeNull();
    expect(whyNot({ ...all, dials: machine }, EDITION, t)).toContain('Change a dial');
    // Of some matches its figure is nowhere on the page.
    expect(whyNot({ ...one, dials: machine }, EDITION, t)).toBeNull();
    expect(whyNot({ ...all, leagues: new Set<string>() }, EDITION, t)).toContain(
      'at least one league',
    );
  });

  it('knows whether the answer on the page is of what is chosen now', () => {
    const run = runOf('better', { dials: all.dials, competitions: null, periods: null });
    expect(isOf(run, all, EDITION)).toBe(true);
    expect(isOf(run, { ...all, dials: { ...all.dials, shots: 125 } }, EDITION)).toBe(false);
    expect(isOf(run, one, EDITION)).toBe(false);
    const part = { ...run, competitions: [league], periods: [EDITION.periods[0]!] };
    expect(isOf(part, one, EDITION)).toBe(true);
  });

  it('says a run was not counted only when the API said so', () => {
    const no = (status: number, message?: string) =>
      askedOf(
        {
          ok: false,
          status,
          error: message === undefined ? null : ({ message } as never),
          setCookie: null,
        },
        t,
      );
    for (const status of [0, 500, 503])
      expect(no(status, 'The console is busy.').error, String(status)).toContain(
        'may have been counted',
      );
    expect(no(400, 'Xyz').error).not.toContain('may have been');
    expect(no(429, 'That is the most runs an hour allows.').error).toContain('next hour');
    const run = runOf('better');
    const made = (status: number) => askedOf({ ok: true, status, data: run, setCookie: null }, t);
    expect(made(201)).toEqual({ run, known: false, error: null });
    expect(made(200).known).toBe(true);
  });

  it('leaves the last answer where it was when the next one is refused', () => {
    const run = runOf('better');
    const before = { run, known: true, error: null };
    const after = afterPress(before, noAnswer(t));
    expect(after).toMatchObject({ run, known: true });
    expect(after.error).not.toBeNull();
    expect(afterPress(null, noAnswer(t)).run).toBeNull();
    const next = { run: runOf('worse'), known: false, error: null };
    expect(afterPress(after, next)).toBe(next);
  });
});

describe('the page’s words', () => {
  const t = CONSOLE_T.en;
  it('puts a typed number on the nearest step a dial may have', () => {
    for (const [typed, dial] of [
      ['52', 50],
      ['400', 150],
      ['-3', 0],
      ['۱۲۵', 125],
      ['١٢٥', 125],
      ['۱۰۲٫۶', 105],
      ['100%', 100],
      ['1,000', 150],
      ['12,5', 15],
      ['۱۰۰ ٪', 100],
    ] as const)
      expect(dialOf(typed, 'shots', 130), typed).toBe(dial);
    expect(dialOf('10', 'strength', 100)).toBe(50);
  });

  it('leaves a dial as it was when what is typed is no number', () => {
    for (const typed of ['', ' ', 'x', '1x', '1.2.3', '%', '-'])
      expect(dialOf(typed, 'shots', 130), typed).toBe(130);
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
    expect(periodWords('2025-H1', CONSOLE_T.fa)).toBe('دی ۱۴۰۳ تا تیر ۱۴۰۴');
    expect(periodWords('2022-H2', CONSOLE_T.fa)).toBe('تیر تا دی ۱۴۰۱');
    expect(periodWords('2022-H2', t)).toBe('Jul to Dec 2022');
    expect(confidenceWords(0.91, CONSOLE_T.fa)).toBe(
      'درصدهای این تنظیم حدود ۹٪ بیش از اندازه قاطع بودند.',
    );
    expect(confidenceWords(1.005, t)).toContain('about as bold');
    expect(confidenceWords(1.2, t)).toContain('too careful');
  });

  it('has words for every refusal of a run', () => {
    for (const message of [
      'There is no table of past matches yet.',
      'This is the machine’s own setting: it is on the page and is not a run.',
      'This is team strength alone: it is on the page and is not a run.',
      'This choice has the matches of less than two weeks: no error can be told from them.',
      'That is the most runs an hour allows.',
      'A note is one line of up to 200 characters.',
      'A note is one line, with no hidden or direction character.',
      'A note holds no e-mail address.',
      'Sign in to the console.',
    ])
      expect(refusalOf(message, CONSOLE_T.fa), message).toMatch(/[\u0600-\u06ff]/);
    expect(refusalOf('Something else.', t)).toBeUndefined();
    expect(refusalOf('A note is one line, with no hidden or direction character.', t)).toContain(
      'hidden character',
    );
  });
});
