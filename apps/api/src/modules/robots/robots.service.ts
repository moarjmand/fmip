import { Injectable, Logger } from '@nestjs/common';
import type { PredictionOutcome } from '@fmip/contracts';
import { PredictionsService } from '../predictions/predictions.service';
import { StandingsService } from '../standings/standings.service';
import type { MatchFacts } from './internal/facts';
import {
  type ActingRobot,
  HOURS_TOO_LATE,
  type OwedMatch,
  RobotsStore,
} from './internal/robots-store';
import { type Pick, RULES } from './internal/rules';
import { say } from './internal/say';
import { type Strength, strengths, UNSEEN } from './internal/strength';

/** Matches a tick: with a tick every ten minutes, eighteen an hour a robot. */
export const MATCHES_A_TICK = 3;

export interface RobotsTickReport {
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
    const owed = await this.store.owed(
      acting.map((robot) => robot.id),
      now,
      MATCHES_A_TICK,
    );
    // Worked out once a tick, and only when some match needs it.
    let strong: Map<string, Strength> | null = null;
    for (const match of owed) {
      const robots = acting.filter((robot) => match.robot_ids.includes(robot.id));
      report.matches += 1;
      if (match.kickoff_at.getTime() - now.getTime() < HOURS_TOO_LATE * 3_600_000) {
        for (const robot of robots) await this.store.missed(robot, match.fixture_id, 'late');
        report.missed += robots.length;
        continue;
      }
      let kept = await this.store.factsOf(match.fixture_id);
      if (kept === null) {
        strong ??= strengths(await this.store.results(now));
        kept = await this.store.keepFacts(await this.gather(match, now, strong));
      }
      for (const robot of robots) report[await this.answer(robot, kept, now)] += 1;
    }
    if (report.matches > 0) this.log.log('answered', { event: 'robots.tick', ...report });
    return report;
  }

  private async gather(
    match: OwedMatch,
    now: Date,
    strong: ReadonlyMap<string, Strength>,
  ): Promise<MatchFacts> {
    const [recent, { table }] = await Promise.all([
      this.store.recent([match.home_team_id, match.away_team_id], now),
      this.standings.tableBefore(match.season_id, now.toISOString(), match.group),
    ]);
    const place = (teamId: string): number | null =>
      table.data?.find((row) => row.team.id === teamId)?.position ?? null;
    const side = (teamId: string) => ({
      recent: recent.get(teamId) ?? [],
      rank: place(teamId),
      ...(strong.get(teamId) ?? UNSEEN),
    });
    return {
      fixture_id: match.fixture_id,
      neutral: match.neutral,
      home: side(match.home_team_id),
      away: side(match.away_team_id),
    };
  }

  /** One robot's answer on one match, written down for good. */
  private async answer(
    robot: ActingRobot,
    kept: { id: string; facts: MatchFacts },
    now: Date,
  ): Promise<'picked' | 'passed' | 'missed'> {
    const { facts } = kept;
    const rule = RULES[robot.name];
    if (rule === undefined) throw new Error(`no rule is written for the robot ${robot.name}`);
    const verdict = rule(facts);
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
    );
    if (outcome.kind === 'submitted') {
      await this.store.picked(robot, facts.fixture_id, kept.id, outcome.prediction.id, said);
      return 'picked';
    }
    if (outcome.kind === 'locked') {
      await this.store.missed(robot, facts.fixture_id, 'locked');
      return 'missed';
    }
    throw new Error(`the pick of ${robot.name} was refused: ${outcome.kind}`);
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
