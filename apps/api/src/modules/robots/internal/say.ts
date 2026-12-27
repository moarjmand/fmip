import type { MatchFacts } from './facts';
import { form, FORM_MATCHES, strengthGap } from './rules';
import { type Figure, type Leaning, SENTENCES, type Sentence } from './sentences';

/** What a robot says of one pick: which sentence, and how it reads in each language. */
export interface Said {
  sentence: string;
  en: string;
  fa: string;
}

/** The figures a sentence may hold, worked out of the facts; null where a fact is missing. */
export function figuresOf(facts: MatchFacts): Record<Figure, number | null> {
  const points = (value: number | null): number | null =>
    value === null ? null : Math.round(value * FORM_MATCHES);
  return {
    home_points: points(form(facts.home)),
    away_points: points(form(facts.away)),
    home_rank: facts.home.rank,
    away_rank: facts.away.rank,
    home_strength: Math.round(facts.home.strength),
    away_strength: Math.round(facts.away.strength),
    // Down, not to the nearest: 39.6 read as 40 would not be "under forty".
    gap: Math.floor(Math.abs(strengthGap(facts))),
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
 * said within the week (`used`): it is quiet rather than repeat itself. On
 * neutral ground it is quiet too, since the sentences speak of hosts and
 * visitors. Which of those left is the match's own doing, so the same match
 * gives the same.
 */
export function say(
  robot: string,
  pick: { home: number; away: number },
  facts: MatchFacts,
  used: ReadonlySet<string>,
): Said | null {
  if (facts.neutral) return null;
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
