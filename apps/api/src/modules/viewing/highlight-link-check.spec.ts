import { describe, expect, it } from 'vitest';
import type { FailureCountsService } from '../failure-counts/failure-counts.service';
import {
  DEFAULT_LINK_CHECK_DAYS,
  HighlightLinkCheckService,
  dueAt,
  linkCheckDays,
} from './highlight-link-check.service';
import type { OfferedClip, PostgresHighlightFeedStore } from './internal/highlight-feed-store';
import { type LinkFetch, checkLink, youtubeVideo } from './internal/highlight-link';

const NOW = new Date('2026-12-11T04:41:00Z');
const OLD = new Date('2026-11-01T00:00:00Z');
const FACTS = { gender: 'men', ageGroup: 'senior', scores: [{ home: 1, away: 3 }] };

/** A scripted YouTube: oEmbed and thumbnail answers by video id. */
function youtube(
  answers: Record<string, { oembed: number | 'down'; title?: string; thumbnail?: number }>,
): { fetch: LinkFetch; asked: string[] } {
  const asked: string[] = [];
  const fetch: LinkFetch = (url) => {
    asked.push(url);
    const thumb = /i\.ytimg\.com\/vi\/([^/]+)\//.exec(url);
    if (thumb !== null) return Promise.resolve({ status: answers[thumb[1]!]?.thumbnail ?? 200 });
    const id = /v%3D([^&]+)/.exec(url)?.[1] ?? '';
    const answer = answers[id];
    if (answer === undefined || answer.oembed === 'down')
      return Promise.reject(new Error('no route'));
    return Promise.resolve(
      answer.oembed === 200
        ? { status: 200, json: { title: answer.title ?? 'Highlights', author_name: 'x' } }
        : { status: answer.oembed },
    );
  };
  return { fetch, asked };
}

describe('a link’s video (T-2085)', () => {
  it('reads the video id of each YouTube address, and nothing else', () => {
    expect(youtubeVideo('https://www.youtube.com/watch?v=eE47PZnOLt0&pp=0gcJCUkMAYcqIYzv')).toEqual(
      {
        id: 'eE47PZnOLt0',
      },
    );
    expect(youtubeVideo('https://youtu.be/ljLPONoXElI?t=4')).toEqual({ id: 'ljLPONoXElI' });
    expect(youtubeVideo('https://m.youtube.com/shorts/xLCj9rKAP1Q')).toEqual({ id: 'xLCj9rKAP1Q' });
    // Ajax v AZ, 2026-10-31: eight characters, no video.
    expect(youtubeVideo('https://www.youtube.com/watch?v=OrenEG42')).toEqual({ id: null });
    expect(youtubeVideo('https://www.youtube.com/channel/UC123')).toEqual({ id: null });
    expect(youtubeVideo('https://www.laliga.com/en-GB/video/1')).toBeNull();
    expect(youtubeVideo('not an address')).toBeNull();
  });

  it('tells a video there, gone and unknown apart, and never asks about a malformed one', async () => {
    const { fetch, asked } = youtube({
      okokokokok1: { oembed: 200, title: 'Al Faisaly 0-2 Al Nassr' },
      noembed0001: { oembed: 401 },
      removed0001: { oembed: 404 },
      private0001: { oembed: 403, thumbnail: 404 },
      private0002: { oembed: 403, thumbnail: 200 },
      throttled01: { oembed: 429 },
      unreachable: { oembed: 'down' },
    });
    const at = (id: string) => checkLink(`https://www.youtube.com/watch?v=${id}`, fetch);
    expect(await at('okokokokok1')).toEqual({
      state: 'available',
      title: 'Al Faisaly 0-2 Al Nassr',
    });
    expect(await at('noembed0001')).toEqual({ state: 'available', title: null });
    expect(await at('removed0001')).toEqual({ state: 'gone' });
    expect(await at('private0001')).toEqual({ state: 'gone' });
    expect(await at('private0002')).toEqual({ state: 'unknown' });
    expect(await at('throttled01')).toEqual({ state: 'unknown' });
    expect(await at('unreachable')).toEqual({ state: 'unknown' });
    const before = asked.length;
    expect(await at('OrenEG42')).toEqual({ state: 'gone' });
    expect(await checkLink('https://example.com/clip', fetch)).toEqual({ state: 'unknown' });
    expect(asked).toHaveLength(before);
  });
});

function clip(id: string, over: Partial<OfferedClip> = {}): OfferedClip {
  return {
    id,
    fixtureId: `fx-${id}`,
    url: `https://www.youtube.com/watch?v=${id}`,
    title: 'Pro League: Al-Faisaly vs Al-Nassr',
    createdAt: NEW_ENOUGH,
    withdrawnByCheck: null,
    facts: FACTS,
    ...over,
  };
}
const NEW_ENOUGH = new Date('2026-12-10T00:00:00Z');

function checker(
  offered: OfferedClip[],
  fetch: LinkFetch,
  days = 7,
): { check: HighlightLinkCheckService; withdrawn: [string, string][]; restored: string[] } {
  const withdrawn: [string, string][] = [];
  const restored: string[] = [];
  const store = {
    checked: () => Promise.resolve(offered),
    withdraw: (id: string, reason: string) => {
      withdrawn.push([id, reason]);
      return Promise.resolve(true);
    },
    restore: (id: string) => {
      restored.push(id);
      return Promise.resolve(true);
    },
  } as unknown as PostgresHighlightFeedStore;
  const failures = { watch: () => undefined } as unknown as FailureCountsService;
  const check = new HighlightLinkCheckService(store, failures, fetch, days);
  check.sleep = () => Promise.resolve();
  return { check, withdrawn, restored };
}

describe('the highlight link check (T-2085)', () => {
  it('withdraws a gone video and one whose own title is not the match’s, and keeps the rest', async () => {
    const { fetch } = youtube({
      keepkeepkee: { oembed: 200, title: 'Al Faisaly 1-3 Al Nassr | Highlights' },
      otherscore1: { oembed: 200, title: 'GOL DE CRISTIANO RONALDO / Al Faisaly 0-2 Al Nassr' },
      removed0001: { oembed: 404 },
      unreachable: { oembed: 'down' },
    });
    const { check, withdrawn } = checker(
      [
        clip('keepkeepkee'),
        clip('otherscore1'),
        clip('removed0001'),
        clip('unreachable'),
        // Refused by its stored title, without asking YouTube.
        clip('youthyouth1', { title: 'ZOSTRIH / Slovan Bratislava U19 – Real Betis U19 1:2' }),
      ],
      fetch,
    );
    const run = await check.run(NOW);
    expect(withdrawn).toEqual([
      [
        'otherscore1',
        'link check: score_differs (GOL DE CRISTIANO RONALDO / Al Faisaly 0-2 Al Nassr)',
      ],
      ['youthyouth1', 'link check: youth_clip'],
      ['removed0001', 'link check: video gone'],
    ]);
    expect(run).toMatchObject({
      offered: 5,
      refused_by_title: 2,
      asked: 4,
      gone: 1,
      unknown: 1,
      withdrawn: 3,
      held_back: false,
    });
  });

  it('withdraws nothing it found gone when too many are gone at once', async () => {
    const answers = Object.fromEntries(
      Array.from({ length: 12 }, (_, i) => [`gone${String(i).padStart(7, '0')}`, { oembed: 404 }]),
    );
    const { fetch } = youtube(answers);
    const { check, withdrawn } = checker(
      Object.keys(answers).map((id) => clip(id)),
      fetch,
    );
    const run = await check.run(NOW);
    expect(withdrawn).toEqual([]);
    expect(run).toMatchObject({ asked: 12, gone: 12, withdrawn: 0, held_back: true });
  });

  it('withdraws at most five title refusals a run, and none when twenty are refused at once', async () => {
    const { fetch } = youtube({});
    const replay = (n: number) =>
      Array.from({ length: n }, (_, i) =>
        clip(`replay${String(i).padStart(5, '0')}`, { title: '[REPLAY] LIVE MATCH' }),
      );
    const few = checker(replay(7), fetch);
    const run = await few.check.run(NOW);
    expect(few.withdrawn.map(([id]) => id)).toEqual(replay(5).map((c) => c.id));
    expect(run).toMatchObject({ refused_by_title: 7, withdrawn: 5, titles_held_back: false });
    const many = checker(replay(20), fetch);
    expect(await many.check.run(NOW)).toMatchObject({
      refused_by_title: 20,
      withdrawn: 0,
      titles_held_back: true,
    });
    expect(many.withdrawn).toEqual([]);
  });

  it('withdraws a refusal by the video’s own title before those by the stored title (T-2185)', async () => {
    const { fetch } = youtube({
      debrief0001: {
        oembed: 200,
        title: '"We deserved the 3 points" | THE DERBY DEBRIEF | Bristol City (H)',
      },
    });
    const stored = Array.from({ length: 5 }, (_, i) =>
      clip(`replay${String(i).padStart(5, '0')}`, { title: '[REPLAY] LIVE MATCH' }),
    );
    // Stored before the debrief, and its title says nothing wrong.
    const { check, withdrawn } = checker(
      [...stored, clip('debrief0001', { title: 'Championship: Derby vs Bristol City' })],
      fetch,
    );
    const run = await check.run(NOW);
    expect(withdrawn.map(([id]) => id)).toEqual([
      'debrief0001',
      ...stored.slice(0, 4).map((c) => c.id),
    ]);
    expect(withdrawn[0]?.[1]).toMatch(/^link check: not_highlights \(/);
    expect(run).toMatchObject({ refused_by_title: 6, withdrawn: 5 });
  });

  it('offers again what it withdrew once the reason no longer holds, and only then', async () => {
    const { fetch } = youtube({
      backagain01: { oembed: 200, title: 'Al Faisaly 1-3 Al Nassr | Highlights' },
      stillgone01: { oembed: 404 },
      unreachable: { oembed: 'down' },
      stillwrong1: { oembed: 200, title: 'Al Faisaly 0-2 Al Nassr' },
    });
    const was = (id: string) => clip(id, { withdrawnByCheck: 'link check: video gone' });
    const { check, withdrawn, restored } = checker(
      [was('backagain01'), was('stillgone01'), was('unreachable'), was('stillwrong1')],
      fetch,
    );
    const run = await check.run(NOW);
    expect(restored).toEqual(['backagain01']);
    // Already withdrawn: neither withdrawn again nor counted as offered.
    expect(withdrawn).toEqual([]);
    expect(run).toMatchObject({ offered: 0, restored: 1, gone: 0, refused_by_title: 0 });
  });

  it('asks about a new clip on every run and an older one once in the days set', () => {
    const fresh = { id: '00000000-0000-4000-8000-000000000001', createdAt: NEW_ENOUGH };
    expect(dueAt(fresh, NOW, 7)).toBe(true);
    const old = (id: string) => ({ id, createdAt: OLD });
    const ids = Array.from({ length: 70 }, (_, i) =>
      `${(i * 2654435761) % 4294967296}`.padStart(8, '0'),
    );
    const due = (day: number) =>
      ids.filter((id) => dueAt(old(id), new Date(NOW.getTime() + day * 86_400_000), 7));
    // Every older clip is due on exactly one day of any seven.
    const days = ids.map((id) => [0, 1, 2, 3, 4, 5, 6].filter((d) => due(d).includes(id)).length);
    expect(new Set(days)).toEqual(new Set([1]));
    expect(dueAt(old('00000001'), NOW, 1)).toBe(true);
  });

  it('reads HIGHLIGHT_LINK_CHECK_DAYS, 1 to 28, seven when empty, and stops the boot otherwise', () => {
    expect(linkCheckDays({})).toBe(DEFAULT_LINK_CHECK_DAYS);
    expect(linkCheckDays({ HIGHLIGHT_LINK_CHECK_DAYS: '1' })).toBe(1);
    expect(linkCheckDays({ HIGHLIGHT_LINK_CHECK_DAYS: ' ' })).toBe(7);
    expect(() => linkCheckDays({ HIGHLIGHT_LINK_CHECK_DAYS: '0' })).toThrow(/1 to 28/);
    expect(() => linkCheckDays({ HIGHLIGHT_LINK_CHECK_DAYS: 'x' })).toThrow(/1 to 28/);
  });
});
