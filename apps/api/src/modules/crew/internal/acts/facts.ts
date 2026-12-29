import type {
  CompetitionContext,
  ContextStanding,
  FormResult,
  ScoreCard,
  ScoreLine,
} from '@fmip/contracts';
import type { Moment } from '../moment';
import type { CrewLanguage } from '../persona';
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
      `؛ در ${form.length} بازی آخرش ${tally.map(([times, word]) => `${times} ${word}`).join('، ')}، تازه‌ترین نتیجه: ${words[newest]}` +
      (run > 1 ? ` (${run} بار پشت سر هم)` : '')
    );
  return (
    `; of its last ${form.length} it ${tally.map(([times, word]) => `${word} ${times}`).join(', ')}; it ${words[newest]} the latest` +
    (run > 1 ? ` (${run} in a row)` : '')
  );
}

function row(language: CrewLanguage, name: string, side: ContextStanding): string {
  return (
    (language === 'fa'
      ? `${name}: رتبه‌ی ${side.position}، ${side.points} امتیاز از ${side.played} بازی`
      : `${name}: place ${side.position}, ${side.points} points from ${side.played} matches`) +
    lastOf(language, side.form)
  );
}

/**
 * How the match stands, for every status the site has (rules 3 and 4): what it
 * does not know is said, and a live score that has stopped moving is not told.
 */
function standingOf(language: CrewLanguage, match: ScoreCard): string {
  const { home, away, scores, status, minute, freshness } = match;
  const say = (en: string, fa: string): string => (language === 'fa' ? fa : en);
  const line = ({ home: h, away: a }: ScoreLine): string =>
    say(`${home.name} ${h}, ${away.name} ${a}`, `${home.name} ${h}، ${away.name} ${a}`);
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
        return say(`Half-time: ${line(score)}`, `بین دو نیمه است: ${line(score)}`);
      return minute === null
        ? say(`Being played: ${line(score)}`, `در جریان است: ${line(score)}`)
        : say(
            `Being played, minute ${minute}: ${line(score)}`,
            `در جریان است، دقیقه‌ی ${minute}: ${line(score)}`,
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
        (scores.penalties === null
          ? ''
          : say(
              `; decided on penalties: ${line(scores.penalties)}`,
              `؛ با ضربه‌های پنالتی تمام شد: ${line(scores.penalties)}`,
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
  if (sides.home !== null) lines.push(row(language, home.name, sides.home));
  if (sides.away !== null) lines.push(row(language, away.name, sides.away));
  return lines;
}

/** Its own pick of the match, so that its words are about it. */
export function pickFact(language: CrewLanguage, match: ScoreCard, pick: Pick): string {
  const { home, away } = match;
  const { score, outcome } = pick;
  const result = `${score.home}-${score.away}`;
  if (language === 'fa')
    return outcome === 'draw'
      ? `پیش‌بینی خودت: مساوی، ${result}`
      : `پیش‌بینی خودت: برد ${(outcome === 'home' ? home : away).name}، ${home.name} ${score.home} و ${away.name} ${score.away}`;
  return outcome === 'draw'
    ? `Your own pick: a draw, ${result}`
    : `Your own pick: ${(outcome === 'home' ? home : away).name} to win, ${home.name} ${score.home}, ${away.name} ${score.away}`;
}
