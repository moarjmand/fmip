/**
 * The `GET` routes about what people wrote, follow or belong to: the database
 * refuses one of the twelve robots there (T-2351), and lets the crew in
 * (T-2441). `two-worlds.http.spec.ts` leaves them out for the first reason, and
 * `crew-world.http.spec.ts` answers for each of them for the second.
 */
export const CLOSED_TO_ROBOTS = [
  '/me/blocks',
  '/me/friends',
  '/me/friend-requests',
  '/me/friend-status/:username',
  '/me/friends/predictions',
  '/me/followed-members',
  '/me/conversations',
  '/me/conversations/:id',
  '/me/conversations/:id/search',
  '/me/group-discussions',
  '/me/groups',
  '/me/group-invites',
  '/members/:username/follow',
  '/groups',
  '/groups/:slug',
  '/groups/:slug/closure/appeal',
  '/groups/:slug/fixtures/:fixtureId/predictions',
  '/groups/:slug/history',
  '/groups/:slug/invite-links',
  '/groups/:slug/leaderboard',
  '/groups/:slug/polls',
  '/groups/:slug/requests',
  '/groups/:slug/threads',
  '/group-invite-links/:token',
  '/fixtures/:id/panel',
  '/panels/latest',
  '/admin/panels',
  '/fixtures/:id/community-analyses',
  '/admin/analysis-reviews',
  '/admin/contributor-flags',
  '/admin/moderation/groups/:slug',
  '/admin/moderation/queue',
  '/admin/debates',
  '/teams/popular',
  '/follow-suggestions',
];
