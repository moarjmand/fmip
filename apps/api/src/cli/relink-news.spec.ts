import { describe, expect, it } from 'vitest';
import {
  MAX_RELINK_LINKS,
  type RelinkDropPlan,
  type RelinkPlan,
  leftOutAs,
  ruledOutBy,
} from '../modules/news/news-relink.service';
import {
  DROP_HEADER,
  MAX_REASON,
  PLAN_HEADER,
  UNPRINTABLE_CLASS,
  dropOutcomeSheet,
  dropSheet,
  instantOf,
  outcomeSheet,
  parsePlan,
  parseRelinkArgs,
  planKindRefusal,
  planSheet,
} from './relink-news';

/**
 * T-1988 (D-474): the re-link command's arguments, its dry run's sheet and
 * the plan the real run reads back. The database side is
 * `modules/news/news-relink.http.spec.ts`.
 */
const NOW = new Date('2026-11-30T12:00:00Z');
const A = '11111111-1111-4111-8111-111111111111';
const T = '22222222-2222-4222-8222-222222222222';
const PACE = { batch: 50, pauseMs: 250 };

describe('the relink command', () => {
  it('reads a dry run over a window of days, until an hour ago by default', () => {
    expect(parseRelinkArgs(['--dry-run', '--since', '2026-10-29'], NOW)).toEqual({
      mode: 'dry-run',
      drops: false,
      window: { since: '2026-10-29T00:00:00.000Z', until: '2026-11-30T11:00:00.000Z' },
      pace: PACE,
    });
    expect(
      parseRelinkArgs(
        [
          '--dry-run',
          '--since',
          '2026-11-01',
          '--until',
          '2026-11-08',
          '--batch',
          '20',
          '--pause-ms',
          '0',
        ],
        NOW,
      ),
    ).toEqual({
      mode: 'dry-run',
      drops: false,
      window: { since: '2026-11-01T00:00:00.000Z', until: '2026-11-08T00:00:00.000Z' },
      pace: { batch: 20, pauseMs: 0 },
    });
  });

  it('leaves the last hour to the live news job', () => {
    expect(
      parseRelinkArgs(
        ['--dry-run', '--since', '2026-11-01', '--until', '2026-11-30T11:00:00Z'],
        NOW,
      ),
    ).toMatchObject({ window: { until: '2026-11-30T11:00:00.000Z' } });
    for (const until of ['2026-11-30T11:30:00Z', '2026-12-01']) {
      expect(
        parseRelinkArgs(['--dry-run', '--since', '2026-11-01', '--until', until], NOW),
      ).toMatchObject({ error: expect.stringContaining('at most an hour ago') });
    }
  });

  it("refuses a dry run without a window, with a bad one, or with the real run's flags", () => {
    expect(parseRelinkArgs(['--dry-run'], NOW)).toMatchObject({
      error: expect.stringContaining('--since'),
    });
    expect(parseRelinkArgs(['--dry-run', '--since', 'last week'], NOW)).toMatchObject({
      error: expect.stringContaining('--since'),
    });
    expect(
      parseRelinkArgs(['--dry-run', '--since', '2026-11-08', '--until', '2026-11-01'], NOW),
    ).toMatchObject({ error: '--since must come before --until.' });
    expect(
      parseRelinkArgs(['--dry-run', '--since', '2026-11-01', '--as', 'a@b.c'], NOW),
    ).toMatchObject({ error: '--as belongs to --apply.' });
    expect(
      parseRelinkArgs(['--dry-run', '--since', '2026-11-01', '--batch', '0'], NOW),
    ).toMatchObject({
      error: expect.stringContaining('--batch'),
    });
  });

  it('reads a real run: the plan, an administrator and a reason, all required', () => {
    expect(
      parseRelinkArgs(
        ['--apply', '--plan', '-', '--as', ' Admin@Example.org ', '--reason', ' aliases '],
        NOW,
      ),
    ).toEqual({
      mode: 'apply',
      drops: false,
      plan: '-',
      by: 'admin@example.org',
      reason: 'aliases',
      pace: PACE,
    });
    // `--by`, as the other commands name the administrator, is the same flag.
    expect(
      parseRelinkArgs(['--apply', '--plan', 'p.tsv', '--by', 'a@b.c', '--reason', 'x'], NOW),
    ).toMatchObject({ mode: 'apply', by: 'a@b.c' });
    expect(parseRelinkArgs(['--apply', '--as', 'a@b.c', '--reason', 'x'], NOW)).toMatchObject({
      error: expect.stringContaining('--plan'),
    });
    expect(parseRelinkArgs(['--apply', '--plan', '-', '--reason', 'x'], NOW)).toMatchObject({
      error: expect.stringContaining('--as'),
    });
    expect(parseRelinkArgs(['--apply', '--plan', '-', '--as', 'a@b.c'], NOW)).toMatchObject({
      error: expect.stringContaining('--reason'),
    });
    expect(
      parseRelinkArgs(
        ['--apply', '--plan', '-', '--as', 'a@b.c', '--reason', 'x', '--since', '2026-11-01'],
        NOW,
      ),
    ).toMatchObject({ error: expect.stringContaining('--since belongs to --dry-run') });
    const long = parseRelinkArgs(
      ['--apply', '--plan', '-', '--as', 'a@b.c', '--reason', 'r'.repeat(MAX_REASON + 50)],
      NOW,
    );
    expect('reason' in long && long.reason.length).toBe(MAX_REASON);
  });

  it('asks for one mode, and knows no other flag', () => {
    expect(parseRelinkArgs([], NOW)).toMatchObject({ error: expect.stringContaining('--dry-run') });
    expect(parseRelinkArgs(['--dry-run', '--apply'], NOW)).toMatchObject({
      error: 'Give --dry-run or --apply, not both.',
    });
    expect(parseRelinkArgs(['--dry-run', '--since', '2026-11-01', '--summary'], NOW)).toMatchObject(
      {
        error: 'Unknown argument: --summary',
      },
    );
  });

  it('takes a day as UTC midnight, or an instant with its offset', () => {
    expect(instantOf('2026-11-16')).toBe('2026-11-16T00:00:00.000Z');
    expect(instantOf('2026-11-16T03:30:00+03:30')).toBe('2026-11-16T00:00:00.000Z');
    expect(instantOf('2026-11-16T03:30')).toBeNull();
    expect(instantOf('2026-13-01')).toBeNull();
  });
});

describe('the plan', () => {
  const plan: RelinkPlan = {
    window: { since: '2026-11-01T00:00:00.000Z', until: '2026-11-08T00:00:00.000Z' },
    articles: 12,
    persons: false,
    proposed: [
      {
        article_id: A,
        entity_type: 'team',
        entity_id: T,
        label: 'Manchester United',
        at: '2026-11-03T09:00:00.000Z',
        headline: 'Man Utd in for £40m leader\twho "ticks a lot of boxes"\nfor INEOS',
        translation: 'منچستریونایتد در پی رهبری ۴۰ میلیون پوندی',
      },
    ],
    kept: { team: 1, competition: 0, fixture: 0, person: 0 },
    skippedHidden: { betting_section: 2, other_sport_section: 1 },
  };

  it('is a sheet a person reads, and the real run reads back exactly its rows', () => {
    const sheet = planSheet(plan);
    expect(sheet).toContain('nothing was written');
    expect(sheet).toContain('persons not linked (NEWS_PERSON_LINKS)');
    expect(sheet).toContain('1 link(s) to add: team 1.');
    expect(sheet).toContain('1 stored link(s) the rule would not make now: kept (team 1)');
    expect(sheet).toContain(
      '3 article(s) skipped, left out of the lists for what they are (betting_section 2, other_sport_section 1): not linked.',
    );
    expect(sheet).toContain('Striking a team strikes the match and the persons');
    expect(sheet).toContain(PLAN_HEADER);
    expect(PLAN_HEADER.split('\t').slice(-2)).toEqual(['headline', 'translation']);
    // One line per link: the headline's tab and line break are spaces; the
    // publisher's words first, the translation beside them.
    expect(sheet).toContain(
      `${A}\tteam\t${T}\tManchester United\t2026-11-03T09:00:00.000Z\tMan Utd in for £40m leader who "ticks a lot of boxes" for INEOS\tمنچستریونایتد در پی رهبری ۴۰ میلیون پوندی\n`,
    );
    expect(parsePlan(sheet)).toEqual({
      rows: [{ article_id: A, entity_type: 'team', entity_id: T }],
      kind: 'add',
    });
  });

  it('prints no control or direction character a headline carried (T-2000)', () => {
    const hostile: RelinkPlan = {
      ...plan,
      proposed: [
        {
          ...plan.proposed[0]!,
          headline:
            'Late\u001b]52;c;aGk=\u0007winner\u001b[2K\u202Eroc\u2066s\u2069\u2028at home\u0085',
          translation: 'گل\u200Cزن \u200Fدیرهنگام\u009B',
        },
      ],
    };
    const sheet = planSheet(hostile);

    // The sheet's own tabs and line ends are the only control characters left.
    expect(sheet.replace(/[\t\n]/g, '')).not.toMatch(new RegExp(UNPRINTABLE_CLASS, 'u'));
    expect(sheet).toContain(
      `\tLate ]52;c;aGk= winner [2K roc s at home\tگل\u200Cزن \u200Fدیرهنگام\n`,
    );
    expect(parsePlan(sheet)).toEqual({
      rows: [{ article_id: A, entity_type: 'team', entity_id: T }],
      kind: 'add',
    });
  });

  it('keeps a row once, skips what a person left blank, and refuses a line that is no row', () => {
    const row = `${A}\tteam\t${T}`;
    expect(parsePlan(`${row}\n\n${row.toUpperCase()}\r\n`)).toEqual({
      rows: [{ article_id: A, entity_type: 'team', entity_id: T }],
      kind: null,
    });
    expect(parsePlan(`${row}\nMan Utd in for £40m leader`)).toMatchObject({
      error: expect.stringContaining('line 2'),
    });
    expect(parsePlan(`${A}\tvenue\t${T}`)).toMatchObject({
      error: expect.stringContaining('"venue"'),
    });
    expect(parsePlan('# nothing left\n')).toEqual({ rows: [], kind: null });
  });

  it('refuses a plan larger than one run adds', () => {
    const rows = Array.from(
      { length: MAX_RELINK_LINKS + 1 },
      (_, i) => `${A}\tteam\t${`${i}`.padStart(8, '0')}-2222-4222-8222-222222222222`,
    );
    expect(parsePlan(rows.join('\n'))).toMatchObject({
      error: expect.stringContaining('split the window'),
    });
  });

  it('says what the real run added and what it left', () => {
    const sheet = outcomeSheet({
      planned: 3,
      added: [{ article_id: A, entity_type: 'team', entity_id: T }],
      alreadyLinked: 1,
      noLongerProposed: 1,
      dependentOnStruck: 1,
      skippedHidden: 2,
      notInPlan: 2,
      persons: false,
      auditId: 'audit-id',
    });
    expect(sheet).toContain('1 link(s) added (team 1); audit_log audit-id');
    expect(sheet).toContain(
      '1 already linked, 1 no longer made by the rule, 1 made only through a row struck from the plan, ' +
        '2 of an article the lists leave out for what it is (none of these added)',
    );
    expect(sheet).toContain('2 link(s) the rule makes now are not in the plan (not added)');
    expect(sheet).toContain(`${A}\tteam\t${T}`);
  });
});

describe('the removal mode (T-1996, D-476)', () => {
  const F = '33333333-3333-4333-8333-333333333333';

  it('reads --drops with either step, and nothing else changes', () => {
    expect(parseRelinkArgs(['--dry-run', '--drops', '--since', '2026-09-01'], NOW)).toEqual({
      mode: 'dry-run',
      drops: true,
      window: { since: '2026-09-01T00:00:00.000Z', until: '2026-11-30T11:00:00.000Z' },
      pace: PACE,
    });
    expect(
      parseRelinkArgs(
        ['--drops', '--apply', '--plan', '-', '--as', 'a@b.c', '--reason', 'D-476'],
        NOW,
      ),
    ).toEqual({ mode: 'apply', drops: true, plan: '-', by: 'a@b.c', reason: 'D-476', pace: PACE });
    // The same requirements as the re-link's own steps.
    expect(parseRelinkArgs(['--dry-run', '--drops'], NOW)).toMatchObject({
      error: expect.stringContaining('--since'),
    });
    expect(
      parseRelinkArgs(['--apply', '--drops', '--plan', '-', '--as', 'a@b.c'], NOW),
    ).toMatchObject({
      error: expect.stringContaining('--reason'),
    });
    expect(parseRelinkArgs(['--drops'], NOW)).toMatchObject({
      error: expect.stringContaining('--dry-run'),
    });
  });

  const plan: RelinkDropPlan = {
    window: { since: '2026-09-01T00:00:00.000Z', until: '2026-11-30T00:00:00.000Z' },
    articles: 900,
    examined: 12,
    ruledOut: [
      {
        article_id: A,
        entity_type: 'competition',
        entity_id: T,
        label: 'UEFA Champions League',
        at: '2026-11-10T08:00:00.000Z',
        headline: 'Fowler helps Man City fly to Champions League win',
        translation: null,
        evidence: 'women: name Mary Fowler',
      },
      {
        article_id: F,
        entity_type: 'fixture',
        entity_id: T,
        label: 'France v Italy, 2026-11-12',
        at: '2026-11-13T08:00:00.000Z',
        headline: 'U21 | France 1-2 Italy:\tCamarda and Lipani secure another victory',
        translation: null,
        evidence: 'youth: age-group label',
      },
    ],
    otherwise: { team: 1, competition: 0, fixture: 0, person: 0 },
    persons: 0,
  };

  it("prints the removal plan with each link's evidence, and reads it back as a removal plan", () => {
    const sheet = dropSheet(plan);
    expect(sheet).toContain('--drops dry run (T-1996, D-476): nothing was written');
    expect(sheet).toContain('900 article(s) read, 12 with a team, competition or match link');
    expect(sheet).toContain(
      "2 stored link(s) the women's or youth evidence rules out, to remove: competition 1, fixture 1.",
    );
    expect(sheet).toContain('1 other stored link(s) on those articles');
    expect(sheet).toContain('kept (team 1)');
    expect(sheet).toContain('0 stored person link(s) on those articles: never removed');
    expect(sheet).toContain(DROP_HEADER);
    expect(DROP_HEADER.split('\t').at(-1)).toBe('evidence');
    expect(sheet).toContain(
      `${A}\tcompetition\t${T}\tUEFA Champions League\t2026-11-10T08:00:00.000Z\t` +
        'Fowler helps Man City fly to Champions League win\twomen: name Mary Fowler\n',
    );
    // A tab inside the headline is a space: the evidence stays the seventh field.
    expect(sheet).toContain(
      'U21 | France 1-2 Italy: Camarda and Lipani secure another victory\tyouth: age-group label\n',
    );
    expect(parsePlan(sheet)).toEqual({
      rows: [
        { article_id: A, entity_type: 'competition', entity_id: T },
        { article_id: F, entity_type: 'fixture', entity_id: T },
      ],
      kind: 'drops',
    });
  });

  it('refuses to add a removal plan or to remove by an adding plan', () => {
    expect(planKindRefusal(true, 'add')).toContain('--dry-run --drops');
    expect(planKindRefusal(false, 'drops')).toContain('--apply --drops');
    expect(planKindRefusal(true, 'drops')).toBeNull();
    expect(planKindRefusal(false, 'add')).toBeNull();
    // A plan whose header was cut off is read by the mode the operator named.
    expect(planKindRefusal(true, null)).toBeNull();
  });

  it('says what the removal removed and what it kept', () => {
    const sheet = dropOutcomeSheet({
      planned: 6,
      removed: [{ article_id: A, entity_type: 'competition', entity_id: T }],
      notStored: 1,
      madeByRule: 1,
      notRuledOut: 2,
      keptWithStruck: 1,
      auditId: 'audit-id',
    });
    expect(sheet).toContain('1 link(s) removed (competition 1); audit_log audit-id');
    expect(sheet).toContain(
      "of 6 plan row(s): 1 no longer stored, 1 made by the rule now, 2 not ruled out by women's or " +
        'youth evidence, 1 match(es) kept with a struck team (none of these removed)',
    );
    expect(sheet).toContain(`${A}\tcompetition\t${T}`);
  });

  it("rules out what the evidence refuses: men's on women's football, senior national and competition on youth", () => {
    const men = { gender: 'men', kind: 'club', age_group: 'senior' } as const;
    const nation = { gender: 'men', kind: 'national', age_group: 'senior' } as const;
    const competition = { gender: 'men', kind: null, age_group: 'senior' } as const;
    const women = { women: ['name Mary Fowler'], youth: [] };
    const youth = { women: [], youth: ['youth competition'] };
    expect(ruledOutBy({ entity_type: 'team' }, men, women)).toBe('women: name Mary Fowler');
    expect(ruledOutBy({ entity_type: 'competition' }, competition, women)).toBe(
      'women: name Mary Fowler',
    );
    expect(ruledOutBy({ entity_type: 'fixture' }, undefined, women)).toBe(
      'women: name Mary Fowler',
    );
    // A club stays with youth evidence; a senior national team, a senior
    // competition and a match do not.
    expect(ruledOutBy({ entity_type: 'team' }, men, youth)).toBeNull();
    expect(ruledOutBy({ entity_type: 'team' }, nation, youth)).toBe('youth: youth competition');
    expect(ruledOutBy({ entity_type: 'competition' }, competition, youth)).toBe(
      'youth: youth competition',
    );
    expect(ruledOutBy({ entity_type: 'fixture' }, undefined, youth)).toBe(
      'youth: youth competition',
    );
    // No evidence, a women's entity, or a person: never.
    expect(ruledOutBy({ entity_type: 'team' }, men, undefined)).toBeNull();
    expect(ruledOutBy({ entity_type: 'team' }, { ...men, gender: 'women' }, women)).toBeNull();
    expect(ruledOutBy({ entity_type: 'person' }, undefined, women)).toBeNull();
    // Both at once say both.
    expect(
      ruledOutBy({ entity_type: 'fixture' }, undefined, {
        women: ['words'],
        youth: ['age-group label'],
      }),
    ).toBe('women: words | youth: age-group label');
  });
});

describe('the items the job leaves alone', () => {
  const item = {
    headline: 'Man Utd in for £40m leader',
    summary: null,
    categories: [],
    feedUrl: 'https://publisher.test/football.xml',
    url: 'https://publisher.test/football/man-utd-leader',
    searched: false,
    filedTo: [],
  } as const;

  it('skips an item the lists leave out for what it is', () => {
    // D-469: a publisher's betting section, filed or not.
    expect(
      leftOutAs({ ...item, url: 'https://publisher.test/betting/football/man-utd-tips' }),
    ).toBe('betting_section');
    // Another sport's section among the feed's categories.
    expect(leftOutAs({ ...item, categories: ['Cricket'] })).toBe('other_sport_section');
    // A headline that says it is no article.
    expect(leftOutAs({ ...item, headline: 'LIVE: Man Utd v Spurs - latest updates' })).toMatch(
      /^non_article:/,
    );
  });

  it("re-links an item left out only for want of a filing: the rule's names are the evidence", () => {
    const searched = { ...item, searched: true, url: 'https://wire.test/2026/11/03/story' };
    expect(leftOutAs(searched)).toBeNull();
    expect(leftOutAs(item)).toBeNull();
  });
});
