import type { FormEntry, MatchCentre, MatchIncident } from '@fmip/contracts';
import { describe, expect, it } from 'vitest';
import { assembleFacts } from './match-facts';

/**
 * What the writer is told of an event's people and of the form (T-2437): each
 * person under what he did, each result under its day, newest first. The two
 * things the texts written from `facts@1` turned round.
 */
const covered = <T>(data: T) => ({
  coverage: 'available' as const,
  last_updated_at: '2026-12-20T17:00:00.000Z',
  data,
});
const person = (name: string) => ({ id: name, name });
const incident = (
  kind: MatchIncident['kind'],
  player: string | null,
  related: string | null,
): MatchIncident => ({
  id: `${kind}-${player}`,
  sequence: 1,
  minute: 60,
  added_time: null,
  kind,
  side: 'home',
  player: player === null ? null : person(player),
  related_player: related === null ? null : person(related),
  detail: null,
});
const result = (day: string, opponent: string): FormEntry => ({
  fixture_id: day,
  kickoff_at: `${day}T18:00:00.000Z`,
  competition: person('League'),
  opponent: person(opponent),
  home: true,
  goals_for: 1,
  goals_against: 0,
  result: 'W',
});

const side = (name: string) => ({ id: name, name, formation: null, coach: null });
const centre = (incidents: MatchIncident[], home: FormEntry[]) =>
  ({
    fixture: {
      id: 'f',
      kickoff_at: '2026-12-20T15:00:00.000Z',
      status: 'finished',
      competition: person('League'),
      season: { id: 's', label: '2026/27' },
      stage: null,
      round: null,
      venue: null,
      referee: null,
      attendance: null,
      is_neutral_venue: false,
      home: side('Alpha'),
      away: side('Beta'),
      scores: {},
    },
    timeline: covered(incidents),
    statistics: covered([]),
    lineups: covered({ home: [], away: [] }),
    form: { home: covered(home), away: covered([]) },
    head_to_head: covered([]),
  }) as unknown as MatchCentre;

describe('the record a summary is written from (facts@2)', () => {
  it('says who came on and who went off, and who assisted', () => {
    const facts = assembleFacts(
      centre(
        [
          incident('substitution', 'Off', 'On'),
          incident('goal', 'Scorer', 'Passer'),
          incident('own_goal', 'Unlucky', null),
        ],
        [],
      ),
      null,
      null,
    );
    expect(facts.facts_version).toBe('facts@2');
    const [sub, goal, own] = facts.timeline.incidents;
    expect(sub).toMatchObject({ kind: 'substitution', player_on: 'On', player_off: 'Off' });
    expect(sub).not.toHaveProperty('player');
    expect(goal).toMatchObject({ player: 'Scorer', assist: 'Passer' });
    expect(own).toMatchObject({ player: 'Unlucky', other_player: null });
  });

  it('dates each result of the form and puts the newest first, whatever order it came in', () => {
    const { form } = assembleFacts(
      centre([], [result('2026-12-01', 'Older'), result('2026-12-13', 'Newer')]),
      null,
      null,
    );
    expect(form.order).toBe('newest first');
    expect(form.home.map((e) => [e.date, e.opponent])).toEqual([
      ['2026-12-13', 'Newer'],
      ['2026-12-01', 'Older'],
    ]);
  });
});
