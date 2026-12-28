import type { SocialInsightsView } from '@fmip/contracts';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CONSOLE_T, type ConsoleLang } from '@/lib/console-lang';
import { SocialInsights, axisOf, lossRows, readingState } from './social-insights';
import {
  INSIGHTS,
  INSIGHTS_EMPTY,
  INSIGHTS_OLD,
  INSIGHTS_REFUSED,
  POSTS,
  insightPost,
} from './social-insights.fixture';
import { headlineOf, insightsHref, type InsightsQuery } from './social-insights-posts';
import { lengthWords } from './social-insights-words';

const cookie = vi.hoisted(() => ({ lang: undefined as ConsoleLang | undefined }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: () => (cookie.lang === undefined ? undefined : { value: cookie.lang }),
  }),
}));
vi.mock('@/app/console/console-link', () => ({
  ConsoleLink: ({ children, ...rest }: ComponentProps<'a'>) => <a {...rest}>{children}</a>,
}));
vi.mock('@/lib/social-insights-actions', () => ({}));
vi.mock('#console-t', async () => {
  const { CONSOLE_T: made } = await import('@/lib/console-lang');
  return { useT: () => made[cookie.lang ?? 'fa'] };
});

const QUERY: InsightsQuery = { net: null, post: null, all: false };
const page = (view: SocialInsightsView = INSIGHTS, query: Partial<InsightsQuery> = {}) =>
  renderToStaticMarkup(<SocialInsights view={view} query={{ ...QUERY, ...query }} />);
/** What a person reads: the text without the tags. */
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ');
const row = (html: string, id: string) =>
  html.slice(html.indexOf(`id="post-${id}"`)).split('</li>')[0]!;

describe('the page on how the posts were received (T-2334, D-603)', () => {
  beforeEach(() => {
    cookie.lang = 'en';
  });

  it('says how fresh the counts are, and where they are from', () => {
    expect(readingState(INSIGHTS)).toBe('ok');
    expect(text(page())).toContain('The counts are up to date Last read from Buffer:');
    expect(readingState(INSIGHTS_OLD)).toBe('old');
    expect(text(page(INSIGHTS_OLD))).toContain('Nothing has been read for over two days');
  });

  it('says that reading is refused, why, and that the numbers are older', () => {
    expect(readingState(INSIGHTS_REFUSED)).toBe('refused');
    const said = text(page(INSIGHTS_REFUSED));
    expect(said).toContain('The Buffer key works, but may not read the counts.');
    expect(said).toContain('The numbers here are from the last good reading.');
    expect(said).toContain('The sending of all posts has been stopped since');
  });

  it('is never green without a count, and speaks of none it does not hold', () => {
    const bare = (view: SocialInsightsView) =>
      text(page({ ...view, reading: { ...view.reading, newest_as_of: null } }));
    // Read again after a deletion, or with a key that is given nothing.
    const none = { ...INSIGHTS, reading: { ...INSIGHTS.reading, newest_as_of: null } };
    expect(readingState(none)).toBe('none');
    expect(bare(INSIGHTS)).toContain('Reading is on; we hold no count yet Last read from Buffer:');
    expect(bare(INSIGHTS)).not.toContain('up to date');
    expect(bare(INSIGHTS_REFUSED)).toContain('The Buffer key works, but may not read the counts.');
    expect(bare(INSIGHTS_REFUSED)).not.toContain('The numbers here');
    expect(bare(INSIGHTS_OLD)).toContain('Nothing has been read for over two days. ');
    expect(bare(INSIGHTS_OLD)).not.toContain('The counts are old');
  });

  it('says of the counts it still holds, when reading was turned off, that they are held', () => {
    const young = POSTS.find((p) => p.at_week.state === 'counting')!;
    const off = {
      ...INSIGHTS,
      reading: { ...INSIGHTS.reading, on: false },
      suggestions: [{ kind: 'turn_on' as const }],
    };
    const said = text(page(off, { post: young.id }));
    expect(said).toContain('Nothing is read any more. The counts below are from the last readings');
    expect(said).toContain('the numbers here no longer change, and new posts get none');
    // True of a post of eight days too: it speaks of the count, not of the post's age.
    expect(said).toContain(
      'No seventh-day count, and reading is off; it is not compared with the rest until that is on.',
    );
    expect(said).not.toContain('knows only our own side');
    expect(said).not.toContain('we do not know how many saw');
    expect(said).not.toContain('Compared with the other posts from');
    // The network goes on counting this one, and we no longer hear of it.
    const going = POSTS.find(
      (p) => p.reading.state === 'counted' && p.reading.counting === 'going',
    )!;
    expect(text(page(INSIGHTS, { post: going.id }))).toContain('Still counting (until');
    const sheet = text(page(off, { post: going.id }));
    expect(sheet).toContain('but reading is off, so this number will not change');
    expect(sheet).not.toContain('Still counting');
  });

  it('claims nothing on the first day', () => {
    expect(readingState(INSIGHTS_EMPTY)).toBe('off');
    const said = text(page(INSIGHTS_EMPTY));
    expect(said).toContain('Reading of counts is off');
    expect(said).toContain('Turn on the reading of the posts’ counts');
    expect(said).toContain('No person approved a post in this time');
    expect(said).toContain('No post was published in this time.');
    expect(said).toContain('No approved post was lost in the last 28 days.');
    expect(said).toContain('There are no two groups to compare yet.');
    expect(said).not.toMatch(/NaN|undefined|Infinity/);
  });

  it('adds the losses of both networks up, the most first, and shows none that is zero', () => {
    const rows = lossRows(INSIGHTS);
    expect(rows[0]).toEqual({ cause: 'too_late', of: { instagram: 6, x: 0 }, total: 6 });
    expect(rows.map((r) => r.total)).toEqual([...rows.map((r) => r.total)].sort((a, b) => b - a));
    expect(rows.reduce((n, r) => n + r.total, 0)).toBe(23);
    // Published 35 of 65 approved, 23 lost: the tiles and the table say the same.
    const said = text(page());
    expect(said).toContain('Published 35 of 65 posts approved in the last 28 days');
    expect(said).toContain('Approved, never published 23 Most often: approved too late (');
  });

  it('shows a dash, not a zero, for a week from before anything was approved', () => {
    const said = text(page());
    expect(said).toContain('2 November 440 — — —');
    expect(said).toContain('21 December still open 300 12 7');
  });

  it('gives a list row its number, or says why it has none', () => {
    const t = CONSOLE_T.en;
    const said = (n: number) =>
      headlineOf(
        POSTS.find((p) => p.id.endsWith(String(n)))!,
        t,
      );
    expect(said(1)).toEqual({ value: '77', words: 'People reached' });
    expect(said(3)).toEqual({ value: null, words: 'No counts yet' });
    expect(said(4)).toEqual({ value: null, words: 'No counts given' });
    expect(said(50)).toEqual({ value: null, words: 'Not found in Buffer' });
    expect(said(53)).toEqual({ value: null, words: 'Not supplied by the network' });
    expect(said(55)).toEqual({ value: null, words: 'Zero, or not reported' });
  });

  it('opens one post under its own line, by its address, with what is missing named', () => {
    const post = POSTS[0]!;
    expect(row(page(), post.id)).toContain('aria-expanded="false"');
    const html = row(page(INSIGHTS, { post: post.id }), post.id);
    expect(html).toContain('aria-expanded="true"');
    const said = text(html);
    expect(said).toContain('Not supplied for this post: Views, Shares, Saves, New followers');
    expect(said).toContain('Comments Zero, or not reported');
    expect(said).toContain('Still counting (until 30 days after publishing)');
    expect(said).toContain('Compared with the other posts from 2 January.');
    expect(html).toContain('rel="noopener noreferrer"');
    // Only the chosen one is open.
    expect(page(INSIGHTS, { post: post.id }).match(/aria-expanded="true"/g)).toHaveLength(1);
  });

  it('says how much of a clip was watched, from its own length', () => {
    const post = POSTS.find((p) => p.medium === 'clip')!;
    expect(text(page(INSIGHTS, { post: post.id }))).toContain(
      'On average a viewer watched 45% of the clip’s length.',
    );
  });

  it('shows a post chosen on the chart even when it is older than the lines shown', () => {
    const old = POSTS.at(-1)!;
    expect(page()).not.toContain(`id="post-${old.id}"`);
    expect(page(INSIGHTS, { post: old.id })).toContain(`id="post-${old.id}"`);
    expect(page(INSIGHTS, { all: true })).toContain(`id="post-${old.id}"`);
  });

  it('keeps to one network when asked', () => {
    const html = page(INSIGHTS, { net: 'x' });
    const listed = html.slice(html.indexOf('id="posts"'));
    expect(listed.match(/id="post-/g)).toHaveLength(8);
    expect(insightsHref({ net: 'x', post: null, all: true }, { post: 'a' })).toBe(
      '/social/analytics?net=x&show=all&post=a#post-a',
    );
    expect(insightsHref({ net: 'x', post: 'a', all: false }, { post: null })).toBe(
      '/social/analytics?net=x#post-a',
    );
    expect(insightsHref(QUERY, { net: null, all: false })).toBe('/social/analytics#posts');
  });

  it('says of a comparison only what its posts allow', () => {
    const said = text(page());
    expect(said).toContain(
      '“Clips” were seen more: ahead of “Cards” in 100% of all possible pairs.',
    );
    expect(said).toContain('But the two also differ in card or clip, period (other weeks)');
    expect(said).toContain('There are still too few posts to suggest anything.');
    expect(said).toContain('No clear difference.');
    expect(said).toContain('Cannot be said: too many zeros here may mean “not reported”.');
    // Too few posts: how many there are, and no direction.
    expect(said).toContain(
      'Big matches or the others? The site’s top five competitions: 12, Other',
    );
    // One comparison is strong enough to say so.
    expect(said.match(/Clear difference/g)).toHaveLength(1);
  });

  it('puts what to do before the evidence, and the switch of reading last', () => {
    const html = renderToStaticMarkup(
      <SocialInsights view={INSIGHTS} query={QUERY} control={<i id="switch" />}>
        <i id="written" />
      </SocialInsights>,
    );
    const places = [
      'State of the counts',
      'Parts of the page',
      'What to try next',
      'Approved, never published',
      'Why did approved posts not go out?',
      'How was each post seen?',
      'What is seen more?',
      'Posts published in the last 90 days',
      'id="written"',
      'id="switch"',
    ].map((words) => html.indexOf(words));
    expect(places.every((at) => at > 0)).toBe(true);
    expect(places).toEqual([...places].sort((a, b) => a - b));
    // Its links go to parts that are there: without the forms, to none of theirs.
    const bare = page();
    const links = bare.split('<nav')[1]!.split('</nav>')[0]!;
    expect([...links.matchAll(/href="#(\w+)"/g)].map((m) => m[1])).toEqual(['posts', 'compare']);
    expect(bare).toContain('id="posts"');
    expect(bare).toContain('id="compare"');
  });

  it('says so of a network with posts and nothing to compare', () => {
    const view = {
      ...INSIGHTS,
      comparisons: INSIGHTS.comparisons.filter((c) => c.network !== 'x'),
    };
    const own = page(view).split('id="compare"')[1]!.split('</section>')[0]!;
    expect(text(own)).toMatch(
      / X .*No counts to compare yet; the list says why beside each post\./,
    );
  });

  it('counts the posts without a recorded cause, and never calls the largest group most of them', () => {
    const outcomes = INSIGHTS.outcomes.map((o) => ({
      ...o,
      lost: { ...o.lost, not_recorded: 90 },
    }));
    expect(text(page({ ...INSIGHTS, outcomes }))).toContain('180 without a recorded cause');
  });

  it('keeps the wide digits of the Persian face out of its numbers', () => {
    expect(page().replaceAll('[&amp;:lang(en)]:tabular-nums', '')).not.toContain('tabular-nums');
  });

  it('says languages cannot be compared only while every post is in one', () => {
    const words = 'Languages cannot be compared yet';
    expect(text(page())).toContain(words);
    const persian = { ...INSIGHTS, posts: [insightPost(1, 1, { body: 'متن فارسی' })] };
    expect(text(page(persian))).not.toContain(words);
  });

  it('never proposes a step without what it rests on, in either language', () => {
    for (const lang of ['fa', 'en'] as const) {
      cookie.lang = lang;
      const html = page();
      const steps = html.slice(html.indexOf('<ol'), html.indexOf('</ol>'));
      expect(steps.match(/<li /g)).toHaveLength(INSIGHTS.suggestions.length);
      expect(steps.match(/<h3/g)).toHaveLength(INSIGHTS.suggestions.length);
      expect(text(steps)).not.toMatch(/undefined|null|NaN|\[object/);
    }
  });

  it('keeps every count out of the model’s words: no forecast is judged here', () => {
    // Rule 6: a post about the model is a post; its reach says nothing of the model.
    expect(page()).not.toContain('text-brand');
    expect(page()).not.toMatch(/accura/i);
  });

  it('draws a round axis over the highest post', () => {
    expect(axisOf(0)).toEqual({ top: 4, ticks: [0, 2, 4] });
    expect(axisOf(37)).toEqual({ top: 40, ticks: [0, 20, 40] });
    expect(axisOf(249)).toEqual({ top: 400, ticks: [0, 200, 400] });
    expect(axisOf(1000)).toEqual({ top: 1000, ticks: [0, 500, 1000] });
  });

  it('says a length in the unit a person would', () => {
    const t = CONSOLE_T.en;
    expect(lengthWords(5_400, t)).toBe('5.4 s');
    expect(lengthWords(960_000, t)).toBe('16 min');
    expect(lengthWords(700 * 60_000, t)).toBe('12 hours');
  });
});
