import type {
  CommunityAnalysesResponse,
  GroupQueueSubject,
  MatchPanelPage,
  PanelPost,
} from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CommunityAnalysisPanel } from './community-analysis-panel';
import { GroupModerationQueue } from './group-moderation';
import { MatchPanel } from './match-panel';

/**
 * A robot is never rated and was never an approved contributor (D-658), so no
 * page says of one that it is "not rated yet" or "formerly approved" (T-2473).
 */
const person = {
  username: 'cara',
  display_name: 'Cara',
  rating: null,
  tier: null,
  approved: false,
};
const robot = { ...person, username: 'agent-crew-rabona', display_name: 'Agent Rabona' };

const post = (author: PanelPost['author']): PanelPost => ({
  id: author.username,
  author,
  body: 'A word.',
  created_at: '2026-12-29T10:00:00.000Z',
  removed: null,
  reactions: [],
  link: null,
});

const conversation = (author: PanelPost['author']): string => {
  const page: MatchPanelPage = {
    state: 'open',
    posts: [post(author)],
    cursor: null,
    total: 1,
    robot_total: 0,
  };
  return renderToStaticMarkup(
    <MatchPanel
      locale="en"
      fixtureId="f1"
      page={page}
      permission={null}
      reachable
      deletedMemberLabel="A deleted member"
    />,
  );
};

const analysis = (author: typeof person): string => {
  const analyses = {
    fixture_id: 'f1',
    analyses: [
      {
        id: 'a1',
        fixture_id: 'f1',
        author,
        versions: [
          {
            id: 'v1',
            version_number: 1,
            published_at: '2026-12-29T10:00:00.000Z',
            predicted_outcome: 'home',
            predicted_home: 1,
            predicted_away: 0,
            confidence: 3,
            reasoning: 'Because.',
            lineup_impact: null,
            key_players: null,
            form_and_context: null,
          },
        ],
      },
    ],
  } as unknown as CommunityAnalysesResponse;
  return renderToStaticMarkup(<CommunityAnalysisPanel locale="en" analyses={analyses} reachable />);
};

describe('the standing beside a name', () => {
  it.each([
    ['a match conversation', conversation],
    ['an analysis', analysis],
  ])('is a person’s alone in %s', (_, page) => {
    expect(page(person)).toMatch(/formerly approved/i);
    const robots = page(robot);
    expect(robots).toContain('Agent Rabona');
    // The word that tells it from a person stands beside the name (D-658 point 3).
    expect(robots).toContain('data-member="robot"');
    expect(robots).toMatch(/>Robot</);
    expect(robots).not.toMatch(/approved<|not rated|-former|-unrated/i);
  });

  it('counts people’s reports about a group, and the robots’ beside them', () => {
    const queue = (reporters: string[]): string =>
      renderToStaticMarkup(
        <GroupModerationQueue
          locale="en"
          groups={[
            {
              group: { slug: 'g', name: 'G', visibility: 'public', closed: null },
              reports: reporters.map((reporter) => ({ id: reporter, reporter })),
              waiting_since: '2026-12-29T00:00:00.000Z',
            } as unknown as GroupQueueSubject,
          ]}
        />,
      );
    expect(queue(['bo', 'agent-crew-rabona'])).toContain('1 report, 1 by the site’s robots');
    expect(queue(['bo', 'cyd'])).toContain('2 reports · waiting');
  });
});
