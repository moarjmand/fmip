import type {
  CoverageState,
  FixtureStatus,
  SocialAutomationLevel,
  SocialCardGoal,
  SocialCardPayload,
  SocialPostPayload,
  SocialCardTeam,
  SocialGate,
  SocialGateCheck,
  SocialNetwork,
  SocialNotReadyReason,
  SocialPostKind,
  SocialPostOrigin,
  SocialPostState,
  SocialResultPayload,
  SocialSensitiveReason,
  SocialSensitiveTopic,
} from '@fmip/contracts';
import {
  INSTAGRAM_MAX_LENGTH,
  SOCIAL_AUTOMATION_ACTOR,
  SOCIAL_DAILY_CAP,
  SOCIAL_ELIGIBLE_RUN,
  SOCIAL_POST_KINDS,
  SOCIAL_SENSITIVE_TOPICS,
  SOCIAL_SHORTLIST_SIZE,
  SOCIAL_SLOT_TIMES,
  SOCIAL_TEMPLATE_VERSIONS,
  SOCIAL_TIME_ZONE,
  X_MAX_LENGTH,
  fitsNetwork,
  instagramLength,
  isoToDay,
  timeToMinutes,
  wallClock,
  wallTimeToInstant,
  isWeekPayload,
  xLength,
} from '@fmip/contracts/console';
import { readShootout } from '@fmip/contracts';

/**
 * Posts to X and Instagram, the pure part (T-1834, D-427): the gates, the
 * sensitive-topic check, the fixed templates of the three kinds, the daily cap
 * as slots of a Europe/London day, the state machine and the automation run.
 * Nothing here touches the database; the store (T-1838) and the database's own
 * constraints (migration `1765901834000`) hold the same rules again.
 */

// ---------------------------------------------------------------------------
// Gates (D-427 point 3), at drafting and again at publishing.
// ---------------------------------------------------------------------------

/** A result is posted once it has stood unchanged this long after full time. */
export const RESULT_SETTLED_MS = 30 * 60 * 1000;
/** A forecast post needs the fixture read within this long. */
export const FORECAST_FRESH_MS = 6 * 60 * 60 * 1000;

/** The prediction products a post's inputs draw on (rule 6: at most one, the model's). */
export type SocialProduct = 'model' | 'founder' | 'community';

export interface SocialFacts {
  kind: SocialPostKind;
  fixture: {
    status: FixtureStatus;
    kick_off: string;
    coverage: CoverageState;
    /** When the fixture, its scores or its incidents last changed: a result's "settled" clock. */
    last_updated_at: string | null;
    /**
     * When the fixtures list was last read: the finish of the newest succeeded
     * `fixtures` ingestion run of global scope (null when there is none). A
     * forecast post's freshness clock, since the ingestion writes a fixture
     * only when something about it changes (D-427 point 3, as amended
     * 2026-11-16 after the production measurement).
     */
    read_at: string | null;
    score_dispute: boolean;
  };
  /** The forecast the post carries (null for a result). */
  forecast: { id: string; version: string; status: 'available' | 'unavailable' } | null;
  /** The pre-kick-off forecast the match page shows now. */
  shown_forecast: { id: string; version: string } | null;
  /** The stored evaluation of that forecast (D-209), for a verdict. */
  evaluation: { forecast_id: string; correct: boolean } | null;
  products: readonly SocialProduct[];
}

/** Every gate the facts fail, in `SOCIAL_GATES` order; none means the post may go. */
export function checkGates(facts: SocialFacts, now: Date): SocialGateCheck {
  const failed: SocialGate[] = [];
  const { fixture, kind } = facts;
  const kickOff = Date.parse(fixture.kick_off);

  const statusOk =
    kind === 'forecast_pre_match'
      ? fixture.status === 'scheduled' && now.getTime() < kickOff
      : fixture.status === 'finished';
  if (!statusOk) failed.push('fixture_status');

  if (fixture.coverage !== 'available') failed.push('coverage');

  // A forecast post: the fixtures list read within six hours (no run, fail closed).
  // A result: the fixture unchanged for 30 minutes.
  const clock = kind === 'forecast_pre_match' ? fixture.read_at : fixture.last_updated_at;
  const updated = clock === null ? NaN : Date.parse(clock);
  const age = now.getTime() - updated;
  const fresh =
    !Number.isNaN(updated) &&
    age >= 0 &&
    (kind === 'forecast_pre_match' ? age <= FORECAST_FRESH_MS : age >= RESULT_SETTLED_MS);
  if (!fresh) failed.push('freshness');

  if (fixture.score_dispute) failed.push('score_dispute');

  if (kind !== 'result') {
    const f = facts.forecast;
    const shown = facts.shown_forecast;
    if (
      f === null ||
      f.status !== 'available' ||
      shown === null ||
      shown.id !== f.id ||
      shown.version !== f.version
    ) {
      failed.push('forecast_shown');
    }
  }

  if (kind === 'model_verdict') {
    if (facts.evaluation === null || facts.evaluation.forecast_id !== facts.forecast?.id) {
      failed.push('evaluation_stored');
    }
  }

  const products = [...new Set(facts.products)];
  const oneProduct =
    kind === 'result' ? products.length === 0 : products.length === 1 && products[0] === 'model';
  if (!oneProduct) failed.push('one_product');

  return { checked_at: now.toISOString(), passed: failed.length === 0, failed };
}

/** What a gate failure at publishing does: the post is never published, it ends. */
export function publishingOutcome(check: SocialGateCheck): 'publish' | 'expired' | 'superseded' {
  if (check.passed) return 'publish';
  return check.failed.includes('forecast_shown') ? 'superseded' : 'expired';
}

/** A verdict or result stays valid until this London time the day after it was drafted. */
export const CARRY_UNTIL = '16:30';

/**
 * When a post stops being valid: a forecast at kick-off; a verdict or result
 * at 16:30 London time the next day, so an evening match's posts can take the
 * next morning's slots instead of all racing for the evening's last one.
 */
export function expiresAt(kind: SocialPostKind, kickOff: string, draftedAt: Date): Date {
  if (kind === 'forecast_pre_match') return new Date(kickOff);
  const day = isoToDay(londonDay(draftedAt))!;
  return wallTimeToInstant(day + 1, timeToMinutes(CARRY_UNTIL)!, SOCIAL_TIME_ZONE);
}

// ---------------------------------------------------------------------------
// Sensitive topics (D-427 point 5): always to a person, never automatic.
// ---------------------------------------------------------------------------

/**
 * The lexicon, by topic. Word forms are matched whole; football idioms that
 * share a word ("crash out", "dead ball", "dead rubber", "die-hard", "killer
 * pass", a "shooting" chance, "attack") are left out. Over-matching only sends
 * a post to a person, so where a word is ambiguous outside those idioms it is in.
 */
export const SENSITIVE_LEXICON: Readonly<Record<SocialSensitiveTopic, readonly RegExp[]>> = {
  politics: [
    /\bpolitic(?:s|al|ally|ian|ians)?\b/i,
    /\belections?\b/i,
    /\bgovernments?\b/i,
    /\bsanction(?:s|ed)?\b/i,
    /\bwars?\b/i,
    /\bwartime\b/i,
    /\bceasefire\b/i,
    /\binvasion\b/i,
    /\bmilitary\b/i,
    /\btroops?\b/i,
    /\bmissiles?\b/i,
    /\brefugees?\b/i,
    /\bregime\b/i,
    // Not players protesting a referee's decision.
    /\bprotest(?:s|ed|ers?|ing)?\b(?!\s+(?:(?:the|a|an|his|their)\s+)?(?:penalty\s+|red\s+card\s+)?(?:decisions?|penalt(?:y|ies)|calls?|goals?|red cards?|bookings?|awards?)\b)/i,
    /\bgaza\b/i,
    // An anthem met with silence, refusal, boos or protest.
    /\b(?:silent|silence|refus(?:e|es|ed|ing)|boo(?:s|ed|ing)?|protest\w*)\b.{0,40}\banthem\b/i,
    /\banthem\b.{0,40}\b(?:silent|silence|refus(?:e|es|ed|ing)|boo(?:s|ed|ing)?|protest\w*)\b/i,
  ],
  accident: [
    /\bcrash(?:es|ed|ing)?\b(?!\s+out\b)/i,
    /\baccidents?\b/i,
    /\btraged(?:y|ies)\b/i,
    /\btragic(?:ally)?\b/i,
    // "Collapses on the pitch", not a team's late collapse.
    /\bcollaps(?:es|ed|ing)\s+(?:on|during)\b/i,
    // Not a "hospital pass".
    /\bhospital(?:s|ised|ized)?\b(?!\s+pass)/i,
    /\bcardiac\b/i,
    /\bheart attack\b/i,
    /\bintensive care\b/i,
    /\bcritical condition\b/i,
  ],
  death: [
    /\bdeaths?\b/i,
    /\bdie[sd]?\b(?!-hard)/i,
    /\bdying\b/i,
    /\bdead\b(?!\s+(?:ball|rubber)s?\b)/i,
    // Not "killed the game" or "killed it off".
    /\bkill(?:ed|ing|s)?\b(?!\s+(?:the\s+game|off|it|them)\b)/i,
    /\bpass(?:es|ed|ing)? away\b/i,
    /\bpassing of\b/i,
    /\bfunerals?\b/i,
    /\bminute(?:'|’)?s?\s+(?:of\s+)?silence\b/i,
    /\bmourn(?:s|ed|ing|ers)?\b/i,
    /\bcondolences?\b/i,
    // Tributes after a death; not a club's tribute to a departing captain.
    /\btributes\s+(?:paid|pour|poured|pouring|flood|flooded|for)\b/i,
    /\bRIP\b/,
    /\bR\.I\.P\b/i,
    // Not the Memorial Cup or a memorial match.
    /\bmemorial\b(?!\s+(?:cup|trophy|tournament|match|game)s?\b)/i,
  ],
  racism: [
    /\bracis[mt]s?\b/i,
    /\bracial(?:ly)?\b/i,
    /\babus(?:e|es|ed|ive)\b/i,
    /\bdiscriminat(?:e|ed|ion|ory)\b/i,
    /\bhomophob(?:ia|ic)\b/i,
    /\btransphob(?:ia|ic)\b/i,
    /\banti-?semit(?:ism|ic)\b/i,
    /\bislamophob(?:ia|ic)\b/i,
    /\bsexis[mt]\b/i,
    /\bmisogyn(?:y|ist|istic)\b/i,
    /\bslurs?\b/i,
    /\bhate (?:crime|speech)\b/i,
    /\bbigot(?:s|ry|ed)?\b/i,
  ],
  violence: [
    /\bstab(?:s|bed|bing)\b/i,
    // Not a "title assault" or an "assault on the top four".
    /(?<!\btitle\s)\bassault(?:s|ed)?\b(?!\s+on\s+(?:the\s+)?(?:title|top|league|summit|cup|europe)\b)/i,
    // Not "arrest the slump".
    /\barrest(?:s|ed)?\b(?!\s+(?:(?:the|a|an|their|its|his)\s+)?(?:slump|slide|decline|fall|run|rot)\b)/i,
    /\bpolice\b/i,
    // Not "run riot".
    /(?<!\b(?:run|runs|ran|running)\s)\briot(?:s|ers?|ing)?\b/i,
    /\bterror(?:ism|ist|ists)?\b/i,
    // Not "violent conduct", the red-card offence.
    /\bviolen(?:ce|t)\b(?!\s+conduct\b)/i,
    /\bshot dead\b/i,
    // Not "the big guns", nor the Gunners.
    /\bgun(?:man|men|fire|shot|shots)\b/i,
    /\bbomb(?:s|ing|ings)?\b/i,
    /\bmurder(?:s|ed|er)?\b/i,
    /\bjail(?:s|ed)?\b/i,
    /\bprison\b/i,
    /\bhooligan(?:s|ism)?\b/i,
  ],
  betting: [
    /\bbet(?:s|ting)?\b/i,
    /\bodds\b/i,
    /\bbookmakers?\b/i,
    /\bbookies?\b/i,
    /\bgambl(?:e|es|ed|ing|er|ers)\b/i,
    /\bwagers?\b/i,
  ],
};

/**
 * Countries whose name is political news as often as football (review of PR
 * #893, round 2). On its own a country or nationality word is a team, a
 * league or a player ("Iran beat Qatar", "Iranian giants Persepolis",
 * "Zenit lead the Russian Premier League"); it counts as politics only beside
 * one of `COUNTRY_CONTEXT` ("Iran banned", "Russian clubs suspended from
 * Europe"). Words that are political on their own (sanctions, war, election,
 * Gaza ...) are in the lexicon and need no country.
 */
export const COUNTRY_TERMS: readonly RegExp[] = [
  /\biran(?:ian|ians)?\b/i,
  /\bukrain(?:e|ian|ians)\b/i,
  /\brussian?s?\b/i,
  /\bisrael(?:i|is)?\b/i,
  /\bpalestin(?:e|ian|ians)\b/i,
];
export const COUNTRY_CONTEXT =
  /\b(?:ban(?:s|ned)?|boycott\w*|flags?|anthem|visas?|hijab|human rights|women'?s rights|denied entry|state media|suspended from|expelled|excluded from)\b/i;

/** The topics a text touches, in `SOCIAL_SENSITIVE_TOPICS` order. */
export function sensitiveTopicsIn(text: string): SocialSensitiveTopic[] {
  const countryPolitics =
    COUNTRY_TERMS.some((pattern) => pattern.test(text)) && COUNTRY_CONTEXT.test(text);
  return SOCIAL_SENSITIVE_TOPICS.filter(
    (topic) =>
      (topic === 'politics' && countryPolitics) ||
      SENSITIVE_LEXICON[topic].some((pattern) => pattern.test(text)),
  );
}

/** What a headline names that is the post's own match: both teams and the competition. */
export interface SensitivityContext {
  /** Each team's name, short name and code, and the competition's name. */
  names: readonly string[];
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A headline with the match's own names taken out, so a club or a competition
 * whose name holds a lexicon word ("Kenya Police", "Army United") does not
 * make its own posts sensitive. A name that is itself a country word is kept:
 * a country alone is never sensitive, and "Iran banned" must stay political.
 * Longer names go first, so "Russian Premier League" goes before "Russia".
 */
export function withoutOwnNames(headline: string, context: SensitivityContext): string {
  const names = [...new Set(context.names.map((n) => n.trim()))]
    .filter(
      (n) => n.length >= 2 && !COUNTRY_TERMS.some((p) => new RegExp(`^${p.source}$`, 'i').test(n)),
    )
    .sort((a, b) => b.length - a.length);
  let text = headline;
  for (const name of names) {
    // A code (ARS, IRN) only in capitals; a name in any case.
    const flags = /^[A-Z]{2,4}$/.test(name) ? 'g' : 'gi';
    text = text.replace(new RegExp(`(?<![\\w])${escapeRegExp(name)}(?![\\w])`, flags), ' ');
  }
  return text;
}

/**
 * Whether a post must wait for a person: the first topic any headline linked
 * to either team or the fixture touches, once the match's own names are taken
 * out, or `headlines_unreadable` when the headlines could not be read (null):
 * fail closed.
 */
export function sensitivity(
  headlines: readonly string[] | null,
  context: SensitivityContext = { names: [] },
): SocialSensitiveReason | null {
  if (headlines === null) return 'headlines_unreadable';
  for (const headline of headlines) {
    const [topic] = sensitiveTopicsIn(withoutOwnNames(headline, context));
    if (topic !== undefined) return topic;
  }
  return null;
}

// ---------------------------------------------------------------------------
// The fixed templates (D-427 point 12: automatic posts are templates only).
// ---------------------------------------------------------------------------

// How long a text is on each network: the contract's own file (T-2205), so the
// console counts what this module checks.
export { INSTAGRAM_MAX_LENGTH, X_MAX_LENGTH, fitsNetwork, instagramLength, xLength };

/**
 * A clip as a network's limits read it (T-1941). The figures are Buffer's own
 * page on videos (support.buffer.com, "Sharing videos through Buffer", read
 * 2026-12-13) held to the narrower of Buffer's and the network's:
 * - Instagram: every video is a Reel; MP4 or MOV, below 300 MB, 3 seconds to
 *   15 minutes; between 4:5 and 9:16 and no wider than 1,920 px (D-454).
 * - X: 0.5 to 140 seconds (a free X account's own limit; Buffer takes up to
 *   20 minutes) and up to 512 MB natively. The page states no aspect ratio
 *   for X, so X is sent the 4:5, 1080 x 1350 render and nothing else (D-454
 *   point 10).
 */
export interface VideoFacts {
  durationMs: number;
  bytes: number;
  width: number;
  height: number;
}

export const INSTAGRAM_VIDEO = {
  minMs: 3_000,
  maxMs: 15 * 60_000,
  maxBytes: 300 * 1024 * 1024,
  maxWidth: 1920,
  /** Width over height: 9:16 at the narrowest, 4:5 at the widest. */
  minAspect: 9 / 16,
  maxAspect: 4 / 5,
} as const;
export const X_VIDEO = {
  minMs: 500,
  maxMs: 140_000,
  maxBytes: 512 * 1024 * 1024,
  width: 1080,
  height: 1350,
} as const;

/** Why a clip does not fit its network, or null when it does. */
export function videoMisfit(video: VideoFacts, network: SocialNetwork): string | null {
  const { durationMs, bytes, width, height } = video;
  if (![durationMs, bytes, width, height].every((n) => Number.isFinite(n) && n > 0)) {
    return 'the clip has no duration, size or dimensions';
  }
  if (network === 'x') {
    if (durationMs < X_VIDEO.minMs || durationMs > X_VIDEO.maxMs)
      return 'the clip is not between 0.5 and 140 seconds';
    if (bytes > X_VIDEO.maxBytes) return 'the clip is over 512 MB';
    if (width !== X_VIDEO.width || height !== X_VIDEO.height)
      return 'X is sent the 4:5, 1080 x 1350 clip only';
    return null;
  }
  if (durationMs < INSTAGRAM_VIDEO.minMs || durationMs > INSTAGRAM_VIDEO.maxMs)
    return 'the clip is not between 3 seconds and 15 minutes';
  if (bytes >= INSTAGRAM_VIDEO.maxBytes) return 'the clip is not below 300 MB';
  if (width > INSTAGRAM_VIDEO.maxWidth) return 'the clip is wider than 1,920 px';
  const aspect = width / height;
  if (aspect < INSTAGRAM_VIDEO.minAspect - 1e-6 || aspect > INSTAGRAM_VIDEO.maxAspect + 1e-6)
    return 'the clip is not between 9:16 and 4:5';
  return null;
}

export const templateVersion = (kind: SocialPostKind): string =>
  `${kind}@${SOCIAL_TEMPLATE_VERSIONS[kind]}`;

const score = (s: { home: number; away: number }): string => `${s.home}–${s.away}`;

const clock = (iso: string): string => {
  const minutes = wallClock(new Date(iso), SOCIAL_TIME_ZONE).minutes;
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
};

/** A forecast at or above this share calls its side "clear favourites"; a verdict this sure and wrong is an upset (T-2125). */
export const CLEAR_FAVOURITE_PERCENT = 60;
/** The two likeliest outcomes within this many points: "too close to call" (T-2125). */
export const CLOSE_CALL_POINTS = 5;

/**
 * A hashtag from a name (T-2125): its Latin letters and digits, accents taken
 * off, each word capitalised ("Premier League" -> `#PremierLeague`, "Ligue 1"
 * -> `#Ligue1`); null when no letter is left or it would be over 40 characters.
 */
export function hashtagOf(name: string): string | null {
  const words = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .split(/[^A-Za-z0-9]+/)
    .filter((w) => w !== '');
  const tag = words.map((w) => w[0]!.toUpperCase() + w.slice(1)).join('');
  return /[A-Za-z]/.test(tag) && tag.length <= 40 ? `#${tag}` : null;
}

/**
 * The post's hashtags (T-2125): the competition's, then the match's
 * (`#ARSCHE`, only when both sides have a code); on Instagram `#football`
 * besides. X carries at most two.
 */
export function hashtags(payload: SocialCardPayload, network: SocialNetwork): string[] {
  const { home, away } = payload;
  const match =
    home.code !== null && away.code !== null ? hashtagOf(`${home.code}${away.code}`) : null;
  const tags = [hashtagOf(payload.competition.name), match].filter((t): t is string => t !== null);
  return network === 'x' ? tags.slice(0, 2) : [...tags, '#football'];
}

/** "Premier League · Matchday 11": the competition with the page's own round label when known. */
const competitionLine = (payload: SocialCardPayload): string =>
  payload.round ? `${payload.competition.name} · ${payload.round}` : payload.competition.name;

/**
 * One plain sentence on the forecast's shape, from its own three shares
 * (T-2125): a lean to the draw, too close to call, or clear favourites; none
 * in between. Never a tip: it says what the model's figures say.
 */
function leaning(
  p: { home: number; draw: number; away: number },
  home: string,
  away: string,
): string | null {
  const ranked = (
    [
      ['home', p.home],
      ['draw', p.draw],
      ['away', p.away],
    ] as const
  )
    .slice()
    .sort((a, b) => b[1] - a[1]);
  const [top, second] = [ranked[0]!, ranked[1]!];
  if (top[1] - second[1] < CLOSE_CALL_POINTS) return 'Too close to call for the model.';
  if (top[0] === 'draw') return 'The model leans towards a draw.';
  if (top[1] >= CLEAR_FAVOURITE_PERCENT) {
    return `${top[0] === 'home' ? home : away} are clear favourites for the model.`;
  }
  return null;
}

const minuteOf = (g: SocialCardGoal): string =>
  `${g.minute}${g.added === null ? '' : `+${g.added}`}'${g.kind === 'penalty' ? ' (pen)' : g.kind === 'own_goal' ? ' (og)' : ''}`;

/** The scorers by side, "Arsenal: Saka 12', Rice 45+2'"; none when the payload does not list every goal (rule 3). */
function scorerLines(payload: SocialResultPayload, home: string, away: string): string[] {
  const goals = payload.goals;
  if (goals === null || goals === undefined || goals.length === 0) return [];
  return (['home', 'away'] as const).flatMap((side) => {
    const own = goals.filter((g) => g.side === side);
    if (own.length === 0) return [];
    return [
      `${side === 'home' ? home : away}: ${own.map((g) => `${g.player} ${minuteOf(g)}`).join(', ')}`,
    ];
  });
}

function lines(
  payload: SocialCardPayload,
  name: (team: SocialCardTeam) => string,
  detail: boolean,
): string[] {
  const home = name(payload.home);
  const away = name(payload.away);
  switch (payload.kind) {
    case 'forecast_pre_match': {
      const p = payload.percent;
      const lean = detail ? leaning(p, home, away) : null;
      return [
        `${home} v ${away}`,
        `${competitionLine(payload)} · Kick-off ${clock(payload.kick_off)} UK time`,
        '',
        `${payload.model.name} (${payload.model.version}):`,
        `${home} win ${p.home}% · Draw ${p.draw}% · ${away} win ${p.away}%`,
        ...(lean === null ? [] : [lean]),
      ];
    }
    case 'model_verdict': {
      const pick =
        payload.called === 'draw' ? 'Draw' : `${payload.called === 'home' ? home : away} win`;
      const verdict = payload.correct
        ? 'Yes: it got this one right.'
        : payload.called_percent >= CLEAR_FAVOURITE_PERCENT
          ? 'No: an upset the model did not see coming.'
          : 'No: it got this one wrong.';
      return [
        'Did the model get it right?',
        `${home} ${score(payload.score)} ${away}${payload.after_extra_time ? ' after 90 minutes' : ''} · ${competitionLine(payload)}`,
        '',
        `${payload.model.name} (${payload.model.version}) pick: ${pick} (${payload.called_percent}%)`,
        verdict,
      ];
    }
    case 'result': {
      const out = [
        `Full time: ${home} ${score(payload.score)} ${away}${payload.after_extra_time ? ' (aet)' : ''}`,
      ];
      const pens = payload.penalties;
      if (pens !== null) {
        const winner = pens.home > pens.away ? home : away;
        const [w, l] = pens.home > pens.away ? [pens.home, pens.away] : [pens.away, pens.home];
        // A stored 1–0 is the winner flag, not a score (T-2011, D-481).
        out.push(
          readShootout(pens, null)?.score === null
            ? `${winner} won on penalties`
            : `${winner} won ${w}–${l} on penalties`,
        );
      }
      out.push(competitionLine(payload));
      if (detail) {
        const scorers = scorerLines(payload, home, away);
        if (scorers.length > 0) out.push('', ...scorers);
      }
      return out;
    }
  }
}

/**
 * A post's text from its frozen payload (template v2, T-2125): the facts,
 * then the hashtags, then on X the match page's link (counted as 23) and on
 * Instagram, where a caption's link does not open, the site's name and host.
 * The fullest version that fits its network: full names with the details
 * (the forecast's shape, the scorers) and the hashtags; then the short
 * names; then without the details; then without the hashtags; null when even
 * that does not fit.
 */
export function buildBody(
  payload: SocialCardPayload,
  network: SocialNetwork,
  link: string,
): { body: string; template_version: string } | null {
  const full = (t: SocialCardTeam): string => t.name;
  const short = (t: SocialCardTeam): string => t.short_name ?? t.name;
  const tags = hashtags(payload, network).join(' ');
  const host = (() => {
    try {
      return new URL(link).host;
    } catch {
      return null;
    }
  })();
  const variants: [(t: SocialCardTeam) => string, boolean, boolean][] = [
    [full, true, true],
    [short, true, true],
    [full, false, true],
    [short, false, true],
    [full, false, false],
    [short, false, false],
  ];
  for (const [name, detail, withTags] of variants) {
    const text = lines(payload, name, detail).join('\n');
    const tail =
      network === 'x'
        ? [withTags ? tags : '', link]
        : [host === null ? '' : `Stadiomind · ${host}`, withTags ? tags : ''];
    const footer = tail.filter((l) => l !== '').join('\n');
    const body = footer === '' ? text : `${text}\n\n${footer}`;
    if (fitsNetwork(body, network))
      return { body, template_version: templateVersion(payload.kind) };
  }
  return null;
}

/**
 * A caption line a person may not touch: any figure (a percentage, a score,
 * a time, the model's version), the model's name, the verdict, the link.
 */
const PROTECTED_LINE = /\d|%|https?:\/\/|Stadiomind model|^(Yes|No):/i;
/**
 * Another prediction named in a caption (rule 6: never blended or
 * relabelled): another product, or a person's own pick or tip beside the
 * model's -- "My pick: Chelsea", "Our analyst says" (review of PR #895, round
 * 2). Counted, since the verdict's own template says "pick" once.
 */
const OTHER_PRODUCT =
  /\b(founder|founder's|community|consensus|tipsters?|tips?|picks?|predict\w*|analysts?|pundits?|experts?|my|our|we|bet|backing)\b/gi;
const otherProductCount = (text: string): number => text.match(OTHER_PRODUCT)?.length ?? 0;

/** A name as a whole word, letters of any script around it not counting as a boundary. */
const nameIn = (name: string): RegExp =>
  new RegExp(
    `(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`,
    'iu',
  );

export type CaptionRefusal =
  'text_blank' | 'too_long' | 'figures_changed' | 'other_product' | 'sensitive_text';

/**
 * A person's edit of a post's caption (review of PR #895, finding 3; rules 5
 * and 6). Only the words around the figures may change: every line of the
 * drafted text that carries a figure, the model's name, the verdict or the
 * link stays, unchanged and in order, and no such line is added; the card's
 * payload is not editable at all. The text must still fit its network, name
 * no other prediction product, and touch no sensitive topic once the match's
 * own names are taken out.
 */
export function checkCaptionEdit(
  post: { network: SocialNetwork; body: string; payload: SocialPostPayload },
  edited: string,
): Refusal<CaptionRefusal> {
  if (edited.trim() === '') return { ok: false, refusal: 'text_blank' };
  if (!fitsNetwork(edited, post.network)) return { ok: false, refusal: 'too_long' };
  const { payload } = post;
  // A weekly model check names no team (T-1937): its figures, model and link are held all the same.
  const names = isWeekPayload(payload)
    ? []
    : [payload.home, payload.away]
        .flatMap((t) => [t.name, t.short_name, t.code])
        .concat(payload.competition.name)
        .filter((n): n is string => n !== null && n.trim() !== '');
  const namePatterns = names.map(nameIn);
  // A line naming a team or the competition is held as drafted too, so the
  // headline's teams cannot be swapped and no line about a side is added
  // (review of PR #895, round 2).
  const guarded = (text: string): string[] =>
    text
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => PROTECTED_LINE.test(l) || namePatterns.some((p) => p.test(l)));
  const before = guarded(post.body);
  const after = guarded(edited);
  if (before.length !== after.length || before.some((line, i) => line !== after[i])) {
    return { ok: false, refusal: 'figures_changed' };
  }
  if (otherProductCount(edited) > otherProductCount(post.body)) {
    return { ok: false, refusal: 'other_product' };
  }
  if (sensitiveTopicsIn(withoutOwnNames(edited, { names })).length > 0) {
    return { ok: false, refusal: 'sensitive_text' };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// The daily cap (D-427 point 4): slots 1-5 of a network's Europe/London day.
// ---------------------------------------------------------------------------

/** What a post that ran out of time says of its end (`last_error`). */
export const VALIDITY_ENDED = 'its validity ended';
/** What the audit row of a post the network refused gives as its reason. */
export const NETWORK_REFUSED = 'the network refused it';

/** Nothing is published from 23:00 to 07:00, London time. */
export const QUIET_FROM_MINUTES = 23 * 60;
export const QUIET_UNTIL_MINUTES = 7 * 60;

const SLOT_MINUTES = SOCIAL_SLOT_TIMES.map((t) => timeToMinutes(t)!);

/** The Europe/London day of an instant, `YYYY-MM-DD`; the cap resets at its midnight. */
export const londonDay = (instant: Date): string => wallClock(instant, SOCIAL_TIME_ZONE).date;

/** The instants of a London day's slots, in order (slot 1 first). */
export function slotInstants(day: string): Date[] {
  const n = isoToDay(day);
  if (n === null) throw new Error(`not a day: ${day}`);
  return SLOT_MINUTES.map((m) => wallTimeToInstant(n, m, SOCIAL_TIME_ZONE));
}

/**
 * The slot a post may take now on a network, given the slots of today already
 * held: the latest slot whose time has come, if it is still free. A missed
 * slot is not caught up and nothing goes out in the quiet hours, so a day
 * never has more than `SOCIAL_DAILY_CAP` posts and fewer when fewer are due.
 */
export function dueSlot(
  now: Date,
  held: readonly number[],
): { post_day: string; slot: number } | null {
  const { date, minutes } = wallClock(now, SOCIAL_TIME_ZONE);
  if (minutes >= QUIET_FROM_MINUTES || minutes < QUIET_UNTIL_MINUTES) return null;
  if (new Set(held).size >= SOCIAL_DAILY_CAP) return null;
  let slot = 0;
  SLOT_MINUTES.forEach((m, i) => {
    if (m <= minutes) slot = i + 1;
  });
  if (slot === 0 || held.includes(slot)) return null;
  return { post_day: date, slot };
}

/**
 * What a match is ordered by, the better known first (T-2276, D-567): the
 * site's competition order for its English readers (null after every ranked
 * one), a knockout match before a league one, how many English news stories of
 * the last fortnight name either club, then the earlier kick-off. Frozen once
 * a London day (`social_day_match`), so the order does not shuffle during the
 * day; `late` is a match that joined the day after that, behind the others.
 */
export interface MatchOrder {
  late: boolean;
  competition_rank: number | null;
  knockout: boolean;
  stories: number;
  /** Null for a weekly model check, which is of no match. */
  kick_off: string | null;
}

/** How far back the news counted for a match's order goes. */
export const STORIES_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

const kickOffOf = (m: MatchOrder): number =>
  m.kick_off === null ? Number.MAX_SAFE_INTEGER : Date.parse(m.kick_off);

export const byMatchOrder = (a: MatchOrder, b: MatchOrder): number =>
  Number(a.late) - Number(b.late) ||
  (a.competition_rank ?? Number.MAX_SAFE_INTEGER) -
    (b.competition_rank ?? Number.MAX_SAFE_INTEGER) ||
  Number(b.knockout) - Number(a.knockout) ||
  b.stories - a.stories ||
  kickOffOf(a) - kickOffOf(b);

/** Round words that name a knockout tie, for a match we hold no stage of. */
const KNOCKOUT_ROUND = /\bfinals?\b|\bround of \d+\b|\bknockout\b|\bplay-?offs?\b/i;

/** Whether a match is a knockout one: by its stage, else by its round's words. */
export const isKnockout = (stageKind: string | null, round: string | null): boolean =>
  stageKind === null
    ? KNOCKOUT_ROUND.test(round ?? '')
    : stageKind === 'knockout' || stageKind === 'playoff';

export interface SocialCandidate extends MatchOrder {
  id: string;
  kind: SocialPostKind;
  /** This match's forecast went out on this network: its verdict is owed (T-2276). */
  announced: boolean;
  expires_at: string;
}

/** The verdict of a forecast already published here: we never announce one and hide how it ended. */
const isOwed = (c: SocialCandidate): boolean => c.kind === 'model_verdict' && c.announced;

/** Candidates in the order they take a slot: the verdicts owed, then the match order, then kind. */
export function rankCandidates<T extends SocialCandidate>(candidates: readonly T[]): T[] {
  return [...candidates].sort(
    (a, b) =>
      Number(isOwed(b)) - Number(isOwed(a)) ||
      byMatchOrder(a, b) ||
      SOCIAL_POST_KINDS.indexOf(a.kind) - SOCIAL_POST_KINDS.indexOf(b.kind) ||
      a.id.localeCompare(b.id),
  );
}

/**
 * The candidates that may still go out on a network's day, in order (T-2276,
 * D-567): all of them while fewer slots are held than the day's limit, and
 * past it only the verdicts owed, up to the five slots. The limit is a
 * ceiling: nothing here fills it.
 */
export function withinLimit<T extends SocialCandidate>(
  candidates: readonly T[],
  held: readonly number[],
  limit: number,
): T[] {
  const full = new Set(held).size >= limit;
  return rankCandidates(full ? candidates.filter(isOwed) : candidates);
}

/** The one post to publish now on a network and its slot, or null: never padded. */
export function nextToPublish<T extends SocialCandidate>(
  candidates: readonly T[],
  now: Date,
  held: readonly number[],
  limit: number,
): { post: T; post_day: string; slot: number } | null {
  const slot = dueSlot(now, held);
  if (slot === null) return null;
  const [post] = withinLimit(
    candidates.filter((c) => Date.parse(c.expires_at) > now.getTime()),
    held,
    limit,
  );
  return post === undefined ? null : { post, ...slot };
}

/** Statuses that never get a post: they take no place on the shortlist. */
const OFF_SHORTLIST: readonly FixtureStatus[] = [
  'postponed',
  'suspended',
  'cancelled',
  'abandoned',
  'awarded',
];

export interface ShortlistEntry extends MatchOrder {
  fixture_id: string;
  status: FixtureStatus;
  kick_off: string;
}

/**
 * The day's shortlist (T-2125): of each Europe/London day's matches, the
 * `size` best known -- `byMatchOrder`, then id, as `rankCandidates` orders
 * posts -- are the only ones drafted. A
 * postponed, suspended, cancelled, abandoned or awarded match takes no place.
 * The order is the whole day's, whatever has kicked off, so a match keeps its
 * place from its forecast to its result and the list does not shift as the
 * day goes on.
 */
export function shortlist(
  fixtures: readonly ShortlistEntry[],
  size: number = SOCIAL_SHORTLIST_SIZE,
): Set<string> {
  const byDay = new Map<string, ShortlistEntry[]>();
  for (const f of fixtures) {
    if (OFF_SHORTLIST.includes(f.status)) continue;
    const day = londonDay(new Date(f.kick_off));
    byDay.set(day, [...(byDay.get(day) ?? []), f]);
  }
  const listed = new Set<string>();
  for (const day of byDay.values()) {
    day
      .sort((a, b) => byMatchOrder(a, b) || a.fixture_id.localeCompare(b.fixture_id))
      .slice(0, size)
      .forEach((f) => listed.add(f.fixture_id));
  }
  return listed;
}

// ---------------------------------------------------------------------------
// Whether a network can be posted to (T-2276, D-567).
// ---------------------------------------------------------------------------

export interface NetworkState {
  /** Null: ready. */
  reason: SocialNotReadyReason | null;
  since: Date;
  checked_at: Date;
}

/** The publisher could not be asked: no word on the channel either way. */
export const NO_ANSWER: readonly (SocialNotReadyReason | null)[] = ['paused', 'channel_unread'];
const CHANNEL_FAULTS: readonly (SocialNotReadyReason | null)[] = [
  'channel_none',
  'channel_many',
  'channel_paused',
];

/**
 * A network's state after an answer, and whether it changed (what is logged,
 * once). `since` is kept while the state stands. A question the publisher did
 * not answer leaves a known fault of the channel as it was, `since` and last
 * look included: it says nothing about it.
 */
export function nextNetworkState(
  before: NetworkState | null,
  reason: SocialNotReadyReason | null,
  now: Date,
): { state: NetworkState; changed: boolean } {
  if (before !== null && NO_ANSWER.includes(reason) && CHANNEL_FAULTS.includes(before.reason)) {
    return { state: before, changed: false };
  }
  if (before !== null && before.reason === reason) {
    const checked_at = now > before.checked_at ? now : before.checked_at;
    return { state: { ...before, checked_at }, changed: false };
  }
  return { state: { reason, since: now, checked_at: now }, changed: true };
}

// ---------------------------------------------------------------------------
// The state machine (mirrors the trigger `social_post_guard`).
// ---------------------------------------------------------------------------

export const SOCIAL_TRANSITIONS: Readonly<Record<SocialPostState, readonly SocialPostState[]>> = {
  pending_approval: ['approved', 'rejected', 'expired', 'superseded'],
  approved: ['publishing', 'pending_approval', 'rejected', 'expired', 'superseded'],
  publishing: ['published', 'refused', 'unknown'],
  refused: ['publishing', 'pending_approval', 'rejected', 'expired', 'superseded'],
  unknown: ['published', 'refused'],
  published: [],
  rejected: [],
  expired: [],
  superseded: [],
};

export const canMove = (from: SocialPostState, to: SocialPostState): boolean =>
  SOCIAL_TRANSITIONS[from].includes(to);

// ---------------------------------------------------------------------------
// Approval and automation (D-427 point 6, the maintainer's answers of 2026-11-15).
// ---------------------------------------------------------------------------

export interface ApprovalFacts {
  level: SocialAutomationLevel;
  sensitive: boolean;
  origin: SocialPostOrigin;
  edited: boolean;
  /** The kill switch is on. */
  stopped: boolean;
}

/** Who approves a new post: the job, only for an automatic kind's clean template post; otherwise a person. */
export function approver(facts: ApprovalFacts): typeof SOCIAL_AUTOMATION_ACTOR | 'person' {
  return facts.level === 'automatic' &&
    !facts.sensitive &&
    facts.origin === 'template' &&
    !facts.edited &&
    !facts.stopped
    ? SOCIAL_AUTOMATION_ACTOR
    : 'person';
}

export type Refusal<R extends string> =
  { ok: true } | { ok: false; refusal: R; gates?: SocialGate[] };

/**
 * A console person's approval: either account, a post still waiting, and its
 * gates passing now. A caption a person edited is approved by the other
 * person (T-2109, sec-2026-11-19-08, the maintainer's answer of 2026-12-12):
 * `editedBy` is the editor's id, null for a post nobody edited, which either
 * account approves as before.
 */
export function checkPersonApproval(
  state: SocialPostState,
  gates: SocialGateCheck,
  approverId: string,
  editedBy: string | null = null,
): Refusal<'not_waiting' | 'gates_failed' | 'second_person_required'> {
  if (state !== 'pending_approval') return { ok: false, refusal: 'not_waiting' };
  if (editedBy !== null && editedBy === approverId) {
    return { ok: false, refusal: 'second_person_required' };
  }
  if (!gates.passed) return { ok: false, refusal: 'gates_failed', gates: gates.failed };
  return { ok: true };
}

const hasReason = (reason: string): boolean => reason.trim() !== '';

/**
 * Whether a post the job approved goes back to a person: once its kind is no
 * longer automatic or publishing is stopped, an `approved` or `refused` post
 * the job approved is not published by the job (the database refuses the
 * claim too); it waits for a person again, its approval withdrawn.
 */
export function backToPerson(
  post: { state: SocialPostState; approved_by_name: string | null },
  kind: { level: SocialAutomationLevel; stopped: boolean },
): boolean {
  return (
    post.approved_by_name === SOCIAL_AUTOMATION_ACTOR &&
    (post.state === 'approved' || post.state === 'refused') &&
    (kind.level !== 'automatic' || kind.stopped)
  );
}

/** A rejection: either account, a post not yet claimed (waiting, approved or refused), and a reason. */
export function checkRejection(
  state: SocialPostState,
  reason: string,
): Refusal<'not_waiting' | 'reason_required'> {
  if (!canMove(state, 'rejected')) return { ok: false, refusal: 'not_waiting' };
  if (!hasReason(reason)) return { ok: false, refusal: 'reason_required' };
  return { ok: true };
}

/** The kill switch: either console account stops or resumes publishing, with a reason. */
export function checkSwitch(
  stopped: boolean,
  to: boolean,
  reason: string,
): Refusal<'no_change' | 'reason_required'> {
  if (stopped === to) return { ok: false, refusal: 'no_change' };
  if (!hasReason(reason)) return { ok: false, refusal: 'reason_required' };
  return { ok: true };
}

export const isEligible = (cleanRun: number): boolean => cleanRun >= SOCIAL_ELIGIBLE_RUN;

/**
 * A level change by a person. The maintainer (`console_user.owner`) only, both
 * ways; raising only from eligible (14 clean in a row) and only while
 * publishing runs; a reason always. The console answers `not_owner` 403 and
 * `not_eligible` and `stopped` 409.
 */
export function checkLevelChange(change: {
  owner: boolean;
  from: SocialAutomationLevel;
  to: SocialAutomationLevel;
  clean_run: number;
  stopped: boolean;
  reason: string;
}): Refusal<'not_owner' | 'no_change' | 'not_eligible' | 'stopped' | 'reason_required'> {
  if (!change.owner) return { ok: false, refusal: 'not_owner' };
  if (change.from === change.to) return { ok: false, refusal: 'no_change' };
  if (change.to === 'automatic' && !isEligible(change.clean_run)) {
    return { ok: false, refusal: 'not_eligible' };
  }
  if (change.to === 'automatic' && change.stopped) return { ok: false, refusal: 'stopped' };
  if (!hasReason(change.reason)) return { ok: false, refusal: 'reason_required' };
  return { ok: true };
}

export interface AutomationState {
  level: SocialAutomationLevel;
  clean_run: number;
}

/**
 * What happens to a kind's run. A clean post is one approved with no edit and
 * published with no error: only `published` with `edited: false` counts.
 * - `edited`, `rejected`, `publish_error` (refused, or unanswered for an hour)
 *   reset the run; no answer alone changes nothing until the post is settled (D-660);
 * - `publish_error` and `kill_switch` lower an automatic kind to `approval`;
 * - `kill_switch` keeps the run: the kind stays eligible and the maintainer
 *   may raise it again once publishing resumes.
 */
export type RunEvent =
  | { type: 'published'; edited: boolean }
  | { type: 'edited' }
  | { type: 'rejected' }
  | { type: 'publish_error' }
  | { type: 'kill_switch' };

/** A lowering by the job, to be written as a `console_audit` row (`social.level`, actor `automation`). */
export interface Lowering {
  action: 'social.level';
  actor_name: typeof SOCIAL_AUTOMATION_ACTOR;
  reason: string;
  previous: AutomationState;
  next: AutomationState;
}

export function afterEvent(
  state: AutomationState,
  event: RunEvent,
): { next: AutomationState; became_eligible: boolean; lowered: Lowering | null } {
  let run = state.clean_run;
  let level = state.level;
  let reason: string | null = null;
  switch (event.type) {
    case 'published':
      run = event.edited ? 0 : run + 1;
      break;
    case 'edited':
    case 'rejected':
      run = 0;
      break;
    case 'publish_error':
      run = 0;
      if (level === 'automatic') reason = 'publishing error';
      break;
    case 'kill_switch':
      if (level === 'automatic') reason = 'kill switch';
      break;
  }
  if (reason !== null) level = 'approval';
  const next = { level, clean_run: run };
  return {
    next,
    became_eligible: !isEligible(state.clean_run) && isEligible(run),
    lowered:
      reason === null
        ? null
        : {
            action: 'social.level',
            actor_name: SOCIAL_AUTOMATION_ACTOR,
            reason,
            previous: { ...state },
            next,
          },
  };
}
