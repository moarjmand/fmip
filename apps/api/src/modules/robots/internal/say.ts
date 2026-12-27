import type { MatchFacts } from './facts';
import {
  chances,
  CHANCES_MATCHES,
  drawish,
  form,
  lastTen,
  meetingWins,
  rest,
  strengthGap,
  UPSET_GAP,
} from './rules';
import { type Figure, type Leaning, SENTENCES, type Sentence } from './sentences';

/** What a robot says of one pick: which sentence, and how it reads in each language. */
export interface Said {
  sentence: string;
  en: string;
  fa: string;
}

/** The figures a sentence may hold, worked out of the facts; null where a fact is missing. */
export function figuresOf(facts: MatchFacts): Record<Figure, number | null> {
  const strengths = strengthGap(facts);
  // Down, not to the nearest: 39.6 read as 40 would not be "under forty".
  const gap = strengths === null ? null : Math.floor(Math.abs(strengths));
  const [ten, theirTen] = [lastTen(facts.home), lastTen(facts.away)];
  const [made, theyMade] = [chances(facts.home), chances(facts.away)];
  /** Hundredths over the six, as goals a match to one decimal place. */
  const aMatch = (hundredths: number | undefined): number | null =>
    hundredths === undefined ? null : Math.round(hundredths / CHANCES_MATCHES / 10) / 10;
  const wins = meetingWins(facts);
  const { often, close } = drawish(facts);
  return {
    home_points: form(facts.home),
    away_points: form(facts.away),
    home_rank: facts.home.rank,
    away_rank: facts.away.rank,
    home_strength: Math.round(facts.home.strength),
    away_strength: Math.round(facts.away.strength),
    gap,
    home_scored: ten?.scored ?? null,
    away_scored: theirTen?.scored ?? null,
    home_let_in: ten?.conceded ?? null,
    away_let_in: theirTen?.conceded ?? null,
    many_draws: often ? ten!.draws + theirTen!.draws : null,
    close_gap: close ? gap : null,
    // Up here: a gap of 150.4 is over a hundred and fifty, and 150 would not be.
    wide_gap:
      strengths !== null && Math.abs(strengths) > UPSET_GAP
        ? Math.ceil(Math.abs(strengths))
        : null,
    home_rest: rest(facts.home, facts),
    away_rest: rest(facts.away, facts),
    meetings: facts.meetings.length,
    home_wins: wins.home,
    away_wins: wins.away,
    home_xg: aMatch(made?.made),
    home_xga: aMatch(made?.allowed),
    away_xg: aMatch(theyMade?.made),
    away_xga: aMatch(theyMade?.allowed),
  };
}

const PERSIAN = new Intl.NumberFormat('fa-IR', { useGrouping: false });

/** The sentence with its figures in, or null when one of them is missing. */
function read(sentence: Sentence, figures: Record<Figure, number | null>): Said | null {
  const fill = (text: string, digits: (value: number) => string): string | null => {
    let whole = true;
    const filled = text.replace(/\{([a-z_]+)\}/g, (_, name: Figure) => {
      const value = figures[name];
      if (value === null) whole = false;
      return value === null ? '' : digits(value);
    });
    return whole ? filled : null;
  };
  const en = fill(sentence.en, String);
  const fa = fill(sentence.fa, (value) => PERSIAN.format(value));
  return en === null || fa === null ? null : { sentence: sentence.key, en, fa };
}

/**
 * What the robot says of this pick, or null when every sentence that fits was
 * said within the week (`used`): it is quiet rather than repeat itself. It is
 * quiet too unless the match is known to be on the home side's ground, since
 * the sentences speak of hosts and visitors. Which of those left is the
 * match's own doing, so the same match gives the same.
 */
export function say(
  robot: string,
  pick: { home: number; away: number },
  facts: MatchFacts,
  used: ReadonlySet<string>,
): Said | null {
  if (facts.at_home !== true) return null;
  const leaning: Leaning =
    pick.home > pick.away ? 'home' : pick.home < pick.away ? 'away' : 'level';
  const figures = figuresOf(facts);
  const left = (SENTENCES[robot] ?? [])
    .filter((one) => (one.for === leaning || one.for === 'any') && !used.has(one.key))
    .map((one) => read(one, figures))
    .filter((one) => one !== null);
  if (left.length === 0) return null;
  let place = 0;
  for (const letter of facts.fixture_id) place = (place * 31 + letter.charCodeAt(0)) % 1_000_003;
  return left[place % left.length]!;
}
