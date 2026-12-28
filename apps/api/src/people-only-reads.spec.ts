import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * A read that does not say which kind of account it wants fails here (T-2355,
 * D-610).
 *
 * The site's robots are accounts, and their picks are predictions. A read that
 * counts or lists people goes through `person_account`, `person_prediction` or
 * `person_settlement`; one that reads the table itself, or starts at
 * `user_account`, stands in `READS` with why a robot in its answer is right.
 *
 * Asserted by equality: a new read fails with its file and line, and so does a
 * listed one that is gone, so the list is what the code does and nothing else.
 *
 * What it cannot see: a name put together from parts, and a `JOIN user_account`
 * that counts people from another table's side, which is most often the name of
 * someone a row already chosen is about. Those are the two worlds' to find
 * (`two-worlds.http.spec.ts`), in what a route answers.
 */

const ROOT = join(__dirname, '..', '..', '..');
/** Where a query on the live database may be written: the API, its deploy, the agents' measures, the operator's tools and jobs. */
const PLACES = [
  'apps/api/src',
  'apps/api/scripts',
  'deploy',
  '.claude/skills',
  'packages/db/scripts',
  'scripts',
];
const WRITTEN_IN = /\.(ts|mjs|js|sql|sh|py)$/;
const NOT_READ = new Set(['node_modules', 'dist', 'data', 'testing']);

type Table =
  | 'user_account'
  | 'user_prediction'
  | 'settlement'
  | 'prediction_version'
  /** Any of the four as a string: a name given to a function, or chosen by a condition. */
  | 'a quoted name';

/** `file`, the table, how many reads of it, and why they may see a robot. */
const MODULES = 'apps/api/src/modules';
const SCRIPTS = 'packages/db/scripts';
const OPERATOR = 'the operator who runs it, by e-mail and an admin role: a robot has neither';
const NAME = 'a quoted name';
const AUDITED = 'what an audit row is about, written there or looked up: one account by its id';
const ONE_PICK = 'the versions of picks already chosen, by their ids';
const READS: [file: string, table: Table, count: number, why: string][] = [
  [
    `${MODULES}/admin/internal/admin-store.ts`,
    'user_account',
    1,
    "one account by id, with kind = 'person' beside it",
  ],
  [
    `${MODULES}/agents-console/internal/console-store.ts`,
    'user_account',
    1,
    'the site account an administrator links: it needs the admin role, which no robot holds',
  ],
  [
    `${MODULES}/briefings/internal/briefing-store.ts`,
    'user_account',
    1,
    'locks the one member a briefing is written for',
  ],
  [
    `${MODULES}/console-acting/console-acting.service.ts`,
    'user_account',
    1,
    'whether the one who acts is an administrator',
  ],
  [
    `${MODULES}/console-members/internal/members-store.ts`,
    'user_account',
    1,
    'an account by its e-mail address: a robot has none',
  ],
  [
    `${MODULES}/conversations/internal/conversations-store.ts`,
    'user_account',
    1,
    'the member a username names: a robot is found, and refused in words',
  ],
  [
    `${MODULES}/conversations/internal/conversations-store.ts`,
    'user_prediction',
    2,
    'one prediction by its id: whose it is, and the card of one shared',
  ],
  [
    `${MODULES}/following-feed/internal/following-feed-store.ts`,
    'user_account',
    1,
    'the reader’s own language',
  ],
  [
    `${MODULES}/groups/internal/groups-store.ts`,
    'user_account',
    1,
    'the member a username names: a robot is found, and refused in words',
  ],
  [
    `${MODULES}/identity/internal/account-deletion-store.ts`,
    'user_account',
    2,
    'the one account that asks to be deleted',
  ],
  [
    `${MODULES}/identity/internal/data-export-store.ts`,
    'user_account',
    2,
    'the one account that asks for its data',
  ],
  [
    `${MODULES}/identity/internal/data-export-store.ts`,
    'user_prediction',
    1,
    'the predictions of the account that asks for its data',
  ],
  [
    `${MODULES}/identity/internal/data-export-store.ts`,
    'settlement',
    1,
    'the settlements of the account that asks for its data',
  ],
  [
    `${MODULES}/identity/internal/identity-store.ts`,
    'user_account',
    4,
    'one account by id, username or e-mail address',
  ],
  [
    `${MODULES}/identity/internal/platform-rules-store.ts`,
    'user_account',
    1,
    'the rules the signed-in member accepted',
  ],
  [
    `${MODULES}/incident/internal/incident-store.ts`,
    'user_account',
    1,
    'an operator by username and role: no robot holds one',
  ],
  [
    `${MODULES}/ingestion/internal/ingest-store.ts`,
    'user_prediction',
    1,
    'whether anything hangs on a fixture: a robot’s pick does too',
  ],
  [
    `${MODULES}/moderation/internal/moderation-store.ts`,
    'user_account',
    2,
    'the member a username names: a robot may be reported',
  ],
  [
    `${MODULES}/notifications/internal/notifications-store.ts`,
    'user_account',
    1,
    'the language of the one a notification is for',
  ],
  [
    `${MODULES}/predictions/internal/prediction-store.ts`,
    'user_account',
    2,
    'those of the ids given whom the match concerns: the caller’s members; and whether one account is a robot',
  ],
  [
    `${MODULES}/predictions/internal/prediction-store.ts`,
    'user_prediction',
    9,
    'one member’s own picks and history, or those of the ids given; a robot’s history as its reader may see it; writing a pick',
  ],
  [
    `${MODULES}/predictions/internal/prediction-store.ts`,
    'settlement',
    3,
    'the results of picks already chosen by id',
  ],
  [
    `${MODULES}/predictions/internal/settlement-store.ts`,
    'user_prediction',
    4,
    'settles every pick, a robot’s too; and one member’s own firsts and rounds',
  ],
  [
    `${MODULES}/predictions/internal/settlement-store.ts`,
    'settlement',
    6,
    'the current result of picks already chosen, a robot’s settled like any other',
  ],
  [
    `${MODULES}/predictions/internal/share-store.ts`,
    'user_prediction',
    1,
    'the one shared prediction, by its id',
  ],
  [
    `${MODULES}/predictions/internal/share-store.ts`,
    'settlement',
    1,
    'the result of the one shared prediction',
  ],
  [
    `${MODULES}/profile/internal/profile-store.ts`,
    'user_account',
    4,
    'the profile of the accounts named, a robot’s too; a member’s own settings',
  ],
  [
    `${MODULES}/rating-thresholds/internal/threshold-store.ts`,
    'user_account',
    1,
    'the name of the administrator who acts',
  ],
  [
    `${MODULES}/reputation/internal/rating-store.ts`,
    'user_account',
    1,
    'an achievement for the one member just rated: a robot is never rated',
  ],
  [
    `${MODULES}/reputation/internal/rating-store.ts`,
    'user_prediction',
    1,
    'whether the one member on a board settled a pick lately',
  ],
  [
    `${MODULES}/reputation/internal/rating-store.ts`,
    'settlement',
    1,
    'whether the one member on a board settled a pick lately',
  ],
  [
    `${MODULES}/robots/internal/robots-desk-store.ts`,
    'user_prediction',
    1,
    'whether the reader has picked the match a robot’s pick is on',
  ],
  [
    `${MODULES}/robots/internal/robots-desk-store.ts`,
    'prediction_version',
    1,
    'the pick a robot’s own answer names',
  ],
  [
    `${MODULES}/robots/internal/robots-desk-store.ts`,
    'settlement',
    2,
    'how the picks came out that a robot’s own answers name: its record, for the team and, of those shown, for visitors',
  ],
  [
    `${MODULES}/search/internal/community-search-store.ts`,
    'user_account',
    1,
    'a search for a name: a robot shown to readers is found by its own',
  ],
  [
    `${MODULES}/social/internal/social-store.ts`,
    'user_account',
    1,
    'the member a username names: a robot is found, and refused in words',
  ],
  [
    'deploy/end-sessions.sql',
    'user_account',
    2,
    'the administrator who acts, and the member named: a robot has no session',
  ],
  [
    'deploy/match-guard.sql',
    'user_prediction',
    1,
    'tells a person by to_jsonb, so that it runs before the kind exists too',
  ],
  // The versions of a pick, and the names given as words.
  [
    '.claude/skills/growth-funnel/growth-funnel.sql',
    'prediction_version',
    1,
    'the versions of one pick, of person_prediction',
  ],
  [
    'apps/api/scripts/load-match-alerts.mjs',
    'user_account',
    2,
    'the load test’s own accounts, by the name it gave them',
  ],
  [
    `${MODULES}/activity/internal/activity-store.ts`,
    'prediction_version',
    2,
    'joined with person_prediction; and the first day any row stands on, which no robot precedes',
  ],
  [`${MODULES}/admin/internal/admin-store.ts`, NAME, 2, AUDITED],
  [`${MODULES}/console-members/internal/member-actions.ts`, NAME, 1, AUDITED],
  [`${MODULES}/console-members/internal/members-store.ts`, NAME, 1, AUDITED],
  [
    `${MODULES}/conversations/internal/conversations-store.ts`,
    NAME,
    1,
    'whether the one pick a card names is there',
  ],
  [`${MODULES}/conversations/internal/conversations-store.ts`, 'prediction_version', 1, ONE_PICK],
  [`${MODULES}/identity/internal/account-deletion-store.ts`, NAME, 1, AUDITED],
  [`${MODULES}/identity/internal/data-export-store.ts`, NAME, 2, AUDITED],
  [`${MODULES}/identity/internal/data-export-store.ts`, 'prediction_version', 1, ONE_PICK],
  [`${MODULES}/identity/internal/identity-store.ts`, NAME, 1, AUDITED],
  [`${MODULES}/moderation/internal/moderation-store.ts`, NAME, 1, AUDITED],
  [`${MODULES}/panel/internal/panel-store.ts`, 'prediction_version', 1, ONE_PICK],
  [`${MODULES}/predictions/internal/prediction-store.ts`, 'prediction_version', 6, ONE_PICK],
  [
    `${MODULES}/predictions/internal/settlement-store.ts`,
    NAME,
    1,
    'one member’s own picks, whoever it is; a list of members reads person_prediction, beside it',
  ],
  [`${MODULES}/predictions/internal/settlement-store.ts`, 'prediction_version', 1, ONE_PICK],
  [`${MODULES}/reputation/internal/contributor-flag-store.ts`, NAME, 1, AUDITED],
  [`${MODULES}/reputation/internal/contributor-store.ts`, NAME, 1, AUDITED],
  [
    `${MODULES}/reputation/settlement-scheduler.service.ts`,
    NAME,
    1,
    'the name of a queue, not of the table',
  ],
  [`${SCRIPTS}/fixture-turn.mjs`, NAME, 1, AUDITED],
  [
    `${SCRIPTS}/fixture-turn.mjs`,
    'user_prediction',
    1,
    'the robots’ picks on the match, to set them aside; a person’s is read from person_prediction',
  ],
  [`${SCRIPTS}/fixture-turn.mjs`, 'prediction_version', 1, ONE_PICK],
  [`${SCRIPTS}/fixture-turn.mjs`, 'settlement', 1, 'whether those picks are settled already'],
  [
    `${SCRIPTS}/migration-check.mjs`,
    NAME,
    3,
    'the tables that are long, by name: it reads no row of them',
  ],
  [`${SCRIPTS}/catalog-editor.mjs`, 'user_account', 1, OPERATOR],
  [`${SCRIPTS}/catalog.mjs`, 'user_account', 3, OPERATOR],
  [`${SCRIPTS}/club-country.mjs`, 'user_account', 1, OPERATOR],
  [`${SCRIPTS}/fixture-turn.mjs`, 'user_account', 1, OPERATOR],
  [
    `${SCRIPTS}/grant-role.mjs`,
    'user_account',
    1,
    'an account by its e-mail address: a robot has none',
  ],
  [`${SCRIPTS}/lineup-fix.mjs`, 'user_account', 1, OPERATOR],
  [`${SCRIPTS}/name-repair.mjs`, 'user_account', 1, OPERATOR],
  [`${SCRIPTS}/person-merge.mjs`, 'user_account', 1, OPERATOR],
  [`${SCRIPTS}/person-rename.mjs`, 'user_account', 1, OPERATOR],
  [
    `${SCRIPTS}/robot.mjs`,
    'user_account',
    3,
    'the robot it was asked for, by its own name; every robot, to look for where none may be; and the operator, by e-mail and an admin role',
  ],
  [
    `${SCRIPTS}/robot.mjs`,
    'user_prediction',
    1,
    'the robots’ own picks, to look for one with no note of the rule that made it',
  ],
  [`${SCRIPTS}/team-merge.mjs`, 'user_account', 1, OPERATOR],
  [`${SCRIPTS}/viewing.mjs`, 'user_account', 1, OPERATOR],
];

/**
 * A table read after one of `words`, or after a comma where it has a letter or
 * two for a name. A `DELETE FROM` is a write.
 */
const after = (words: string, table: string): RegExp =>
  new RegExp(
    `(?:(?<!DELETE\\s+)\\b(?:${words})\\s+\\(?(?:ONLY\\s+)?|,\\s*(?=\\S+\\s+(?:AS\\s+)?[a-z]{1,2}\\b))` +
      `(?:public\\.)?"?${table}\\b`,
    'gi',
  );
/**
 * Only the start of a read counts for `user_account` and `prediction_version`:
 * a join of one is about a row already chosen.
 */
const READ_OF: Record<Table, RegExp> = {
  user_account: after('FROM', 'user_account'),
  user_prediction: after('FROM|JOIN', 'user_prediction'),
  settlement: after('FROM|JOIN', 'settlement'),
  prediction_version: after('FROM', 'prediction_version'),
  'a quoted name': /(['"`])(?:user_account|user_prediction|settlement|prediction_version)\1/g,
};

const blank = (text: string): string => text.replace(/[^\n]/g, ' ');

/** The code alone, every line where it was: a comment may quote a query. */
function code(file: string, source: string): string {
  if (file.endsWith('.sql')) return source.replace(/--[^\n]*/g, blank);
  if (/\.(sh|py)$/.test(file)) return source.replace(/^\s*#[^\n]*/gm, blank);
  return source.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/^\s*\/\/[^\n]*/gm, blank);
}

interface Read {
  file: string;
  table: Table;
  line: number;
}

function readsOf(file: string, source: string): Read[] {
  const text = code(file, source);
  return (Object.keys(READ_OF) as Table[]).flatMap((table) =>
    [...text.matchAll(READ_OF[table])].map((found) => ({
      file,
      table,
      line: text.slice(0, found.index).split('\n').length,
    })),
  );
}

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return NOT_READ.has(entry.name) ? [] : files(join(dir, entry.name));
    return WRITTEN_IN.test(entry.name) && !/\.(?:spec|test)\.\w+$/.test(entry.name)
      ? [join(dir, entry.name)]
      : [];
  });
}

/** What differs from the list, in words: the file, and the lines to look at. */
function complaints(reads: Read[], listed: typeof READS): string[] {
  const key = (file: string, table: string) => `${file} ${table}`;
  const found = new Map<string, number[]>();
  for (const read of reads) {
    const at = key(read.file, read.table);
    found.set(at, [...(found.get(at) ?? []), read.line]);
  }
  const wrong: string[] = [];
  for (const [at, lines] of found) {
    const row = listed.find(([file, table]) => key(file, table) === at);
    if (row?.[2] === lines.length) continue;
    wrong.push(
      `${at}: ${String(lines.length)} raw reads (lines ${lines.join(', ')}), ${String(row?.[2] ?? 0)} listed. ` +
        'Read person_account, person_prediction or person_settlement, or list it with why a robot belongs in it.',
    );
  }
  for (const [file, table] of listed) {
    if (!found.has(key(file, table)))
      wrong.push(`${key(file, table)}: listed, and no longer there.`);
  }
  return wrong.sort();
}

describe('a raw read of accounts or predictions says why', () => {
  const paths = PLACES.flatMap((place) => files(join(ROOT, place)));

  it('has every one of them in the list, and nothing else there', () => {
    const reads = paths.flatMap((path) =>
      readsOf(relative(ROOT, path).split(sep).join('/'), readFileSync(path, 'utf8')),
    );
    expect(complaints(reads, READS)).toEqual([]);
  });

  it('gives a reason to each, and names none twice', () => {
    expect(READS.filter(([, , , why]) => why.length < 15)).toEqual([]);
    const names = READS.map(([file, table]) => `${file} ${table}`);
    expect(names).toEqual([...new Set(names)]);
  });

  it('reads the whole tree, so an empty answer is a real one', () => {
    for (const place of PLACES)
      expect(paths.filter((path) => path.startsWith(join(ROOT, place))).length).toBeGreaterThan(2);
  });

  it('is proved on a file nobody listed', () => {
    const probe = [
      '/* SELECT 1 FROM user_prediction in a comment */',
      '// JOIN settlement s, in another',
      'const n = `SELECT count(*)',
      '  FROM user_prediction p',
      '  JOIN user_account u ON u.id = p.user_id`;',
      'const gone = `DELETE FROM user_account WHERE id = $1`;',
      'const people = `SELECT count(*) FROM person_account`;',
      'const all = `SELECT count(*) from user_account`;',
    ].join('\n');
    const reads = readsOf('probe.ts', probe);
    expect(reads).toEqual([
      { file: 'probe.ts', table: 'user_account', line: 8 },
      { file: 'probe.ts', table: 'user_prediction', line: 4 },
    ]);
    expect(complaints(reads, [])).toEqual([
      expect.stringMatching(/^probe\.ts user_account: 1 raw reads \(lines 8\), 0 listed\./),
      expect.stringMatching(/^probe\.ts user_prediction: 1 raw reads \(lines 4\), 0 listed\./),
    ]);
    // The other ways to write a read, each of which was once in the code or could be.
    const forms = [
      'FROM fixture f, user_prediction p',
      'FROM (user_prediction p JOIN fixture f ON f.id = p.fixture_id)',
      'FROM "user_prediction"',
      'FROM prediction_version',
      "perDay('registrations', 'user_account', 'created_at')",
    ];
    expect(forms.map((form) => readsOf('form.ts', form).map((read) => read.table))).toEqual([
      ['user_prediction'],
      ['user_prediction'],
      expect.arrayContaining(['user_prediction']),
      ['prediction_version'],
      ['a quoted name'],
    ]);
    expect(complaints([], [['gone.sql', 'settlement', 1, 'it was here']])).toEqual([
      'gone.sql settlement: listed, and no longer there.',
    ]);
    expect(readsOf('probe.sql', '-- FROM settlement\nSELECT 1 FROM settlement;')).toEqual([
      { file: 'probe.sql', table: 'settlement', line: 2 },
    ]);
  });
});
