import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isRobotName } from './robot-name';

/** T-2364 (D-646): a person cannot take a name that reads as one of the site's robots. */
describe('isRobotName', () => {
  const robots = JSON.parse(
    readFileSync(resolve(__dirname, '../../../../packages/db/scripts/data/robots.json'), 'utf8'),
  ) as { name: string; display_name: string; display_name_fa: string }[];

  it('knows every robot by its names in both languages', () => {
    expect(robots).toHaveLength(12);
    for (const robot of robots)
      for (const name of [robot.display_name, robot.display_name_fa, `agent-${robot.name}`])
        expect([name, isRobotName(name)]).toEqual([name, true]);
  });

  it.each([
    ['another case', 'AGENT form'],
    ['capitals inside the word', 'AgeNT Form'],
    ['no space', 'AgentForm'],
    ['the word alone', 'Agent'],
    ['a number after it', 'agent7'],
    ['a username', 'agent_form'],
    ['something before it', '★ Agent Form'],
    ['a zero-width space inside the word', 'Ag\u200Bent Form'],
    ['a joiner in place of the space', 'Agent\u200DForm'],
    ['direction marks before it', '\u2066\u200FAgent Form'],
    ['a soft hyphen', 'A\u00ADgent Form'],
    ['a character that has no shape yet', 'Ag\u2065ent Form'],
    ['another of those', 'Agent\uFFF0 Form'],
    ['a variation selector in place of the space', 'Agent\uFE0FForm'],
    ['a grapheme joiner in place of the space', 'Agent\u034FForm'],
    ['full-width letters', 'Ａｇｅｎｔ Form'],
    ['mathematical letters', '𝐀𝐠𝐞𝐧𝐭 Form'],
    ['Cyrillic letters', 'Аgеnт Form'],
    ['Greek letters', 'ΑgεΝΤ Form'],
    ['an accent', 'Ágent Form'],
    ['Persian with a non-joiner in place of the space', 'ربات\u200Cفرم'],
    ['Persian with the word drawn out', 'ربـــات فرم'],
    ['Persian with vowels', 'رُبات فرم'],
    ['the second Persian spelling', 'روبات فرم'],
    ['Persian with other letters for the same shapes', 'ڕٮٱټ فرم'],
    ['Persian in presentation forms', 'ﺭﺑﺎﺕ فرم'],
  ])('is not fooled by %s', (_, name) => {
    expect(isRobotName(name)).toBe(true);
  });

  it.each([
    'Agnes',
    'Agenta Smith',
    'Agentur Nord',
    'Reagent',
    'My agent',
    'رباتی',
    'روباتیک',
    'روبان',
    'علی ربات‌ساز',
    'Sara',
    '۷',
    '',
  ])('leaves %s free', (name) => {
    expect(isRobotName(name)).toBe(false);
  });
});
