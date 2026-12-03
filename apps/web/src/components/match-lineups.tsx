import type {
  MatchLineupPlayer,
  MatchLineups,
  MatchTeam,
  UnidentifiedLineupEntry,
} from '@fmip/contracts';
import type { ReactNode } from 'react';
import Link from '@/components/ui/link';
import { formatNumber } from '@/i18n/format';
import { EntityImage, drawable } from '@/components/entity-image';
import { Pictured } from '@/components/lite-mode';
import { RatingChip } from '@/components/ui/rating-chip';
import { MessageText } from '@/components/message-text';
import { ltrIsolate, nameIsolate } from '@/components/score';
import { type PitchLines, pitchShape } from '@/lib/formation';
import { listName } from '@/lib/person-name';
import { fill, filled, formatFixed } from '@/lib/words';
import type { MatchWords } from '@/lib/words-server';

/**
 * The line-ups on a pitch (T-1384, D-202; T-1497): on a phone the away side
 * in the top half, its goalkeeper at the top, the home side in the bottom
 * half, its goalkeeper at the bottom, each line a row; from 768px one
 * horizontal pitch, the home side from the inline start and the away side
 * from the end, each line a column (D-263 point 4). The same markup turns
 * with the width, so the page carries one pitch, not two. Each player is his
 * photo, his name (wrapping to a second line, never cut: T-1801) and his
 * rating where the feed gave one; then each side's bench and coach, each
 * player with a smaller photo. A finished match's server version
 * (`match-stats-panels.tsx`, T-1801, D-399) passes `decorate`: the surname
 * alone, what happened to each player in words, a mark on his disc.
 *
 * The photo (T-1616, D-287) is our own copy at a sized variant, round, in a
 * ring of the side's tone (the home side's text colour, the away side's muted
 * one), the shirt number a badge on its edge, 11px (T-1801). No rating colour
 * reaches a disc (D-399, rule 6). A player without a photo is his shirt
 * number in a circle of the side's tone, as before -- never a silhouette
 * (rule 3) -- and so is every player in lite mode, where nothing is fetched.
 *
 * A side whose starters all carry the place the line-up gives them is drawn
 * from those places, whatever the formation (T-1397, D-212): each row one line
 * from the goalkeeper's, each player on his own side of the pitch as his team
 * attacks -- so the home side's left is the pitch's left and the away side's
 * (attacking down the screen) its right. The pitch is a picture of the ground,
 * so its rows keep that left and right on a right-to-left page too.
 *
 * Without the places, a side is placed only where its formation and its
 * starters' roles put every player on one line (`pitchLines`), in
 * shirt-number order across a row, which the note under the pitch says;
 * otherwise that side is a list, and a sentence says why (rule 3: never an
 * invented position). Brand and neutral tokens only: no club colour (D-202).
 *
 * A place the data source names but nobody has identified yet (T-2015,
 * D-485) is listed under its side by the source's name, with no link and
 * marked "not yet identified", and a note says how many starters that is;
 * it is never drawn on the pitch, where a side is placed only from players
 * we know. The "only N of eleven named" sentence is kept only while the
 * named and the unidentified starters together are still fewer than eleven.
 */

type Side = 'home' | 'away';

const REASON_KEY = {
  no_formation: 'matchCentre.lineups.noFormation',
  no_roles: 'matchCentre.lineups.noRoles',
  short: 'matchCentre.lineups.short',
  lines_unknown: 'matchCentre.lineups.linesUnknown',
  mismatch: 'matchCentre.lineups.mismatch',
} as const satisfies Record<Exclude<PitchLines['state'], 'pitch'>, keyof MatchWords['m']>;

export function MatchLineupsView({
  home,
  away,
  lineups,
  ratings = new Map(),
  decorate,
  locale,
  words,
}: {
  home: MatchTeam;
  away: MatchTeam;
  lineups: MatchLineups;
  /** The feed's ratings by player id (`ratingsOf`); a player without one has no chip. */
  ratings?: ReadonlyMap<string, number>;
  /** What the server adds to a player (T-1801): his name on the pitch, his marks, a mark on his disc. */
  decorate?: (p: MatchLineupPlayer) => PlayerExtra | undefined;
  locale: string;
  words: MatchWords;
}) {
  const m = words.m;
  // The places nobody has identified yet (T-2015, D-485), by side.
  const pending = lineups.unidentified ?? { home: [], away: [] };
  const teams: Record<Side, { team: MatchTeam; players: MatchLineupPlayer[]; shape: PitchLines }> =
    {
      home: { team: home, players: lineups.home, shape: pitchShape(home.formation, lineups.home) },
      away: { team: away, players: lineups.away, shape: pitchShape(away.formation, lineups.away) },
    };
  // An answer with nobody in it is no line-up, not two empty lists (rule 3).
  if (lineups.home.length === 0 && lineups.away.length === 0) {
    return (
      <p dir="auto" className="text-sm text-muted" data-testid="lineup-empty">
        <MessageText message={m['matchCentre.moduleNotSupplied']} />
      </p>
    );
  }
  // One provider player id on both sides (T-1687, D-333): a feed error we cannot settle, so
  // the player stays where the feed put him on each side, marked as unclear (rule 3).
  const awayIds = new Set(lineups.away.map((p) => p.id));
  const unclear = new Set(lineups.home.filter((p) => awayIds.has(p.id)).map((p) => p.id));
  const chip = (p: MatchLineupPlayer) => ({ rating: ratings.get(p.id), ...decorate?.(p) });
  const placed = (['away', 'home'] as const).filter((side) => teams[side].shape.state === 'pitch');
  const listed = (['home', 'away'] as const).filter((side) => teams[side].shape.state !== 'pitch');
  const placedBy = (by: 'grid' | 'roles') =>
    placed.filter((side) => {
      const shape = teams[side].shape;
      return shape.state === 'pitch' && shape.by === by;
    });
  const [byGrid] = placedBy('grid');
  const [byRoles] = placedBy('roles');
  // One note for what is on the pitch: every side by its places, every side
  // by the roles (shirt-number order), or one of each, named.
  const note =
    byRoles === undefined
      ? m['matchCentre.lineups.pitchNoteGrid']
      : byGrid === undefined
        ? m['matchCentre.lineups.pitchNote']
        : filled(m['matchCentre.lineups.pitchNoteMixed'], {
            grid: nameIsolate(teams[byGrid].team.name),
            roles: nameIsolate(teams[byRoles].team.name),
          });
  return (
    <div className="flex flex-col gap-4 text-sm">
      {placed.length > 0 && (
        <div className="flex flex-col gap-2">
          <div
            role="group"
            aria-label={fill(m['matchCentre.lineups.pitchLabel'].text, {
              home: home.name,
              away: away.name,
            })}
            className="relative flex flex-col overflow-hidden rounded-tile border-2 border-strong/50 bg-surface-raised py-1 md:h-124 md:flex-row-reverse md:py-0"
            data-testid="lineup-pitch"
            data-sides={placed.join(' ')}
          >
            {/* The markings: halfway line and centre circle when both halves
                are drawn, a penalty box at each goal. Decoration only. */}
            <PitchMarkings full={placed.length === 2} placed={placed} />
            {placed.map((side) => {
              const { team, shape } = teams[side];
              if (shape.state !== 'pitch') return null;
              // Top half: goalkeeper first; bottom half: goalkeeper last.
              const rows = side === 'away' ? shape.lines : [...shape.lines].reverse();
              const heading = (
                <p
                  className={`relative flex items-baseline gap-2 px-3 py-1.5 md:absolute md:top-1 ${side === 'away' ? 'md:end-0' : 'md:start-0'}`}
                >
                  <bdi className="font-extrabold text-fg">{team.name}</bdi>
                  {shape.formation !== null && (
                    <span dir="ltr" className="font-mono text-xs text-caption">
                      {shape.formation}
                    </span>
                  )}
                </p>
              );
              return (
                <div
                  key={side}
                  className="relative flex flex-col md:min-w-0 md:flex-1 md:flex-row-reverse md:pt-8"
                  data-side={side}
                  data-testid={`pitch-${side}`}
                  data-placed-by={shape.by}
                >
                  {side === 'away' && heading}
                  {rows.map((row, index) =>
                    shape.by === 'grid' ? (
                      // Placed by the line-up: a line runs from the side's own
                      // left as it attacks, which is the pitch's left for the
                      // home side (attacking up) and its right for the away
                      // side. The row is a picture of the ground, so it keeps
                      // its left and right on a right-to-left page (`dir`).
                      // Down the horizontal pitch a line runs from the side's
                      // left as it attacks, which flips with the mirrored pitch
                      // on a right-to-left page.
                      <ol key={index} dir="ltr" className={`${LINE} rtl:md:flex-col-reverse`}>
                        {(side === 'home' ? row : [...row].reverse()).map((p) => (
                          <PitchPlayer
                            key={p.id}
                            player={p}
                            side={side}
                            {...chip(p)}
                            unclear={unclear.has(p.id)}
                            locale={locale}
                            words={words}
                          />
                        ))}
                      </ol>
                    ) : (
                      <ol key={index} className={LINE}>
                        {row.map((p) => (
                          <PitchPlayer
                            key={p.id}
                            player={p}
                            side={side}
                            {...chip(p)}
                            unclear={unclear.has(p.id)}
                            locale={locale}
                            words={words}
                          />
                        ))}
                      </ol>
                    ),
                  )}
                  {side === 'home' && heading}
                </div>
              );
            })}
          </div>
          <p className="text-xs text-caption" data-testid="lineup-pitch-note">
            <MessageText message={note} />
          </p>
          {/* A side on the pitch with a starter not yet identified besides
              (a feed of twelve): said and listed, never drawn (T-2015). */}
          {placed.map((side) => {
            const waiting = pending[side].filter((p) => p.role === 'starter');
            if (waiting.length === 0) return null;
            return (
              <div
                key={side}
                className="flex flex-col gap-1"
                data-testid={`lineup-pitch-unidentified-${side}`}
              >
                <p
                  dir="auto"
                  className="text-xs text-caption"
                  data-testid="lineup-unidentified-note"
                >
                  <bdi>{teams[side].team.name}</bdi>:{' '}
                  <MessageText
                    message={filled(m['matchCentre.lineups.unidentifiedNote'], {
                      count: formatNumber(locale, waiting.length),
                    })}
                  />
                </p>
                <ul>
                  {waiting.map((p, i) => (
                    <li key={`unidentified-${i}`} className={LINEUP_ROW}>
                      <UnidentifiedPlayer entry={p} side={side} locale={locale} words={words} />
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      )}

      {listed.map((side) => {
        const { team, players, shape } = teams[side];
        if (shape.state === 'pitch') return null;
        const formation = 'formation' in shape ? (shape.formation ?? '') : '';
        const waiting = pending[side].filter((p) => p.role === 'starter');
        const named = players.filter((p) => p.role === 'starter').length;
        // "Only N of eleven named" says nothing more once the places not yet
        // identified make up the eleven: the note below says those (T-2015).
        const accounted =
          shape.state === 'short' && waiting.length > 0 && named + waiting.length >= 11;
        return (
          <div key={side} className="flex flex-col gap-1" data-testid={`lineup-list-${side}`}>
            <h3 className="flex flex-wrap items-baseline gap-x-2 font-extrabold">
              <bdi>{team.name}</bdi>
              {team.formation !== null ? (
                <span dir="ltr" className="font-mono text-xs font-medium text-caption">
                  {team.formation}
                </span>
              ) : null}
            </h3>
            {!accounted && (
              <p
                dir="auto"
                className="text-xs text-caption"
                data-testid="lineup-fallback"
                data-reason={players.length === 0 ? 'not_supplied' : shape.state}
              >
                <MessageText
                  message={
                    players.length === 0
                      ? m['matchCentre.moduleNotSupplied']
                      : filled(m[REASON_KEY[shape.state]], {
                          formation: ltrIsolate(formation),
                          count: shape.state === 'short' ? formatNumber(locale, shape.count) : '',
                        })
                  }
                />
              </p>
            )}
            {waiting.length > 0 && (
              <p dir="auto" className="text-xs text-caption" data-testid="lineup-unidentified-note">
                <MessageText
                  message={filled(m['matchCentre.lineups.unidentifiedNote'], {
                    count: formatNumber(locale, waiting.length),
                  })}
                />
              </p>
            )}
            <ul>
              {players
                .filter((p) => p.role === 'starter')
                .map((p) => (
                  <li key={p.id} className={LINEUP_ROW}>
                    <ListPlayer
                      player={p}
                      side={side}
                      {...decorate?.(p)}
                      unclear={unclear.has(p.id)}
                      locale={locale}
                      words={words}
                    />
                  </li>
                ))}
              {waiting.map((p, i) => (
                <li key={`unidentified-${i}`} className={LINEUP_ROW}>
                  <UnidentifiedPlayer entry={p} side={side} locale={locale} words={words} />
                </li>
              ))}
            </ul>
          </div>
        );
      })}

      {unclear.size > 0 && (
        <p dir="auto" className="text-xs text-caption" data-testid="lineup-both-sides">
          <MessageText message={m['matchCentre.lineups.bothSidesNote']} />
        </p>
      )}
      <div className="grid grid-cols-1 gap-3 @md:grid-cols-2" data-testid="lineup-benches">
        {(['home', 'away'] as const).map((side) => {
          const { team, players } = teams[side];
          const bench = players.filter((p) => p.role === 'bench');
          const benchWaiting = pending[side].filter((p) => p.role === 'bench');
          return (
            <div key={side} className="flex flex-col gap-1 rounded-tile bg-surface-raised p-3">
              <h3 className="text-xs font-extrabold tracking-wide text-muted uppercase">
                <bdi>{team.name}</bdi> · <MessageText message={m['matchCentre.bench']} />
              </h3>
              {bench.length + benchWaiting.length > 0 ? (
                <ul>
                  {bench.map((p) => (
                    <li key={p.id} className={LINEUP_ROW}>
                      <ListPlayer
                        player={p}
                        side={side}
                        {...decorate?.(p)}
                        unclear={unclear.has(p.id)}
                        locale={locale}
                        words={words}
                      />
                    </li>
                  ))}
                  {benchWaiting.map((p, i) => (
                    <li key={`unidentified-${i}`} className={LINEUP_ROW}>
                      <UnidentifiedPlayer entry={p} side={side} locale={locale} words={words} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p dir="auto" className="text-xs text-caption">
                  <MessageText message={m['matchCentre.moduleNotSupplied']} />
                </p>
              )}
              <p className="text-xs text-muted">
                <MessageText
                  message={filled(m['matchCentre.coach'], {
                    name: team.coach?.name ?? m['status.coverage.notSupplied'].text,
                  })}
                />
              </p>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * One line of a side: a row across a phone's pitch, a column down the
 * horizontal one. From 768px the columns share the pitch equally and may be
 * narrower than their longest name (`min-w-0`), which is cut instead: nine
 * columns at 768px no longer push the home goalkeeper off the pitch (T-1616).
 */
const LINE = 'flex justify-around py-1.5 md:min-w-0 md:flex-1 md:flex-col md:px-0.5 md:py-2';

/** A line-up row: the player's disc, then the name on one line (T-1321, T-1616). */
const LINEUP_ROW = 'flex items-center gap-2 py-0.5';

/** What the server adds to a player (T-1801, D-399); each part optional. */
export interface PlayerExtra {
  /** His name on the pitch (the surname alone), in place of the list name. */
  name?: string;
  /** What happened to him, in words, under his name. */
  marks?: ReactNode;
  /** The same, as a mark on his disc (decoration). */
  badge?: ReactNode;
}

/**
 * The side's tone (T-1616, D-287): the fill of the number circle and of the
 * shirt-number badge, and the ring around a photo. The home side in the text
 * colour, the away side in the muted one; never a rating's colour (T-1801).
 */
const TONE = {
  home: { fill: 'bg-fg text-canvas', ring: 'border-fg' },
  away: { fill: 'bg-muted text-canvas', ring: 'border-muted' },
} as const;

/** The disc's two sizes: on the pitch, and in the bench and list rows. */
const DISC = {
  40: { slot: 'size-10', badge: 'h-4.5 min-w-4.5 text-[11px]' },
  32: { slot: 'size-8', badge: 'h-4.5 min-w-4.5 text-[11px]' },
} as const;

/**
 * A player's disc (T-1616, D-287): his photo, round and cropped from the top
 * (the photos are head and shoulders), in a ring of the side's tone with a
 * gap of the ground between, and his shirt number as a badge on its edge.
 * Without a photo -- `not_supplied`, no field, or lite mode -- his shirt
 * number in a circle of the side's tone, exactly the circle the pitch drew
 * before; never a silhouette (rule 3). Without either, the lettered mark.
 * The slot is the same size either way, so a row of photos and numbers keeps
 * its names on one line and nothing moves when a photo arrives.
 */
function PlayerDisc({
  player: p,
  side,
  badge,
  size,
  locale,
}: {
  player: MatchLineupPlayer;
  side: Side;
  badge?: ReactNode;
  size: keyof typeof DISC;
  locale: string;
}) {
  const tone = TONE[side];
  const number = p.shirt_number === null ? null : formatNumber(locale, p.shirt_number);
  const photo = drawable(p.photo);
  const circle =
    number === null ? null : (
      <span
        data-testid="lineup-number"
        className={`grid size-8 place-items-center rounded-full text-sm font-extrabold tabular-nums ${tone.fill}`}
      >
        {number}
      </span>
    );
  const pictured = (
    <>
      <EntityImage
        media={p.photo}
        kind="photo"
        name={p.name}
        size={size}
        className={photo ? `border-2 p-px object-top ${tone.ring}` : undefined}
      />
      {photo && number !== null && (
        <span
          data-testid="lineup-shirt"
          className={`absolute -end-1 bottom-0 grid place-items-center rounded-full px-0.5 leading-none font-extrabold tabular-nums ring-2 ring-surface-raised ${DISC[size].badge} ${tone.fill}`}
        >
          {number}
        </span>
      )}
    </>
  );
  return (
    <span
      className={`relative grid shrink-0 place-items-center ${DISC[size].slot}`}
      data-testid="lineup-disc"
      data-photo={photo ? 'available' : 'none'}
    >
      {circle === null ? (
        pictured
      ) : photo ? (
        // Lite mode fetches nothing: the number circle stands in (T-1387).
        <Pictured fallback={circle}>{pictured}</Pictured>
      ) : (
        circle
      )}
      {badge}
    </span>
  );
}

/**
 * A place the data source names but nobody has identified (T-2015, D-485):
 * his shirt number in a dashed circle (an empty one without a number), the
 * source's name as plain text -- no link, no photo, he has no page -- and
 * "(not yet identified)".
 */
function UnidentifiedPlayer({
  entry,
  side,
  locale,
  words,
}: {
  entry: UnidentifiedLineupEntry;
  side: Side;
  locale: string;
  words: MatchWords;
}) {
  return (
    <>
      <span
        className={`grid shrink-0 place-items-center ${DISC[32].slot}`}
        data-testid="lineup-unidentified-disc"
        data-side={side}
      >
        <span className="grid size-8 place-items-center rounded-full border border-dashed border-strong text-sm font-extrabold text-muted tabular-nums">
          {entry.shirt_number === null ? '' : formatNumber(locale, entry.shirt_number)}
        </span>
      </span>
      <span className="min-w-0" data-testid="lineup-unidentified">
        <bdi>{listName(locale, entry.name)}</bdi>{' '}
        <span className="text-caption">
          <MessageText message={words.m['matchCentre.lineups.unidentified']} />
        </span>
      </span>
    </>
  );
}

function ListPlayer({
  player: p,
  side,
  marks,
  badge,
  unclear = false,
  locale,
  words,
}: PlayerExtra & {
  player: MatchLineupPlayer;
  side: Side;
  /** Listed on both sides by the feed (T-1687). */
  unclear?: boolean;
  locale: string;
  words: MatchWords;
}) {
  return (
    <>
      <PlayerDisc player={p} side={side} badge={badge} size={32} locale={locale} />
      <span className="min-w-0">
        {/* Every line-up name links to the player page (blueprint 5.3, T-037). */}
        <Link href={`/${locale}/player/${p.id}`} className="underline">
          {listName(locale, p.name)}
        </Link>
        {p.is_captain ? ` ${words.m['matchCentre.captain'].text}` : ''}
        {unclear && (
          <span className="text-caption" data-testid="lineup-unclear">
            {' '}
            <MessageText message={words.m['matchCentre.lineups.bothSides']} />
          </span>
        )}
        {marks}
      </span>
    </>
  );
}

function PitchPlayer({
  player: p,
  side,
  rating,
  name,
  marks,
  badge,
  unclear = false,
  locale,
  words,
}: PlayerExtra & {
  player: MatchLineupPlayer;
  side: Side;
  rating: number | undefined;
  /** Listed on both sides by the feed (T-1687). */
  unclear?: boolean;
  locale: string;
  words: MatchWords;
}) {
  // The name keeps to the player's own share of the row, so five across a
  // 360px phone never run into each other (T-1616), and wraps rather than
  // being cut (T-1801).
  return (
    <li className="flex w-18 min-w-0 flex-col items-center gap-0.5 px-0.5 text-center md:w-auto">
      <Link
        href={`/${locale}/player/${p.id}`}
        className="flex w-full min-w-0 flex-col items-center gap-0.5"
        title={p.name}
      >
        <PlayerDisc player={p} side={side} badge={badge} size={40} locale={locale} />
        <span
          dir="auto"
          className="block max-w-full text-xs leading-tight font-semibold break-words text-fg"
        >
          {name ?? listName(locale, p.name)}
          {p.is_captain ? ` ${words.m['matchCentre.captain'].text}` : ''}
          {unclear ? ` ${words.m['matchCentre.lineups.bothSides'].text}` : ''}
        </span>
      </Link>
      {marks}
      {rating !== undefined && <RatingChip value={rating} text={formatFixed(locale, rating, 1)} />}
    </li>
  );
}

/**
 * The pitch's lines, drawn in the border token on the raised ground: across
 * a phone's pitch, down the horizontal one. Decoration only.
 */
function PitchMarkings({ full, placed }: { full: boolean; placed: readonly Side[] }) {
  const line = 'pointer-events-none absolute border-strong/50';
  return (
    <span aria-hidden="true">
      {full && (
        <>
          <span
            className={`${line} inset-x-0 top-1/2 border-t-2 md:inset-x-auto md:inset-y-0 md:start-1/2 md:border-s-2 md:border-t-0`}
          />
          <span
            className={`${line} inset-x-0 top-1/2 mx-auto size-20 -translate-y-1/2 rounded-full border-2 md:size-29`}
          />
        </>
      )}
      {placed.includes('away') && (
        <span
          className={`${line} inset-x-0 top-0 mx-auto h-[12%] w-[56%] border-2 border-t-0 md:inset-x-auto md:end-0 md:top-1/4 md:mx-0 md:h-1/2 md:w-[14%] md:border-e-0 md:border-t-2`}
        />
      )}
      {placed.includes('home') && (
        <span
          className={`${line} inset-x-0 bottom-0 mx-auto h-[12%] w-[56%] border-2 border-b-0 md:inset-x-auto md:start-0 md:top-1/4 md:bottom-auto md:mx-0 md:h-1/2 md:w-[14%] md:border-s-0 md:border-b-2`}
        />
      )}
    </span>
  );
}
