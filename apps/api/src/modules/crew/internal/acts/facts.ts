import type {
  CompetitionContext,
  ContextStanding,
  FormResult,
  ScoreCard,
  ScoreLine,
} from '@fmip/contracts';
import type { Moment } from '../moment';
import type { CrewLanguage } from '../persona';
import { persianDigits } from '../words';
import type { Pick, TwoSides } from './pick';

/**
 * What the crew knows of a match, in lines for the model (T-2457, D-658): the
 * two rows of the table, as every reader sees them. Never a forecast, an
 * analysis or the community's split: its words are not to pass them on as its own.
 */
export async function tableOf(moment: Moment, fixture: string): Promise<TwoSides> {
  const { table } = await moment.see<CompetitionContext>({
    route: 'GET /fixtures/:id/competition-context',
    params: { id: fixture },
    query: { locale: moment.persona.language },
  });
  return { home: table?.data?.home ?? null, away: table?.data?.away ?? null };
}

const RESULTS = {
  en: { W: 'won', D: 'drew', L: 'lost' },
  fa: { W: 'برد', D: 'مساوی', L: 'باخت' },
} as const;

/**
 * The last results as the site has them, the newest first, counted: a model
 * that has to count them itself miscounts, and reads them the wrong way round.
 */
function lastOf(language: CrewLanguage, form: readonly FormResult[]): string {
  const [newest] = form;
  if (newest === undefined) return '';
  const words = RESULTS[language];
  const changed = form.findIndex((one) => one !== newest);
  const run = changed === -1 ? form.length : changed;
  const tally = (['W', 'D', 'L'] as const)
    .map((one) => [form.filter((result) => result === one).length, words[one]] as const)
    .filter(([times]) => times > 0);
  if (language === 'fa')
    return (
      `؛ در ${form.length} بازی آخرش ${tally.map(([times, word]) => `${times} ${word}`).join('، ')}؛ ` +
      (run > 1 ? `${run} بازی آخرش پشت سر هم ${words[newest]}` : `بازی آخرش: ${words[newest]}`)
    );
  return (
    `; of its last ${form.length} it ${tally.map(([times, word]) => `${word} ${times}`).join(', ')}; it ` +
    (run > 1 ? `${words[newest]} its latest ${run} in a row` : `${words[newest]} the latest`)
  );
}

/** The points stand first: a place before them is read as points (T-2488). */
function row(language: CrewLanguage, name: string, side: ContextStanding): string {
  return (
    (language === 'fa'
      ? `${name}: ${side.points} امتیاز از ${side.played} بازی، رتبه‌ی ${side.position} جدول`
      : `${name}: ${side.points} points from ${side.played} matches, place ${side.position} in the table`) +
    lastOf(language, side.form)
  );
}

/** Between the two, worked out here: a model that subtracts is wrong one time in two. */
function gap(language: CrewLanguage, home: string, away: string, sides: TwoSides): string | null {
  if (sides.home === null || sides.away === null) return null;
  const more = sides.home.points - sides.away.points;
  if (more === 0) return language === 'fa' ? 'دو تیم هم‌امتیازند' : 'The two are level on points';
  const ahead = more > 0 ? home : away;
  const by = Math.abs(more);
  return language === 'fa'
    ? `فاصله‌ی دو تیم: ${by} امتیاز، به سود ${ahead}`
    : `Between them: ${by} ${by === 1 ? 'point' : 'points'}, ${ahead} ahead`;
}

/** Who has the better of a score, said beside it: read off two figures, it is as often the other. */
function better(language: CrewLanguage, match: ScoreCard, score: ScoreLine, over: boolean): string {
  const more = score.home - score.away;
  if (more === 0) return language === 'fa' ? ' (مساوی)' : ' (level)';
  const { name } = more > 0 ? match.home : match.away;
  if (over) return language === 'fa' ? ` (برد ${name})` : ` (${name} won)`;
  const by = Math.abs(more);
  return language === 'fa' ? ` (${name} ${by} گل جلو)` : ` (${name} lead by ${by})`;
}

/** Persian lines have Persian figures, so that the model writes them too. */
const inItsFigures = (language: CrewLanguage, line: string): string =>
  language === 'fa' ? persianDigits(line) : line;

/**
 * How the match stands, for every status the site has (rules 3 and 4): what it
 * does not know is said, and a live score that has stopped moving is not told.
 */
function standingOf(language: CrewLanguage, match: ScoreCard): string {
  const { home, away, scores, status, minute, freshness } = match;
  const say = (en: string, fa: string): string => (language === 'fa' ? fa : en);
  const line = ({ home: h, away: a }: ScoreLine): string =>
    say(`${home.name} ${h}, ${away.name} ${a}`, `${home.name} ${h}، ${away.name} ${a}`);
  const now = (one: ScoreLine): string => line(one) + better(language, match, one, false);
  const score = scores.current ?? scores.full_time;
  switch (status) {
    case 'scheduled':
      return freshness === null && match.ever_in_play !== true
        ? say('It has not started', 'هنوز شروع نشده است')
        : say(
            'It should have started; the site has no news of it yet',
            'باید شروع شده باشد؛ سایت هنوز خبری از آن ندارد',
          );
    case 'live': {
      if (score === null || freshness === 'stale')
        return say(
          'Being played; the site has no fresh score of it',
          'در جریان است؛ سایت نتیجه‌ی تازه‌ای از آن ندارد',
        );
      if (match.at_half_time === true)
        return say(`Half-time: ${now(score)}`, `بین دو نیمه است: ${now(score)}`);
      return minute === null
        ? say(`Being played: ${now(score)}`, `در جریان است: ${now(score)}`)
        : say(
            `Being played, minute ${minute}: ${now(score)}`,
            `در جریان است، دقیقه‌ی ${minute}: ${now(score)}`,
          );
    }
    case 'finished':
      if (score === null)
        return say(
          'Finished; the site does not have its score',
          'تمام شده است؛ سایت نتیجه‌ی آن را ندارد',
        );
      return (
        say(`Finished: ${line(score)}`, `تمام شد: ${line(score)}`) +
        better(language, match, score, true) +
        (scores.penalties === null
          ? ''
          : say(
              `; decided on penalties: ${line(scores.penalties)}${better(language, match, scores.penalties, true)}`,
              `؛ با ضربه‌های پنالتی تمام شد: ${line(scores.penalties)}${better(language, match, scores.penalties, true)}`,
            ))
      );
    case 'postponed':
      return say('It was put off to another day', 'به روز دیگری افتاده است');
    case 'suspended':
      return say('Play was stopped and has not gone on', 'بازی متوقف شده و ادامه پیدا نکرده است');
    case 'cancelled':
      return say('It was called off', 'لغو شده است');
    case 'abandoned':
      return say('It was broken off and not finished', 'نیمه‌کاره رها شده است');
    case 'awarded':
      return say(
        'Its result was decided at a desk, not on the pitch',
        'نتیجه‌اش پشت میز تعیین شده است، نه در زمین',
      );
  }
}

/** The match in a few lines; names are the site's, in the persona's language where it has them. */
export function matchFacts(language: CrewLanguage, match: ScoreCard, sides: TwoSides): string[] {
  const { home, away, competition } = match;
  const lines = [
    language === 'fa'
      ? `بازی: ${home.name} میزبان، ${away.name} مهمان، ${competition.name}`
      : `Match: ${home.name} at home to ${away.name}, ${competition.name}`,
    standingOf(language, match),
  ];
  // The site has the table as it stood before kick-off: once the match counts in it, or is off, that is an old one.
  if (match.status === 'scheduled' || match.status === 'live') {
    if (sides.home !== null) lines.push(row(language, home.name, sides.home));
    if (sides.away !== null) lines.push(row(language, away.name, sides.away));
    const between = gap(language, home.name, away.name, sides);
    if (between !== null) lines.push(between);
  }
  return lines.map((one) => inItsFigures(language, one));
}

/** Its own pick of the match, so that its words are about it. */
export function pickFact(language: CrewLanguage, match: ScoreCard, pick: Pick): string {
  const { home, away } = match;
  const { score, outcome } = pick;
  const result = `${score.home}-${score.away}`;
  if (language === 'fa')
    return inItsFigures(
      language,
      outcome === 'draw'
        ? `پیش‌بینی خودت: مساوی، ${result}`
        : `پیش‌بینی خودت: برد ${(outcome === 'home' ? home : away).name}، ${home.name} ${score.home} و ${away.name} ${score.away}`,
    );
  return outcome === 'draw'
    ? `Your own pick: a draw, ${result}`
    : `Your own pick: ${(outcome === 'home' ? home : away).name} to win, ${home.name} ${score.home}, ${away.name} ${score.away}`;
}
