import type { MatchRobotsResponse, RobotCall } from '@fmip/contracts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MatchRobots } from './match-robots';

/** The robots' picks on a match (T-2368, D-610, D-649): a fourth thing, each for itself. */
const call = (home: number, away: number, result: RobotCall['result'] = null): RobotCall => ({
  pick: { home, away, confidence: 3 },
  said: { en: `It is ${home}–${away}.`, fa: `${home}–${away} می‌شود.` },
  picked_at: '2026-12-29T00:00:00.000Z',
  result,
});
const answer = (over: Partial<MatchRobotsResponse> = {}): MatchRobotsResponse => ({
  generated_at: '2026-12-29T00:00:00.000Z',
  state: 'shown',
  count: 1,
  robots: [{ username: 'agent-form', followed: false, ...call(2, 1) }],
  ...over,
});
const html = (given: MatchRobotsResponse | null, locale = 'en') =>
  renderToStaticMarkup(<MatchRobots answer={given} locale={locale} />);
const words = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('the robots on a match', () => {
  it('are not there while none that is shown has picked it, or the answer did not come', () => {
    expect(html(null)).toBe('');
    expect(html(answer({ state: 'none', count: 0, robots: [] }))).toBe('');
  });

  it('are counted and not told before the reader has picked', () => {
    // Even were one to come with the answer, a page that holds back says none.
    const held = words(html(answer({ state: 'held', count: 9 })));
    expect(held).not.toContain('Form');
    expect(held).toContain('9 robots have picked this match');
    expect(held).toContain('after your own, or at kick-off');
    expect(held).not.toMatch(/\d–\d/);
    expect(words(html(answer({ state: 'held', count: 9, robots: [] }), 'fa'))).toContain('۹ ربات');
  });

  it('stand under a heading of their own, each named, labelled and with its words', () => {
    const markup = html(answer());
    expect(markup).toContain('<h2 id="match-robots"');
    expect(markup).toContain('href="/en/u/agent-form"');
    expect(words(markup)).toContain('Agent Form Robot');
    expect(words(markup)).toContain('2–1');
    expect(words(markup)).toContain('It is 2\u2060–\u20601.');
    expect(words(markup)).toContain('no part of the model forecast');
    expect(words(html(answer(), 'fa'))).toContain('ربات فرم');
  });

  it('come one by one: the first four in the open, the others folded, and no sum of them', () => {
    const usernames = ['form', 'coin', 'wall', 'goals', 'memory', 'ledger'];
    const markup = html(
      answer({
        count: 6,
        robots: usernames.map((name, i) => ({
          username: `agent-${name}`,
          followed: i === 0,
          ...call(1, 0),
        })),
      }),
    );
    const [open, folded] = markup.split('<details>') as [string, string];
    expect(open.match(/data-testid="match-robot"/g)).toHaveLength(4);
    expect(folded.match(/data-testid="match-robot"/g)).toHaveLength(2);
    expect(words(folded)).toContain('2 more robots');
    expect(markup.match(/data-testid="match-robot-followed"/g)).toHaveLength(1);
    expect(words(markup)).not.toMatch(/%|most|majority|average/i);
  });

  it('say how each came out', () => {
    const settled = (outcome_right: boolean, score_right: boolean): RobotCall['result'] => ({
      kind: 'settled',
      home: 1,
      away: 1,
      outcome_right,
      score_right,
    });
    const said = (result: RobotCall['result']) =>
      words(
        html(
          answer({ robots: [{ username: 'agent-form', followed: false, ...call(1, 1, result) }] }),
        ),
      );
    expect(said(settled(true, true))).toContain('Exact score');
    // The page above may show the score after extra time; a pick goes by the ninety.
    expect(said(settled(true, true))).toContain('after 90 minutes');
    expect(said(settled(true, false))).toContain('Correct outcome');
    expect(said(settled(false, false))).toContain('Wrong outcome');
    expect(said({ kind: 'void' })).toContain('Void');
  });

  it('take nothing of the model, the founder or the members (rule 6)', () => {
    const source = readFileSync(join(__dirname, 'match-robots.tsx'), 'utf8');
    // Whatever lines an import runs over, where it comes from is on the last.
    const imports = [...source.matchAll(/\bfrom '([^']+)'/g)].map(([, from]) => from).join('\n');
    expect(imports).toContain('@fmip/contracts');
    expect(imports).not.toMatch(/forecast|founder|consensus|community|voices/i);
    // Nor do the three hold a robot: they are handed no answer of theirs.
    for (const file of ['community-consensus', 'forecast-panel', 'founder-analysis', 'voices'])
      expect(readFileSync(join(__dirname, `${file}.tsx`), 'utf8'), file).not.toMatch(/robot/i);
  });
});
