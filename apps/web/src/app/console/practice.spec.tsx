import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PracticeResponse } from '@fmip/contracts';
import { CONSOLE_T, type ConsoleLang } from '@/lib/console-lang';
import { EDITION, NO_EDITION, practiceAnswer, runOf } from './practice.fixture';
import { PracticeDesk, dialOf } from './practice-dials';
import { PracticeAnswerBlock, PracticeDetails, PracticeLines, scaleOf } from './practice-result';
import {
  FAMILY_WORDS,
  PRACTICE_GROUPS,
  confidenceWords,
  dialsWords,
  periodWords,
  pointsOf,
  readyDials,
  refusalOf,
  sameDials,
} from './practice-words';

/** The practice page of the forecast model, every state of it (T-2504, D-662). */
const now = vi.hoisted(() => ({ lang: 'en' as ConsoleLang, answer: null as unknown }));
vi.mock('#console-t', async () => {
  const { CONSOLE_T: made } = await import('@/lib/console-lang');
  return { useT: () => made[now.lang], useWordedNow: () => true };
});
vi.mock('@/lib/console-t-server', async () => {
  const { CONSOLE_T: made } = await import('@/lib/console-lang');
  return { consoleT: async () => made[now.lang] };
});
vi.mock('@/lib/console-practice', () => ({ consolePractice: async () => now.answer }));
vi.mock('@/lib/console-practice-actions', () => ({ runPractice: vi.fn() }));

const KEYS = Object.keys(FAMILY_WORDS);
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\u200e/g, '')
    .replace(/\s+/g, ' ');
const ok = (data: PracticeResponse) => ({ ok: true, status: 200, data, setCookie: null });
const page = async (answer: unknown) => {
  now.answer = answer;
  const { default: Page } = await import('./(app)/practice/page');
  return renderToStaticMarkup(await Page());
};
const desk = (over: Partial<PracticeResponse> = {}, opened?: Record<string, number>) =>
  renderToStaticMarkup(
    <PracticeDesk edition={EDITION} page={practiceAnswer(over)} opened={opened} />,
  );

beforeEach(() => {
  now.lang = 'en';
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
    expect(text(html)).toContain('You have not run anything yet');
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
    expect(ranges[0]).toContain('min="50"');
    expect(ranges.slice(1).every((range) => range.includes('min="0"'))).toBe(true);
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

describe('the page’s words', () => {
  const t = CONSOLE_T.en;
  it('puts a typed number on the nearest step a dial may have', () => {
    expect(dialOf('52', 'shots')).toBe(50);
    expect(dialOf('400', 'shots')).toBe(150);
    expect(dialOf('-3', 'shots')).toBe(0);
    expect(dialOf('', 'strength')).toBe(50);
    expect(dialOf('10', 'strength')).toBe(50);
    expect(dialOf('x', 'shots')).toBe(0);
  });

  it('calls a run by what differs from the machine', () => {
    expect(dialsWords(readyDials('machine', KEYS), t)).toBe('all at 100');
    expect(dialsWords(readyDials('strength', KEYS), t)).toBe('Team strength 100');
    expect(dialsWords({ ...readyDials('machine', KEYS), shots: 150, form: 0 }, t)).toBe(
      'Shots 150; without Form; the rest at 100',
    );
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
