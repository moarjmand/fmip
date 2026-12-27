/**
 * The catalogue, as an operator sees it (T-029).
 *
 *     docker compose run --rm migrate node scripts/catalog.mjs --list
 *     docker compose run --rm migrate node scripts/catalog.mjs --adopt-teams --dry-run
 *
 * Why this exists. A deployment with a licence still writes nothing until the
 * competitions, seasons and teams it covers exist here as internal rows with a
 * mapping to the provider's ids. Nothing builds them: the seed writes a handful
 * for development, `src/modules/catalog/` only reads, and the resolver's queue
 * -- `unresolved_entity`, where every external id we could not place is parked
 * with the provider's own name -- had no reader at all. D-076 found that the
 * hard way: a paid key, a real twenty-team table, and not one row written.
 *
 * What it will not do. It never matches a club, a person or a ground by its
 * name (rule 1: a name is never a key). An adoption always creates a new row and maps the external id
 * to it; when the provider is talking about a club you already hold, say so
 * yourself with `--map --to <id>`, and that judgement is recorded. It never
 * invents a country, a founding year or a badge: a team arrives with the one
 * thing the queue knows, its name, and the rest is filled in later by people
 * or by a provider that serves it. A country is the operator's to add, with
 * `--add-country` and the FIFA trigram: a domestic competition cannot exist
 * without one, and a deployment that has just been migrated holds none.
 *
 * Every write is audited when `--by` names an administrator -- `audit_log`
 * needs an actor and a fresh deployment has none, exactly as in
 * `grant-role.mjs`, so without it the write still happens and the output says
 * no audit row could be written.
 *
 * Every write takes `--dry-run` (T-2008, aud-2026-12-02-02): the adoptions,
 * `--ignore` and the person verbs say what they would do in their own words;
 * every other write runs its own code inside one transaction `rolledBack`
 * always rolls back. An option a verb does not read is refused, never
 * dropped (`VERB_OPTIONS`): `--add-stage --dry-run` once parsed, lost the
 * flag and wrote.
 *
 * The duplicate-person verbs (T-1864, D-446) live in `person-merge.mjs`: there
 * `--by` is required and must name an active administrator, since a merge is
 * a judgement somebody owns. So do the club verbs (T-2013, D-483), in
 * `team-merge.mjs`: two ids of one club merged into one, the loser's page
 * redirected. And the rename verbs (T-2020, D-487), in `person-rename.mjs`:
 * a person's name put right, alone or from a reviewed list, audited.
 * And an administrator's corrections (T-2188, D-532), in `catalog-editor.mjs`:
 * a team's display name in a language and its short code, a season's label,
 * and one match's status or kick-off, which the feed then leaves alone until
 * they are released.
 */

import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import pg from 'pg';
import {
  EDITOR_OPTIONS,
  EDITOR_USAGE,
  EDITOR_VALUED,
  EDITOR_VERBS,
  parseEditorArgs,
  runEditor,
} from './catalog-editor.mjs';
import { deriveClubCountries, undoClubCountries } from './club-country.mjs';
import {
  PERSON_USAGE,
  PERSON_VERBS,
  mergePeople,
  notDuplicate,
  parsePersonArgs,
  personCandidates,
  unmerge,
} from './person-merge.mjs';
import {
  RENAME_OPTIONS,
  RENAME_USAGE,
  RENAME_VERBS,
  parseRenameArgs,
  renamePersons,
} from './person-rename.mjs';
import { TEAM_USAGE, TEAM_VERBS, mergeTeams, parseTeamArgs, unmergeTeam } from './team-merge.mjs';

/** Mirrors `unresolved_entity_provider_check`. */
export const PROVIDERS = ['api_football', 'football_data_org', 'highlightly'];
/** Mirrors `competition_kind_check` and `competition_scope_check`. */
export const COMPETITION_KINDS = ['league', 'cup', 'super_cup', 'qualifying', 'friendly'];
export const COMPETITION_SCOPES = ['domestic', 'continental', 'international'];
/** Mirrors `stage_kind_check` and `stage_legs_check`. */
export const STAGE_KINDS = ['league', 'group', 'knockout', 'playoff', 'qualifying'];
const SEASON_LABEL = /^\d{4}(\/\d{2,4})?$/;
/** The bridge from the provider's clubs to the training data's names (D-080). */
const DEFAULT_ALIASES = new URL('./data/training-aliases.csv', import.meta.url);
/** Clubs in another country's domestic competitions (T-2014, D-484). */
const DEFAULT_COUNTRY_EXCEPTIONS = new URL('./data/club-country-exceptions.csv', import.meta.url);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const VERBS = [
  'list',
  'adopt-teams',
  'adopt-national',
  'adopt-people',
  'adopt-venues',
  'add-country',
  'add-competition',
  'add-season',
  'add-stage',
  // T-2008 (D-480): matches linked to a stage by hand, and handing them back.
  'link-stage',
  'release-stage',
  'map',
  'set-division',
  'set-training',
  'set-order',
  'set-colour',
  // T-1986 (D-472): a ground added by hand from an official source, an
  // editor's ground for one match, and handing it back.
  'add-venue',
  'set-venue',
  'release-venue',
  'alias-training',
  // T-2014 (D-484): a club's country from its domestic competitions.
  'derive-club-country',
  'undo-club-country',
  'ignore',
  'unignore',
  // T-1864 (D-446): duplicate persons, in `person-merge.mjs`.
  ...PERSON_VERBS,
  // T-2013 (D-483): one club under two ids, in `team-merge.mjs`.
  ...TEAM_VERBS,
  // T-2020 (D-487): a person's name put right, in `person-rename.mjs`.
  ...RENAME_VERBS,
  // T-2188 (D-532): an administrator's corrections, in `catalog-editor.mjs`.
  ...EDITOR_VERBS,
];
const SWITCHES = [
  ...VERBS,
  'dry-run',
  'current',
  'waiting-international',
  // T-2012 (D-482): set a team aside although it was seen in a club
  // competition of a current season.
  'allow-covered',
  'neutral',
  'not-neutral',
  // T-2020: the new name is the provider's own for the id (D-487).
  'from-provider',
];
/** The queued kinds an operator may set aside as not ours to model (T-1338). */
export const IGNORABLE = ['team', 'person', 'venue'];
const VALUED = [
  'type',
  // T-2014: the --derive-club-country run that --undo-club-country undoes.
  'run',
  'limit',
  'provider',
  'external-id',
  'name',
  'country',
  'kind',
  'scope',
  'competition',
  'label',
  'start',
  'end',
  'to',
  'by',
  'code',
  'iso2',
  'division',
  'file',
  'order',
  'legs',
  'reason',
  'locale',
  'team',
  'colour',
  'fixture',
  'venue',
  'city',
  'training',
  'from',
  'into',
  'merge',
  'a',
  'b',
  'stage',
  // T-2020 (D-487): --rename-person.
  'person',
  'short',
  'expect-from',
  // T-2188 (D-532): the editor verbs' own.
  ...EDITOR_VALUED,
];

/**
 * The options each verb reads (T-2008, aud-2026-12-02-02). An option a verb
 * does not read is refused rather than ignored: `--add-stage --dry-run` used
 * to parse, be dropped, and write. Every write verb takes `--dry-run`; the two
 * read-only verbs do not, since there is nothing for it to hold back.
 */
const WRITE = ['by', 'dry-run'];
export const VERB_OPTIONS = {
  list: ['type', 'limit', 'provider'],
  'adopt-teams': ['provider', ...WRITE],
  'adopt-national': ['provider', 'file', ...WRITE],
  'adopt-people': ['provider', ...WRITE],
  'adopt-venues': ['provider', ...WRITE],
  'add-country': ['code', 'name', 'iso2', ...WRITE],
  'add-competition': ['provider', 'external-id', 'name', 'kind', 'scope', 'country', ...WRITE],
  'add-season': ['provider', 'competition', 'label', 'start', 'end', 'current', ...WRITE],
  'add-stage': ['provider', 'competition', 'name', 'kind', 'order', 'legs', 'label', ...WRITE],
  'link-stage': ['stage', 'fixture', 'reason', ...WRITE],
  'release-stage': ['fixture', 'reason', ...WRITE],
  map: ['provider', 'type', 'external-id', 'to', ...WRITE],
  'set-division': ['provider', 'competition', 'division', ...WRITE],
  'set-training': ['provider', 'competition', 'training', 'reason', ...WRITE],
  'set-order': ['provider', 'competition', 'order', 'locale', ...WRITE],
  'set-colour': ['provider', 'team', 'colour', 'reason', ...WRITE],
  'add-venue': ['name', 'city', 'country', 'reason', ...WRITE],
  'set-venue': ['fixture', 'venue', 'neutral', 'not-neutral', 'reason', ...WRITE],
  'release-venue': ['fixture', 'venue', 'neutral', 'not-neutral', 'reason', ...WRITE],
  'alias-training': ['file', ...WRITE],
  'derive-club-country': ['provider', 'file', 'reason', ...WRITE],
  'undo-club-country': ['run', 'reason', ...WRITE],
  ignore: [
    'provider',
    'type',
    'file',
    'waiting-international',
    'allow-covered',
    'reason',
    ...WRITE,
  ],
  // Read only to refuse it in its own words ("--unignore takes --file").
  unignore: ['provider', 'type', 'file', 'waiting-international', 'reason', ...WRITE],
  'person-candidates': ['limit'],
  'merge-people': ['from', 'into', 'file', 'reason', ...WRITE],
  unmerge: ['merge', 'reason', ...WRITE],
  'not-duplicate': ['a', 'b', 'reason', ...WRITE],
  'merge-teams': ['from', 'into', 'reason', ...WRITE],
  'unmerge-team': ['merge', 'reason', ...WRITE],
  ...RENAME_OPTIONS,
  ...EDITOR_OPTIONS,
};

/**
 * The verbs whose own code reads `--dry-run` and says what it would do in its
 * own words. Every other write runs under `rolledBack` instead: the same code,
 * in one transaction that is always rolled back (T-2008).
 */
export const OWN_DRY_RUN = [
  'adopt-teams',
  'adopt-national',
  'adopt-people',
  'adopt-venues',
  'ignore',
  'unignore',
  ...PERSON_VERBS,
  ...TEAM_VERBS,
  ...RENAME_VERBS,
];

const USAGE = `Usage (one verb per call):
  --list [--type team|person|competition] [--limit N]
  --adopt-teams [--dry-run] [--by <address>]
  --adopt-national --file <csv, or - for standard input> [--by <address>]
  --adopt-national --dry-run    (prints the CSV to fill in: one line per national team waiting)
  --adopt-people [--dry-run] [--by <address>]
  --adopt-venues [--dry-run] [--by <address>]
  --add-country --code <FIFA trigram> --name "<name>" [--iso2 <XX>] [--by <address>]
  --add-competition --external-id <id> --name "<name>" --kind <${COMPETITION_KINDS.join('|')}>
                    --scope <${COMPETITION_SCOPES.join('|')}> [--country <ISO>] [--by <address>]
  --add-season --competition <external id> --label <2026/27> --start <YYYY-MM-DD>
               --end <YYYY-MM-DD> [--current] [--by <address>]
  --add-stage --competition <external id> --name "<the provider’s stage name>"
              --kind <${STAGE_KINDS.join('|')}> --order <N> [--legs 1|2]
              [--label <season, default the current one>] [--by <address>]
              (attaches the matches whose round is the name or starts "<name> - ")
  --link-stage --stage <stage uuid> --fixture <fixture uuid>[,<fixture uuid>...]
               --by <address of an administrator> --reason "<source and why>"
               (for matches whose round no stage name reaches; the feed never moves
               the stage until --release-stage)
  --release-stage --fixture <fixture uuid>[,...] --by <address> --reason "<why>"
               (hands the stage back to the feed, set at once to the stage its round reaches)
  --map --type <kind> --external-id <id> --to <internal uuid> [--by <address>]
  --set-division --competition <external id> --division <E0|SP1|...> [--by <address>]
  --set-training --competition <external id> --training on|off --reason "<why>"
                 [--by <address>]
  --set-order --competition <external id> --order <N, 1 first; 0 to clear>
              [--locale <language, e.g. en: that language's own order>] [--by <address>]
  --set-colour --team <external id> --colour <#rrggbb, or none to return to the shirts>
               --reason "<why>" [--by <address>]
  --add-venue --name "<name>" --city "<city>" [--country <FIFA trigram, e.g. GEO>]
              --by <address of an editor or administrator> --reason "<official source>"
              (one ground with no provider id; refused if one with this exact name and
              city is held. The provider's id is placed on it later with --map.)
  --set-venue --fixture <fixture uuid> --venue <venue uuid> --neutral|--not-neutral
              --by <address of an editor or administrator> --reason "<source and why>"
              (the feed never moves it until --release-venue; the venue must be held)
  --release-venue --fixture <fixture uuid> --by <address> --reason "<why>"
              (hands back the owner only: the ground stays, now the feed's, until an
              answer names one, and a match outside the fixtures window gets none unless
              re-asked (D-110). To undo a wrong correction: --set-venue the right ground,
              then --release-venue once the feed names it too.)
  --alias-training [--file <csv>] [--by <address>]
  --derive-club-country --by <address of an administrator> --reason "<why>" [--file <csv>]
              (a club with no country takes the one country of the domestic competitions it
              plays in; scripts/data/club-country-exceptions.csv names the cross-border clubs
              by provider id; a club seen only in international competitions, or in two
              countries' domestic ones, is left without one. Never touches a club that has one.
              --dry-run lists every club it would set. api_football ids only.)
  --undo-club-country --run <run id the derive printed> --by <address of an administrator>
              --reason "<why>"   (clears what that run set, where the country is still its own)
  --ignore --type <${IGNORABLE.join('|')}> --file <csv, or - for standard input>
           --by <address> --reason "<why>" [--dry-run]
  --ignore --type team --waiting-international --by <address> --reason "<why>" [--dry-run]
           (every team still waiting whose last sighting was an international competition)
           A team last seen in a club competition with a current season is refused,
           since its matches would be dropped (T-2012); --allow-covered sets it aside anyway.
  --unignore --type <${IGNORABLE.join('|')}> --file <csv, or -> --by <address> --reason "<why>"
             [--dry-run]

${PERSON_USAGE}
${RENAME_USAGE}
${TEAM_USAGE}
${EDITOR_USAGE}

  --provider defaults to api_football. Every write takes --dry-run: it prints what it
  would do and keeps nothing. An option the verb does not read is refused.`;

/**
 * The command in these arguments, or the reason there is none. Pure, so every
 * refusal is tested without a database.
 */
export function parseArgs(argv) {
  const flags = new Map();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) return { error: `Unexpected argument: ${arg}` };
    const name = arg.slice(2);
    if (!SWITCHES.includes(name) && !VALUED.includes(name)) {
      return { error: `Unknown option: --${name}` };
    }
    if (SWITCHES.includes(name)) {
      flags.set(name, true);
      continue;
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) return { error: `--${name} needs a value.` };
    flags.set(name, value);
    i += 1;
  }

  const chosen = VERBS.filter((verb) => flags.get(verb) === true);
  if (chosen.length === 0) return { error: 'Name one verb.' };
  if (chosen.length > 1) return { error: `One verb at a time; got ${chosen.join(' and ')}.` };
  const verb = chosen[0];
  for (const name of flags.keys()) {
    if (name !== verb && !VERB_OPTIONS[verb].includes(name)) {
      return {
        error:
          name === 'dry-run'
            ? `--${verb} writes nothing, so --dry-run has nothing to hold back.`
            : `--${verb} does not take --${name}.`,
      };
    }
  }
  const parsed = parseVerb(verb, flags);
  // A write without its own dry run is run, under --dry-run, in a transaction
  // that is rolled back (`rolledBack`); the key is there only when asked, so
  // a plain parse reads as it always has.
  if (parsed.error === undefined && flags.get('dry-run') === true && !OWN_DRY_RUN.includes(verb)) {
    return { ...parsed, dryRun: true };
  }
  return parsed;
}

/** The command for one verb whose options `parseArgs` has already checked. */
function parseVerb(verb, flags) {
  const provider = flags.get('provider') ?? 'api_football';
  if (!PROVIDERS.includes(provider)) {
    return { error: `--provider must be one of ${PROVIDERS.join(', ')}.` };
  }
  const by = flags.get('by');
  const text = (key) => (flags.get(key) ?? '').trim();

  if (PERSON_VERBS.includes(verb)) return parsePersonArgs(verb, flags);
  if (TEAM_VERBS.includes(verb)) return parseTeamArgs(verb, flags);
  if (RENAME_VERBS.includes(verb)) return parseRenameArgs(verb, flags);
  if (EDITOR_VERBS.includes(verb)) return parseEditorArgs(verb, flags);

  if (verb === 'list') {
    const limit = Number(flags.get('limit') ?? '50');
    if (!Number.isInteger(limit) || limit <= 0) return { error: '--limit must be a whole number.' };
    return { command: 'list', provider, type: flags.get('type'), limit };
  }
  if (verb === 'set-division') {
    const competition = text('competition');
    const division = text('division').toUpperCase();
    if (competition === '') return { error: '--competition is required: the provider’s id.' };
    // `competition_football_data_division_format` says the same in the database.
    if (!/^[A-Z]{1,2}[0-9C]$/.test(division)) {
      return { error: '--division is a football-data.co.uk code: E0, SP1, D1, I1, F1.' };
    }
    return { command: 'set-division', provider, by, competition, division };
  }
  if (verb === 'set-training') {
    // T-1649 (D-304): whether the records loader copies its matches into the training store.
    const competition = text('competition');
    const training = text('training').toLowerCase();
    const reason = text('reason');
    if (competition === '') return { error: '--competition is required: the provider’s id.' };
    if (training !== 'on' && training !== 'off') {
      return { error: '--training is on (its matches feed the model) or off.' };
    }
    if (reason === '') {
      return { error: '--reason is required: it is kept in the audit log.' };
    }
    return {
      command: 'set-training',
      provider,
      by,
      competition,
      training: training === 'on',
      reason,
    };
  }
  if (verb === 'add-stage') {
    const competition = text('competition');
    const name = text('name');
    const kind = text('kind');
    const order = Number(text('order'));
    const legs = Number(flags.get('legs') ?? '1');
    const label = text('label');
    if (competition === '') return { error: '--competition (the provider id) is required.' };
    if (name === '') return { error: '--name is required: the stage as the provider names it.' };
    if (!STAGE_KINDS.includes(kind)) {
      return { error: `--kind must be one of ${STAGE_KINDS.join(', ')}.` };
    }
    if (!Number.isInteger(order) || order < 1) {
      return { error: '--order is the stage’s place in the season: 1, 2, 3 ...' };
    }
    if (legs !== 1 && legs !== 2) return { error: '--legs is 1 or 2.' };
    if (label !== '' && !SEASON_LABEL.test(label)) {
      return { error: '--label looks like 2026 or 2026/27.' };
    }
    return {
      command: 'add-stage',
      provider,
      competition,
      name,
      kind,
      order,
      legs,
      label: label === '' ? null : label,
      by,
    };
  }
  if (verb === 'link-stage' || verb === 'release-stage') {
    // T-2008 (D-480): matches put in a stage by hand, named by UUID only
    // (rule 1), as an administrator's decision the feed never overwrites.
    const fixtures = [
      ...new Set(
        text('fixture')
          .split(',')
          .map((id) => id.trim().toLowerCase())
          .filter((id) => id !== ''),
      ),
    ];
    const reason = text('reason');
    if (fixtures.length === 0 || !fixtures.every((id) => UUID.test(id))) {
      return {
        error: '--fixture is the match’s internal id (a UUID), or several joined by commas.',
      };
    }
    if (by === undefined || by.trim() === '') {
      return { error: '--by is required: the administrator who decides is audited.' };
    }
    if (reason === '') {
      return { error: '--reason is required: name the source; it is kept in the audit log.' };
    }
    if (verb === 'release-stage') {
      return { command: verb, fixtures, by: by.trim(), reason };
    }
    const stage = text('stage');
    if (!UUID.test(stage)) {
      return { error: '--stage is the stage’s internal id (a UUID), never its name.' };
    }
    return { command: verb, stage: stage.toLowerCase(), fixtures, by: by.trim(), reason };
  }
  if (verb === 'set-order') {
    const competition = text('competition');
    const order = Number(text('order'));
    if (competition === '') return { error: '--competition is required: the provider’s id.' };
    if (!Number.isInteger(order) || order < 0 || order > 32767) {
      return {
        error: '--order is the competition’s place on the scores page, 1 first; 0 clears it.',
      };
    }
    // T-1391 (D-207): a language's own order, kept under its language subtag.
    const locale = text('locale');
    if (locale !== '' && !/^[a-z]{2,3}$/.test(locale)) {
      return { error: '--locale is a language subtag in lower case: en, fa, ar.' };
    }
    return {
      command: 'set-order',
      provider,
      by,
      competition,
      order: order === 0 ? null : order,
      locale: locale === '' ? null : locale,
    };
  }
  if (verb === 'set-colour') {
    // T-1416 (D-218): an editor's club colour, which the shirts never overwrite.
    const team = text('team');
    const colour = text('colour').toLowerCase();
    const reason = text('reason');
    if (team === '') return { error: '--team is required: the provider’s id.' };
    if (colour !== 'none' && !/^#[0-9a-f]{6}$/.test(colour)) {
      return { error: '--colour is #rrggbb, or none to return the club to its shirts.' };
    }
    if (reason === '') {
      return { error: '--reason is required: it is kept in the audit log.' };
    }
    return {
      command: 'set-colour',
      provider,
      by,
      team,
      colour: colour === 'none' ? null : colour,
      reason,
    };
  }
  if (verb === 'add-venue') {
    // T-1986 (D-472): a ground the feed has not named, added by a person from
    // an official source, audited. Never matched to anything by its name.
    // Tidied as an adopted name is (T-1711), so the comparisons below see
    // one spelling of the spaces.
    const name = tidyName(flags.get('name') ?? '') ?? '';
    const city = tidyName(flags.get('city') ?? '') ?? '';
    const country = text('country').toUpperCase();
    const reason = text('reason');
    if (name === '')
      return { error: '--name is required: the ground as its official source names it.' };
    if (city === '') return { error: '--city is required: the town the ground is in.' };
    if (country !== '' && !/^[A-Z]{3}$/.test(country)) {
      return { error: '--country is the FIFA trigram, three letters: GEO, TUR, ENG.' };
    }
    if (by === undefined || by.trim() === '') {
      return { error: '--by is required: the editor or administrator who adds it is audited.' };
    }
    if (reason === '') {
      return {
        error: '--reason is required: name the official source; it is kept in the audit log.',
      };
    }
    return {
      command: 'add-venue',
      name,
      city,
      country: country === '' ? null : country,
      by: by.trim(),
      reason,
    };
  }
  if (verb === 'set-venue' || verb === 'release-venue') {
    // T-1986 (D-472): one match's ground, named by UUID only (rule 1), as a
    // person's sourced correction the feed never overwrites. A decision
    // somebody owns, so `--by` and `--reason` are required (rule 10).
    const fixture = text('fixture');
    const reason = text('reason');
    if (!UUID.test(fixture)) {
      return { error: '--fixture is the match’s internal id (a UUID), never team names.' };
    }
    if (by === undefined || by.trim() === '') {
      return { error: '--by is required: the editor or administrator who decides is audited.' };
    }
    if (reason === '') {
      return { error: '--reason is required: name the source; it is kept in the audit log.' };
    }
    if (verb === 'release-venue') {
      if (flags.has('venue') || flags.has('neutral') || flags.has('not-neutral')) {
        return { error: '--release-venue takes only --fixture, --by and --reason.' };
      }
      return { command: 'release-venue', fixture: fixture.toLowerCase(), by: by.trim(), reason };
    }
    const venue = text('venue');
    if (!UUID.test(venue)) {
      return { error: '--venue is the ground’s internal id (a UUID) from the catalogue.' };
    }
    const neutral = flags.get('neutral') === true;
    if (neutral === (flags.get('not-neutral') === true)) {
      return {
        error: 'Say whether the ground is neutral: --neutral or --not-neutral, one of the two.',
      };
    }
    return {
      command: 'set-venue',
      fixture: fixture.toLowerCase(),
      venue: venue.toLowerCase(),
      neutral,
      by: by.trim(),
      reason,
    };
  }
  if (verb === 'derive-club-country' || verb === 'undo-club-country') {
    // T-2014 (D-484): audited under the administrator who runs it.
    const reason = text('reason');
    if (by === undefined || by.trim() === '') {
      return { error: '--by is required: each country set is audited under an administrator.' };
    }
    if (reason === '') {
      return { error: '--reason is required: it is kept in the audit log.' };
    }
    if (verb === 'undo-club-country') {
      const run = text('run').toLowerCase();
      if (!UUID.test(run)) {
        return { error: '--run is the run id --derive-club-country printed (a UUID).' };
      }
      return { command: 'undo-club-country', by, reason, run };
    }
    if (provider !== 'api_football') {
      return {
        error:
          '--derive-club-country reads the exception list, which holds api_football team ids ' +
          'only: with another provider the cross-border clubs would not be found. Refused.',
      };
    }
    return {
      command: 'derive-club-country',
      provider,
      by,
      reason,
      file: text('file') === '' ? DEFAULT_COUNTRY_EXCEPTIONS : text('file'),
    };
  }
  if (verb === 'alias-training') {
    return {
      command: 'alias-training',
      by,
      file: text('file') === '' ? DEFAULT_ALIASES : text('file'),
    };
  }
  if (verb === 'adopt-national') {
    const dryRun = flags.get('dry-run') === true;
    const file = text('file');
    if (!dryRun && file === '') {
      return {
        error:
          '--file is required: provider_team_id,country_code lines (--dry-run prints them to fill in).',
      };
    }
    return { command: verb, provider, by, dryRun, file: file === '' ? null : file };
  }
  if (verb === 'ignore' || verb === 'unignore') {
    const type = text('type');
    const file = text('file');
    const international = flags.get('waiting-international') === true;
    const allowCovered = flags.get('allow-covered') === true;
    const dryRun = flags.get('dry-run') === true;
    const reason = text('reason');
    if (!IGNORABLE.includes(type)) {
      return { error: `--type must be one of ${IGNORABLE.join(', ')}.` };
    }
    if (international && verb === 'unignore') {
      return { error: '--waiting-international is for --ignore; --unignore takes --file.' };
    }
    if (international && type !== 'team') {
      return { error: '--waiting-international selects teams: use it with --type team.' };
    }
    if (international === (file !== '')) {
      return {
        error:
          verb === 'ignore'
            ? 'Name the ids: --file <csv, or -> or --waiting-international, one of the two.'
            : '--file is required: the provider ids to put back in the queue.',
      };
    }
    // Setting an id aside hides it from every run report, so it is a decision
    // somebody owns, with a reason (rule 10). A dry run writes nothing.
    if (!dryRun && (by === undefined || by.trim() === '')) {
      return { error: '--by is required: the administrator who decides is audited.' };
    }
    if (!dryRun && reason === '') {
      return { error: '--reason is required: it is kept on each row and in the audit log.' };
    }
    return {
      command: verb,
      provider,
      type,
      file: file === '' ? null : file,
      waitingInternational: international,
      allowCovered,
      dryRun,
      by,
      reason,
    };
  }
  if (verb === 'adopt-teams' || verb === 'adopt-people' || verb === 'adopt-venues') {
    return { command: verb, provider, by, dryRun: flags.get('dry-run') === true };
  }
  if (verb === 'add-country') {
    const code = text('code').toUpperCase();
    const name = text('name');
    const iso2 = text('iso2').toUpperCase();
    // `country_code_format` and `country_iso2_format` say the same in the
    // database; saying it here names the flag instead of the constraint.
    if (!/^[A-Z]{3}$/.test(code)) {
      return { error: '--code is the FIFA trigram, three letters: ENG, ESP, GER.' };
    }
    if (name === '') return { error: '--name is required.' };
    if (iso2 !== '' && !/^[A-Z]{2}$/.test(iso2)) {
      return {
        error: '--iso2 is two letters (ES, DE), or left out where none exists, as for England.',
      };
    }
    return { command: 'add-country', code, name, iso2, by };
  }
  if (verb === 'add-competition') {
    const externalId = text('external-id');
    const name = text('name');
    const kind = text('kind');
    const scope = text('scope');
    if (externalId === '') return { error: '--external-id is required.' };
    if (name === '') return { error: '--name is required.' };
    if (!COMPETITION_KINDS.includes(kind)) {
      return { error: `--kind must be one of ${COMPETITION_KINDS.join(', ')}.` };
    }
    if (!COMPETITION_SCOPES.includes(scope)) {
      return { error: `--scope must be one of ${COMPETITION_SCOPES.join(', ')}.` };
    }
    const country = text('country');
    // `competition_domestic_has_country` says the same thing in the database;
    // saying it here names the flag instead of the constraint.
    if (scope === 'domestic' && country === '') {
      return { error: '--country is required for a domestic competition.' };
    }
    return { command: 'add-competition', provider, externalId, name, kind, scope, country, by };
  }
  if (verb === 'add-season') {
    const competition = text('competition');
    const label = text('label');
    const start = text('start');
    const end = text('end');
    if (competition === '') return { error: '--competition (the provider id) is required.' };
    if (!SEASON_LABEL.test(label)) return { error: '--label looks like 2026 or 2026/27.' };
    if (!ISO_DATE.test(start) || !ISO_DATE.test(end)) {
      return { error: '--start and --end are dates, YYYY-MM-DD.' };
    }
    if (end < start) return { error: '--end is before --start.' };
    return {
      command: 'add-season',
      provider,
      competition,
      label,
      start,
      end,
      current: flags.get('current') === true,
      by,
    };
  }
  const type = text('type');
  const externalId = text('external-id');
  const to = text('to');
  if (type === '') return { error: '--type is required.' };
  if (externalId === '') return { error: '--external-id is required.' };
  if (to === '') return { error: '--to is required: the internal id to map onto.' };
  return { command: 'map', provider, type, externalId, to, by };
}

export function connectionString() {
  const file = process.env.DATABASE_URL_FILE;
  if (file !== undefined && file !== '') return readFileSync(file, 'utf8').trim();
  const url = process.env.DATABASE_URL;
  if (url === undefined || url.trim() === '') {
    throw new Error('DATABASE_URL is not set. Run this through `docker compose run --rm migrate`.');
  }
  return url;
}

/**
 * An audit row when an administrator is named; nothing, and a word, when not.
 * `why` carries the operator's own reason and the previous value, when the
 * write has them.
 */
async function audit(client, by, action, targetType, targetId, next, why = {}) {
  if (by === undefined) return false;
  const { rows } = await client.query(
    'SELECT id FROM user_account WHERE lower(email) = lower($1)',
    [by],
  );
  if (rows[0] === undefined) throw new Error(`No account with the e-mail ${by}.`);
  await client.query(
    `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      rows[0].id,
      action,
      targetType,
      targetId,
      why.reason ?? 'catalogue built from the provider',
      why.previous === undefined ? null : JSON.stringify(why.previous),
      JSON.stringify(next),
    ],
  );
  return true;
}

export function sayIfUnaudited(audited, by) {
  if (by === undefined) {
    console.log('  (no --by, so no audit row: an audit record must name an actor.)');
  } else if (!audited) {
    console.log('  (nothing to audit.)');
  }
}

/**
 * What an empty queue means, which is one of two opposite things.
 *
 * Nothing waiting reads like success: everything the provider mentioned has
 * been placed. On a deployment that has just been migrated it means the
 * reverse -- no competition exists, so the jobs ask for nothing, nothing comes
 * back, and nothing can ever be queued. `grant-role.mjs` says as much about an
 * empty `user_role` rather than printing a blank list; silence is not an
 * answer here either.
 */
export function emptyQueueNote(provider, mapped, withCurrentSeason) {
  if (mapped === 0) {
    return (
      `No competition is mapped to ${provider} here, so the jobs ask for nothing and this ` +
      'queue cannot fill. Create one, then give it the season you want:\n' +
      '  --add-competition --external-id <the provider’s id> --name "<name>" ' +
      '--kind league --scope domestic --country <ISO2>\n' +
      '  --add-season --competition <the same external id> --label 2026/27 ' +
      '--start <YYYY-MM-DD> --end <YYYY-MM-DD> --current'
    );
  }
  if (withCurrentSeason === 0) {
    return (
      `${mapped} competition(s) are mapped to ${provider} and none has a current season, so ` +
      'the jobs still ask for nothing:\n' +
      '  --add-season --competition <external id> --label 2026/27 ' +
      '--start <YYYY-MM-DD> --end <YYYY-MM-DD> --current'
    );
  }
  return (
    `${withCurrentSeason} of ${mapped} competition(s) mapped to ${provider} are in season and ` +
    'being polled, and everything seen so far has been placed.'
  );
}

/** Competitions this provider can be asked about, and how many are in season. */
async function pollableCounts(client, provider) {
  const { rows } = await client.query(
    `SELECT count(*)::int AS mapped,
            count(*) FILTER (
              WHERE EXISTS (SELECT 1 FROM season s
                             WHERE s.competition_id = c.id AND s.is_current)
            )::int AS in_season
       FROM provider_mapping pm
       JOIN competition c ON c.id = pm.internal_id
      WHERE pm.provider = $1 AND pm.entity_type = 'competition'`,
    [provider],
  );
  return { mapped: rows[0].mapped, inSeason: rows[0].in_season };
}

async function list(client, options) {
  const { rows } = await client.query(
    `SELECT entity_type, external_id, payload->>'name' AS name, seen_count, status
       FROM unresolved_entity
      WHERE provider = $1 AND status = 'pending' AND ($2::text IS NULL OR entity_type = $2)
      ORDER BY entity_type, seen_count DESC, external_id
      LIMIT $3`,
    [options.provider, options.type ?? null, options.limit],
  );
  if (rows.length === 0) {
    console.log('Nothing is waiting to be placed.');
    const counts = await pollableCounts(client, options.provider);
    console.log(`\n${emptyQueueNote(options.provider, counts.mapped, counts.inSeason)}`);
    return 0;
  }
  console.log(`${rows.length} waiting (provider ${options.provider}):`);
  for (const row of rows) {
    console.log(
      `  ${row.entity_type.padEnd(11)} ${String(row.external_id).padStart(7)}  ` +
        `${(row.name ?? '(no name)').padEnd(28)} seen ${row.seen_count}`,
    );
  }
  console.log(
    '\nAdopt them with --adopt-teams, --adopt-people and --adopt-venues, ' +
      'or place one by hand with --map.',
  );
  return 0;
}

/**
 * Whether a queued team is a club or a national team (T-1332, D-179), from the
 * scope of the competition it was seen in (`payload.seenIn`, written by the
 * ingestion since T-1332): a competition of scope `international` is played
 * by national teams, every other by clubs. The provider's team ref does not
 * say, and the name is never a key (rule 1). A row queued before T-1332
 * carries no competition and stays a club, as every adoption was until then.
 */
export function adoptedTeamKind(seenScope) {
  return seenScope === 'international' ? 'national' : 'club';
}

/**
 * A name as an adopted row stores it (T-1711): surrounding whitespace dropped
 * and inner runs collapsed to one space, the way the ingestion adapters tidy
 * it (`entityName` in packages/ingestion). `null` for a blank or missing one.
 */
export function tidyName(value) {
  if (typeof value !== 'string') return null;
  const name = value.replace(/\s+/g, ' ').trim();
  return name === '' ? null : name;
}

/**
 * What each adoption creates from a queued id: the one row, holding only what
 * the queue knows. A club gets its name and the kind every covered competition
 * has (a national team is `--adopt-national`'s, since it needs a country); a person the name the provider printed (often "J. Bellingham" -- it is
 * what we have, and a provider that serves full names can fill it in later); a
 * venue its name and, when the provider gave one, its city.
 */
export const ADOPTIONS = {
  team: {
    plural: 'team(s)',
    action: 'catalog.team_added',
    insert: `INSERT INTO team (name, kind, gender, age_group, is_active)
             VALUES ($1, 'club', 'men', 'senior', true) RETURNING id`,
    values: (row) => [row.name],
  },
  person: {
    plural: 'person(s)',
    action: 'catalog.person_added',
    insert: 'INSERT INTO person (full_name) VALUES ($1) RETURNING id',
    values: (row) => [row.name],
  },
  venue: {
    plural: 'venue(s)',
    action: 'catalog.venue_added',
    insert: 'INSERT INTO venue (name, city) VALUES ($1, $2) RETURNING id',
    values: (row) => [row.name, row.city],
  },
};

/**
 * Turns every queued id of one kind into a new row and its mapping. Never a
 * match by name (rule 1): an id the provider means as someone we already hold
 * is placed by hand with `--map`, and the queue records which was which.
 */
/**
 * The queued ids of one kind that are waiting for a row: pending, named, and
 * mapped to nothing. `seen_scope` is the scope of the competition a team was
 * last seen in, or null.
 */
async function waiting(client, provider, entityType) {
  const { rows } = await client.query(
    `SELECT u.id, u.external_id, u.payload->>'name' AS name, u.payload->>'city' AS city,
            c.scope AS seen_scope, u.last_seen_at
       FROM unresolved_entity u
       LEFT JOIN competition c ON c.id::text = u.payload->>'seenIn'
      WHERE u.provider = $1 AND u.status = 'pending' AND u.entity_type = $2
        AND u.payload->>'name' IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM provider_mapping m
           WHERE m.provider = u.provider
             AND m.entity_type = $2
             AND m.external_id = u.external_id)
      ORDER BY u.external_id`,
    [provider, entityType],
  );
  // A queued name is tidied before it becomes a row (T-1711): a payload
  // queued before the adapters tidied names may still carry the provider's
  // padding (" Johnstone Burgh"). One left blank by tidying is not named.
  return rows
    .map((row) => ({ ...row, name: tidyName(row.name) }))
    .filter((row) => row.name !== null);
}

/**
 * When D-230's coach id space reached this database (T-2020, D-487): the run
 * of migration `1765882000000_coaches`, or null where it has not run.
 */
async function coachSplitAt(client) {
  const { rows } = await client.query(
    `SELECT run_on FROM schema_migration WHERE name = '1765882000000_coaches'`,
  );
  return rows[0]?.run_on ?? null;
}

/**
 * The api_football person rows that may name a coach under a player's number
 * (T-2020, D-487, aud-2026-12-04-01): before D-230 a line-up's coach block was
 * queued under his bare number, the key a player of that number has, so a
 * bare-number row last written before the split may carry a coach's name.
 * Adopting it named 268 players after coaches ("Chris Wilder" for Leonardo
 * Balerdi). A row seen since is the adapter's player block (the queue's
 * payload is rewritten on every sighting) and is adopted as before. Pure.
 */
export function heldAsCoachNamed(rows, provider, splitAt) {
  if (provider !== 'api_football') return [];
  return rows.filter(
    (row) =>
      !String(row.external_id).startsWith('coach:') &&
      (splitAt === null || new Date(row.last_seen_at) < new Date(splitAt)),
  );
}

async function adopt(client, options, entityType) {
  const kind = ADOPTIONS[entityType];
  let queued = await waiting(client, options.provider, entityType);
  let coachNamed = 0;
  if (entityType === 'person') {
    const held = heldAsCoachNamed(queued, options.provider, await coachSplitAt(client));
    coachNamed = held.length;
    if (held.length > 0) {
      const ids = new Set(held.map((row) => row.id));
      queued = queued.filter((row) => !ids.has(row.id));
      console.log(
        `${held.length} person(s) queued under a bare number before coaches had their own ids ` +
          '(D-230) are held back: the name may be a coach’s (T-2020). Each is adopted once the ' +
          'feed names it again as a player, or placed by hand with --map:',
      );
      for (const row of held) console.log(`  ${String(row.external_id).padStart(7)}  ${row.name}`);
    }
  }
  // National teams wait for --adopt-national: a national team needs its
  // country, which the queue does not know (`team_national_has_country`).
  let rows =
    entityType === 'team'
      ? queued.filter((row) => adoptedTeamKind(row.seen_scope) === 'club')
      : queued;
  // A ground added by hand (T-1986, D-472) has no provider id, so the feed's
  // id for it arrives here as a stranger: adopting it would make the same
  // ground twice. One whose name and city are those of a ground with no
  // provider id is held back, with the --map line for a person to judge.
  let heldBack = 0;
  if (entityType === 'venue') {
    const adoptable = [];
    for (const row of rows) {
      const grounds = await groundsNamed(client, row.name, tidyName(row.city), true);
      if (grounds.length === 0) {
        adoptable.push(row);
      } else {
        heldBack += 1;
        console.log(heldBackNote(options.provider, row, grounds));
      }
    }
    rows = adoptable;
  }
  const national = queued.length - rows.length;
  if (national > 0) {
    console.log(
      `${national} national team(s) seen in international competitions are left for ` +
        '--adopt-national, which needs each one’s country (--adopt-national --dry-run lists them).',
    );
  }
  if (rows.length === 0) {
    console.log(
      heldBack > 0 || coachNamed > 0
        ? `No other ${entityType} is waiting to be adopted.`
        : `No ${entityType} is waiting to be adopted.`,
    );
    return 0;
  }
  if (options.dryRun) {
    console.log(`${rows.length} ${kind.plural} would be created, one row each:`);
    for (const row of rows) console.log(`  ${String(row.external_id).padStart(7)}  ${row.name}`);
    console.log('\nRun again without --dry-run to write them.');
    return 0;
  }

  let audited = false;
  for (const row of rows) {
    await client.query('BEGIN');
    try {
      const created = await client.query(kind.insert, kind.values(row));
      const id = created.rows[0].id;
      await client.query(
        `INSERT INTO provider_mapping (provider, entity_type, external_id, internal_id)
         VALUES ($1, $2, $3, $4)`,
        [options.provider, entityType, row.external_id, id],
      );
      await client.query(
        `UPDATE unresolved_entity
            SET status = 'resolved', resolved_internal_id = $2, resolved_by = $3,
                resolved_at = now(), resolution_note = 'adopted into the catalogue'
          WHERE id = $1`,
        [row.id, id, options.by ?? 'catalog.mjs'],
      );
      audited =
        (await audit(client, options.by, kind.action, entityType, id, {
          name: row.name,
          provider: options.provider,
          external_id: row.external_id,
        })) || audited;
      await client.query('COMMIT');
      // A club or a ground is worth a line each; a season's squads are not.
      if (entityType !== 'person') {
        console.log(`  + ${row.name} (${options.provider} ${row.external_id}) -> ${id}`);
      }
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  }
  console.log(`${rows.length} ${kind.plural} adopted.`);
  sayIfUnaudited(audited, options.by);
  if (entityType !== 'team') await askAgainForDetail(client, options.provider);
  return 0;
}

/**
 * `provider_team_id,country_code[,name]`, one national team a line; a line
 * starting with `#` is a comment. The name is there for the reader of the
 * file and is never read (rule 1): the team is named from the queue, as every
 * adoption is.
 */
export function parseNationalTeams(text) {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '' && !line.startsWith('#'));
  const header = lines.shift();
  if (header === undefined || !/^provider_team_id,country_code(,name)?$/.test(header.trim())) {
    return { error: 'the header must be provider_team_id,country_code,name' };
  }
  const rows = [];
  const seen = new Set();
  for (const [index, line] of lines.entries()) {
    const [teamId = '', code = ''] = line.split(',').map((cell) => cell.trim());
    if (!/^\d+$/.test(teamId)) {
      return { error: `row ${index + 1}: "${teamId}" is not the provider’s team id` };
    }
    if (!/^[A-Za-z]{3}$/.test(code)) {
      return { error: `row ${index + 1}: the country is a FIFA trigram (IRN, JPN, FRA)` };
    }
    if (seen.has(teamId)) return { error: `row ${index + 1}: team ${teamId} is listed twice` };
    seen.add(teamId);
    rows.push({ teamId, country: code.toUpperCase() });
  }
  return { rows };
}

/**
 * National teams out of the queue (T-1332, D-179). Only an id the ingestion
 * queued from an international competition's fixtures or table is taken; its
 * country is the operator's to state, by FIFA trigram, since nothing the
 * provider sends with a team says it and a name is never matched to a
 * country. A country that already has a senior men's national team is
 * refused: the provider then means a team we hold, and `--map` says so.
 */
async function adoptNational(client, options) {
  const queued = (await waiting(client, options.provider, 'team')).filter(
    (row) => adoptedTeamKind(row.seen_scope) === 'national',
  );
  if (options.dryRun) {
    if (queued.length === 0) {
      console.log('No national team is waiting to be adopted.');
      return 0;
    }
    console.log('# Fill in each country (FIFA trigram), then run --adopt-national --file <this>.');
    console.log('provider_team_id,country_code,name');
    for (const row of queued) console.log(`${row.external_id},,${row.name.replace(/,/g, ' ')}`);
    return 0;
  }

  const source = readFileSync(options.file === '-' ? 0 : options.file, 'utf8');
  const parsed = parseNationalTeams(source);
  if (parsed.error !== undefined) {
    console.error(`${options.file}: ${parsed.error}`);
    return 2;
  }
  const byId = new Map(queued.map((row) => [String(row.external_id), row]));
  const refused = [];
  let adopted = 0;
  let audited = false;
  for (const line of parsed.rows) {
    const row = byId.get(line.teamId);
    if (row === undefined) {
      refused.push(`${line.teamId}: not a national team waiting in the queue`);
      continue;
    }
    const country = await client.query('SELECT id FROM country WHERE upper(code) = $1', [
      line.country,
    ]);
    if (country.rows[0] === undefined) {
      refused.push(`${line.teamId} (${row.name}): no country with the code ${line.country}`);
      continue;
    }
    const countryId = country.rows[0].id;
    const held = await client.query(
      `SELECT id FROM team
        WHERE kind = 'national' AND country_id = $1 AND gender = 'men' AND age_group = 'senior'`,
      [countryId],
    );
    if (held.rows[0] !== undefined) {
      refused.push(
        `${line.teamId} (${row.name}): ${line.country} already has a national team, ` +
          `${held.rows[0].id}; place it with --map if the provider means that one`,
      );
      continue;
    }
    await client.query('BEGIN');
    try {
      const created = await client.query(
        `INSERT INTO team (name, kind, gender, age_group, country_id, is_active)
         VALUES ($1, 'national', 'men', 'senior', $2, true) RETURNING id`,
        [row.name, countryId],
      );
      const id = created.rows[0].id;
      await client.query(
        `INSERT INTO provider_mapping (provider, entity_type, external_id, internal_id)
         VALUES ($1, 'team', $2, $3)`,
        [options.provider, row.external_id, id],
      );
      await client.query(
        `UPDATE unresolved_entity
            SET status = 'resolved', resolved_internal_id = $2, resolved_by = $3,
                resolved_at = now(),
                resolution_note = 'adopted into the catalogue as a national team'
          WHERE id = $1`,
        [row.id, id, options.by ?? 'catalog.mjs'],
      );
      audited =
        (await audit(client, options.by, 'catalog.team_added', 'team', id, {
          name: row.name,
          kind: 'national',
          country: line.country,
          provider: options.provider,
          external_id: row.external_id,
        })) || audited;
      await client.query('COMMIT');
      adopted += 1;
      console.log(
        `  + ${row.name} [${line.country}] (${options.provider} ${row.external_id}) -> ${id}`,
      );
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  }
  console.log(`${adopted} national team(s) adopted.`);
  for (const reason of refused) console.log(`  not adopted: ${reason}`);
  const left = queued.length - adopted;
  if (left > 0) console.log(`${left} national team(s) still waiting.`);
  sayIfUnaudited(audited, options.by);
  return refused.length > 0 ? 1 : 0;
}

/**
 * The matches whose detail was fetched while these ids had nowhere to go: their
 * line-ups, scorers and grounds were left out rather than written as blanks
 * (T-026), so the post-match job is told to ask again (T-102). It takes them a
 * batch at a time, newest first, within its own budget.
 */
async function askAgainForDetail(client, provider) {
  const { rowCount } = await client.query('DELETE FROM fixture_detail_fetch WHERE provider = $1', [
    provider,
  ]);
  if (rowCount > 0) {
    console.log(
      `${rowCount} finished match(es) will be asked for their detail again, so what these ` +
        'rows appear in is written.',
    );
  }
}

/**
 * A country, by its FIFA trigram. The catalogue never infers one -- a team
 * adopted from the queue arrives without a country -- but a domestic
 * competition cannot exist without one (`competition_domestic_has_country`),
 * and a deployment that has just been migrated holds none. The operator names
 * it here, from the standard, and that is recorded like every other write.
 */
async function addCountry(client, options) {
  const existing = await client.query('SELECT id FROM country WHERE code = $1', [options.code]);
  if (existing.rows[0] !== undefined) {
    console.log(`${options.code} already exists as ${existing.rows[0].id}. Nothing written.`);
    return 0;
  }
  await client.query('BEGIN');
  try {
    const created = await client.query(
      'INSERT INTO country (code, iso2, name) VALUES ($1, $2, $3) RETURNING id',
      [options.code, options.iso2 === '' ? null : options.iso2, options.name],
    );
    const id = created.rows[0].id;
    const audited = await audit(client, options.by, 'catalog.country_added', 'country', id, {
      code: options.code,
      iso2: options.iso2 === '' ? null : options.iso2,
      name: options.name,
    });
    await client.query('COMMIT');
    console.log(`${options.name} (${options.code}) -> ${id}.`);
    sayIfUnaudited(audited, options.by);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
  return 0;
}

async function addCompetition(client, options) {
  const existing = await client.query(
    `SELECT internal_id FROM provider_mapping
      WHERE provider = $1 AND entity_type = 'competition' AND external_id = $2`,
    [options.provider, options.externalId],
  );
  if (existing.rows[0] !== undefined) {
    console.log(`Already mapped to ${existing.rows[0].internal_id}. Nothing written.`);
    return 0;
  }
  let countryId = null;
  if (options.country !== '') {
    const country = await client.query(
      'SELECT id FROM country WHERE upper(code) = upper($1) OR upper(iso2) = upper($1)',
      [options.country],
    );
    if (country.rows[0] === undefined) {
      // Every FIFA member association arrives with the migrations (D-078), so
      // this is a code mistyped, or a country outside FIFA's list.
      console.error(
        `No country with the code ${options.country}. Add it first:
` + '  --add-country --code <FIFA trigram> --name "<name>" [--iso2 <XX>]',
      );
      return 1;
    }
    countryId = country.rows[0].id;
  }

  await client.query('BEGIN');
  try {
    const created = await client.query(
      `INSERT INTO competition (name, kind, scope, gender, age_group, country_id, is_active)
       VALUES ($1, $2, $3, 'men', 'senior', $4, true) RETURNING id`,
      [options.name, options.kind, options.scope, countryId],
    );
    const id = created.rows[0].id;
    await client.query(
      `INSERT INTO provider_mapping (provider, entity_type, external_id, internal_id)
       VALUES ($1, 'competition', $2, $3)`,
      [options.provider, options.externalId, id],
    );
    const audited = await audit(
      client,
      options.by,
      'catalog.competition_added',
      'competition',
      id,
      {
        name: options.name,
        provider: options.provider,
        external_id: options.externalId,
      },
    );
    await client.query('COMMIT');
    console.log(`${options.name} -> ${id}, mapped to ${options.provider} ${options.externalId}.`);
    sayIfUnaudited(audited, options.by);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
  return 0;
}

async function addSeason(client, options) {
  const mapped = await client.query(
    `SELECT internal_id FROM provider_mapping
      WHERE provider = $1 AND entity_type = 'competition' AND external_id = $2`,
    [options.provider, options.competition],
  );
  if (mapped.rows[0] === undefined) {
    console.error(`No competition mapped to ${options.provider} ${options.competition}.`);
    console.error('Add it first with --add-competition.');
    return 1;
  }
  const competitionId = mapped.rows[0].internal_id;

  await client.query('BEGIN');
  try {
    // One current season per competition, or `pickSeason` has two answers.
    if (options.current) {
      await client.query(
        'UPDATE season SET is_current = false WHERE competition_id = $1 AND is_current',
        [competitionId],
      );
    }
    const created = await client.query(
      `INSERT INTO season (competition_id, label, start_date, end_date, is_current)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (competition_id, label) DO UPDATE
         SET is_current = EXCLUDED.is_current, start_date = EXCLUDED.start_date,
             end_date = EXCLUDED.end_date
       RETURNING id, (xmax = 0) AS inserted`,
      [competitionId, options.label, options.start, options.end, options.current],
    );
    const { id, inserted } = created.rows[0];
    const audited = await audit(client, options.by, 'catalog.season_added', 'season', id, {
      label: options.label,
      is_current: options.current,
    });
    await client.query('COMMIT');
    console.log(
      `${options.label} ${inserted ? 'created' : 'updated'} -> ${id}` +
        `${options.current ? ' (now the current season)' : ''}.`,
    );
    sayIfUnaudited(audited, options.by);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
  return 0;
}

/**
 * A stage of a season, and the matches already held that belong to it.
 *
 * The jobs never create a stage: they look one up by the name the adapter
 * gives it and leave a match stage-less when none exists. That is harmless
 * for a domestic league, whose table falls back to the competition's kind,
 * and it empties the table of a competition that is not a league, such as
 * the Champions League's league stage (found on the server, 2026-09-26).
 * The name is the provider's round without its matchday ("League Stage" for
 * "League Stage - 1"), the rule every adapter applies; the order and the legs
 * are the operator's to say, since a round's name does not say either.
 */
async function addStage(client, options) {
  const { rows: seasons } = await client.query(
    `SELECT s.id, s.label
       FROM provider_mapping pm
       JOIN season s ON s.competition_id = pm.internal_id
      WHERE pm.provider = $1 AND pm.entity_type = 'competition' AND pm.external_id = $2
        AND ($3::text IS NULL AND s.is_current OR s.label = $3)`,
    [options.provider, options.competition, options.label],
  );
  if (seasons[0] === undefined) {
    console.error(
      `No ${options.label ?? 'current'} season for ${options.provider} competition ${options.competition}.`,
    );
    return 1;
  }
  const season = seasons[0];

  await client.query('BEGIN');
  try {
    const existing = await client.query('SELECT id FROM stage WHERE season_id = $1 AND name = $2', [
      season.id,
      options.name,
    ]);
    const stage =
      existing.rows[0] === undefined
        ? await client.query(
            `INSERT INTO stage (season_id, name, kind, sort_order, legs)
             VALUES ($1, $2, $3, $4, $5) RETURNING id`,
            [season.id, options.name, options.kind, options.order, options.legs],
          )
        : await client.query(
            `UPDATE stage SET kind = $2, sort_order = $3, legs = $4 WHERE id = $1 RETURNING id`,
            [existing.rows[0].id, options.kind, options.order, options.legs],
          );
    const stageId = stage.rows[0].id;
    const attached = await client.query(
      `UPDATE fixture SET stage_id = $1
        WHERE season_id = $2
          AND (round = $3 OR round LIKE $4 ESCAPE '\\')
          AND stage_id IS DISTINCT FROM $1
          -- A stage an administrator linked by hand is theirs (T-2008, D-480).
          AND stage_source = 'provider'`,
      [stageId, season.id, options.name, `${options.name.replace(/[\\%_]/g, '\\$&')} - %`],
    );
    const audited = await audit(client, options.by, 'catalog.stage_added', 'stage', stageId, {
      season: season.label,
      name: options.name,
      kind: options.kind,
      sort_order: options.order,
      legs: options.legs,
    });
    await client.query('COMMIT');
    console.log(
      `${season.label} ${options.name} (${options.kind}) ` +
        `${existing.rows[0] === undefined ? 'created' : 'updated'} -> ${stageId}; ` +
        `${attached.rowCount} match(es) attached.`,
    );
    sayIfUnaudited(audited, options.by);
  } catch (error) {
    await client.query('ROLLBACK');
    if (error?.constraint === 'stage_sort_order_unique') {
      console.error(`${season.label} already has a stage at --order ${options.order}.`);
      return 1;
    }
    throw error;
  }
  return 0;
}

/** An active account holding `admin`, as `--link-stage` and `--release-stage` need. */
async function stageAdmin(client, by) {
  const { rows } = await client.query(
    `SELECT a.id
       FROM user_account a
      WHERE lower(a.email) = lower($1) AND a.status = 'active'
        AND EXISTS (SELECT 1 FROM user_role r WHERE r.user_id = a.id AND r.role = 'admin')`,
    [by],
  );
  return rows[0]?.id ?? null;
}

/** The matches' stages as the audit rows hold them, the rows locked for the change. */
async function stagesOf(client, fixtures) {
  const { rows } = await client.query(
    `SELECT f.id, f.season_id, f.round, f.stage_id, st.name AS stage_name, f.stage_source
       FROM fixture f
       LEFT JOIN stage st ON st.id = f.stage_id
      WHERE f.id = ANY($1::uuid[])
      ORDER BY f.kickoff_at, f.id
        FOR UPDATE OF f`,
    [fixtures],
  );
  return rows;
}

const stageRecord = (row) => ({
  stage_id: row.stage_id,
  stage_name: row.stage_name,
  stage_source: row.stage_source,
  round: row.round,
});
const sayStage = (row) => `${row.stage_name ?? 'no stage'} (${row.stage_source}'s)`;

/** The refusal for a list of matches with one not held, or null. */
function notHeld(fixtures, rows) {
  const held = new Set(rows.map((row) => row.id));
  const missing = fixtures.filter((id) => !held.has(id));
  return missing.length === 0
    ? null
    : `No match ${missing.join(', ')} is held. Nothing was written.`;
}

/**
 * Matches put in a stage by hand (T-2008, D-480): for a round the provider
 * names so that no stage's name reaches it (Argentina's "Semi-finals" beside
 * the stage "Clausura - Semi-finals"), which `--add-stage` and the
 * ingestion's round rule cannot attach. `stage_id` and `stage_source =
 * 'editor'`, which `IngestStore.saveFixture` and `--add-stage` never
 * overwrite, with one `audit_log` row `fixture.stage` per match holding the
 * stage before and after (rule 10), all in one transaction. All or nothing:
 * a match not held, or in another season than the stage, refuses the lot.
 */
async function linkStage(client, options) {
  await client.query('BEGIN');
  try {
    const actor = await stageAdmin(client, options.by);
    if (actor === null) {
      await client.query('ROLLBACK');
      console.error(
        `${options.by} is not an active administrator, so the link is refused ` +
          '(it is recorded under the person who decides it). Nothing was written.',
      );
      return 1;
    }
    const { rows: stages } = await client.query(
      `SELECT st.id, st.name, st.season_id, s.label, c.name AS competition
         FROM stage st
         JOIN season s ON s.id = st.season_id
         JOIN competition c ON c.id = s.competition_id
        WHERE st.id = $1`,
      [options.stage],
    );
    const stage = stages[0];
    if (stage === undefined) {
      await client.query('ROLLBACK');
      console.error(
        `No stage ${options.stage} is held; a stage is added with --add-stage. Nothing was written.`,
      );
      return 1;
    }
    const rows = await stagesOf(client, options.fixtures);
    const missing = notHeld(options.fixtures, rows);
    if (missing !== null) {
      await client.query('ROLLBACK');
      console.error(missing);
      return 1;
    }
    const elsewhere = rows.filter((row) => row.season_id !== stage.season_id);
    if (elsewhere.length > 0) {
      await client.query('ROLLBACK');
      console.error(
        `${elsewhere.map((row) => row.id).join(', ')}: not in ${stage.competition} ` +
          `${stage.label}, the season of stage "${stage.name}". Nothing was written.`,
      );
      return 1;
    }
    let linked = 0;
    for (const row of rows) {
      if (row.stage_id === stage.id && row.stage_source === 'editor') {
        console.log(`${row.id}: already linked to ${stage.name} by hand; nothing to do.`);
        continue;
      }
      const before = stageRecord(row);
      const after = {
        stage_id: stage.id,
        stage_name: stage.name,
        stage_source: 'editor',
        round: row.round,
      };
      await client.query(
        `UPDATE fixture SET stage_id = $2, stage_source = 'editor' WHERE id = $1`,
        [row.id, stage.id],
      );
      await client.query(
        `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
         VALUES ($1, 'fixture.stage', 'fixture', $2, $3, $4, $5)`,
        [actor, row.id, options.reason, JSON.stringify(before), JSON.stringify(after)],
      );
      linked += 1;
      console.log(
        `${row.id} (round "${row.round ?? ''}"): ${sayStage(before)} -> ${sayStage(after)}.`,
      );
    }
    await client.query('COMMIT');
    console.log(
      `${linked} match(es) linked to ${stage.competition} ${stage.label} "${stage.name}".` +
        (linked > 0 ? ' The feed no longer moves their stage; --release-stage hands it back.' : ''),
    );
    return 0;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

/**
 * The stage a poll derives from a match's stored round (T-2010): the
 * season's stage named as the round or as its first words ("League A" owns
 * "League A" and "League A - 3"), the longest such name first, or `null`.
 * That is `IngestStore.stageId`'s round rule, and for API-Football and
 * Highlightly, whose stage name is the round's first words, their name rule
 * reaches the same stage. football-data.org names its stages apart from the
 * round ("REGULAR_SEASON" beside "Matchday 3") and the name is not stored,
 * so for a match it maps the stage cannot be derived here: `undefined`, and
 * the next poll derives it.
 *
 * The query below has twins in IngestStore.stageId
 * (apps/api/src/modules/ingestion/internal/ingest-store.ts) and in R9 of
 * .claude/skills/data-audit/invariants.sql; packages/db/src/round-stage-twins.spec.ts
 * pins all three to one text and one set of cases.
 */
async function roundStageOf(client, row) {
  const named = await client.query(
    `SELECT 1 FROM provider_mapping
      WHERE entity_type = 'fixture' AND internal_id = $1 AND provider = 'football_data_org'
      LIMIT 1`,
    [row.id],
  );
  if (named.rowCount > 0) return undefined;
  if (row.round === null || row.round === '') return null;
  // round-stage-rule (twins: IngestStore.stageId, invariants.sql R9).
  const { rows } = await client.query(
    `SELECT id, name FROM stage
      WHERE season_id = $1 AND ($2 = name OR left($2, length(name) + 3) = name || ' - ')
      ORDER BY length(name) DESC
      LIMIT 1`,
    [row.season_id, row.round],
  );
  return rows[0] ?? null;
}

/**
 * Hands matches' stages back to the feed (T-2008, D-480; T-2010):
 * `stage_source = 'provider'` and the stage the provider's round now
 * reaches (`roundStageOf`, none when no stage's name reaches it), written at
 * once rather than left to a poll that never comes for a past season, and
 * audited like the link with the stage before and after.
 */
async function releaseStage(client, options) {
  await client.query('BEGIN');
  try {
    const actor = await stageAdmin(client, options.by);
    if (actor === null) {
      await client.query('ROLLBACK');
      console.error(
        `${options.by} is not an active administrator, so the release is refused ` +
          '(it is recorded under the person who decides it). Nothing was written.',
      );
      return 1;
    }
    const rows = await stagesOf(client, options.fixtures);
    const missing = notHeld(options.fixtures, rows);
    if (missing !== null) {
      await client.query('ROLLBACK');
      console.error(missing);
      return 1;
    }
    let released = 0;
    for (const row of rows) {
      if (row.stage_source !== 'editor') {
        console.log(`${row.id}: the stage is already the feed's; nothing to release.`);
        continue;
      }
      const before = stageRecord(row);
      const derived = await roundStageOf(client, row);
      // A football-data.org match keeps its stage until the next poll names it.
      const after =
        derived === undefined
          ? { ...before, stage_source: 'provider' }
          : {
              stage_id: derived?.id ?? null,
              stage_name: derived?.name ?? null,
              stage_source: 'provider',
              round: row.round,
            };
      await client.query(
        `UPDATE fixture SET stage_id = $2, stage_source = 'provider' WHERE id = $1`,
        [row.id, after.stage_id],
      );
      await client.query(
        `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
         VALUES ($1, 'fixture.stage', 'fixture', $2, $3, $4, $5)`,
        [actor, row.id, options.reason, JSON.stringify(before), JSON.stringify(after)],
      );
      released += 1;
      console.log(
        `${row.id}: ${sayStage(before)} -> ${sayStage(after)}` +
          (derived === undefined
            ? ' (a football-data.org match: its stage name is not stored, so the next poll derives it).'
            : '.'),
      );
    }
    await client.query('COMMIT');
    console.log(
      `${released} match(es) released, each to the stage the provider’s round reaches ` +
        '(none when no stage’s name reaches it); the feed moves it from now on.',
    );
    return 0;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

/**
 * Places one external id on an entity that already exists: the mapping row,
 * the queued sighting closed with who placed it, and the audit row when `--by`
 * names an administrator. The caller holds the transaction. This is the one
 * write path for a mapping placed by a person -- `--map` here, and the
 * confirmed pairs of `highlightly-pairs.mjs --apply` (T-1370) -- so both leave
 * the same rows behind. Returns whether an audit row was written.
 */
export async function placeMapping(client, mapping) {
  await client.query(
    `INSERT INTO provider_mapping (provider, entity_type, external_id, internal_id)
     VALUES ($1, $2, $3, $4)`,
    [mapping.provider, mapping.type, mapping.externalId, mapping.to],
  );
  await client.query(
    `UPDATE unresolved_entity
        SET status = 'resolved', resolved_internal_id = $4, resolved_by = $5,
            resolved_at = now(), resolution_note = $6
      WHERE provider = $1 AND entity_type = $2 AND external_id = $3 AND status = 'pending'`,
    [
      mapping.provider,
      mapping.type,
      mapping.externalId,
      mapping.to,
      mapping.by ?? 'catalog.mjs',
      mapping.note ?? 'placed by hand',
    ],
  );
  return audit(
    client,
    mapping.by,
    'catalog.mapped',
    mapping.type,
    mapping.to,
    { provider: mapping.provider, external_id: mapping.externalId, ...mapping.evidence },
    mapping.reason === undefined ? {} : { reason: mapping.reason },
  );
}

async function map(client, options) {
  const existing = await client.query(
    `SELECT internal_id FROM provider_mapping
      WHERE provider = $1 AND entity_type = $2 AND external_id = $3`,
    [options.provider, options.type, options.externalId],
  );
  if (existing.rows[0] !== undefined) {
    console.log(`Already mapped to ${existing.rows[0].internal_id}. Nothing written.`);
    return 0;
  }
  await client.query('BEGIN');
  try {
    const audited = await placeMapping(client, options);
    await client.query('COMMIT');
    console.log(`${options.provider} ${options.type} ${options.externalId} -> ${options.to}.`);
    sayIfUnaudited(audited, options.by);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
  return 0;
}

/**
 * Which football-data.co.uk division a competition's results are in, so the
 * model and the Power Index know where its history is (T-063, D-080).
 */
async function setDivision(client, options) {
  const { rows } = await client.query(
    `UPDATE competition c SET football_data_division = $3
       FROM provider_mapping pm
      WHERE pm.internal_id = c.id AND pm.entity_type = 'competition'
        AND pm.provider = $1 AND pm.external_id = $2
      RETURNING c.id, c.name`,
    [options.provider, options.competition, options.division],
  );
  if (rows[0] === undefined) {
    console.error(`No competition is mapped to ${options.provider} ${options.competition}.`);
    return 1;
  }
  const audited = await audit(
    client,
    options.by,
    'catalog.competition_division_set',
    'competition',
    rows[0].id,
    { football_data_division: options.division },
  );
  console.log(`${rows[0].name} -> football-data.co.uk ${options.division}.`);
  sayIfUnaudited(audited, options.by);
  return 0;
}

/**
 * Whether a competition's finished matches feed the model's training store
 * (T-1649, D-304): the records loader copies only the competitions set on, so
 * a competition added for the site and the lab can stay out of the published
 * version's history until a candidate that reads it is approved.
 */
async function setTraining(client, options) {
  const { rows: found } = await client.query(
    `SELECT c.id, c.name, c.model_training
       FROM competition c
       JOIN provider_mapping pm ON pm.internal_id = c.id AND pm.entity_type = 'competition'
      WHERE pm.provider = $1 AND pm.external_id = $2`,
    [options.provider, options.competition],
  );
  const competition = found[0];
  if (competition === undefined) {
    console.error(`No competition is mapped to ${options.provider} ${options.competition}.`);
    return 1;
  }
  await client.query('UPDATE competition SET model_training = $2 WHERE id = $1', [
    competition.id,
    options.training,
  ]);
  const audited = await audit(
    client,
    options.by,
    'catalog.competition_training_set',
    'competition',
    competition.id,
    { model_training: options.training },
    { reason: options.reason, previous: { model_training: competition.model_training } },
  );
  console.log(
    `${competition.name} -> ${options.training ? 'feeds' : 'kept out of'} the model's training store.`,
  );
  sayIfUnaudited(audited, options.by);
  return 0;
}

/**
 * Where a competition sits on the scores page after a member's favourites
 * (T-504). The operator's to state: nothing in the data says which league a
 * reader looks for first. Two competitions may share a place; the country and
 * the name then decide, as they do for every competition with none.
 */
async function setOrder(client, options) {
  if (options.locale !== null && options.locale !== undefined) {
    return setLocaleOrder(client, options);
  }
  const { rows } = await client.query(
    `UPDATE competition c SET display_order = $3
       FROM provider_mapping pm
      WHERE pm.internal_id = c.id AND pm.entity_type = 'competition'
        AND pm.provider = $1 AND pm.external_id = $2
      RETURNING c.id, c.name`,
    [options.provider, options.competition, options.order],
  );
  if (rows[0] === undefined) {
    console.error(`No competition is mapped to ${options.provider} ${options.competition}.`);
    return 1;
  }
  const audited = await audit(
    client,
    options.by,
    'catalog.competition_order_set',
    'competition',
    rows[0].id,
    { display_order: options.order },
  );
  console.log(
    `${rows[0].name} -> ${options.order === null ? 'no stated place' : `place ${options.order}`} on the scores page.`,
  );
  sayIfUnaudited(audited, options.by);
  return 0;
}

/**
 * A club's colour set by hand (T-1416, D-218): `colour_source = 'editor'`,
 * which the shirts' derivation never overwrites; `--colour none` hands the
 * club back to `team_kit_colour`. Audited with the reason and the colour it
 * had before (rule 10).
 */
async function setColour(client, options) {
  const { rows: found } = await client.query(
    `SELECT t.id, t.name, t.colour, t.colour_source
       FROM team t
       JOIN provider_mapping pm
         ON pm.internal_id = t.id AND pm.entity_type = 'team'
      WHERE pm.provider = $1 AND pm.external_id = $2`,
    [options.provider, options.team],
  );
  const team = found[0];
  if (team === undefined) {
    console.error(`No team is mapped to ${options.provider} ${options.team}.`);
    return 1;
  }
  const { rows } = await client.query(
    options.colour === null
      ? `UPDATE team t SET colour = d.colour,
                colour_source = CASE WHEN d.colour IS NULL THEN NULL ELSE 'kits' END
           FROM (SELECT team_kit_colour($1) AS colour) d
          WHERE t.id = $1
          RETURNING t.colour, t.colour_source`
      : `UPDATE team SET colour = $2, colour_source = 'editor' WHERE id = $1
          RETURNING colour, colour_source`,
    options.colour === null ? [team.id] : [team.id, options.colour],
  );
  const now = rows[0];
  const audited = await audit(
    client,
    options.by,
    'catalog.team_colour_set',
    'team',
    team.id,
    { colour: now.colour, colour_source: now.colour_source },
    {
      reason: options.reason,
      previous: { colour: team.colour, colour_source: team.colour_source },
    },
  );
  console.log(
    `${team.name} -> ${now.colour ?? 'no colour'} (${now.colour_source ?? 'nothing known'}).`,
  );
  sayIfUnaudited(audited, options.by);
  return 0;
}

/** Who may correct a match's ground (T-1986, D-472): an editor or an administrator. */
export const VENUE_ROLES = ['editor', 'admin'];

/**
 * What to do when the ground is not held. A ground enters the catalogue
 * through the review queue, or by hand from an official source with
 * `--add-venue` -- never made here, never matched by name (rule 1) -- so the
 * message says how it gets there instead of making one.
 */
export function venueNotHeldNote(venue) {
  return [
    `No venue ${venue} is held, and this command never makes one.`,
    'A ground enters the catalogue through the review queue: once the provider names it in any',
    'match we follow, its id waits in `--list --type venue`, `--adopt-venues` makes the row (or',
    '`--map --type venue --external-id <id> --to <uuid>` places it on a ground already held), and',
    'its UUID can then be given here. Re-asking one match is `POST /admin/data-quality/refetch`',
    '(D-110). A ground the feed does not name is added by hand from an official source:',
    '`--add-venue --name "<name>" --city "<city>" [--country <FIFA code>] --by <address>',
    '--reason "<official source>"`.',
  ].join('\n');
}

/**
 * The grounds held under this name and city (T-1986, D-472): spaces tidied,
 * case folded by the database, on both sides. Only ever a reason to refuse
 * or to hold back -- never a link (rule 1). `unmapped` keeps those no
 * provider id points at, which is how `--add-venue` leaves a ground.
 */
export const SAME_GROUND_SQL = `SELECT v.id FROM venue v
  WHERE lower(regexp_replace(btrim(v.name), '\\s+', ' ', 'g')) = lower($1)
    AND lower(regexp_replace(btrim(v.city), '\\s+', ' ', 'g')) = lower($2)
    AND (NOT $3::boolean OR NOT EXISTS (
          SELECT 1 FROM provider_mapping m WHERE m.entity_type = 'venue' AND m.internal_id = v.id))
  ORDER BY v.created_at, v.id`;

async function groundsNamed(client, name, city, unmapped) {
  if (name === null || city === null) return [];
  const { rows } = await client.query(SAME_GROUND_SQL, [name, city, unmapped]);
  return rows.map((row) => row.id);
}

/** What `--adopt-venues` says of a queued ground it holds back. */
export function heldBackNote(provider, row, grounds) {
  const flag = provider === 'api_football' ? '' : ` --provider ${provider}`;
  return [
    `  = ${row.name}, ${tidyName(row.city)} (${provider} ${row.external_id}) is not adopted: a ground ` +
      'with this name and city was added by hand and has no provider id. A name is not a key, so',
    '    a person checks it is the same ground (city, country, the source in its audit row), then',
    '    places the id on it; until then it stays in the queue:',
    ...grounds.map(
      (id) => `      --map --type venue --external-id ${row.external_id} --to ${id}${flag}`,
    ),
  ].join('\n');
}

/**
 * A ground added by hand (T-1986, D-472): one `venue` row with no provider
 * mapping, from an official source named in `--reason`, with an `audit_log`
 * row `catalog.venue_added` (the action `--adopt-venues` writes) in one
 * transaction. It never links anything by name (rule 1): the one comparison
 * of names is a refusal, so a ground already held under exactly this name and
 * city is not made twice by mistake. The provider's id, if it ever names the
 * ground, waits in the review queue and is placed on this row with `--map`.
 */
async function addVenue(client, options) {
  await client.query('BEGIN');
  try {
    const actor = await venueEditor(client, options.by);
    if (actor === null) {
      await client.query('ROLLBACK');
      console.error(
        `${options.by} is not an active editor or administrator, so the ground is refused ` +
          '(it is recorded under the person who adds it). Nothing was written.',
      );
      return 1;
    }
    let countryId = null;
    if (options.country !== null) {
      const { rows } = await client.query(`SELECT id FROM country WHERE code = $1`, [
        options.country,
      ]);
      if (rows[0] === undefined) {
        await client.query('ROLLBACK');
        console.error(
          `No country has the FIFA code ${options.country}; add it with --add-country first. ` +
            'Nothing was written.',
        );
        return 1;
      }
      countryId = rows[0].id;
    }
    const held = (await groundsNamed(client, options.name, options.city, false)).map((id) => ({
      id,
    }));
    if (held.length > 0) {
      await client.query('ROLLBACK');
      console.error(
        [
          `A ground named "${options.name}" in ${options.city} is already held: ` +
            held.map((r) => r.id).join(', ') +
            '. Nothing was written.',
          'Use its UUID with --set-venue; if it is a different ground, say so in its name.',
        ].join('\n'),
      );
      return 1;
    }
    const { rows: created } = await client.query(
      `INSERT INTO venue (name, city, country_id) VALUES ($1, $2, $3) RETURNING id`,
      [options.name, options.city, countryId],
    );
    const id = created[0].id;
    await client.query(
      `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
       VALUES ($1, 'catalog.venue_added', 'venue', $2, $3, NULL, $4)`,
      [
        actor,
        id,
        options.reason,
        JSON.stringify({
          name: options.name,
          city: options.city,
          country: options.country,
          provider: null,
        }),
      ],
    );
    await client.query('COMMIT');
    console.log(`${options.name}, ${options.city} -> ${id}`);
    console.log('  No provider id: when the feed names this ground, --map places its id here.');
    return 0;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

/** The editor or administrator `--by` names: an active account holding one of the roles. */
async function venueEditor(client, by) {
  const { rows } = await client.query(
    `SELECT a.id
       FROM user_account a
      WHERE lower(a.email) = lower($1) AND a.status = 'active'
        AND EXISTS (SELECT 1 FROM user_role r WHERE r.user_id = a.id AND r.role = ANY($2::text[]))`,
    [by, VENUE_ROLES],
  );
  return rows[0]?.id ?? null;
}

/** A match's ground as the audit row holds it, the row locked for the change. */
async function groundOf(client, fixtureId) {
  const { rows } = await client.query(
    `SELECT f.venue_id, v.name AS venue_name, f.is_neutral_venue, f.venue_source
       FROM fixture f
       LEFT JOIN venue v ON v.id = f.venue_id
      WHERE f.id = $1
        FOR UPDATE OF f`,
    [fixtureId],
  );
  return rows[0] ?? null;
}

const sayGround = (g) =>
  `${g.venue_name ?? 'no ground'}${g.is_neutral_venue ? ' (neutral)' : ''}, ${g.venue_source}'s`;

/**
 * One match's ground, set by an editor (T-1986, D-472): `venue_id`,
 * `is_neutral_venue` and `venue_source = 'editor'`, which
 * `IngestStore.saveFixture` never overwrites, with an `audit_log` row
 * `fixture.venue` holding the ground before and after (rule 10), all in one
 * transaction. The venue must already be held: none is invented.
 */
async function setVenue(client, options) {
  await client.query('BEGIN');
  try {
    const actor = await venueEditor(client, options.by);
    if (actor === null) {
      await client.query('ROLLBACK');
      console.error(
        `${options.by} is not an active editor or administrator, so the correction is refused ` +
          '(it is recorded under the person who decides it). Nothing was written.',
      );
      return 1;
    }
    const before = await groundOf(client, options.fixture);
    if (before === null) {
      await client.query('ROLLBACK');
      console.error(`No match ${options.fixture} is held.`);
      return 1;
    }
    const { rows: venues } = await client.query(`SELECT name FROM venue WHERE id = $1`, [
      options.venue,
    ]);
    if (venues[0] === undefined) {
      await client.query('ROLLBACK');
      console.error(venueNotHeldNote(options.venue));
      return 1;
    }
    await client.query(
      `UPDATE fixture SET venue_id = $2, is_neutral_venue = $3, venue_source = 'editor'
        WHERE id = $1`,
      [options.fixture, options.venue, options.neutral],
    );
    const after = {
      venue_id: options.venue,
      venue_name: venues[0].name,
      is_neutral_venue: options.neutral,
      venue_source: 'editor',
    };
    await client.query(
      `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
       VALUES ($1, 'fixture.venue', 'fixture', $2, $3, $4, $5)`,
      [actor, options.fixture, options.reason, JSON.stringify(before), JSON.stringify(after)],
    );
    await client.query('COMMIT');
    console.log(`${options.fixture}: ${sayGround(before)} -> ${sayGround(after)}.`);
    console.log('  The feed no longer moves this ground; --release-venue hands it back.');
    return 0;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

/**
 * Hands a match's ground back to the feed (T-1986, D-472): `venue_source =
 * 'provider'` and `is_neutral_venue = false`, the feed's own value (it sends
 * no neutral flag, and a neutral mark left on a ground the feed then moves
 * would be said of the wrong ground). The ground itself stays until an answer
 * inside the fixtures window names one (D-471). Audited like the setting.
 * It hands back the owner, not the ground before: for a match outside the
 * window the editor's ground stays, labelled the feed's, so undoing a wrong
 * correction is `--set-venue` with the right ground, then this.
 */
async function releaseVenue(client, options) {
  await client.query('BEGIN');
  try {
    const actor = await venueEditor(client, options.by);
    if (actor === null) {
      await client.query('ROLLBACK');
      console.error(
        `${options.by} is not an active editor or administrator, so the release is refused ` +
          '(it is recorded under the person who decides it). Nothing was written.',
      );
      return 1;
    }
    const before = await groundOf(client, options.fixture);
    if (before === null) {
      await client.query('ROLLBACK');
      console.error(`No match ${options.fixture} is held.`);
      return 1;
    }
    if (before.venue_source !== 'editor') {
      await client.query('ROLLBACK');
      console.log(`${options.fixture}: the ground is already the feed's; nothing to release.`);
      return 0;
    }
    await client.query(
      `UPDATE fixture SET venue_source = 'provider', is_neutral_venue = false WHERE id = $1`,
      [options.fixture],
    );
    const after = { ...before, is_neutral_venue: false, venue_source: 'provider' };
    await client.query(
      `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
       VALUES ($1, 'fixture.venue', 'fixture', $2, $3, $4, $5)`,
      [actor, options.fixture, options.reason, JSON.stringify(before), JSON.stringify(after)],
    );
    await client.query('COMMIT');
    console.log(`${options.fixture}: ${sayGround(before)} -> ${sayGround(after)}.`);
    console.log(
      [
        '  The ground stays as it is, now the feed’s: the next answer that names a ground decides it.',
        '  A match outside the fixtures window (2 days back, 7 ahead) gets no answer unless it is',
        '  re-asked (POST /admin/data-quality/refetch, D-110). Releasing does not restore the ground',
        '  before the correction: set the right one with --set-venue first, then release.',
      ].join('\n'),
    );
    return 0;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

/**
 * A language's own place for a competition (T-1391, D-207): a row in
 * `competition_display_order`, or none when `--order 0` clears it. A reader
 * in a language with any rows reads that order, unplaced competitions after;
 * a language with none reads the default (`display_order`). Audited as the
 * default order is, with the language and the place it had before (rule 10).
 */
async function setLocaleOrder(client, options) {
  await client.query('BEGIN');
  try {
    const code = await setLocaleOrderWithin(client, options);
    await client.query(code === 0 ? 'COMMIT' : 'ROLLBACK');
    return code;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function setLocaleOrderWithin(client, options) {
  const { rows } = await client.query(
    `SELECT c.id, c.name
       FROM competition c
       JOIN provider_mapping pm ON pm.internal_id = c.id AND pm.entity_type = 'competition'
      WHERE pm.provider = $1 AND pm.external_id = $2
        FOR NO KEY UPDATE OF c`,
    [options.provider, options.competition],
  );
  const found = rows[0];
  if (found === undefined) {
    console.error(`No competition is mapped to ${options.provider} ${options.competition}.`);
    return 1;
  }
  // Read once the lock is held: a save from the console may just have moved it (D-591).
  const { rows: held } = await client.query(
    `SELECT position FROM competition_display_order WHERE competition_id = $1 AND locale = $2`,
    [found.id, options.locale],
  );
  if (options.order === null) {
    await client.query(
      `DELETE FROM competition_display_order WHERE competition_id = $1 AND locale = $2`,
      [found.id, options.locale],
    );
  } else {
    await client.query(
      `INSERT INTO competition_display_order (competition_id, locale, position)
       VALUES ($1, $2, $3)
       ON CONFLICT (competition_id, locale)
       DO UPDATE SET position = EXCLUDED.position, updated_at = now()`,
      [found.id, options.locale, options.order],
    );
  }
  const audited = await audit(
    client,
    options.by,
    'catalog.competition_order_set',
    'competition',
    found.id,
    { locale: options.locale, display_order: options.order },
    {
      reason: `the competitions' order for ${options.locale} readers`,
      previous: { locale: options.locale, display_order: held[0]?.position ?? null },
    },
  );
  console.log(
    `${found.name} -> ${options.order === null ? 'no stated place' : `place ${options.order}`} on the scores page for ${options.locale} readers.`,
  );
  sayIfUnaudited(audited, options.by);
  return 0;
}

/** `provider,provider_team_id,division,training_name`, one alias a line. */
export function parseAliases(text) {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '');
  const header = lines.shift();
  if (header !== 'provider,provider_team_id,division,training_name') {
    return { error: 'the header must be provider,provider_team_id,division,training_name' };
  }
  const rows = [];
  for (const [index, line] of lines.entries()) {
    const [provider, teamId, division, ...rest] = line.split(',');
    const name = rest.join(',').trim();
    if (!PROVIDERS.includes(provider) || !/^\d+$/.test(teamId ?? '') || name === '') {
      return { error: `line ${index + 2} is not provider,id,division,name: ${line}` };
    }
    if (!/^[A-Z]{1,2}[0-9C]$/.test(division ?? '')) {
      return { error: `line ${index + 2}: ${division} is not a football-data.co.uk division` };
    }
    rows.push({ provider, teamId, division, name });
  }
  return { rows };
}

/**
 * The model is fitted on the training data's names; the product speaks in
 * catalogue ids. This writes the bridge from a committed list keyed by the
 * provider's club id -- stable across deployments, where our ids are not --
 * and refuses a name the training data does not hold, so a typo is an error
 * rather than a club the model silently cannot see. It then checks the bridge
 * against results: every match of the training data's newest season should be
 * one of ours, on the same day, between the same two clubs, with the same
 * score. A name is never matched to a club by likeness (rule 1).
 */
async function aliasTraining(client, options) {
  const parsed = parseAliases(readFileSync(options.file, 'utf8'));
  if (parsed.error !== undefined) {
    console.error(`${options.file}: ${parsed.error}`);
    return 2;
  }
  let written = 0;
  const unmapped = [];
  const unknown = [];
  for (const row of parsed.rows) {
    const team = await client.query(
      `SELECT internal_id FROM provider_mapping
        WHERE provider = $1 AND entity_type = 'team' AND external_id = $2`,
      [row.provider, row.teamId],
    );
    if (team.rows[0] === undefined) {
      unmapped.push(`${row.provider} ${row.teamId} (${row.name})`);
      continue;
    }
    const known = await client.query(
      `SELECT 1 FROM training.match
        WHERE division = $1 AND (home_team = $2 OR away_team = $2) LIMIT 1`,
      [row.division, row.name],
    );
    if (known.rows[0] === undefined) {
      unknown.push(`${row.division} "${row.name}"`);
      continue;
    }
    const { rowCount } = await client.query(
      `INSERT INTO training.team_alias (team_id, division, training_name) VALUES ($1, $2, $3)
       ON CONFLICT (team_id, division) DO UPDATE SET training_name = EXCLUDED.training_name
        WHERE training.team_alias.training_name IS DISTINCT FROM EXCLUDED.training_name`,
      [team.rows[0].internal_id, row.division, row.name],
    );
    written += rowCount ?? 0;
  }
  console.log(`${written} alias(es) written, ${parsed.rows.length} in the list.`);
  if (unmapped.length > 0) {
    console.log(`${unmapped.length} club(s) not in the catalogue yet: ${unmapped.join(', ')}`);
  }
  if (unknown.length > 0) {
    console.log(
      `${unknown.length} name(s) the training data does not hold -- load it first, or fix ` +
        `the list: ${unknown.join(', ')}`,
    );
  }

  const check = await client.query(
    `WITH newest AS (
       SELECT division, max(season) AS season FROM training.match GROUP BY division)
     SELECT m.division,
            count(*)::int AS results,
            count(*) FILTER (WHERE EXISTS (
              SELECT 1 FROM fixture f
                JOIN fixture_participant h ON h.fixture_id = f.id AND h.side = 'home'
                JOIN fixture_participant a ON a.fixture_id = f.id AND a.side = 'away'
                JOIN fixture_score sc ON sc.fixture_id = f.id AND sc.kind = 'full_time'
               WHERE h.team_id = ah.team_id AND a.team_id = aa.team_id
                 AND sc.home = m.home_goals AND sc.away = m.away_goals
                 AND f.kickoff_at::date BETWEEN m.match_date - 1 AND m.match_date + 1))::int
              AS agreeing
       FROM training.match m
       JOIN newest n ON n.division = m.division AND n.season = m.season
       LEFT JOIN training.team_alias ah
         ON ah.division = m.division AND ah.training_name = m.home_team
       LEFT JOIN training.team_alias aa
         ON aa.division = m.division AND aa.training_name = m.away_team
      WHERE m.division IN (SELECT DISTINCT division FROM training.team_alias)
      GROUP BY m.division ORDER BY m.division`,
  );
  for (const row of check.rows) {
    console.log(
      `  ${row.division}: ${row.agreeing} of ${row.results} results in the newest season agree ` +
        'with ours (same day, same clubs, same score).',
    );
  }
  await audit(
    client,
    options.by,
    'catalog.training_aliases_set',
    'training_alias_list',
    String(options.file).split(/[\\/]/).pop(),
    { written, listed: parsed.rows.length },
  );
  return unknown.length > 0 ? 1 : 0;
}

/**
 * Provider ids, one a line, in the first column; a `provider_id` header and
 * `#` comments are allowed, and anything after the first comma is for the
 * reader of the file (a name, say) and is never read (rule 1).
 */
export function parseExternalIds(text) {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
  if (lines[0] !== undefined && /^provider_id(,|$)/i.test(lines[0])) lines.shift();
  const ids = [];
  const seen = new Set();
  for (const [index, line] of lines.entries()) {
    const id = (line.split(',')[0] ?? '').trim();
    if (id === '' || /\s/.test(id)) {
      return { error: `row ${index + 1}: "${id}" is not a provider id` };
    }
    if (seen.has(id)) return { error: `row ${index + 1}: ${id} is listed twice` };
    seen.add(id);
    ids.push(id);
  }
  if (ids.length === 0) return { error: 'no provider id in the file' };
  return { ids };
}

/**
 * The competition a queued team was last seen in (`payload.seenIn`) when it is
 * a club competition (scope not `international`) with a current season, else
 * NULL (T-2012, aud-2026-12-03-02). Such a team plays matches we cover:
 * setting it aside drops them, as the T-1338 batch did for Gangwon FC in the
 * AFC Champions League Two (its group showed three clubs and half its
 * matches). The international friendlies' youth, women's and club sides are
 * seen in an `international` competition and are not caught. The data
 * audit's R10 reads the same condition for teams already set aside.
 *
 * Only the LAST sighting is known (the queue keeps one `seenIn`): a club last
 * seen in a friendly that also plays in a league we cover is not caught here.
 * R10 catches it once a later match in that league is its last sighting.
 */
export const COVERED_SIGHTING_SQL = `(
  SELECT c.name FROM competition c
   WHERE c.id::text = u.payload->>'seenIn' AND c.scope <> 'international'
     AND EXISTS (SELECT 1 FROM season s WHERE s.competition_id = c.id AND s.is_current))`;

/** Whether `--ignore` refuses this queued row (T-2012): a team seen where we cover clubs. */
export function refusedAsCovered(options, row) {
  return (
    options.command === 'ignore' &&
    options.type === 'team' &&
    options.allowCovered !== true &&
    row.covered_in !== null &&
    row.covered_in !== undefined
  );
}

/**
 * Sets queued ids aside as not ours to model (T-1338), or puts them back.
 *
 * An ignored id is out of coverage: the ingestion skips a match with such a
 * side, and a person so marked, without reporting a gap -- which is what
 * keeps a competition followed for some of its teams (the senior men's
 * national teams of the provider's friendlies, beside their youth, women's
 * and club sides; D-179) from making every run partial. It is a judgement, so
 * each row names who made it and why, in the queue and in the audit log, and
 * it can be undone: `--unignore` returns the id to the queue, and its next
 * sighting is reported again. Only a pending row is set aside; a resolved one
 * is an entity we hold, and is reported and left alone.
 */
async function ignore(client, options) {
  const setAside = options.command === 'ignore';
  let ids;
  if (options.waitingInternational) {
    ids = (await waiting(client, options.provider, 'team'))
      .filter((row) => adoptedTeamKind(row.seen_scope) === 'national')
      .map((row) => String(row.external_id));
    if (ids.length === 0) {
      console.log('No team seen in an international competition is waiting.');
      return 0;
    }
  } else {
    const parsed = parseExternalIds(readFileSync(options.file === '-' ? 0 : options.file, 'utf8'));
    if (parsed.error !== undefined) {
      console.error(`${options.file}: ${parsed.error}`);
      return 2;
    }
    ids = parsed.ids;
  }

  const { rows } = await client.query(
    `SELECT u.id, u.external_id, u.status, u.payload->>'name' AS name, u.resolved_by,
            u.resolution_note, ${COVERED_SIGHTING_SQL} AS covered_in
       FROM unresolved_entity u
      WHERE u.provider = $1 AND u.entity_type = $2 AND u.external_id = ANY($3::text[])`,
    [options.provider, options.type, ids],
  );
  const byId = new Map(rows.map((row) => [row.external_id, row]));
  const from = setAside ? 'pending' : 'ignored';
  const due = [];
  const left = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (row === undefined) left.push(`${id}: not in the queue`);
    else if (row.status !== from) {
      left.push(`${id} (${row.name ?? 'no name'}): ${row.status}, left as it is`);
    } else if (refusedAsCovered(options, row)) {
      left.push(
        `${id} (${row.name ?? 'no name'}): seen in ${row.covered_in}, a club competition ` +
          'with a current season, so its matches there would be dropped; refused ' +
          '(adopt it with --adopt-teams, or pass --allow-covered to set it aside anyway)',
      );
    } else due.push(row);
  }

  const done = setAside ? 'set aside' : 'put back in the queue';
  if (options.dryRun) {
    console.log(`${due.length} ${options.type}(s) would be ${done}:`);
    for (const row of due) {
      console.log(`  ${String(row.external_id).padStart(9)}  ${row.name ?? '(no name)'}`);
    }
    for (const reason of left) console.log(`  not touched: ${reason}`);
    console.log('\nRun again without --dry-run to write them.');
    return 0;
  }

  await client.query('BEGIN');
  try {
    for (const row of due) {
      await client.query(
        setAside
          ? `UPDATE unresolved_entity
                SET status = 'ignored', resolved_internal_id = NULL, resolved_by = $2,
                    resolved_at = now(), resolution_note = $3
              WHERE id = $1 AND status = 'pending'`
          : `UPDATE unresolved_entity
                SET status = 'pending', resolved_internal_id = NULL, resolved_by = NULL,
                    resolved_at = NULL, resolution_note = NULL
              WHERE id = $1 AND status = 'ignored'`,
        setAside ? [row.id, options.by, options.reason] : [row.id],
      );
      await audit(
        client,
        options.by,
        setAside ? 'catalog.entity_ignored' : 'catalog.entity_unignored',
        'unresolved_entity',
        row.id,
        {
          status: setAside ? 'ignored' : 'pending',
          provider: options.provider,
          entity_type: options.type,
          external_id: row.external_id,
          name: row.name,
          // Set aside with --allow-covered although seen where we cover clubs (T-2012).
          ...(setAside && row.covered_in !== null ? { covered_in: row.covered_in } : {}),
        },
        {
          reason: options.reason,
          previous: setAside
            ? { status: 'pending' }
            : { status: 'ignored', resolved_by: row.resolved_by, note: row.resolution_note },
        },
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
  console.log(`${due.length} ${options.type}(s) ${done}, each audited.`);
  for (const reason of left) console.log(`  not touched: ${reason}`);
  return 0;
}

const DRY_RUN_SAVEPOINT = 'catalog_dry_run';

/**
 * A client whose transaction statements become a savepoint's (T-2008): a
 * verb's own `BEGIN`, `COMMIT` and `ROLLBACK` then work as they always do,
 * inside the one transaction `rolledBack` holds and always rolls back.
 */
export function dryRunClient(client) {
  const control = {
    BEGIN: `SAVEPOINT ${DRY_RUN_SAVEPOINT}`,
    COMMIT: `RELEASE SAVEPOINT ${DRY_RUN_SAVEPOINT}`,
    ROLLBACK: `ROLLBACK TO SAVEPOINT ${DRY_RUN_SAVEPOINT}`,
  };
  return {
    query(text, values) {
      const swap = typeof text === 'string' ? control[text.trim().toUpperCase()] : undefined;
      return swap === undefined ? client.query(text, values) : client.query(swap);
    },
  };
}

/**
 * `--dry-run` for a verb with none of its own (T-2008, aud-2026-12-02-02):
 * the verb's own code, so what it prints is exactly what it would do --
 * every refusal, every row it would write, every count -- inside one
 * transaction that is rolled back whatever happens. Nothing is kept.
 */
export async function rolledBack(client, run) {
  await client.query('BEGIN');
  console.log('DRY RUN: what follows runs in a transaction that is then rolled back.');
  try {
    return await run(dryRunClient(client));
  } finally {
    await client.query('ROLLBACK');
    console.log(
      'DRY RUN: rolled back; nothing was written. Run again without --dry-run to write it.',
    );
  }
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.error !== undefined) {
    console.error(parsed.error);
    console.error(`\n${USAGE}`);
    return 2;
  }
  const client = new pg.Client({ connectionString: connectionString() });
  await client.connect();
  try {
    return parsed.dryRun === true && !OWN_DRY_RUN.includes(parsed.command)
      ? await rolledBack(client, (dry) => dispatch(dry, parsed))
      : await dispatch(client, parsed);
  } finally {
    await client.end();
  }
}

/** The verb `parseArgs` chose, run on this client. */
async function dispatch(client, parsed) {
  switch (parsed.command) {
    case 'list':
      return await list(client, parsed);
    case 'adopt-teams':
      return await adopt(client, parsed, 'team');
    case 'adopt-national':
      return await adoptNational(client, parsed);
    case 'adopt-people':
      return await adopt(client, parsed, 'person');
    case 'adopt-venues':
      return await adopt(client, parsed, 'venue');
    case 'add-country':
      return await addCountry(client, parsed);
    case 'add-competition':
      return await addCompetition(client, parsed);
    case 'add-season':
      return await addSeason(client, parsed);
    case 'add-stage':
      return await addStage(client, parsed);
    case 'link-stage':
      return await linkStage(client, parsed);
    case 'release-stage':
      return await releaseStage(client, parsed);
    case 'set-division':
      return await setDivision(client, parsed);
    case 'set-training':
      return await setTraining(client, parsed);
    case 'set-order':
      return await setOrder(client, parsed);
    case 'set-colour':
      return await setColour(client, parsed);
    case 'add-venue':
      return await addVenue(client, parsed);
    case 'set-venue':
      return await setVenue(client, parsed);
    case 'release-venue':
      return await releaseVenue(client, parsed);
    case 'alias-training':
      return await aliasTraining(client, parsed);
    case 'derive-club-country':
      return await deriveClubCountries(client, parsed, (file) => readFileSync(file, 'utf8'));
    case 'undo-club-country':
      return await undoClubCountries(client, parsed);
    case 'ignore':
    case 'unignore':
      return await ignore(client, parsed);
    case 'person-candidates':
      return await personCandidates(client, parsed);
    case 'merge-people':
      return await mergePeople(client, parsed, (file) =>
        readFileSync(file === '-' ? 0 : file, 'utf8'),
      );
    case 'unmerge':
      return await unmerge(client, parsed);
    case 'not-duplicate':
      return await notDuplicate(client, parsed);
    case 'merge-teams':
      return await mergeTeams(client, parsed);
    case 'unmerge-team':
      return await unmergeTeam(client, parsed);
    case 'rename-person':
    case 'rename-persons':
      return await renamePersons(client, parsed, (file) =>
        readFileSync(file === '-' ? 0 : file, 'utf8'),
      );
    default:
      return EDITOR_VERBS.includes(parsed.command)
        ? await runEditor(client, parsed)
        : await map(client, parsed);
  }
}

if (process.argv[1] !== undefined && process.argv[1].endsWith('catalog.mjs')) {
  main().then(
    (code) => process.exit(code),
    (error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    },
  );
}
