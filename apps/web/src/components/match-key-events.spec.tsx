import type { MatchCentre, MatchIncident } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { matchWords } from '@/lib/words-server';
import { MatchCentreView } from './match-centre-view';
import {
  KeyEvents,
  extraTimePlayed,
  goalsShort,
  kickName,
  kickNameFit,
  shootoutHero,
} from './match-key-events';
import { ScoreBar, bandState } from './match-score-bar';

/**
 * A finished match's key events and its shoot-out, drawn on the server and
 * handed to the match centre as the `keyEvents` slot and the band's
 * `penalties` (T-1798, T-1799; D-396, D-397; board P9-3). `page` renders
 * them the way `match/[id]/page.tsx` does; the live path keeps the client's
 * own timeline.
 */

const KICKOFF = '2026-10-28T20:00:00.000Z';
const empty = { coverage: 'not_supplied' as const, last_updated_at: null, data: null };
const team = (id: string, name: string) => ({
  id,
  name,
  short_name: null,
  code: null,
  formation: null,
  coach: null,
});
const incident = (
  minute: number,
  kind: MatchIncident['kind'],
  side: 'home' | 'away',
  name: string,
): MatchIncident => ({
  id: `${kind}-${minute}-${name}`,
  sequence: minute,
  minute,
  added_time: null,
  kind,
  side,
  player: { id: `p-${name}`, name },
  related_player: null,
  detail: null,
});
const scores = {
  current: { home: 1, away: 1 },
  half_time: { home: 1, away: 1 },
  full_time: { home: 1, away: 1 },
  extra_time: null as { home: number; away: number } | null,
  penalties: { home: 6, away: 5 } as { home: number; away: number } | null,
  aggregate: null,
};
const centre = (over: Partial<MatchCentre['fixture']>, data: MatchIncident[]) =>
  ({
    fixture: {
      id: 'f1',
      kickoff_at: KICKOFF,
      status: 'finished',
      minute: null,
      competition: { id: 'c', name: 'EFL Cup', short_name: null, country_id: null },
      season: { id: 's', label: '2026/27' },
      stage: null,
      round: null,
      group_name: null,
      leg: null,
      home: team('h', 'Liverpool'),
      away: team('a', 'Chelsea'),
      scores,
      venue: null,
      is_neutral_venue: false,
      referee: null,
      attendance: null,
      periods: [],
      last_updated_at: '2026-10-28T22:14:00.000Z',
      freshness: null,
      ...over,
    },
    timeline: { coverage: 'available', last_updated_at: null, data },
    statistics: empty,
    lineups: empty,
    availability: empty,
    player_statistics: empty,
    player_expected_goals: { ...empty, source: 'highlightly', unplaced: 0 },
    form: { home: empty, away: empty },
    head_to_head: empty,
    coverage: {
      scores: 'available',
      incidents: 'available',
      lineups: 'available',
      statistics: 'available',
      standings: 'available',
      availability: 'available',
      advanced_statistics: 'not_supplied',
    },
  }) as MatchCentre;

/** The match centre as the page draws it: the server's slot and band line. */
const page = (c: MatchCentre, locale = 'en') => {
  const words = matchWords(locale);
  return renderToStaticMarkup(
    <MatchCentreView
      words={words}
      centre={c}
      timeZone="Europe/London"
      locale={locale}
      hero={{ penalties: shootoutHero(locale, c.fixture) }}
      // In every state since T-1812 (D-409), as `liveSlots` hands it in.
      slots={{
        keyEvents: <KeyEvents centre={c} locale={locale} timeZone="Europe/London" words={words} />,
      }}
    />,
  );
};
/** The whole Key events card, the shoot-out's inner section included. */
const keyEvents = (html: string) => {
  const start = html.indexOf('data-testid="timeline"');
  const inner = html.indexOf('data-testid="shootout"', start);
  const from = inner > 0 ? html.indexOf('</section>', inner) + 1 : start;
  return html.slice(start, html.indexOf('</section>', from));
};
const words = (html: string) => html.replace(/<[^>]+>/g, '');

// Liverpool 1-1 Chelsea, League Cup, 28 Oct 2026: Liverpool won 6-5 on
// penalties (the site's own record, board P9-3).
const kick = (n: number, side: 'home' | 'away', name: string, scored: boolean): MatchIncident => ({
  ...incident(120, scored ? 'penalty_goal' : 'penalty_missed', side, name),
  id: `k${n}`,
  sequence: 200 + n,
  in_shootout: true,
});
const home = ['A. Mac Allister', 'A. Isak', 'C. Gakpo', 'F. Wirtz', 'K. Tsimikas', 'B. Barcola'];
const away = ['Pedro Neto', 'M. Rogers', 'R. Lavia', 'V. Barco', 'J. Henderson', 'L. Colwill'];
const homeScored = [true, true, true, true, false, true, false, true];
const awayScored = [true, true, true, false, true, true, false, false];
home.push('R. Gravenberch', 'J. Gomez');
away.push('E. Emegha', 'W. Fofana');
const kicks = home.flatMap((name, r) => [
  kick(2 * r + 1, 'home', name, homeScored[r]!),
  kick(2 * r + 2, 'away', away[r]!, awayScored[r]!),
]);
const sub = (
  minute: number,
  side: 'home' | 'away',
  on: string,
  off: string,
  added: number | null = null,
) => ({
  ...incident(minute, 'substitution', side, off),
  id: `sub-${side}-${on}`,
  added_time: added,
  related_player: { id: `p-${on}`, name: on },
});
const play: MatchIncident[] = [
  incident(11, 'yellow_card', 'home', 'L. Koumas'),
  incident(40, 'penalty_goal', 'away', 'M. Rogers'),
  incident(43, 'penalty_goal', 'home', 'C. Gakpo'),
  sub(45, 'away', 'L. Colwill', 'M. Lacroix', 1),
  sub(59, 'home', 'B. Barcola', 'L. Koumas'),
  sub(59, 'home', 'F. Wirtz', 'J. McConnell'),
];
const cup = (penalties = scores.penalties, data = [...play, ...kicks]) =>
  centre({ scores: { ...scores, penalties } }, data);

describe('who went through on penalties (T-1798, D-396)', () => {
  it('says who won the shoot-out under the result, from its score', () => {
    const html = page(cup());
    expect(html).toMatch(/data-testid="shootout-winner">/);
    expect(words(html)).toContain('Liverpool win 6–5 on penalties');
    // The away side, its score read winner first.
    expect(words(page(cup({ home: 1, away: 4 })))).toContain('Chelsea win 4–1 on penalties');
    // In Persian, the team isolated, its own digits.
    const fa = page(cup(), 'fa');
    expect(fa).toContain('<bdi>Liverpool</bdi> در ضربات پنالتی');
    expect(words(fa)).toContain('۶–۵ پیروز شد');
  });

  it('never guesses a winner the shoot-out’s score does not name (rule 3)', () => {
    const level = words(page(cup({ home: 3, away: 3 })));
    expect(level).toContain('The shoot-out’s winner is not in the record');
    expect(level).not.toMatch(/win \d/);
    expect(shootoutHero('en', cup({ home: 3, away: 3 }).fixture)).not.toHaveProperty('home');
    // No shoot-out, or one still being played: nothing.
    expect(shootoutHero('en', cup(null).fixture)).toBeUndefined();
    expect(
      shootoutHero('en', centre({ status: 'live', minute: 120 }, play).fixture),
    ).toBeUndefined();
    expect(page(cup(null, play))).not.toContain('shootout-winner');
  });

  it('marks the winner in the compact score bar, its words on hover', () => {
    const bar = (c: MatchCentre, locale = 'en') => {
      const w = matchWords(locale);
      const state = bandState(
        c.fixture,
        {},
        { locale, timeZone: 'Europe/London', now: undefined, words: w },
      );
      return renderToStaticMarkup(
        <ScoreBar
          fixture={c.fixture}
          state={state}
          locale={locale}
          words={w}
          marks={shootoutHero(locale, c.fixture)}
        />,
      );
    };
    const text = (html: string) => words(html.replace(/></g, '> <')).replace(/\s+/g, ' ').trim();
    expect(text(bar(cup()))).toBe('✓ Liverpool 1–1 Chelsea Pens 6–5');
    expect(bar(cup())).toContain('title="Won on penalties"');
    expect(text(bar(cup({ home: 1, away: 4 })))).toBe('Liverpool 1–1 ✓ Chelsea Pens 1–4');
    expect(bar(cup({ home: 3, away: 3 }))).not.toContain('✓');
    expect(bar(cup(), 'fa')).toContain('title="برنده در ضربات پنالتی"');
  });
});

describe('a finished match’s key events, from the server (T-1798, T-1799; D-396, D-397)', () => {
  it('is the slot: one Key events card, the client’s timeline not drawn', () => {
    const html = page(cup());
    expect(html.match(/data-testid="timeline"/g)).toHaveLength(1);
    expect(keyEvents(html)).toContain('Key events');
    // No numbered kick rows: the client's shoot-out list is not drawn.
    expect(html).not.toContain('Kick 1');
  });

  it('calls a penalty scored in play "Goal (penalty)", never the bare word of a kick', () => {
    const list = keyEvents(page(cup()));
    expect(words(list)).toContain('Goal (penalty) · Chelsea');
    expect(words(list)).toContain('Goal (penalty) · Liverpool');
    expect(words(list)).not.toMatch(/Penalty ·/);
    expect(words(keyEvents(page(cup(), 'fa')))).toContain('گل (پنالتی)');
  });

  it('never calls a shoot-out’s kick "Goal (penalty)": only the two in play are (D-322)', () => {
    const list = keyEvents(page(cup()));
    expect(words(list).match(/Goal \(penalty\)/g)).toHaveLength(2);
    const card = list.slice(list.indexOf('data-testid="shootout"'));
    expect(words(card)).not.toContain('Goal (penalty)');
  });

  it('draws no axis when play has no goal and no card (rule 3)', () => {
    const html = keyEvents(
      page(
        cup(
          null,
          play.filter((i) => i.kind === 'substitution'),
        ),
      ),
    );
    expect(html).not.toContain('data-lane=');
    expect(html).not.toContain('role="img"');
    expect(html).toContain('Substitutions (3)');
  });

  it('writes each taker’s surname on one line, never broken, in English and Persian (D-395)', () => {
    // The stored names are mostly full (D-213): the Persian page draws them whole elsewhere.
    const full = kicks.map((k) =>
      k.player?.name === 'A. Mac Allister'
        ? { ...k, player: { id: 'p-mac', name: 'Alexis Mac Allister' } }
        : k.player?.name === 'R. Gravenberch'
          ? { ...k, player: { id: 'p-grav', name: 'Ryan Gravenberch' } }
          : k,
    );
    for (const locale of ['en', 'fa']) {
      const card = keyEvents(page(cup(scores.penalties, [...play, ...full]), locale));
      const circles = card.slice(card.indexOf('data-testid="shootout"'));
      const names = [...circles.matchAll(/<bdi aria-hidden="true" class="([^"]*)"[^>]*>([^<]*)</g)];
      expect(names).toHaveLength(16);
      for (const [, cls] of names) expect(cls).toContain('whitespace-nowrap');
      const surname = (text: string) => names.find(([, , name]) => name === text)?.[1];
      // The surname alone, the same short form on both pages, narrowed to fit.
      expect(surname('Mac Allister')).toContain('font-stretch-extra-condensed');
      expect(surname('Gravenberch')).toContain('text-[9px]');
      expect(surname('Isak')).toBe('whitespace-nowrap');
      // The whole name is kept for a screen reader.
      expect(circles).toMatch(/class="sr-only">[^]*?, <bdi>Alexis Mac Allister<\/bdi>/);
      // Each kick's column is at least 56px and the row wraps onto a second line.
      expect(circles).toContain('min-w-14');
      expect(circles).toContain('flex flex-wrap');
      expect(circles).not.toMatch(/overflow-wrap:anywhere|line-clamp/);
    }
    expect(kickName('Alexis Mac Allister')).toBe('Mac Allister');
    expect(kickName('Pedro Neto')).toBe('Pedro Neto');
    expect(kickNameFit('Henderson')).toBe('');
    expect(kickNameFit('Gravenberch')).toBe('text-[9px]');
    expect(kickNameFit('Mac Allister')).toBe('text-[9px] font-stretch-extra-condensed');
  });

  it('draws the shoot-out as two rows of circles, scored and missed said in words', () => {
    const timeline = keyEvents(page(cup()));
    const card = timeline.slice(timeline.indexOf('data-testid="shootout"'));
    expect(timeline.match(/data-kick="/g)).toHaveLength(16);
    const row = (side: string) => {
      const at = card.indexOf(`>${side}</bdi>`);
      return card.slice(at, card.indexOf('</ol>', at));
    };
    expect(row('Liverpool').match(/data-kick="scored"/g)).toHaveLength(6);
    expect(row('Liverpool').match(/data-kick="missed"/g)).toHaveLength(2);
    expect(row('Chelsea').match(/data-kick="scored"/g)).toHaveLength(5);
    expect(row('Chelsea').match(/data-kick="missed"/g)).toHaveLength(3);
    // The order recorded, each kick's word for a screen reader, the taker's surname.
    expect(words(row('Liverpool'))).toMatch(
      /^>Liverpool6✓Scored, A\. Mac AllisterMac Allister✓Scored, A\. IsakIsak✓/,
    );
    expect(words(row('Liverpool'))).toContain('✕Missed, K. TsimikasTsimikas');
    expect(card).toMatch(/<span aria-hidden="true" class="[^"]*border-dashed/);
    expect(words(card)).toContain('Penalty shoot-out6–5');
    expect(words(card)).toContain('Dashed circle with a cross: missed.');
    // After the events of play.
    expect(timeline.indexOf('data-testid="shootout"')).toBeGreaterThan(timeline.indexOf('</ol>'));
    const fa = words(keyEvents(page(cup(), 'fa')));
    expect(fa).toContain('گل شد');
    expect(fa).toContain('از دست رفت');
  });

  it('folds the substitutions into a native details, counted, out of the list', () => {
    const timeline = keyEvents(page(cup()));
    const list = timeline.slice(timeline.indexOf('<ol'), timeline.indexOf('</ol>'));
    expect(list).toContain('Kick-off');
    expect(list).not.toContain('Substitution ·');
    const fold = timeline.slice(timeline.indexOf('<details'), timeline.indexOf('</details>'));
    expect(fold).toMatch(/<summary class="[^"]*min-h-touch[^"]*">/);
    expect(words(fold)).toContain('Substitutions (3)');
    expect(words(fold)).toContain('L. Colwill on');
    expect(words(fold)).toContain('45+1′');
    expect(keyEvents(page(cup(scores.penalties, play.slice(0, 3))))).not.toContain('<details');
    expect(words(keyEvents(page(cup(), 'fa')))).toContain('تعویض‌ها (۳)');
  });

  it('draws goals and cards on two named lanes, home above away, on a 0-45-90 scale', () => {
    const html = keyEvents(page(cup()));
    const axis = html.slice(html.indexOf('role="img"'), html.indexOf('<ol'));
    expect(axis).toContain('role="img"');
    expect(axis).toContain('goals: 2, cards: 1');
    expect(axis.indexOf('data-lane="home"')).toBeLessThan(axis.indexOf('data-lane="away"'));
    expect(axis).toMatch(/data-lane="home"><span[^>]*><bdi>Liverpool</);
    expect(axis).toMatch(/data-lane="away"><span[^>]*><bdi>Chelsea</);
    const lane = (side: string) =>
      axis.slice(
        axis.indexOf(`data-lane="${side}"`),
        axis.indexOf('</div>', axis.indexOf(`data-lane="${side}"`)),
      );
    expect(lane('home')).toMatch(/data-kind="yellow_card"[^]*bg-warning[^]*>11′</);
    expect(lane('away')).toMatch(
      /data-kind="penalty_goal"[^]*data-goal-mark="penalty_goal"[^]*>40′</,
    );
    expect(axis).not.toMatch(/data-kind="substitution"/);
    // The kicks are not on the axis.
    expect(axis.match(/data-kind="/g)).toHaveLength(3);
    expect(axis).toMatch(
      /inset-inline-start:0%">0<[^]*inset-inline-start:50%">45<[^]*inset-inline-start:100%">90</,
    );
    expect(axis).toContain('Yellow card</span>');
  });

  it('extends the scale for extra time and keeps close minutes from overlapping', () => {
    const c = centre(
      {
        scores: {
          ...scores,
          current: { home: 0, away: 1 },
          full_time: { home: 0, away: 0 },
          extra_time: { home: 0, away: 1 },
          penalties: null,
        },
      },
      [
        incident(59, 'yellow_card', 'home', 'B. Barcola'),
        incident(62, 'yellow_card', 'home', 'R. Araújo'),
        incident(113, 'goal', 'away', 'E. Nketiah'),
      ],
    );
    const html = keyEvents(page(c));
    const axis = html.slice(0, html.indexOf('<ol'));
    expect(axis).toMatch(/">105<[^]*inset-inline-start:100%">120</);
    expect(axis).toMatch(/class="invisible">62′</);
    expect(axis).not.toMatch(/class="invisible">59′</);
    expect(html.slice(html.indexOf('<ol'))).toContain('62′');
  });

  it('runs to 90 after a shoot-out with no extra time, and to 120 only when it was played', () => {
    const scale = (c: MatchCentre) => {
      const html = keyEvents(page(c));
      const axis = html.slice(html.indexOf('role="img"'), html.indexOf('<ol'));
      return [...axis.matchAll(/inset-inline-start:[\d.]+%">(\d+)</g)].map(([, t]) => t);
    };
    // The League Cup goes straight to penalties; the feed still sends an
    // extra-time score of 0-0 (Liverpool v Chelsea, 28 Oct 2026).
    const none = { ...scores, extra_time: { home: 0, away: 0 } };
    expect(scale(centre({ scores: none }, [...play, ...kicks]))).toEqual(['0', '45', '90']);
    expect(scale(centre({ scores: { ...scores, extra_time: null } }, play))).toEqual([
      '0',
      '45',
      '90',
    ]);
    // An extra-time period, or goals in extra time: to 120.
    const period = {
      kind: 'extra_time_first' as const,
      sequence: 3,
      started_at: KICKOFF,
      ended_at: null,
      added_minutes: null,
    };
    expect(scale(centre({ scores: none, periods: [period] }, [...play, ...kicks]))).toEqual([
      '0',
      '45',
      '90',
      '105',
      '120',
    ]);
    expect(
      scale(
        centre({ scores: { ...scores, extra_time: { home: 1, away: 0 }, penalties: null } }, play),
      ),
    ).toEqual(['0', '45', '90', '105', '120']);
    expect(extraTimePlayed({ scores: none, periods: [] })).toBe(false);
  });

  it('puts each lane’s name on its own line, and labels two cards ten minutes apart', () => {
    const html = keyEvents(page(cup()));
    const axis = html.slice(html.indexOf('role="img"'), html.indexOf('<ol'));
    // The name is a line of its own above the lane's marks, never placed over them.
    expect(axis).toMatch(
      /data-lane="home"><span class="font-semibold"><bdi>Liverpool<\/bdi><\/span><div class="relative/,
    );
    expect(axis).not.toMatch(/absolute start-0 top-0/);
    const both = centre({}, [
      incident(11, 'yellow_card', 'home', 'L. Koumas'),
      incident(21, 'yellow_card', 'home', 'J. McConnell'),
    ]);
    const lane = keyEvents(page(both));
    expect(lane).toMatch(/>11′</);
    expect(lane).toMatch(/>21′</);
    expect(lane).not.toMatch(/class="invisible">21′</);
  });

  it('says nothing recorded in words, never an empty card (rule 3)', () => {
    expect(keyEvents(page(cup(null, [])))).toContain('data-testid="no-events"');
  });

  it('while the shoot-out is on: the lanes and the kicks so far as circles, and no winner said (D-396, D-409)', () => {
    const live = centre(
      { status: 'live', minute: 120, scores: { ...scores, penalties: { home: 1, away: 1 } } },
      [...play, ...kicks.slice(0, 2)],
    );
    const html = page(live);
    // The server's card in play since T-1812: the lanes, and two kicks drawn.
    expect(html).toContain('data-lane="home"');
    expect(html.match(/data-kick="(scored|missed)"/g)).toHaveLength(2);
    expect(html).not.toContain('Kick 1');
    // No sentence and no tick while it is being played (D-396 point 1).
    expect(html).not.toContain('shootout-winner');
    expect(html).not.toContain('shootout-mark');
  });

  it('while the shoot-out is on, a kick is never called a goal (D-322)', () => {
    for (const flagged of [true, false]) {
      // Flagged by the feed, or read back from the shoot-out's 1-1 score.
      const two = kicks.slice(0, 2).map((k) => ({ ...k, in_shootout: flagged }));
      const live = centre(
        { status: 'live', minute: 120, scores: { ...scores, penalties: { home: 1, away: 1 } } },
        [...play, ...two],
      );
      for (const locale of ['en', 'fa']) {
        const html = page(live, locale);
        const circles = [...html.matchAll(/<li[^>]*data-kick="(scored|missed)"[^]*?<\/li>/g)];
        expect(circles).toHaveLength(2);
        for (const [circle] of circles) {
          expect(words(circle)).not.toContain(locale === 'en' ? 'Goal (penalty)' : 'گل (پنالتی)');
        }
      }
      // The penalties scored in play, above the kicks, are goals.
      expect(words(page(live)).match(/Goal \(penalty\)/g)).toHaveLength(2);
    }
  });
});

describe('a player’s name in a key event, isolated (T-2007, des-2026-10-31-04)', () => {
  const goal: MatchIncident = {
    ...incident(60, 'goal', 'home', 'Serhou Guirassy'),
    related_player: { id: 'p-Carney Chukwuemeka', name: 'Carney Chukwuemeka' },
  };
  const finished = centre({ scores: { ...scores, penalties: null } }, [goal]);

  it('wraps the scorer and the assist in bdi inside their links, in Persian', () => {
    const list = keyEvents(page(finished, 'fa'));
    expect(list).toMatch(/<a [^>]*><bdi>Serhou Guirassy<\/bdi><\/a>/);
    // The parentheses stay outside the isolated name, so they take the
    // Persian line's direction and are mirrored with it.
    expect(list).toMatch(/\(پاس گل: <a [^>]*><bdi>Carney Chukwuemeka<\/bdi><\/a>\)/);
  });

  it('isolates the name in English too, and in a substitution', () => {
    expect(keyEvents(page(finished))).toMatch(
      /\(assist <a [^>]*><bdi>[^<]*Chukwuemeka<\/bdi><\/a>\)/,
    );
    expect(keyEvents(page(cup(), 'fa'))).toMatch(/<a [^>]*><bdi>L\. Colwill<\/bdi><\/a> وارد شد/);
  });
});

describe('what the record cannot prove is said, never printed as fact (T-2011, D-481)', () => {
  // A shoot-out stored as a bare 1-0: the provider's winner flag (356 past
  // matches), with no kick list that adds up to it.
  const flagged = (data: MatchIncident[] = play) => cup({ home: 1, away: 0 }, data);
  const drawn = (c: MatchCentre, locale = 'en') => {
    const w = matchWords(locale);
    return renderToStaticMarkup(
      <MatchCentreView
        words={w}
        centre={c}
        timeZone="Europe/London"
        locale={locale}
        hero={{ penalties: shootoutHero(locale, c.fixture, c.timeline.data) }}
        slots={{
          keyEvents: <KeyEvents centre={c} locale={locale} timeZone="Europe/London" words={w} />,
        }}
      />,
    );
  };

  it('names the winner of a winner flag with no shoot-out score, en and fa', () => {
    const html = drawn(flagged());
    expect(words(html)).toContain('Liverpool win on penalties');
    expect(words(html)).not.toMatch(/1–0 on penalties|Pens 1–0/);
    expect(shootoutHero('en', flagged().fixture, play)).toMatchObject({ winnerOnly: true });
    const fa = words(drawn(flagged(), 'fa'));
    expect(fa).toContain('Liverpool در ضربات پنالتی پیروز شد');
    expect(fa).not.toContain('۱–۰');
  });

  it('labels one or two kicks under a 1–0 flag incomplete (review rev-2026-12-03-03)', () => {
    const two = [kick(1, 'home', 'A', true), kick(2, 'away', 'B', false)];
    const html = drawn(flagged([...play, ...two]));
    expect(html).toContain('data-testid="kicks-incomplete"');
    expect(words(html)).toContain('Liverpool win on penalties');
    expect(drawn(flagged([...play, two[0]!]))).toContain('data-testid="kicks-incomplete"');
  });

  it('keeps a 1–0 every kick proves', () => {
    const proven = [
      kick(1, 'home', 'A', true),
      ...[2, 3, 4, 5].map((n) => kick(n, 'home', `H${n}`, false)),
      ...[6, 7, 8, 9, 10].map((n) => kick(n, 'away', `A${n}`, false)),
    ];
    const c = flagged([...play, ...proven]);
    expect(shootoutHero('en', c.fixture, c.timeline.data)).not.toHaveProperty('winnerOnly');
    expect(words(drawn(c))).toContain('Liverpool win 1–0 on penalties');
  });

  it('labels a kick list that does not add up, and the result still names the winner', () => {
    // Stafford Rangers v Grimsby: 2-3 on penalties, only Grimsby's kicks.
    const short = [
      kick(1, 'away', 'B1', true),
      kick(2, 'away', 'B2', true),
      kick(3, 'away', 'B3', true),
      kick(4, 'away', 'B4', false),
    ];
    const html = drawn(cup({ home: 2, away: 3 }, [...play, ...short]));
    expect(html).toContain('data-testid="kicks-incomplete"');
    expect(words(html)).toContain('Kick list incomplete');
    expect(words(html)).toContain('Chelsea win 3–2 on penalties');
    expect(drawn(cup({ home: 2, away: 3 }, [...play, ...short]), 'fa')).toContain(
      'فهرست ضربه‌ها ناقص است',
    );
    // A list that adds up carries no label.
    expect(drawn(cup())).not.toContain('kicks-incomplete');
  });

  it('says some goals are not supplied when the record is short of the score', () => {
    // FC Seoul 2-2 Melbourne Victory: one Seoul goal recorded of two.
    const seoul = centre(
      {
        scores: {
          ...scores,
          current: { home: 2, away: 2 },
          full_time: { home: 2, away: 2 },
          penalties: null,
        },
      },
      [
        incident(21, 'goal', 'home', 'J. Lingard'),
        incident(30, 'goal', 'away', 'N. Atkinson'),
        incident(70, 'goal', 'away', 'Z. Machach'),
      ],
    );
    const html = drawn(seoul);
    expect(html).toContain('data-testid="goals-short"');
    expect(words(html)).toContain('Some goals not supplied. Recorded: 3 of 4.');
    expect(words(drawn(seoul, 'fa'))).toContain('برخی از گل‌ها در داده‌های منبع نیامده است.');
    // A full record, a match in play, and a disputed or conflicting score say nothing.
    expect(drawn(cup())).not.toContain('goals-short');
    expect(goalsShort({ ...seoul.fixture, status: 'live' }, seoul.timeline.data!)).toBeNull();
    expect(
      goalsShort(
        { ...seoul.fixture, score_conflict: { coverage: 'limited', reasons: ['extra_time_sum'] } },
        [],
      ),
    ).toBeNull();
  });
});
