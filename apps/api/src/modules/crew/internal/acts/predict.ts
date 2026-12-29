import {
  MAX_EXPLANATION_LENGTH,
  type OwnPredictionHistoryResponse,
  type PredictionResponse,
  type ScoreLine,
  type SubmitPredictionRequest,
} from '@fmip/contracts';
import { CrewSawError, type Doer, type Moment } from '../moment';
import { matchFacts, pickFact, tableOf } from './facts';
import { inItsOrder, matchesFrom } from './matches';
import { type Pick, pickFor } from './pick';

/** What one of the crew predicts (T-2457, D-658): a member's pick, never one of the twelve's. */

/** Its pick of a match, or null when it has none; the site answers 404 for that. */
async function own(moment: Moment, fixtureId: string): Promise<PredictionResponse | null> {
  const route = 'GET /fixtures/:fixtureId/prediction';
  const answer = await moment.ask({ route, params: { fixtureId } });
  if (answer.status === 404) return null;
  if (answer.status !== 200) throw new CrewSawError(route, answer);
  return answer.body as PredictionResponse;
}

const asked = (fixtureId: string, pick: Pick, explanation: string | null) => ({
  route: 'PUT /fixtures/:fixtureId/prediction',
  params: { fixtureId },
  body: { ...pick, explanation } satisfies SubmitPredictionRequest,
});

/** Kick-off may come between the look and the pick, and an hour has its ceiling. */
const REFUSALS = ['locked', 'rate_limited'] as const;

/** A match about to begin is left alone: the lock would be a matter of seconds. */
const SOON_MS = 5 * 60_000;
const looksAt = 4;
/** One pick in three says why: the model's calls are few. */
const SAYS_WHY = 0.35;

export const predict: Doer = async (moment) => {
  const from = moment.now.getTime() + SOON_MS;
  const open = (await matchesFrom(moment, 2)).filter(
    (match) => match.status === 'scheduled' && Date.parse(match.kickoff_at) > from,
  );
  for (const match of inItsOrder(moment, open).slice(0, looksAt)) {
    if ((await own(moment, match.id)) !== null) continue;
    const sides = await tableOf(moment, match.id);
    const pick = pickFor(moment.persona.lean, sides, moment.roll);
    const written =
      moment.roll() < SAYS_WHY
        ? await moment.say({
            place: 'prediction_reason',
            max: MAX_EXPLANATION_LENGTH,
            facts: [
              ...matchFacts(moment.persona.language, match, sides),
              pickFact(moment.persona.language, match, pick),
            ],
          })
        : null;
    // A pick stands without a reason: when no text passed, it is made all the same.
    const words = written?.ok === true ? written.words : undefined;
    return {
      target: { fixture: match.id },
      act: {
        request: asked(match.id, pick, words?.said ?? null),
        expects: REFUSALS,
        made: (body) => ({ prediction: (body as PredictionResponse).prediction.id }),
        look: async () => {
          const kept = (await own(moment, match.id))?.prediction.latest;
          return (
            kept?.outcome === pick.outcome &&
            kept.confidence === pick.confidence &&
            kept.explanation === (words?.said ?? null)
          );
        },
        ...(words === undefined ? {} : { words }),
      },
    };
  }
  return { skip: open.length === 0 ? 'no_match' : 'predicted_already' };
};

const same = (one: ScoreLine | null, other: ScoreLine): boolean =>
  one?.home === other.home && one.away === other.away;

/** Nobody changes a mind more often than this over one match. */
const VERSIONS = 3;

export const changePrediction: Doer = async (moment) => {
  const { items } = await moment.see<OwnPredictionHistoryResponse>({
    route: 'GET /me/predictions',
    query: { limit: '20', offset: '0' },
  });
  const from = moment.now.getTime() + SOON_MS;
  const [item] = items.filter(
    ({ fixture, prediction }) =>
      Date.parse(fixture.kickoff_at) > from && prediction.latest.version_number < VERSIONS,
  );
  if (item === undefined) return { skip: 'no_open_pick' };
  const { fixture, prediction } = item;
  const sides = await tableOf(moment, fixture.id);
  const pick = pickFor(moment.persona.lean, sides, moment.roll);
  const { latest } = prediction;
  if (latest.outcome === pick.outcome && same(latest.score, pick.score))
    return { skip: 'keeps_its_pick' };
  const next = latest.version_number + 1;
  return {
    target: { fixture: fixture.id },
    act: {
      request: asked(fixture.id, pick, null),
      expects: REFUSALS,
      made: (body) => ({ prediction: (body as PredictionResponse).prediction.id }),
      look: async () => (await own(moment, fixture.id))?.prediction.latest.version_number === next,
    },
  };
};
