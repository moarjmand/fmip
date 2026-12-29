import type { CompetitionContext, ContextStanding, ScoreCard } from '@fmip/contracts';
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

const RESULTS = { W: 'برد', D: 'مساوی', L: 'باخت' } as const;

function row(language: CrewLanguage, name: string, side: ContextStanding): string {
  const form = side.form.slice(-5);
  return language === 'fa'
    ? `${name}: رتبه‌ی ${side.position}، ${side.points} امتیاز از ${side.played} بازی` +
        (form.length === 0 ? '' : `، نتیجه‌های آخر: ${form.map((one) => RESULTS[one]).join('، ')}`)
    : `${name}: place ${side.position}, ${side.points} points from ${side.played} matches` +
        (form.length === 0 ? '' : `, last results ${form.join(' ')}`);
}

/** The match in a few lines; names are the site's, in the persona's language where it has them. */
export function matchFacts(language: CrewLanguage, match: ScoreCard, sides: TwoSides): string[] {
  const { home, away, competition, scores, status, minute } = match;
  const score = scores.current ?? scores.full_time;
  const fa = language === 'fa';
  const lines = [
    fa
      ? `بازی: ${home.name} میزبان، ${away.name} مهمان، ${competition.name}`
      : `Match: ${home.name} at home to ${away.name}, ${competition.name}`,
  ];
  if (score !== null && status === 'finished')
    lines.push(
      fa
        ? `تمام شد: ${home.name} ${score.home}، ${away.name} ${score.away}`
        : `Finished: ${home.name} ${score.home}, ${away.name} ${score.away}`,
    );
  else if (score !== null && status === 'live')
    lines.push(
      fa
        ? `در جریان است، دقیقه‌ی ${minute ?? 0}: ${home.name} ${score.home}، ${away.name} ${score.away}`
        : `Being played, minute ${minute ?? 0}: ${home.name} ${score.home}, ${away.name} ${score.away}`,
    );
  else lines.push(fa ? 'هنوز شروع نشده است' : 'It has not started');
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
