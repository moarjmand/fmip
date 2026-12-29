import type { GroupPoll, PanelReactionTally } from '@fmip/contracts';
import { PANEL_REACTIONS } from '@fmip/contracts';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { message } from '@/i18n/messages';

/**
 * People and robots are two numbers wherever a page counts members, votes,
 * reactions or posts (T-2472, D-658 point 3): never one sum, and nothing about
 * robots where there is none.
 */
vi.mock('@/lib/group-poll-actions', () => {
  const action = async () => null;
  return {
    createPollAction: action,
    votePollAction: action,
    withdrawPollVoteAction: action,
    closePollAction: action,
    removePollAction: action,
  };
});
vi.mock('@/lib/panel-social-actions', () => ({
  setFollowAction: async () => null,
  setPanelReactionAction: async () => null,
}));

const { GroupPollsSection } = await import('./group-polls');
const { PanelReactions } = await import('./panel-social');
const { RobotsBeside } = await import('./robots-beside');

const words = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/ ([,،])/g, '$1')
    .trim();

describe('the members of a group', () => {
  const beside = (count: number | null, locale = 'en') =>
    words(renderToStaticMarkup(<RobotsBeside locale={locale} count={count} />));

  it('has its robots beside them, in the reader’s language', () => {
    expect(beside(3)).toBe(', 3 robots');
    expect(beside(1)).toBe(', 1 robot');
    expect(beside(3, 'fa')).toBe('، ۳ ربات');
  });

  it('says nothing of robots where there is none', () => {
    expect(beside(0)).toBe('');
    expect(beside(null)).toBe('');
  });

  it('is said so wherever a page counts them', () => {
    const src = join(__dirname, '..');
    const files = execFileSync('git', ['ls-files', '--', '*.tsx'], { cwd: src, encoding: 'utf8' })
      .split('\n')
      .filter((file) => file !== '' && !file.includes('.spec.') && !file.includes('/console/'));
    const read = files.map((file) => ({ file, text: readFileSync(join(src, file), 'utf8') }));
    const members = read.filter(({ text }) => text.includes('.member_count'));
    expect(members.length).toBeGreaterThan(1);
    expect(members.filter(({ text }) => !text.includes('.robot_count')).map((x) => x.file)).toEqual(
      [],
    );
    // A sum is what no page may print; one may only ask whether there is more than it shows.
    const sums = read
      .filter(({ file }) => !file.includes('/admin/'))
      .flatMap(({ file, text }) =>
        [...text.matchAll(/\w+ \+ [\w.]*robot\w*(.{0,3})/g)]
          .filter((match) => !match[1]!.startsWith(' > '))
          .map((match) => `${file}: ${match[0]}`),
      );
    expect(sums).toEqual([]);
  });
});

describe('the votes of a poll', () => {
  const poll = (robots: number): GroupPoll => ({
    id: 'p1',
    question: 'Who wins the derby?',
    options: [
      { id: 'o1', label: 'Home', votes: 4, robot_votes: robots },
      { id: 'o2', label: 'Away', votes: 1, robot_votes: 0 },
    ],
    created_by: 'bo',
    created_at: '2026-09-28T10:00:00.000Z',
    closes_at: '2026-10-05T10:00:00.000Z',
    closed_at: null,
    status: 'open',
    my_vote: 'o1',
    total_votes: 5,
    total_robot_votes: robots,
    may_close: false,
    may_remove: false,
  });
  const drawn = (robots: number, locale = 'en') =>
    words(
      renderToStaticMarkup(
        <GroupPollsSection
          locale={locale}
          slug="derby-club"
          timeZone="UTC"
          result={{ ok: true, status: 200, data: { polls: [poll(robots)] }, setCookie: null }}
        />,
      ),
    );

  it('are people’s, with the robots’ beside each and beside the whole', () => {
    const said = drawn(2);
    expect(said).toMatch(/Home 4 votes, 2 robot votes/);
    expect(said).toMatch(/Away 1 vote 5 votes, 2 robot votes/);
    expect(said).not.toMatch(/\b7 votes\b|\b6 votes\b/);
    expect(drawn(2, 'fa')).toContain('۴ رأی، ۲ رأی ربات‌ها');
  });

  it('say nothing of robots where none voted', () => {
    expect(drawn(0)).not.toMatch(/robot/i);
  });
});

describe('the reactions on a post', () => {
  const tallies: PanelReactionTally[] = [
    { reaction: 'agree', count: 2, robots: 3 },
    { reaction: 'celebrate', count: 0, robots: 1 },
  ];
  const labels = Object.fromEntries(
    PANEL_REACTIONS.map((one) => [one, message('en', `panel.reaction.${one}`)]),
  ) as Parameters<typeof PanelReactions>[0]['labels'];
  const drawn = (signedIn: boolean, of = tallies) =>
    renderToStaticMarkup(
      <PanelReactions
        locale="en"
        fixtureId="f1"
        postId="p1"
        tallies={of}
        mine={[]}
        signedIn={signedIn}
        labels={labels}
        yours="yours"
        fromRobots={message('en', 'panel.reaction.robots')}
      />,
    );
  const line = (html: string) =>
    words(/data-testid="panel-robots-p1"[^>]*>(.*?)<\/p>/.exec(html)?.[1] ?? '');

  it('keep the robots’ on a line of their own, and off every button', () => {
    for (const signedIn of [true, false]) {
      const html = drawn(signedIn);
      expect(line(html)).toMatch(/^From robots: 👍 Agree 3 🎉 Celebrate 1$/);
      expect(html).not.toMatch(/Agree, 5|>5</);
    }
    expect(drawn(true)).toContain('aria-label="Agree, 2"');
    expect(drawn(true)).toContain('aria-label="Celebrate"');
    // A guest reads people's reactions first: the one only a robot left is not among them.
    expect(words(/panel-tally-p1"[^>]*>(.*?)<\/p>/.exec(drawn(false))![1]!)).toBe('👍 Agree 2');
  });

  it('say nothing of robots where none reacted', () => {
    expect(drawn(false, [{ reaction: 'agree', count: 2, robots: 0 }])).not.toMatch(/robot/i);
    expect(drawn(false, [])).toBe('');
  });
});
