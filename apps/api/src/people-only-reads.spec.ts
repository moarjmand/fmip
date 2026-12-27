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
 */

const ROOT = join(__dirname, '..', '..', '..');
/** Where a query on the live database may be written: the API, its deploy, the agents' measures, the operator's tools. */
const PLACES = ['apps/api/src', 'deploy', '.claude/skills', 'packages/db/scripts'];
const WRITTEN_IN = /\.(ts|mjs|js|sql|sh|py)$/;
const NOT_READ = new Set(['node_modules', 'dist', 'data', 'testing']);

type Table = 'user_account' | 'user_prediction' | 'settlement';

/** `file`, the table, how many reads of it, and why they may see a robot. */
const MODULES = 'apps/api/src/modules';
const SCRIPTS = 'packages/db/scripts';
const OPERATOR = 'the operator who runs it, by e-mail and an admin role: a robot has neither';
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
    `${MODULES}/console-members/internal/member-actions.ts`,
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
    `${MODULES}/console-members/internal/members-store.ts`,
    'user_prediction',
    2,
    'joined to person_account, so a robot’s picks reach no row',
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
    1,
    'those of the ids given whom the match concerns: the caller’s members',
  ],
  [
    `${MODULES}/predictions/internal/prediction-store.ts`,
    'user_prediction',
    7,
    'one member’s own picks and history, or those of the ids given; writing a pick',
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
  [`${SCRIPTS}/team-merge.mjs`, 'user_account', 1, OPERATOR],
  [`${SCRIPTS}/viewing.mjs`, 'user_account', 1, OPERATOR],
];

/**
 * Only the start of a read counts for `user_account`: a join of it names whom
 * a row already chosen is about. A `DELETE FROM` is a write.
 */
const READ_OF: Record<Table, RegExp> = {
  user_account: /(?<!DELETE\s+)\bFROM\s+(?:ONLY\s+)?(?:public\.)?user_account\b/gi,
  user_prediction: /(?<!DELETE\s+)\b(?:FROM|JOIN)\s+(?:ONLY\s+)?(?:public\.)?user_prediction\b/gi,
  settlement: /(?<!DELETE\s+)\b(?:FROM|JOIN)\s+(?:ONLY\s+)?(?:public\.)?settlement\b/gi,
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
    return WRITTEN_IN.test(entry.name) && !/\.spec\.\w+$/.test(entry.name)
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
      expect(paths.filter((path) => path.startsWith(join(ROOT, place))).length).toBeGreaterThan(5);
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
    expect(complaints([], [['gone.sql', 'settlement', 1, 'it was here']])).toEqual([
      'gone.sql settlement: listed, and no longer there.',
    ]);
    expect(readsOf('probe.sql', '-- FROM settlement\nSELECT 1 FROM settlement;')).toEqual([
      { file: 'probe.sql', table: 'settlement', line: 2 },
    ]);
  });
});
