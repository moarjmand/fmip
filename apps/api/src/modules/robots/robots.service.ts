import { Injectable, Logger } from '@nestjs/common';
import type { PredictionOutcome } from '@fmip/contracts';
import { PredictionsService } from '../predictions/predictions.service';
import { StandingsService } from '../standings/standings.service';
import type { MatchFacts } from './internal/facts';
import {
  type ActingRobot,
  MATCHES_A_DAY,
  type OwedMatch,
  RobotsStore,
} from './internal/robots-store';
import { type Pick, RULES } from './internal/rules';
import { say } from './internal/say';
import { type Strength, strengths, UNSEEN } from './internal/strength';

/** Matches a tick: with a tick every ten minutes, eighteen an hour a robot. */
export const MATCHES_A_TICK = 3;
/** Matches a tick may write down as missed: no pick is made of them, so they wait for nothing. */
const LATE_A_TICK = 40;

export interface RobotsTickReport {
  /** Those answered in time. */
  matches: number;
  picked: number;
  passed: number;
  missed: number;
}

/**
 * The robots' work (T-2361, D-610 points 4 and 5): for each match that comes
 * up, the facts are gathered once and kept, and every acting robot's rule
 * answers on them, once: a pick, through the members' own service and lock, or
 * a pass with its reason. A match nobody answered on in time is written down
 * as missed, never predicted late.
 *
 * One robot or one match that fails stops no other: the tick does the rest,
 * and only then fails, so that the watchdog sees it.
 */
@Injectable()
export class RobotsService {
  private readonly log = new Logger('Robots');
  private clock: () => Date = () => new Date();

  constructor(
    private readonly store: RobotsStore,
    private readonly predictions: PredictionsService,
    private readonly standings: StandingsService,
  ) {}

  /** For specs. */
  setClock(clock: () => Date): void {
    this.clock = clock;
  }

  async tick(): Promise<RobotsTickReport> {
    const report: RobotsTickReport = { matches: 0, picked: 0, passed: 0, missed: 0 };
    const acting = await this.store.acting();
    if (acting.length === 0) return report;
    const now = this.clock();
    const failures: string[] = [];
    // Each on its own line of the log: the job's failure has room for the first few.
    const failed = (line: string): void => {
      failures.push(line);
      this.log.error(line);
    };
    const trying = async (what: string, work: () => Promise<void>): Promise<void> => {
      try {
        await work();
      } catch (error: unknown) {
        failed(`${what}: ${error instanceof Error ? error.message : String(error)}`);
      }
    };

    // A pick is kept under a version of the rule, so it is made by that version or not at all.
    const able = acting.filter(({ name, version }) => {
      const here = RULES[name]?.version;
      if (here !== version)
        failed(`${name}: its rule is version ${version}, this code has ${here ?? 'none'}`);
      return here === version;
    });
    const idsOf = (robots: ActingRobot[]): string[] => robots.map((robot) => robot.id);

    // Worked out once a tick, and only when some match needs it; one that failed is not asked again.
    let strong: Promise<Map<string, Strength>> | null = null;
    // More than a tick's worth: a match that fails again and again holds up none after it.
    for (const match of await this.store.owed(idsOf(able), now, 2 * MATCHES_A_DAY)) {
      if (report.matches === MATCHES_A_TICK) break;
      await trying(match.fixture_id, async () => {
        let kept = await this.store.factsOf(match.fixture_id);
        if (kept === null) {
          strong ??= this.store.results(now).then(strengths);
          kept = await this.store.keepFacts(await this.gather(match, now, await strong));
        }
        const { id, facts } = kept;
        // Turned round after they looked (T-2392): the facts name the other side first.
        const turned = facts.home_team_id !== match.home_team_id;
        let answered = 0;
        for (const robot of able.filter((one) => match.robot_ids.includes(one.id)))
          await trying(`${robot.name} on ${match.fixture_id}`, async () => {
            report[
              turned
                ? await this.unanswered(robot, match.fixture_id, 'sides_turned')
                : await this.answer(robot, { id, facts }, now)
            ] += 1;
            answered += 1;
          });
        if (answered > 0) report.matches += 1;
      });
    }
    for (const match of await this.store.late(idsOf(acting), now, LATE_A_TICK))
      for (const robot of acting.filter((one) => match.robot_ids.includes(one.id)))
        await trying(`${robot.name} late on ${match.fixture_id}`, async () => {
          report[await this.unanswered(robot, match.fixture_id, 'late')] += 1;
        });

    if (report.picked + report.passed + report.missed > 0)
      this.log.log('answered', { event: 'robots.tick', ...report });
    if (failures.length > 0)
      throw new Error(`${failures.length} failure(s): ${failures.slice(0, 5).join('; ')}`);
    return report;
  }

  private async gather(
    match: OwedMatch,
    now: Date,
    strong: ReadonlyMap<string, Strength>,
  ): Promise<MatchFacts> {
    const teams = [match.home_team_id, match.away_team_id];
    const [recent, last, meetings, { table }] = await Promise.all([
      this.store.recent(teams, now),
      this.store.lastMatchAt(teams, match.kickoff_at),
      this.store.meetings(match.home_team_id, match.away_team_id, now),
      this.standings.tableBefore(match.season_id, now.toISOString(), match.group),
    ]);
    const place = (teamId: string): number | null =>
      table.data?.find((row) => row.team.id === teamId)?.position ?? null;
    const side = (teamId: string) => ({
      recent: recent.get(teamId) ?? [],
      rank: place(teamId),
      ...(strong.get(teamId) ?? UNSEEN),
      last_match_at: last.get(teamId) ?? null,
    });
    return {
      fixture_id: match.fixture_id,
      kickoff_at: match.kickoff_at.toISOString(),
      home_team_id: match.home_team_id,
      away_team_id: match.away_team_id,
      at_home: match.at_home,
      home: side(match.home_team_id),
      away: side(match.away_team_id),
      meetings,
    };
  }

  /** One robot's answer on one match, written down for good. */
  private async answer(
    robot: ActingRobot,
    kept: { id: string; facts: MatchFacts },
    now: Date,
  ): Promise<'picked' | 'passed' | 'missed'> {
    const { facts } = kept;
    const verdict = RULES[robot.name]!.judge(facts);
    if ('pass' in verdict) {
      await this.store.passed(robot, facts.fixture_id, kept.id, verdict.pass);
      return 'passed';
    }
    const said = say(robot.name, verdict.pick, facts, await this.store.said(robot.id, now));
    // The words stand in the call, in both languages; the prediction has none.
    const outcome = await this.predictions.submitAsRobot(
      robot.id,
      facts.fixture_id,
      bodyOf(verdict.pick),
      facts.home_team_id,
    );
    if (outcome.kind === 'submitted') {
      await this.store.picked(robot, facts.fixture_id, kept.id, outcome.prediction.id, said);
      return 'picked';
    }
    if (outcome.kind === 'locked' || outcome.kind === 'sides_turned')
      return this.unanswered(robot, facts.fixture_id, outcome.kind);
    throw new Error(`the pick was refused: ${outcome.kind}`);
  }

  /**
   * A match with no answer kept that gets none any more. The pick is written before
   * the note of it, so a stop between the two leaves a pick that stands: that
   * is no miss, and its note is written now, without the words that were lost.
   * Only where the rule still makes that pick: the note names its version.
   */
  private async unanswered(
    robot: ActingRobot,
    fixtureId: string,
    reason: 'late' | 'locked' | 'sides_turned',
  ): Promise<'picked' | 'missed'> {
    const pick = await this.predictions.own(robot.id, fixtureId);
    if (pick === null) {
      await this.store.missed(robot, fixtureId, reason);
      return 'missed';
    }
    const kept = await this.store.factsOf(fixtureId);
    if (kept === null) throw new Error('its pick stands and the facts of it are not kept');
    const verdict = RULES[robot.name]?.judge(kept.facts);
    const { score, confidence } = pick.latest;
    if (
      verdict === undefined ||
      'pass' in verdict ||
      verdict.pick.home !== score?.home ||
      verdict.pick.away !== score.away ||
      verdict.pick.confidence !== confidence
    )
      throw new Error('its pick stands and this version of the rule does not make it');
    await this.store.picked(robot, fixtureId, kept.id, pick.id, null);
    return 'picked';
  }
}

function bodyOf(pick: Pick) {
  const outcome: PredictionOutcome =
    pick.home > pick.away ? 'home' : pick.home < pick.away ? 'away' : 'draw';
  return {
    outcome,
    score: { home: pick.home, away: pick.away },
    confidence: pick.confidence,
    reason_tags: pick.reasons,
    explanation: null,
  };
}
