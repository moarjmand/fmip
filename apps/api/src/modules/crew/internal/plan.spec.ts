import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MISSIONS, type Persona, readPersona } from './persona';
import { ACTS, type ActName, dice, draw, planDay } from './plan';
import {
  ANSWERS_A_DAY,
  CALLS_A_DAY,
  CREW_ALONE_A_DAY,
  mayAnswer,
  mayAskModel,
  mayBeHeard,
  mayJoinGroup,
  mayPostAfter,
  mayTouch,
  mayWriteInRoom,
  TOKENS_A_DAY,
  type Voice,
} from './rules';

/**
 * The plan and the ceilings (T-2455, D-658): a day follows from persona, date
 * and seed alone, and no plan can put the crew where a rule says no.
 */
const LIST = JSON.parse(
  readFileSync(join(__dirname, '../../../../../../packages/db/scripts/data/crew.json'), 'utf8'),
) as ({ name: string } & Record<string, unknown>)[];
const crew = LIST.map(({ name, ...rest }) => ({ name, persona: readPersona(name, rest) }));
const days = Array.from({ length: 30 }, (_, n) =>
  new Date(Date.UTC(2026, 11, 30 + n)).toISOString().slice(0, 10),
);

describe('a persona', () => {
  it('is whole for each of the twenty, and refused by name where it is not', () => {
    expect(crew).toHaveLength(20);
    const { name: _, ...one } = LIST[0]!;
    expect(() => readPersona('x', { ...one, mission: 'spying', habits: { read: 9 } })).toThrow(
      'the persona x is not whole: mission, read, predict, talk, social, groups',
    );
  });

  it('has each mission in somebody', () => {
    expect(new Set(crew.map(({ persona }) => persona.mission))).toEqual(new Set(MISSIONS));
  });
});

describe('a day', () => {
  it('is the same for the same persona, date and seed, and another for any other', () => {
    const [{ name, persona }] = crew as [{ name: string; persona: Persona }];
    const day = planDay(name, persona, '2026-12-30', 's');
    expect(planDay(name, persona, '2026-12-30', 's')).toEqual(day);
    for (const other of [
      planDay(name, persona, '2026-12-31', 's'),
      planDay(name, persona, '2026-12-30', 't'),
      planDay('somebody', persona, '2026-12-30', 's'),
    ])
      expect(
        other.map(({ act, planned_for }) => [act, planned_for.getTime() % 86_400_000]),
      ).not.toEqual(day.map(({ act, planned_for }) => [act, planned_for.getTime() % 86_400_000]));
  });

  it('begins with who wrote, goes on in order within its own hours, and has no act twice in the key', () => {
    for (const { name, persona } of crew)
      for (const day of days) {
        const acts = planDay(name, persona, day, 's');
        expect(acts.slice(0, 2).map((one) => one.act)).toEqual([
          'read_notifications',
          'answer_requests',
        ]);
        expect(acts.map((one) => one.number)).toEqual(acts.map((_, at) => at + 1));
        const times = acts.map((one) => one.planned_for.getTime());
        expect(times).toEqual([...times].sort((a, b) => a - b));
        for (const { planned_for } of acts) {
          expect(planned_for.toISOString().slice(0, 10)).toBe(day);
          const hour = planned_for.getUTCHours();
          expect(hour >= (persona.language === 'fa' ? 5 : 7)).toBe(true);
          expect(hour < (persona.language === 'fa' ? 21 : 23)).toBe(true);
        }
      }
  });

  it('is a member’s day, not a machine’s: some twenty acts at most, some three hundred for all', () => {
    for (const day of days) {
      const each = crew.map(({ name, persona }) => planDay(name, persona, day, 's').length);
      expect(Math.max(...each)).toBeLessThanOrEqual(22);
      expect(each.reduce((sum, n) => sum + n, 0)).toBeLessThanOrEqual(400);
    }
  });

  it('leaves nothing a member can do undone in a month, and an analysis to its one writer', () => {
    const month = crew.flatMap(({ name, persona }) =>
      days.flatMap((day) =>
        planDay(name, persona, day, 's').map((one) => ({ name, act: one.act })),
      ),
    );
    const done = new Set(month.map((one) => one.act));
    expect((Object.keys(ACTS) as ActName[]).filter((act) => !done.has(act))).toEqual([]);
    expect(
      new Set(month.filter((one) => one.act === 'write_analysis').map((one) => one.name)),
    ).toEqual(new Set(['tactics-board']));
  });

  it('draws by weight, and nothing where nothing has any', () => {
    const roll = dice('weights');
    const drawn = { a: 0, b: 0, c: 0 };
    for (let n = 0; n < 4000; n += 1)
      drawn[
        draw(roll, [
          ['a', 3],
          ['b', 1],
          ['c', 0],
        ] as const)!
      ] += 1;
    expect(drawn.c).toBe(0);
    expect(drawn.a / drawn.b).toBeGreaterThan(2.6);
    expect(drawn.a / drawn.b).toBeLessThan(3.4);
    expect(draw(roll, [])).toBeNull();
    expect(draw(roll, [['a', 0]])).toBeNull();
  });
});

describe('the ceilings', () => {
  it('are the numbers that were decided (D-658)', () => {
    expect([CALLS_A_DAY, TOKENS_A_DAY, ANSWERS_A_DAY, CREW_ALONE_A_DAY]).toEqual([
      120, 150_000, 12, 12,
    ]);
  });

  const c: Voice = 'crew';
  const p: Voice = 'person';

  it('lets three of the crew open a conversation, and two follow a person', () => {
    expect(mayPostAfter([])).toBeNull();
    expect(mayPostAfter([c, c])).toBeNull();
    expect(mayPostAfter([c, c, c])).toBe('its_turn_is_over');
    expect(mayPostAfter([p])).toBeNull();
    expect(mayPostAfter([c, p, c, c, c])).toBeNull();
    expect(mayPostAfter([c, c, p])).toBe('its_turn_is_over');
    expect(mayPostAfter([p, c, c, c, c])).toBeNull();
  });

  it('holds a room with a person in it to the same, and one of robots to a day’s measure', () => {
    expect(mayWriteInRoom({ people: 1, newestFirst: [c, c, p], crewToday: 0 })).toBe(
      'its_turn_is_over',
    );
    const alone = { people: 0, newestFirst: Array<Voice>(9).fill(c) };
    expect(mayWriteInRoom({ ...alone, crewToday: CREW_ALONE_A_DAY - 1 })).toBeNull();
    expect(mayWriteInRoom({ ...alone, crewToday: CREW_ALONE_A_DAY })).toBe('enough_for_today');
  });

  it('puts no fourth of the crew in a person’s group', () => {
    expect(mayJoinGroup({ people: 1, crew: 2 })).toBeNull();
    expect(mayJoinGroup({ people: 1, crew: 3 })).toBe('enough_of_us');
    expect(mayJoinGroup({ people: 0, crew: 9 })).toBeNull();
  });

  it('turns to nobody who is not on the list, and to nobody a third time in a day', () => {
    const person = { listed: true, touched: 0, answered: 0 };
    expect(mayTouch({ ...person, listed: false })).toBe('not_on_the_list');
    expect(mayAnswer({ ...person, listed: false })).toBe('not_on_the_list');
    expect(mayTouch({ ...person, touched: 1 })).toBeNull();
    expect(mayTouch({ ...person, touched: 2 })).toBe('enough_for_today');
    // One who writes to them is answered all the same, up to a measure of its own.
    expect(mayAnswer({ ...person, touched: 2 })).toBeNull();
    expect(mayAnswer({ ...person, answered: ANSWERS_A_DAY })).toBe('enough_for_today');
  });

  it('hears the crew and those on the list, and nobody else', () => {
    const line = (author_id: string) => ({ author_id, text: `of ${author_id}` });
    expect(
      mayBeHeard(
        [line('robot'), line('listed'), line('stranger'), line('listed')],
        new Set(['robot']),
        new Set(['listed']),
      ).map((one) => one.author_id),
    ).toEqual(['robot', 'listed', 'listed']);
    expect(mayBeHeard([line('stranger')], new Set(), new Set())).toEqual([]);
  });

  it('stops asking the model at its calls, its tokens, its failures, and too soon', () => {
    const use = { calls: 0, tokens: 0, failures: 0, minute: 0 };
    expect(mayAskModel(use)).toBeNull();
    expect(mayAskModel({ ...use, calls: CALLS_A_DAY - 1 })).toBeNull();
    expect(mayAskModel({ ...use, calls: CALLS_A_DAY })).toBe('no_calls_left');
    expect(mayAskModel({ ...use, tokens: TOKENS_A_DAY })).toBe('no_tokens_left');
    expect(mayAskModel({ ...use, failures: 5 })).toBe('model_failing');
    // A text begins in an empty minute; its second try takes the plan's other call.
    expect(mayAskModel({ ...use, minute: 1 })).toBe('too_soon');
    expect(mayAskModel({ ...use, minute: 1 }, 1)).toBeNull();
    expect(mayAskModel({ ...use, minute: 2 }, 1)).toBe('too_soon');
  });
});
