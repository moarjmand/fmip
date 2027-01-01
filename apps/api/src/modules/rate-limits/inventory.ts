import type { RateLimitEnforcement, RateLimitSubject } from '@fmip/contracts';

/**
 * The rate-limit inventory (T-811, D-103): every write the API takes -- any
 * method but GET, HEAD and OPTIONS -- is either held by a ceiling below or
 * listed in `EXEMPT` with the reason it needs none. The console security spec
 * (`src/security/console-security.http.spec.ts`) collects the router's routes
 * from Fastify's `onRoute` hook and fails on a write that is in neither, and
 * on an entry here that is no longer a route; the `## Rate limits` section of
 * `docs/02-architecture.md` is this list in prose, and a unit test holds the
 * two together.
 *
 * The numbers are not here: they are rows in `rate_limit`, which an
 * administrator changes with an UPDATE, and `GET /admin/rate-limits` reads
 * them at request time.
 */

export interface CeilingDefinition {
  /** The `rate_limit` row. */
  action: string;
  subject: RateLimitSubject;
  enforced: RateLimitEnforcement;
  what: string;
  /**
   * `METHOD /path` as the router registers it: writes, and the one read whose
   * work is a model call (`GET /ask`, T-838).
   */
  routes: readonly string[];
}

export const CEILINGS: readonly CeilingDefinition[] = [
  // Before signing in (T-810, D-093): counted in `auth_rate_window` by the
  // identity module, which also counts its own refusals.
  {
    action: 'login_failure_account',
    subject: 'identifier',
    enforced: 'api',
    what: 'Wrong passwords for one identifier typed (a success is given back). Also the password check of deleting an account, of downloading a copy of its data and of changing its password, against its username.',
    routes: [
      'POST /auth/login',
      'POST /auth/account/delete',
      'POST /auth/account/export',
      'POST /auth/password/change',
    ],
  },
  {
    action: 'login_failure_ip',
    subject: 'address',
    enforced: 'api',
    what: 'Wrong passwords from one network address, on sign-in, on deleting an account, on downloading a copy of its data and on changing a password.',
    routes: [
      'POST /auth/login',
      'POST /auth/account/delete',
      'POST /auth/account/export',
      'POST /auth/password/change',
    ],
  },
  {
    action: 'register_account',
    subject: 'identifier',
    enforced: 'api',
    what: 'Registrations attempted with one e-mail address, in any spelling of the mailbox (T-2069).',
    routes: ['POST /auth/register'],
  },
  {
    action: 'register_ip',
    subject: 'address',
    enforced: 'api',
    what: 'Registrations attempted from one network address (an IPv6 address by its /64, T-2069); also at most REGISTER_IP_PER_DAY (40) in a UTC day (T-2086), a ceiling outside this table.',
    routes: ['POST /auth/register'],
  },
  {
    action: 'register_ip48',
    subject: 'address',
    enforced: 'api',
    what: 'Registrations attempted from one IPv6 /48, a higher ceiling over the /64 one (T-2069); also at most four times REGISTER_IP_PER_DAY in a UTC day (T-2086).',
    routes: ['POST /auth/register'],
  },
  {
    action: 'password_forgot_account',
    subject: 'identifier',
    enforced: 'api',
    what: 'Reset e-mails asked for one address.',
    routes: ['POST /auth/password/forgot'],
  },
  {
    action: 'password_forgot_ip',
    subject: 'address',
    enforced: 'api',
    what: 'Reset e-mails asked for from one network address.',
    routes: ['POST /auth/password/forgot'],
  },
  {
    action: 'email_token_ip',
    subject: 'address',
    enforced: 'api',
    what: 'Uses of the two e-mailed links (verify, reset) from one network address.',
    routes: ['POST /auth/verify-email', 'POST /auth/password/reset'],
  },

  // A member reaching other people (T-213 and after): a trigger on the insert
  // counts in `rate_window`, so no caller can route around it.
  {
    action: 'friend_request',
    subject: 'member',
    enforced: 'database',
    what: 'Friend requests sent.',
    routes: ['POST /me/friend-requests/:username'],
  },
  {
    action: 'message',
    subject: 'member',
    enforced: 'database',
    what: 'Messages written, in direct conversations, groups and match threads.',
    routes: ['POST /me/conversations/:id/messages'],
  },
  {
    action: 'group_create',
    subject: 'member',
    enforced: 'database',
    what: 'Groups created.',
    routes: ['POST /groups'],
  },
  {
    action: 'group_invite',
    subject: 'member',
    enforced: 'database',
    what: 'Group invitations sent.',
    routes: ['POST /groups/:slug/invites/:username'],
  },
  {
    action: 'group_invite_link',
    subject: 'member',
    enforced: 'database',
    what: 'Group invite links made.',
    routes: ['POST /groups/:slug/invite-links'],
  },
  {
    action: 'group_join_request',
    subject: 'member',
    enforced: 'database',
    what: 'Requests to join a group.',
    routes: ['POST /groups/:slug/requests'],
  },
  {
    action: 'group_thread',
    subject: 'member',
    enforced: 'database',
    what: "Match threads opened in a group's conversation.",
    routes: ['POST /groups/:slug/threads'],
  },
  {
    action: 'group_poll_create',
    subject: 'member',
    enforced: 'database',
    what: 'Polls created in a group.',
    routes: ['POST /groups/:slug/polls'],
  },
  {
    action: 'panel_post',
    subject: 'member',
    enforced: 'database',
    what: "Posts on a match's panel.",
    routes: ['POST /fixtures/:id/panel'],
  },
  {
    // T-1723 (D-351): making a public link to a correct pick's card.
    action: 'prediction_share',
    subject: 'member',
    enforced: 'database',
    what: "Public links made to one of the member's own correct picks (pressing Share again shows the same link and counts nothing).",
    routes: ['POST /me/predictions/:predictionId/share'],
  },
  {
    // T-1740 (D-361): a pick left waiting before the e-mail address is confirmed.
    action: 'pending_pick',
    subject: 'member',
    enforced: 'database',
    what: 'Picks left waiting by a member whose e-mail address is not confirmed yet: each new choice or change of mind is a row (the same outcome again adds none and counts nothing).',
    routes: ['PUT /fixtures/:fixtureId/pending-pick'],
  },
  {
    // T-2037 (sec-2026-12-06-02): every change of mind is a permanent version.
    action: 'prediction',
    subject: 'member',
    enforced: 'database',
    what: "Prediction versions, across all the member's matches: each change of mind is a permanent row (the same prediction again adds none and counts nothing).",
    routes: ['PUT /fixtures/:fixtureId/prediction'],
  },

  // Found by this inventory (T-811, D-103): counted in `rate_window` by the
  // API before the work, because the work is the cost.
  {
    action: 'briefing',
    subject: 'member',
    enforced: 'api',
    what: 'Briefings asked for: each is a call to the language model.',
    routes: ['POST /me/briefing'],
  },
  {
    action: 'push_subscription',
    subject: 'member',
    enforced: 'api',
    what: 'Push endpoints registered: every notification is sent to each one.',
    routes: ['POST /me/push-subscriptions'],
  },
  // T-1722 (D-350): each message is an agent run on the maintainer's
  // computer, which spends the maintainer's subscription. Counted from the
  // person's own `console_message` rows this hour, before the insert.
  {
    action: 'console_message',
    subject: 'console_user',
    enforced: 'api',
    what: "Messages to the agents in the agents console: each is an agent run on the maintainer's computer.",
    routes: ['POST /console/agents/:name/messages'],
  },
  // T-1880: the commands to the maintainer's computer (pause, resume, run,
  // model, schedule, a decision's answer). Counted from the person's own
  // `console_command` rows this hour, before the insert; `agent.run`, which
  // starts an agent at once, is held to a tighter ceiling of its own as well.
  // T-1907: the three triage commands of a finding are counted here too.
  {
    action: 'console_command',
    subject: 'console_user',
    enforced: 'api',
    what: "Commands to the maintainer's computer from the agents console: pausing, resuming and running an agent, its model and schedule, a decision's answer, and a finding's triage (`finding.accept`, `finding.reject`, `finding.snooze`, T-1907).",
    routes: ['POST /console/commands'],
  },
  {
    action: 'console_command_run',
    subject: 'console_user',
    enforced: 'api',
    what: "Immediate runs asked from the agents console (`agent.run`): each starts an agent on the maintainer's computer at its next sync; also counted as a command.",
    routes: ['POST /console/commands'],
  },
  // T-2229 (D-542): an open question or finding handed to the other decision
  // desk. Counted from the person's own `console_desk_move` rows this hour,
  // before the insert.
  {
    action: 'console_desk_move',
    subject: 'console_user',
    enforced: 'api',
    what: 'Moves of an open question or finding from one decision desk of the agents console to the other.',
    routes: ['POST /console/desk-moves'],
  },
  // T-2288 (D-575): whether an address has an account. Counted from the
  // person's own `console_audit` rows this hour, before the lookup.
  {
    action: 'console_member_lookup',
    subject: 'console_user',
    enforced: 'api',
    what: 'Lookups of a site member by a whole e-mail address, from the agents console.',
    routes: ['POST /console/members/lookup'],
  },
  // T-2289 (D-575): what the console does to a member. Counted from the
  // person's own `console_audit` rows this hour, in the action's transaction.
  {
    action: 'console_member_reveal',
    subject: 'console_user',
    enforced: 'api',
    what: "A site member's whole e-mail address, shown on the agents console for a reason.",
    routes: ['POST /console/members/:id/address'],
  },
  {
    action: 'console_member_change',
    subject: 'console_user',
    enforced: 'api',
    what: 'Changes to a site member from the agents console: suspended or opened again, sign-ins ended, the confirmation mail sent once more (at most three a day to one member).',
    routes: [
      'POST /console/members/:id/status',
      'POST /console/members/:id/sessions/end',
      'POST /console/members/:id/verification',
    ],
  },
  // T-2304 (D-590): what the console changes of the site's settings. Counted
  // from the person's own `console_audit` rows this hour, in the change's
  // transaction; pausing and closing sign-ups have none (`EXEMPT`).
  {
    action: 'console_site_publish',
    subject: 'console_user',
    enforced: 'api',
    what: "Matches put first on the site's home page from the agents console, each with a note every reader sees.",
    routes: ['POST /console/site/matches/:id/feature'],
  },
  {
    action: 'console_site_change',
    subject: 'console_user',
    enforced: 'api',
    what: "Changes to the site's settings from the agents console: the chat or the panels opened again, a story hidden or shown, a featured match ended, a language held back or offered again, the competitions' order saved, sign-ups opened again, a robot started again.",
    routes: [
      'POST /console/site/switches/:name/resume',
      'POST /console/site/stories/:id/hide',
      'POST /console/site/stories/:id/show',
      'POST /console/site/matches/:id/clear',
      'POST /console/site/languages/:locale/hold',
      'POST /console/site/languages/:locale/release',
      'PUT /console/site/order',
      'POST /console/site/signups/open',
      'POST /console/robots/:which/start',
      'POST /console/crew/members/:which/start',
      'POST /console/crew/contacts/:username/add',
      'POST /console/crew/removal/start',
    ],
  },
  // T-2333 (D-602): counted from the person's own audit rows of these five in
  // the clock hour, in the write's transaction.
  {
    action: 'console_social_learning',
    subject: 'console_user',
    enforced: 'api',
    what: "What the agents console's people write down about the social posts: a mark on a post, an experiment and its end, a network's followers.",
    routes: [
      'PUT /console/social/insights/posts/:id/mark',
      'DELETE /console/social/insights/posts/:id/mark',
      'POST /console/social/insights/experiments',
      'POST /console/social/insights/experiments/:id/end',
      'PUT /console/social/insights/followers',
    ],
  },
  // T-1880: a test message is a request from the API to a push service for each
  // of the caller's browsers. Counted from the person's own `calendar.push_test`
  // audit rows this hour, before anything is sent.
  {
    action: 'console_push_test',
    subject: 'console_user',
    enforced: 'api',
    what: "Test messages a console person sends to their own browsers from the calendar's reminders.",
    routes: ['POST /console/calendar/push/test'],
  },
  // T-1728 (D-354): the teammate requests. Counted from the person's own
  // `console_request_event` rows this hour, before the write; Claude's
  // results and questions come through the server's command line, not here.
  {
    action: 'console_request',
    subject: 'console_user',
    enforced: 'api',
    what: 'Changes to the teammate requests in the agents console: adding, editing, cancelling, reopening, marking to run and deciding, and adding, captioning or removing a picture.',
    routes: [
      'POST /console/requests',
      'PATCH /console/requests/:id',
      'POST /console/requests/:id/status',
      'POST /console/requests/:id/execute',
      'POST /console/requests/:id/decision',
      'POST /console/requests/:id/images',
      'PATCH /console/requests/:id/images/:imageId',
      'DELETE /console/requests/:id/images/:imageId',
    ],
  },
  // T-1731 (D-357): the pictures on the requests, each decoded and re-encoded
  // on the server. Counted from the person's own `image_added` events this
  // hour, before the upload is read; each is also one `console_request` change.
  {
    action: 'console_request_image',
    subject: 'console_user',
    enforced: 'api',
    what: 'Pictures added to the teammate requests in the agents console: each is decoded and re-encoded on the server.',
    routes: ['POST /console/requests/:id/images'],
  },
  // T-2372 (D-620): the page of competitors. Counted from the person's own
  // `console_audit` rows this hour, in the change's transaction.
  {
    action: 'console_competitor',
    subject: 'console_user',
    enforced: 'api',
    what: "Changes to the agents console's page of competitors: a competitor or a page added or changed, a picture asked for or taken away, notes, and saved comparisons.",
    routes: [
      'POST /console/competitors',
      'PATCH /console/competitors/:id',
      'POST /console/competitors/:id/pages',
      'PATCH /console/competitor-pages/:id',
      'POST /console/competitor-pages/:id/ask',
      'POST /console/competitor-pictures/:id/remove',
      'POST /console/competitor-pictures/:id/notes',
      'POST /console/competitor-notes/:id/request',
      'DELETE /console/competitor-notes/:id',
      'POST /console/competitor-comparisons',
      'PATCH /console/competitor-comparisons/:id',
      'DELETE /console/competitor-comparisons/:id',
    ],
  },
  {
    action: 'console_competitor_picture',
    subject: 'console_user',
    enforced: 'api',
    what: "Pictures added to the agents console's page of competitors: each is decoded and re-encoded on the server.",
    routes: ['POST /console/competitor-pages/:id/pictures'],
  },
  // T-2502 (D-662): the practice page of the forecast model. Counted from the
  // person's own `console_audit` rows this hour, in the run's transaction.
  {
    action: 'console_practice_run',
    subject: 'console_user',
    enforced: 'api',
    what: "Runs on the agents console's practice page of the forecast model: each is the arithmetic of every past match, and one more in the count that raises the bar. The same question asked again is not counted.",
    routes: ['POST /console/practice/runs'],
  },
  // T-2508: counted from `practice.setting_frozen`, in the freeze's transaction.
  {
    action: 'console_practice_setting',
    subject: 'console_user',
    enforced: 'api',
    what: 'Settings frozen on that page for matches to come to judge. Stopping one is never refused for this.',
    routes: ['POST /console/practice/settings'],
  },
  // T-1840 (D-428): the pre-launch checklist. Counted from the person's own
  // `console_checklist_event` and `console_checklist_note` rows this hour,
  // before the write.
  {
    action: 'console_checklist',
    subject: 'console_user',
    enforced: 'api',
    what: 'Changes to the pre-launch checklist in the agents console: adding, editing, moving and removing an item, its status and assignee, and notes.',
    routes: [
      'POST /console/checklist/items',
      'PATCH /console/checklist/items/:id',
      'POST /console/checklist/items/:id/move',
      'POST /console/checklist/items/:id/notes',
      'DELETE /console/checklist/items/:id',
    ],
  },
  // T-1856 (D-441): the business model canvas. Counted from the person's own
  // `console_canvas_event` rows this hour, before the write.
  {
    action: 'console_canvas',
    subject: 'console_user',
    enforced: 'api',
    what: 'Changes to the business model canvas in the agents console: adding, editing, tagging, moving, removing and restoring a card.',
    routes: [
      'POST /console/canvas/cards',
      'PATCH /console/canvas/cards/:id',
      'POST /console/canvas/cards/:id/move',
      'POST /console/canvas/cards/:id/remove',
      'POST /console/canvas/cards/:id/restore',
    ],
  },

  // Not a write, and the one read with a ceiling (T-838, D-103's gap): every
  // question is a model call, and the route is public. A member is counted
  // in `rate_window`, a guest in `auth_rate_window` under their address's
  // HMAC; both before the model is called.
  {
    action: 'ask',
    subject: 'member',
    enforced: 'api',
    what: "A member's questions to the search: each is a call to the language model.",
    routes: ['GET /ask'],
  },
  {
    action: 'ask_ip',
    subject: 'address',
    enforced: 'api',
    what: "A signed-out reader's questions to the search from one network address: each is a call to the language model.",
    routes: ['GET /ask'],
  },
];

// The reasons, shared where many writes have the same one.
const OWN_SETTING =
  "Overwrites the caller's own setting in place: a repeat replaces rather than adds, and reaches nobody.";
const OWN_STATE =
  "Changes only the caller's own state (read, muted, left, withdrawn); a repeat is a no-op and reaches nobody.";
const TOGGLE =
  'One row per member and target at most (a primary key), added or removed; a repeat changes nothing, and any notice it raises is deduplicated per member and target.';
const REMOVAL =
  "Removes the caller's own row, or one they are entitled to remove; a removal can only happen as often as something was added, and the adding is what is limited.";
const ANSWER =
  'Answers an invitation or request that already exists; each can be answered once, so it is bounded by the ceiling on sending them.';
const GROUP_ADMIN =
  "A group owner's or moderator's decision on their own group's members or settings; bounded by the group's membership, and never reaches anyone outside it.";
const CONSOLE_PERSON =
  "One of the agents console's two invited people (D-340), signed in to its own account; the change is audited and reaches no member.";
const ROLE_GATED =
  'Role-gated (the security spec, GATED_ELSEWHERE): only an administrator or the founder can call it, and the caller is the operator.';

/**
 * Every write outside `/admin` that has no ceiling, and why it needs none.
 * `POST /reports` and the appeal are deliberately unlimited: see their rows.
 */
export const EXEMPT: Readonly<Record<string, string>> = {
  // Accounts.
  'POST /auth/logout': "Ends the caller's own session; nothing is created.",
  'POST /auth/rules/accept':
    "Records the caller's acceptance of the platform rules in force: one row per member and version, so a repeat is a no-op and reaches nobody.",

  // A member's own settings and lists.
  'PATCH /me/profile': OWN_SETTING,
  'PATCH /me/preferences': OWN_SETTING,
  'PATCH /me/privacy': OWN_SETTING,
  'PUT /me/territory': OWN_SETTING,
  'PUT /me/first-run': OWN_SETTING,
  'PUT /me/notification-settings/:kind': OWN_SETTING,
  'PUT /me/quiet-hours': OWN_SETTING,
  'DELETE /me/quiet-hours': OWN_SETTING,
  'PUT /me/notification-mutes/:scope/:target': OWN_SETTING,
  'DELETE /me/notification-mutes/:scope/:target': OWN_SETTING,
  'DELETE /me/push-subscriptions': REMOVAL,
  'POST /me/notifications/read': OWN_STATE,
  'POST /me/notifications/:id/read': OWN_STATE,
  'PUT /me/competition-order': OWN_SETTING,
  'PUT /me/following/:type/:id':
    'One row per member and followed team, competition or player (a primary key); bounded by the catalogue, and reaches nobody.',
  'DELETE /me/following/:type/:id': REMOVAL,
  'PUT /me/saved-articles/:storyId':
    'One row per member and story (a primary key); bounded by the stories, and reaches nobody.',
  'DELETE /me/saved-articles/:storyId': REMOVAL,
  'POST /me/rating/recompute':
    "Recomputes the caller's own rating from stored rows (rule 8); a snapshot is written only when the value changed, so a repeat writes nothing.",
  'POST /me/points/award':
    "Awards the caller's settlements not yet counted; a repeat finds none and adds nothing.",

  // Predictions and analysis.
  'DELETE /me/predictions/:predictionId/share': REMOVAL,
  'DELETE /fixtures/:fixtureId/pending-pick': REMOVAL,
  'PUT /me/analyses/:fixtureId':
    'One draft per member per match, overwritten in place; nobody reads it until it is submitted.',
  'POST /me/analyses/:fixtureId/submit':
    'One submission of a draft waits for its decision: a second attempt while one is pending is refused (already_decided), so the review queue grows by at most one per member per match.',

  // Safety: never gated by a clock (T-213).
  'POST /reports':
    'Deliberately unlimited (T-213): reporting is limited by target instead -- one open report per subject (T-210) -- because a member harassed by twenty accounts must be able to report twenty.',
  'POST /me/sanctions/:id/appeal':
    'Deliberately unlimited (T-213): an appeal is the way out of a sanction, and the exit is never gated; only the sanctioned member can write, on their own sanction, once (T-1973), length-capped.',
  'POST /me/decisions/:id/appeal':
    "Deliberately unlimited, like a sanction's appeal (T-213, T-1973): only the member a warning or a content removal is about can write, once per decision, length-capped.",
  'POST /me/blocks/:username':
    'Deliberately unlimited: a block protects the caller, reaches nobody, and is one row per pair.',
  'DELETE /me/blocks/:username': REMOVAL,

  // Friends and follows.
  'POST /me/friend-requests/:username/accept': ANSWER,
  'DELETE /me/friend-requests/:username': ANSWER,
  'DELETE /me/friends/:username': REMOVAL,
  'PUT /members/:username/follow': TOGGLE,
  'DELETE /members/:username/follow': REMOVAL,
  'PUT /panel-posts/:postId/reactions/:reaction': TOGGLE,
  'DELETE /panel-posts/:postId/reactions/:reaction': REMOVAL,
  'DELETE /fixtures/:id/panel/:postId': REMOVAL,

  // Conversations.
  'POST /me/conversations/direct/:username':
    'Friends only, and one direct conversation per pair (a unique index): a repeat returns the same conversation. The messages in it are what is limited.',
  'DELETE /me/conversations/:id/messages/:messageId': REMOVAL,
  'PUT /me/conversations/:id/messages/:messageId/reactions/:reaction': TOGGLE,
  'DELETE /me/conversations/:id/messages/:messageId/reactions/:reaction': REMOVAL,
  'POST /me/conversations/:id/messages/:messageId/pin':
    "A participant's mark on a message already sent, one per message; bounded by the messages, which are limited.",
  'DELETE /me/conversations/:id/messages/:messageId/pin': REMOVAL,
  'POST /me/conversations/:id/read': OWN_STATE,
  'POST /me/conversations/:id/mute': OWN_STATE,
  'DELETE /me/conversations/:id/mute': OWN_STATE,
  'POST /me/conversations/:id/leave': OWN_STATE,

  // Groups.
  'PATCH /groups/:slug': GROUP_ADMIN,
  'DELETE /groups/:slug': GROUP_ADMIN,
  'POST /groups/:slug/members':
    'Joins an open group: one membership per member and group (a primary key), and joining tells nobody.',
  'DELETE /groups/:slug/members/me': OWN_STATE,
  'PUT /groups/:slug/members/:username/role': GROUP_ADMIN,
  'PUT /groups/:slug/invite-policy': GROUP_ADMIN,
  'PUT /groups/:slug/rules': GROUP_ADMIN,
  'POST /me/conversations/:id/messages/:messageId/removal': GROUP_ADMIN,
  'POST /groups/:slug/closure/appeal':
    "The owner's notes on the appeal of their own group's closure (T-1025): only the owner of a closed group can write one, as with a sanction's appeal (`POST /me/sanctions/:id/appeal`).",
  'POST /groups/:slug/rules/seen': OWN_STATE,
  'DELETE /groups/:slug/members/:username': GROUP_ADMIN,
  'DELETE /groups/:slug/invites/:username': REMOVAL,
  'DELETE /groups/:slug/invite-links/:id': REMOVAL,
  'POST /group-invite-links/:token':
    "Follows an invite link: each link lets in at most its own use cap, which its maker's ceiling bounds; the token is 256 random bits, so trying tokens is not a route in; a join request filed this way is counted by the join-request ceiling.",
  'POST /me/group-invites/:slug/accept': ANSWER,
  'DELETE /me/group-invites/:slug': ANSWER,
  'POST /groups/:slug/requests/:username/accept': ANSWER,
  'DELETE /groups/:slug/requests/:username': ANSWER,
  'DELETE /me/group-requests/:slug': REMOVAL,
  'PUT /groups/:slug/polls/:pollId/vote':
    'One vote per member per poll, replaced in place; reaches nobody.',
  'DELETE /groups/:slug/polls/:pollId/vote': REMOVAL,
  'POST /groups/:slug/polls/:pollId/close': GROUP_ADMIN,
  'POST /groups/:slug/polls/:pollId/removal': GROUP_ADMIN,

  // Role-gated writes outside the console.
  'POST /fixtures/:fixtureId/forecasts': ROLE_GATED,
  'POST /fixtures/:fixtureId/power-index': ROLE_GATED,
  'POST /fixtures/:fixtureId/evaluations': ROLE_GATED,
  'POST /fixtures/:fixtureId/settle': ROLE_GATED,
  'POST /settlements/run': ROLE_GATED,
  'POST /ratings/recompute': ROLE_GATED,
  'POST /fixtures/:fixtureId/founder-analysis': ROLE_GATED,

  // The agents console (D-340): two people with their own accounts, apart
  // from the members; every change is in `console_audit`.
  'POST /console/session':
    'Signing in to the agents console: five wrong passwords lock the name for 15 minutes (`takePasswordTry`, counted before the check), there are two names, and every checked try is audited.',
  'DELETE /console/session': "Ends the caller's own console session; nothing is created.",
  'POST /console/invitations/accept':
    'Opens a console account from a one-time invitation made on the server: the token is 256 random bits and is spent by the first use.',
  // T-2304 (D-590): stopping the members' writing is never refused by a count.
  'POST /console/site/switches/:name/pause':
    'Pauses the chat or the match panels from the agents console: one of two switches, set in place, so a repeat is refused as already paused; opening it again is what is counted.',
  // T-2308 (D-592): nor is closing the door to new accounts.
  'POST /console/site/signups/close':
    'Closes sign-ups from the agents console: one switch, set in place, so a repeat is refused as already closed; opening them again asks for the console password and is what is counted.',
  // T-2363 (D-615): nor is stopping or hiding the site's robots, one of them or all.
  'POST /console/robots/:which/stop':
    "Stops one of the site's robots, or all of them, from the agents console: a switch each, set in place, so a repeat is refused as already stopped; starting again is what is counted.",
  'POST /console/robots/:which/hide':
    "Hides one of the site's robots, or all of them, from visitors: set in place, so a repeat is refused as already hidden; no page shows one again.",
  // T-2464 (D-658): nor is stopping the robot crew, taking a member off its list, or ending a removal.
  'POST /console/crew/members/:which/stop':
    'Stops one of the robot crew, or all of it, from the agents console: set in place, so a repeat is refused as already stopped; starting again is what is counted.',
  'POST /console/crew/contacts/:username/remove':
    'Takes a member off the list of those the crew may speak with: a repeat is refused as not on it; putting one on is what is counted.',
  'POST /console/crew/removal/preview':
    'Counts what a removal would take and changes nothing: the work is done once and taken back, for an administrator alone.',
  'POST /console/crew/removal/give-up':
    'Ends the removal that runs: with none running it is refused, and starting one is what is counted.',
  'POST /console/practice/settings/:id/stop':
    'Ends one of at most five frozen settings of the practice page, once, with a reason: a repeat is refused as already ended, and freezing another is what is counted.',
  // T-1908: withdrawing a finding's triage command still in the queue; it creates nothing.
  'DELETE /console/commands/:id': CONSOLE_PERSON,
  'POST /console/board': CONSOLE_PERSON,
  'PATCH /console/board/:id': CONSOLE_PERSON,
  'DELETE /console/board/:id': CONSOLE_PERSON,
  // T-1788 (D-391): the calendar and its reminders, the same two people.
  'POST /console/calendar/events': CONSOLE_PERSON,
  'PATCH /console/calendar/events/:id': CONSOLE_PERSON,
  'DELETE /console/calendar/events/:id': CONSOLE_PERSON,
  'POST /console/calendar/push':
    "Switches reminders on in the caller's own browser: one row per browser (the endpoint is unique and must be a browser's own push service, T-1880), audited; a repeat replaces it.",
  'DELETE /console/calendar/push': REMOVAL,
  // T-1832 (D-425): one flag on the caller's own console account.
  'POST /console/calendar/push/requests':
    "Switches the caller's own new-request notifications on or off: one flag on their own console account, set in place and audited only when it changes; it sends nothing.",
  // T-1836 (D-427): the social tab, the same two people. Nothing here posts to
  // a network: the job publishes at most five a network a London day whatever
  // is approved (the database's slots), and each decision is one post's once.
  'POST /console/social/posts/:id/approve': CONSOLE_PERSON,
  'POST /console/social/posts/:id/reject': CONSOLE_PERSON,
  'POST /console/social/posts/:id/edit':
    "One of the console's two people rewords a waiting caption: the old post is rejected and one new one waits, so edits are bounded by the posts drafted; audited.",
  'POST /console/social/posts/:id/settle': CONSOLE_PERSON,
  'POST /console/social/switch': CONSOLE_PERSON,
  'POST /console/social/levels/:kind': `${CONSOLE_PERSON} The console owner only (403 otherwise).`,
  'POST /console/social/generation': CONSOLE_PERSON,
  'POST /console/social/daily-limits': CONSOLE_PERSON,
  'POST /console/social/generation/matches/:fixtureId': CONSOLE_PERSON,
  // Either person (D-427 as built in T-1836: the teammate owns the Buffer
  // account and enters its key); only a kind's level is the owner's alone.
  'POST /console/social/key': `${CONSOLE_PERSON} Either of the two; the key is sealed in place, one row, and never returned.`,
  // T-2333 (D-602): never held to an hour's ceiling, so reading can always be stopped.
  'POST /console/social/insights/reading': `${CONSOLE_PERSON} One switch, set in place; a repeat is refused.`,
  'POST /console/social/insights/delete': `${CONSOLE_PERSON} It deletes the counts that were read and turns reading off, with a reason.`,
  'POST /console/social/key/clear': `${CONSOLE_PERSON} Either of the two, with a reason; it clears the one row.`,
};

/** Every write under this prefix is the console's: role-gated and audited, never rate limited. */
export const CONSOLE_PREFIX = '/admin';
export const CONSOLE_REASON =
  "The administration console: every route is role-gated (the security spec's CONSOLE table) and every write is audited with a reason; the caller is an operator, not a member.";

/** Whether a `METHOD /path` is a write. */
export function isWrite(route: string): boolean {
  return !/^(GET|HEAD|OPTIONS) /.test(route);
}

/** The ceilings that hold a route, by the router's `METHOD /path`. */
export function ceilingsOf(route: string): CeilingDefinition[] {
  return CEILINGS.filter((ceiling) => ceiling.routes.includes(route));
}

/**
 * What the inventory says about a write: its ceilings, its exemption, the
 * console, or nothing -- and nothing is what the security spec fails on.
 */
export function coverageOf(
  route: string,
):
  | { kind: 'limited'; actions: string[] }
  | { kind: 'exempt'; reason: string }
  | { kind: 'missing' } {
  const held = ceilingsOf(route);
  if (held.length > 0) return { kind: 'limited', actions: held.map((c) => c.action) };
  const reason = EXEMPT[route];
  if (reason !== undefined) return { kind: 'exempt', reason };
  const path = route.split(' ')[1] ?? '';
  if (path === CONSOLE_PREFIX || path.startsWith(`${CONSOLE_PREFIX}/`)) {
    return { kind: 'exempt', reason: CONSOLE_REASON };
  }
  return { kind: 'missing' };
}

/**
 * The one ceiling a refused (429) request on this route was refused by, when
 * the API must count it after the fact: a database-enforced ceiling, whose
 * trigger rolled its own count back. `null` for a route whose refusals are
 * counted where they are decided (the API-enforced ones), or that has none.
 */
export function refusalCountedOnResponse(method: string, url: string | undefined): string | null {
  if (url === undefined) return null;
  const held = ceilingsOf(`${method} ${url}`).filter((c) => c.enforced === 'database');
  return held.length === 1 ? (held[0]?.action ?? null) : null;
}
