import type { CoverageState, KeyPlayers, MatchCentre, MatchSummaryResponse } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EN } from '@/i18n/messages';
import { matchWords } from '@/lib/words-server';
import { AbsentCard, ComingCard, type ComingItem } from './match-centre-cards';
import { MatchCentreView, absentModules, comingModules, pageAbsences } from './match-centre-view';
import { liveSlots } from './match-live-slots';

/**
 * "After kick-off you'll see" (T-1745, D-366; board P2-3): before kick-off
 * the in-play modules with nothing yet -- live timeline, statistics, player
 * statistics, xG, line-ups -- are one card, not an empty card each. The card
 * says what the season's declared coverage says of each: coming, limited,
 * or not supplied in this competition. Once a module has data it is drawn as
 * itself, and from kick-off on there is no card.
 */

const empty = { coverage: 'not_supplied' as const, last_updated_at: null, data: null };
const team = (id: string, name: string) => ({
  id,
  name,
  short_name: null,
  code: null,
  formation: null,
  coach: null,
});
const COVERED: MatchCentre['coverage'] = {
  scores: 'available',
  incidents: 'available',
  lineups: 'available',
  statistics: 'available',
  standings: 'available',
  availability: 'available',
  advanced_statistics: 'available',
};
/** The Persian Gulf Pro League's shape on the board: two limited, the rest not supplied. */
const LIMITED: MatchCentre['coverage'] = {
  ...COVERED,
  incidents: 'limited',
  lineups: 'limited',
  statistics: 'not_supplied',
  availability: 'not_supplied',
  advanced_statistics: 'not_supplied',
};
const centre = (
  fixture: Partial<MatchCentre['fixture']> = {},
  rest: Partial<MatchCentre> = {},
): MatchCentre =>
  ({
    fixture: {
      id: 'f1',
      kickoff_at: '2099-11-06T20:00:00.000Z',
      status: 'scheduled',
      minute: null,
      competition: { id: 'c', name: 'Premier League', short_name: null, country_id: null },
      season: { id: 's', label: '2026/27' },
      stage: null,
      round: null,
      group_name: null,
      leg: null,
      home: team('h', 'Everton'),
      away: team('a', 'Coventry'),
      scores: {
        current: null,
        half_time: null,
        full_time: null,
        extra_time: null,
        penalties: null,
        aggregate: null,
      },
      venue: null,
      is_neutral_venue: false,
      referee: null,
      attendance: null,
      periods: [],
      last_updated_at: '2026-11-06T15:07:00.000Z',
      freshness: null,
      ...fixture,
    },
    timeline: empty,
    statistics: empty,
    lineups: empty,
    availability: empty,
    player_statistics: empty,
    player_expected_goals: { ...empty, source: 'highlightly', unplaced: 0 },
    form: { home: empty, away: empty },
    head_to_head: empty,
    coverage: COVERED,
    ...rest,
  }) as unknown as MatchCentre;
// As the page draws it: the moving modules from the server (D-409).
const view = (c: MatchCentre, locale = 'en') => {
  const words = matchWords(locale);
  return renderToStaticMarkup(
    <MatchCentreView
      words={words}
      centre={c}
      timeZone="Europe/London"
      locale={locale}
      slots={{
        ...liveSlots({ centre: c, locale, timeZone: 'Europe/London', words }),
        players: <p>PLAYERS</p>,
      }}
    />,
  );
};
/** Every card on the page, as its markup. */
const cards = (html: string): string[] =>
  [...html.matchAll(/<section[^>]*data-testid="coming"[^]*?<\/section>/g)].map((m) => m[0]);
const chips = (html: string): [string, string][] =>
  [...html.matchAll(/data-coverage-chip="([a-z_]+)" data-module="([a-z_]+)"/g)].map((m) => [
    m[2] ?? '',
    m[1] ?? '',
  ]);
/** The empty module cards the card replaces. */
const MODULES = ['timeline', 'statistics', 'player-statistics', 'player-expected-goals', 'lineups'];

describe('what the card names', () => {
  it('before kick-off, every in-play module with nothing yet, by the season’s coverage', () => {
    expect(comingModules(centre()).map((i) => [i.id, i.tab, i.state])).toEqual([
      ['timeline', 'summary', 'coming'],
      ['statistics', 'stats', 'coming'],
      ['player_statistics', 'stats', 'coming'],
      ['expected_goals', 'stats', 'coming'],
      ['lineups', 'lineups', 'coming'],
    ]);
    expect(comingModules(centre({}, { coverage: LIMITED })).map((i) => [i.id, i.state])).toEqual([
      ['timeline', 'limited'],
      ['statistics', 'not_supplied'],
      ['player_statistics', 'not_supplied'],
      ['expected_goals', 'not_supplied'],
      ['lineups', 'limited'],
    ]);
  });

  it('says a season declared delayed is delayed, never coming', () => {
    const delayed = { ...COVERED, statistics: 'delayed' as CoverageState };
    expect(
      comingModules(centre({}, { coverage: delayed })).find((i) => i.id === 'statistics')?.state,
    ).toBe('delayed');
  });

  it('leaves out a module that already has data: line-ups an hour before kick-off', () => {
    const announced = centre(
      {},
      {
        lineups: {
          coverage: 'available',
          last_updated_at: '2026-11-06T19:00:00.000Z',
          data: { home: [], away: [] } as never,
        },
      },
    );
    expect(comingModules(announced).map((i) => i.id)).not.toContain('lineups');
    expect(comingModules(announced)).toHaveLength(4);
  });

  it('names nothing once there is play, for a match not played, or one awaiting an update', () => {
    for (const status of ['live', 'finished', 'postponed', 'cancelled'] as const) {
      expect(comingModules(centre({ status })), status).toEqual([]);
    }
    expect(comingModules(centre({ freshness: 'awaiting_update' }))).toEqual([]);
  });
});

describe('before kick-off, standard coverage', () => {
  const html = view(centre());

  it('draws one card for the five modules, and none of their empty cards', () => {
    const [summary] = cards(html).filter((c) => c.includes('data-coming="all"'));
    expect(summary).toBeDefined();
    expect(cards(html).filter((c) => c.includes('data-coming="all"'))).toHaveLength(1);
    expect(summary).toContain('After kick-off you&#x27;ll see');
    expect(summary).toContain(EN['matchCentre.fromKickoffWhy']);
    expect(chips(summary ?? '')).toEqual([
      ['timeline', 'coming'],
      ['statistics', 'coming'],
      ['player_statistics', 'coming'],
      ['expected_goals', 'coming'],
      ['lineups', 'coming'],
    ]);
    for (const name of [
      'Live timeline',
      'Statistics',
      'Player statistics',
      'Expected goals by player',
      'Line-ups',
    ]) {
      expect(summary).toContain(name);
    }
    // The line-ups keep their own sentence: they come before kick-off (T-1627).
    expect(summary).toContain(EN['matchCentre.lineupsNotYet']);
    for (const id of MODULES) expect(html).not.toContain(`data-testid="${id}"`);
    expect(html).not.toContain('data-not-yet');
  });

  it('says each state with an icon and a word, never colour alone', () => {
    const [summary] = cards(html).filter((c) => c.includes('data-coming="all"'));
    // The group's name in words behind its glyph.
    expect(summary).toMatch(
      /data-coming-group="coming"><h3[^>]*><svg[^>]*data-icon="delayed"[^]*?Coming at kick-off/,
    );
    // Each chip: the glyph, the module's name, and the state's words for a screen reader.
    const all = [...(summary ?? '').matchAll(/<li[^>]*data-coverage-chip="coming"[^]*?<\/li>/g)];
    expect(all).toHaveLength(5);
    for (const [chip] of all) {
      expect(chip).toContain('<svg');
      expect(chip).toContain('aria-hidden="true"');
      expect(chip).toMatch(/<span class="sr-only"> · [^]*Coming at kick-off/);
    }
    // No hue carries a state: the card uses the quiet text colours only.
    expect(summary).not.toMatch(
      /(text|bg|border)-(accent|brand|model|live|warning|danger|success)/,
    );
  });

  it('on a phone the Stats and Line-ups tabs show the card for their own modules', () => {
    const tabCards = cards(html).filter((c) => c.includes('data-coming="tab"'));
    expect(tabCards).toHaveLength(2);
    // Phone only: from 768px every section is open and the Summary's card says it.
    for (const card of tabCards) expect(card).toMatch(/class="[^"]*md:hidden[^"]*"/);
    const stats = /id="stats"[^>]*data-tab="stats">([^]*?)<\/section>/.exec(html)?.[1] ?? '';
    expect(chips(stats).map(([id]) => id)).toEqual([
      'statistics',
      'player_statistics',
      'expected_goals',
    ]);
    const lineups = /id="lineups"[^>]*data-tab="lineups">([^]*?)<\/section>/.exec(html)?.[1] ?? '';
    expect(chips(lineups).map(([id]) => id)).toEqual(['lineups']);
    expect(lineups).toContain(EN['matchCentre.lineupsNotYet']);
    // The Summary's card is on the Summary tab, and is not a phone-only copy.
    expect(html).toMatch(
      /data-tab="summary"><div id="timeline"[^>]*><section class="(?![^"]*md:hidden)[^"]*" data-testid="coming" data-coming="all"/,
    );
  });

  it('keeps every anchor, the lifted sections directly above the card from 768px', () => {
    // No box on a phone; one block without a gap from 768px: Stats and
    // Line-ups, empty there, stand above the card their jump links land on.
    expect(html).toMatch(
      /<div class="contents md:flex md:flex-col" data-coming-anchors=""><div id="stats"[^>]*data-tab="stats">[^]*?<div id="lineups"[^>]*data-tab="lineups">[^]*?<div class="[^"]*" data-tab="summary"><div id="timeline"/,
    );
    for (const id of ['timeline', 'stats', 'lineups', 'players']) {
      expect(html.split(`id="${id}"`).length - 1, id).toBe(1);
    }
    // The key players keep the Line-ups tab's panel.
    expect(html).toMatch(/data-tab="lineups"><div id="players"[^>]*><p>PLAYERS/);
  });

  it('uses logical properties only (rule 7)', () => {
    for (const card of cards(html)) {
      expect(card).not.toMatch(
        /class="[^"]*(?<![\w-])(left|right|ml|mr|pl|pr|text-left|text-right)-[^"]*"/,
      );
    }
  });
});

describe('before kick-off, limited coverage', () => {
  const html = view(centre({}, { coverage: LIMITED }));
  const [summary] = cards(html).filter((c) => c.includes('data-coming="all"'));

  it('names what is limited and what is not supplied, apart', () => {
    expect(summary).toContain('After kick-off you&#x27;ll see');
    expect(summary).toMatch(
      /data-coming-group="limited"><h3[^>]*><svg[^>]*data-icon="limited"[^]*?Coming, with limited coverage/,
    );
    expect(summary).toContain(EN['matchCentre.coming.limitedWhy']);
    expect(summary).toMatch(
      /data-coming-group="not_supplied"><h3[^>]*><svg[^>]*data-icon="not_supplied"[^]*?Not supplied in this competition/,
    );
    expect(summary).toContain(EN['matchCentre.coming.notSuppliedWhy']);
    expect(summary).not.toContain('data-coming-group="coming"');
    expect(chips(summary ?? '')).toEqual([
      ['timeline', 'limited'],
      ['lineups', 'limited'],
      ['statistics', 'not_supplied'],
      ['player_statistics', 'not_supplied'],
      ['expected_goals', 'not_supplied'],
    ]);
    // What will not come sits on a plain edge, what will on a dashed one.
    expect(summary).toMatch(
      /class="[^"]*border-default text-muted[^"]*" data-coverage-chip="not_supplied"/,
    );
    expect(summary).toMatch(/class="[^"]*border-dashed[^"]*" data-coverage-chip="limited"/);
  });

  it('the limited sentence says what limited means: part of it, so some can be missing', () => {
    // `limited` in the coverage contract: the module carries data with some
    // of it missing, not none (packages/contracts/src/coverage.ts).
    expect(EN['matchCentre.coming.limitedWhy']).toBe(
      'Limited: our source supplies only part of this in this competition, so some of it can be missing for this match.',
    );
  });

  it('a tab with nothing to come says so once, under that name', () => {
    const stats = /id="stats"[^>]*data-tab="stats">([^]*?)<\/section>/.exec(html)?.[1] ?? '';
    expect(stats).toContain('data-expected="false"');
    expect(stats).toContain('Not supplied in this competition');
    expect(stats).not.toContain('After kick-off you');
    expect(stats).not.toContain(EN['matchCentre.fromKickoffWhy']);
    // Said once: the title is the group's name, so the group has no second label.
    expect(stats).not.toContain('<h3');
    expect(chips(stats)).toHaveLength(3);
    expect(stats).toContain(EN['matchCentre.coming.notSuppliedWhy']);
  });

  it('promises no line-up sentence for a competition that does not supply line-ups', () => {
    const none = view(centre({}, { coverage: { ...LIMITED, lineups: 'not_supplied' } }));
    expect(none).not.toContain(EN['matchCentre.lineupsNotYet']);
  });
});

describe('once data exists, the real modules', () => {
  it('draws announced line-ups as themselves before kick-off, the card naming the rest', () => {
    const html = view(
      centre(
        {},
        {
          lineups: {
            coverage: 'available',
            last_updated_at: '2026-11-06T19:00:00.000Z',
            data: { home: [], away: [] } as never,
          },
        },
      ),
    );
    expect(html).toContain('data-testid="lineups"');
    const [summary] = cards(html).filter((c) => c.includes('data-coming="all"'));
    expect(chips(summary ?? '').map(([id]) => id)).toEqual([
      'timeline',
      'statistics',
      'player_statistics',
      'expected_goals',
    ]);
    expect(summary).not.toContain(EN['matchCentre.lineupsNotYet']);
    // Line-ups are in their own tab's panel again, not lifted.
    expect(html).toMatch(/data-tab="lineups"><div id="lineups"/);
    expect(cards(html).filter((c) => c.includes('data-coming="tab"'))).toHaveLength(1);
  });

  it('live: no card; a module with nothing says "Not in yet"', () => {
    const html = view(
      centre(
        {
          status: 'live',
          minute: 11,
          scores: {
            current: { home: 0, away: 0 },
            half_time: null,
            full_time: null,
            extra_time: null,
            penalties: null,
            aggregate: null,
          },
        },
        { timeline: { coverage: 'available', last_updated_at: null, data: [] } },
      ),
    );
    expect(html).not.toContain('data-testid="coming"');
    expect(html).not.toContain('data-coming-anchors');
    for (const id of MODULES) expect(html).toContain(`data-testid="${id}"`);
    expect(html).toContain('data-testid="not-in-yet"');
  });

  it('in play: no card; every module with its own state, since the feed may still send it', () => {
    const html = view(centre({ status: 'live' }));
    expect(html).not.toContain('data-testid="coming"');
    expect(html).not.toContain('data-testid="absent"');
    for (const id of MODULES) expect(html).toContain(`data-testid="${id}"`);
  });

  it('postponed: no card; each module says the match was not played', () => {
    const html = view(centre({ status: 'postponed' }));
    expect(html).not.toContain('data-testid="coming"');
    expect(html.split('data-not-yet="unplayed"').length - 1).toBe(5);
  });

  it('awaiting an update long after kick-off: no card, nothing promised', () => {
    const html = view(centre({ freshness: 'awaiting_update' }));
    expect(html).not.toContain('data-testid="coming"');
    expect(html).not.toContain('data-not-yet');
    for (const id of MODULES) expect(html).toContain(`data-testid="${id}"`);
  });
});

describe('once the match is over, what it has no data for is one line (T-2283, D-571)', () => {
  const absent = (html: string) =>
    [...html.matchAll(/<section[^>]*data-testid="absent"[^]*?<\/section>/g)].map((m) => m[0]);
  const events = { coverage: 'limited' as const, last_updated_at: null, data: [] };
  const late = { ...empty, coverage: 'delayed' as const };
  /** The Persian Gulf Pro League's shape a day after the match. */
  const thin = (rest: Partial<MatchCentre> = {}) =>
    centre({ status: 'finished' }, {
      timeline: events,
      lineups: late,
      coverage: LIMITED,
      ...rest,
    } as Partial<MatchCentre>);
  const page = (c: MatchCentre, props: Partial<Parameters<typeof MatchCentreView>[0]> = {}) => {
    const words = matchWords('en');
    const slots = {
      ...liveSlots({ centre: c, locale: 'en', timeZone: 'Europe/London', words }),
      availability: <p>ABSENCES</p>,
      ...props.slots,
    };
    return renderToStaticMarkup(
      <MatchCentreView
        words={words}
        centre={c}
        timeZone="Europe/London"
        locale="en"
        {...props}
        slots={slots}
      />,
    );
  };

  it('names every module with no data once, and draws none of their cards', () => {
    const html = page(thin(), { absent: ['key_players', 'summary'] });
    const [all] = absent(html).filter((card) => card.includes('data-absent="all"'));
    expect(chips(all ?? '')).toEqual([
      ['statistics', 'not_supplied'],
      ['player_statistics', 'not_supplied'],
      ['expected_goals', 'not_supplied'],
      ['availability', 'not_supplied'],
      ['key_players', 'not_supplied'],
      ['summary', 'not_supplied'],
      ['lineups', 'delayed'],
    ]);
    expect(html).toContain('data-testid="timeline"');
    for (const id of MODULES.filter((id) => id !== 'timeline'))
      expect(html, id).not.toContain(`data-testid="${id}"`);
    expect(html).not.toContain('ABSENCES');
  });

  it('names a delay apart from what will not come: it may still arrive (rule 3)', () => {
    const [all] = absent(page(thin())).filter((card) => card.includes('data-absent="all"'));
    const [gone, delayed] = (all ?? '').split('data-absent-group="delayed"');
    expect(gone).toContain(EN['matchCentre.absent.title']);
    expect(gone).not.toContain('data-module="lineups"');
    expect(delayed).toContain(EN['status.coverage.delayed']);
    expect(delayed).toContain('data-module="lineups"');
  });

  it('stands after what the match has, and keeps the Stats and Line-ups links landing on it', () => {
    const html = page(thin(), { slots: { outcome: <p>MODEL</p>, forecast: <p>WHY</p> } });
    const at = (part: string) => html.indexOf(part);
    expect(at('data-testid="timeline"')).toBeLessThan(at('MODEL'));
    expect(at('MODEL')).toBeLessThan(at('data-absent="all"'));
    expect(at('data-absent="all"')).toBeLessThan(at('WHY'));
    const anchors = html.slice(at('data-absent-anchors'), at('data-absent="all"'));
    for (const id of ['stats', 'lineups']) {
      expect(anchors).toContain(`id="${id}"`);
      expect(html.split(` id="${id}"`).length - 1, id).toBe(1);
    }
    // A phone's tabs open one at a time: each has its own copy, not drawn from 768px.
    const tabs = absent(html).filter((card) => card.includes('data-absent="tab"'));
    expect(tabs.map((card) => chips(card).map(([id]) => id))).toEqual([
      ['statistics', 'player_statistics', 'expected_goals'],
      ['lineups'],
    ]);
    for (const card of tabs) expect(card).toContain('md:hidden');
  });

  it('with the sides’ statistics in, leaves them and names the rest', () => {
    const statistics = {
      coverage: 'available' as const,
      last_updated_at: null,
      data: [{ metric: 'shots' as const, home: 6, away: 3 }],
    };
    const html = page(thin({ statistics }));
    expect(html).toContain('data-testid="statistics"');
    expect(html.split(' id="stats"').length - 1).toBe(1);
    expect(html).not.toContain(' id="player-stats"');
    expect(chips(absent(html)[0] ?? '').map(([id]) => id)).toEqual([
      'player_statistics',
      'expected_goals',
    ]);
  });

  it('is not there when nothing is missing, before the match, in play, or for one not played', () => {
    const data = { coverage: 'available' as const, last_updated_at: null, data: [] };
    const whole = centre({ status: 'finished' }, {
      timeline: data,
      statistics: data,
      player_statistics: data,
      player_expected_goals: { ...data, source: 'highlightly', unplaced: 0 },
      lineups: { ...data, data: { home: [], away: [] } },
      availability: data,
    } as unknown as Partial<MatchCentre>);
    expect(absentModules(whole)).toEqual([]);
    for (const status of [
      'scheduled',
      'live',
      'suspended',
      'postponed',
      'cancelled',
      'awarded',
    ] as const)
      expect(absentModules(centre({ status }), ['summary']), status).toEqual([]);
    expect(absentModules(centre({ status: 'abandoned' }))).toHaveLength(6);
  });

  it('a module the season covers with nothing recorded is not an absence', () => {
    const none = { ...empty, coverage: 'available' as const };
    const c = centre({ status: 'finished' }, { timeline: none });
    expect(absentModules(c).map((item) => item.id)).not.toContain('timeline');
  });

  it('takes the page’s own reads: an answer with nothing in it, never one that failed', () => {
    const side = { ...empty };
    const nobody = { home: side, away: side } as unknown as KeyPlayers;
    const unwritten = { summary: empty, reason: 'no_model' } as unknown as MatchSummaryResponse;
    const read = { status: 'finished' as const, editor: false };
    expect(pageAbsences({ ...read, keyPlayers: nobody, summary: unwritten })).toEqual([
      'key_players',
      'summary',
    ]);
    expect(pageAbsences({ ...read, keyPlayers: null, summary: null })).toEqual([]);
    // An editor's summary card says why there is none and asks for one.
    expect(pageAbsences({ ...read, editor: true, keyPlayers: null, summary: unwritten })).toEqual(
      [],
    );
    expect(
      pageAbsences({ ...read, status: 'live', keyPlayers: nobody, summary: unwritten }),
    ).toEqual([]);
  });

  it('says it in Persian', () => {
    const words = matchWords('fa');
    const items = absentModules(thin());
    const html = renderToStaticMarkup(<AbsentCard items={items} words={words} />);
    expect(html).toContain('برای این بازی نداریم');
    expect(renderToStaticMarkup(<AbsentCard items={[]} words={words} />)).toBe('');
  });
});

describe('the card alone', () => {
  const items: ComingItem[] = [
    { id: 'timeline', title: 'matchCentre.timeline', tab: 'summary', state: 'coming' },
    { id: 'statistics', title: 'matchCentre.statistics', tab: 'stats', state: 'delayed' },
  ];

  it('draws nothing with nothing to name', () => {
    expect(renderToStaticMarkup(<ComingCard items={[]} words={matchWords('en')} />)).toBe('');
  });

  it('names a delayed module under the coverage word, with its sentence', () => {
    const html = renderToStaticMarkup(<ComingCard items={items} words={matchWords('en')} />);
    expect(html).toMatch(/data-coming-group="delayed">[^]*?Data delayed|data delayed/);
    expect(html).toContain(EN['matchCentre.moduleDelayed']);
  });

  it('is Persian on /fa, nothing left in English', () => {
    const html = view(centre({}, { coverage: LIMITED }), 'fa');
    const [summary] = cards(html).filter((c) => c.includes('data-coming="all"'));
    expect(summary).toContain('پس از شروع بازی می‌بینید');
    expect(summary).toContain('می‌آید، با پوشش محدود');
    expect(summary).toContain('در این رقابت ارائه نمی‌شود');
    expect(summary).not.toContain('data-translation="untranslated"');
  });
});
