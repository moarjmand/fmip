import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CrewFace, RobotView } from '@fmip/contracts';
import type * as Api from '@/lib/api';
import { CREW_MISSION } from '@/components/crew-list';
import { rankRobots } from '@/lib/robots-page';

const read = vi.hoisted(() => vi.fn());
const readCrew = vi.hoisted(() => vi.fn());
const readAgainst = vi.hoisted(() => vi.fn());
const cookie = vi.hoisted(() => vi.fn());
vi.mock('@/lib/session', () => ({ sessionCookieHeader: cookie }));
vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof Api>()),
  fetchRobots: read,
  fetchCrew: readCrew,
  fetchAgainstRobots: readAgainst,
}));
// One read a request is React's; a test asks anew each time.
vi.mock('react', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  cache: (fn: unknown) => fn,
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));
const { default: RobotsPage, generateMetadata } = await import('./page');

const robot = (name: string, settled: number, right: number, over: Partial<RobotView> = {}) => ({
  username: `agent-${name}`,
  acting: true,
  rule: {
    version: 1,
    en: `The rule of ${name}.`,
    fa: `قاعده‌ی ${name}.`,
    since: '2026-12-29T00:00:00.000Z',
  },
  record: { settled, outcome_right: right, score_right: 3, passed: 12 },
  ...over,
});
const answer = (...robots: RobotView[]) =>
  read.mockResolvedValue({
    ok: true,
    status: 200,
    data: { generated_at: '2026-12-29T00:00:00.000Z', robots },
    setCookie: null,
  });
const crewIs = (...crew: CrewFace[]) =>
  readCrew.mockResolvedValue({
    ok: true,
    status: 200,
    data: { generated_at: '2026-12-29T00:00:00.000Z', crew },
    setCookie: null,
  });
const params = (locale: string) => ({ params: Promise.resolve({ locale }) });
const page = async (locale = 'en') => renderToStaticMarkup(await RobotsPage(params(locale)));
/** The words of one robot's row, tags gone. */
const row = (html: string, name: string) =>
  (html.split('<li').find((part) => part.includes(`data-robot="agent-${name}"`)) ?? '')
    .replace(/^[^>]*>/, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');

beforeEach(() => {
  for (const mock of [read, readCrew, readAgainst, cookie]) mock.mockReset();
  crewIs();
});

describe('while no robot is shown', () => {
  it('there is no page', async () => {
    answer();
    await expect(page()).rejects.toThrow('NOT_FOUND');
    expect((await generateMetadata(params('en'))).title).not.toContain('robots');
  });

  it('a read that failed is said, and not indexed', async () => {
    read.mockResolvedValue({ ok: false, status: 503, error: null, setCookie: null });
    expect(await page()).toContain('data-testid="robots-unavailable"');
    expect((await generateMetadata(params('en'))).robots).toEqual({ index: false, follow: false });
  });
});

describe('the crew, which uses the site as members do (T-2469)', () => {
  const RABONA: CrewFace = {
    username: 'agent-crew-rabona',
    mission: 'match_talk',
    language: 'en',
    acting: true,
  };
  const words = (html: string) =>
    html
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  it('is said with what it is, what the model is given, and how one is kept away', async () => {
    answer(robot('form', 60, 30));
    crewIs(RABONA, { ...RABONA, username: 'agent-crew-sorkhab', language: 'fa', acting: false });
    const html = await page();
    const said = words(html);
    for (const line of [
      'There is no person behind any of them',
      'theirs are counted apart',
      'An AI writes their words',
      'It is not told who wrote them',
      'may keep them for up to 30 days',
      'You can block a robot on its page',
      'Talks about matches. Writes in English.',
      'Not active at the moment.',
    ])
      expect(said, line).toContain(line);
    expect(html).toContain('href="/en/u/agent-crew-rabona"');
    // After the twelve, and in none of their numbers.
    expect(html.indexOf('data-robot="agent-form"')).toBeLessThan(
      html.indexOf('data-testid="crew"'),
    );
    expect(words(await page('fa'))).toContain(
      'درباره‌ی بازی‌ها گفت‌وگو می‌کند. به انگلیسی می‌نویسد.',
    );
  });

  it('has the page to itself while none of the twelve is shown', async () => {
    answer();
    crewIs(RABONA);
    const html = await page();
    expect(html).toContain('data-testid="crew"');
    expect(html).not.toContain('data-testid="robots-lead"');
    expect(html).not.toContain('data-testid="robots-unavailable"');
    const { description, robots } = await generateMetadata(params('en'));
    expect(description).toContain('use the site as members do');
    expect(robots).not.toEqual({ index: false, follow: false });
    expect(readAgainst).not.toHaveBeenCalled();
  });

  it('is not said to be nobody when it could not be read', async () => {
    answer();
    readCrew.mockResolvedValue({ ok: false, status: 503, error: null, setCookie: null });
    expect(words(await page())).toContain('The robots cannot be shown right now.');
    // The twelve were read and stand on the page: only some are missing.
    answer(robot('form', 60, 30));
    const html = await page();
    expect(words(html)).toContain('Some of the robots cannot be shown right now.');
    expect(html).toContain('data-robot="agent-form"');
  });

  it('has a sentence for each thing one of them may be there to try', () => {
    const personas = JSON.parse(
      readFileSync(
        join(import.meta.dirname, '../../../../../../packages/db/scripts/data/crew.json'),
        'utf8',
      ),
    ) as { mission: string }[];
    const missions = new Set(personas.map(({ mission }) => mission));
    expect([...missions].filter((mission) => CREW_MISSION[mission] === undefined)).toEqual([]);
  });
});

describe('the order', () => {
  it('is by the share right, then by how much it rests on, and none under the floor', () => {
    const { ranked, waiting, coin } = rankRobots([
      robot('coin', 100, 34),
      robot('form', 60, 30),
      robot('ledger', 120, 60),
      robot('wall', 29, 29),
      robot('skeptic', 0, 0),
    ]);
    expect(ranked.map((r) => [r.username, r.share])).toEqual([
      ['agent-ledger', 50],
      ['agent-form', 50],
      ['agent-coin', 34],
    ]);
    expect(waiting.map((r) => r.username)).toEqual(['agent-wall', 'agent-skeptic']);
    expect(coin).toBe(34);
    expect(rankRobots([robot('form', 60, 30), robot('coin', 29, 10)]).coin).toBeNull();
  });
});

describe('the page', () => {
  it('says who runs them, and that their picks are nobody else’s', async () => {
    answer(robot('form', 60, 30));
    const html = await page();
    expect(html).toContain('There is no person behind it: the Stadiomind team wrote the rule');
    expect(html).toContain('never counted among the members’ picks');
  });

  it('gives each its whole rule and its record, and its label', async () => {
    answer(robot('form', 60, 31), robot('coin', 100, 34));
    const html = await page();
    expect(row(html, 'form')).toContain(
      'Agent Form Robot 52% 31 of 60 results right 3 exact scores left out 12 matches',
    );
    expect(row(html, 'form')).toContain('The rule of form. This rule since 29 December 2026');
    expect(html).toContain('href="/en/u/agent-form"');
  });

  it('marks the coin’s share on the others’ bars alone, and only when it has one', async () => {
    answer(robot('form', 60, 30), robot('coin', 100, 34));
    const marked = await page();
    expect(marked.match(/data-testid="robot-coin"/g)).toHaveLength(1);
    expect(marked).toContain('inset-inline-start:34%');
    expect(marked).toContain('data-testid="robots-coin"');
    answer(robot('form', 60, 30), robot('coin', 10, 3));
    expect(await page()).not.toMatch(/robots?-coin/);
  });

  it('gives no share under thirty finished picks, and says how many there are', async () => {
    answer(robot('wall', 7, 7));
    const html = await page();
    expect(row(html, 'wall')).toContain('7 of 30 finished picks');
    expect(html).not.toMatch(/robot-share|%/);
  });

  it('keeps a score in the rule on one line', async () => {
    const rule = {
      version: 1,
      en: 'It is 0–0; or 1–1.',
      fa: '۰–۰',
      since: '2026-12-29T00:00:00.000Z',
    };
    answer(robot('wall', 60, 30, { rule }));
    expect(await page()).toContain('It is 0\u2060–\u20600; or 1\u2060–\u20601.');
    expect(await page('fa')).toContain('۰\u2060–\u2060۰');
  });

  it('says that a record is older than the rule it stands beside', async () => {
    const rule = { version: 2, en: 'New.', fa: 'تازه.', since: '2027-02-01T00:00:00.000Z' };
    answer(robot('wall', 60, 30, { rule }));
    const said = row(await page(), 'wall');
    expect(said).toContain('This version of the rule since 1 February 2027 . The record counts');
  });

  it('says when one has been stopped', async () => {
    answer(robot('form', 60, 30, { acting: false }));
    expect(row(await page(), 'form')).toContain('not predicting at the moment');
  });

  it('is in Persian on the Persian page, the rule too; elsewhere the rule is the English one', async () => {
    answer(robot('form', 60, 30));
    const fa = await page('fa');
    expect(row(fa, 'form')).toContain('ربات فرم');
    expect(row(fa, 'form')).toContain('۳۰ نتیجه‌ی درست از ۶۰');
    expect(fa).toContain('<p lang="fa" dir="rtl" data-testid="robot-rule">قاعده‌ی form.</p>');
    expect(await page('de')).toContain('<p lang="en" dir="ltr" data-testid="robot-rule">The rule');
  });
});

describe('the reader beside the robots (T-2369)', () => {
  const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const beside = (robots: unknown[]) =>
    readAgainst.mockResolvedValue({ ok: true, status: 200, data: { robots }, setCookie: null });
  const pair = {
    username: 'agent-form',
    matches: 12,
    you_right: 7,
    robot_right: 5,
  };

  it('is not there for a guest, and nothing is asked', async () => {
    answer(robot('form', 60, 24));
    expect(await page()).not.toContain('against-robots');
    expect(readAgainst).not.toHaveBeenCalled();
    // Nor for a session that has run out.
    cookie.mockResolvedValue('fmip=old');
    readAgainst.mockResolvedValue({ ok: false, status: 401 });
    expect(await page()).not.toContain('against-robots');
  });

  it('counts the matches both picked, in the reader’s own numerals, and names no winner', async () => {
    answer(robot('form', 60, 24));
    cookie.mockResolvedValue('fmip=mine');
    beside([pair]);
    const html = await page();
    expect(readAgainst).toHaveBeenCalledWith('fmip=mine');
    const own = words(html.slice(html.indexOf('data-testid="against-robots"')));
    expect(own).toMatch(/Agent Form Robot 12 7 5/);
    expect(own).toContain('No points and no place come of it');
    expect(own).not.toMatch(/won|beat|winner|badge|prize|%/i);
    expect(words(await page('fa'))).toMatch(/۱۲ ۷ ۵/);
  });

  it('says so when there is no such match yet, or when it could not be read', async () => {
    answer(robot('form', 60, 24));
    cookie.mockResolvedValue('fmip=mine');
    beside([]);
    expect(words(await page())).toContain('no finished match that both of you picked');
    readAgainst.mockResolvedValue({ ok: false, status: 503 });
    expect(words(await page())).toContain('could not be read just now');
  });
});
