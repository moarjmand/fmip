import type {
  ConsoleMemberResponse,
  ConsoleMemberRow,
  ConsoleMembersResponse,
} from '@fmip/contracts';

/** Made-up members for the specs and the screenshots (T-2288): nobody real is here. */

export const MEMBERS_NOW = '2026-12-26T18:00:00.000Z';
const before = (days: number, hours = 0): string =>
  new Date(Date.parse(MEMBERS_NOW) - days * 86_400_000 - hours * 3_600_000).toISOString();
const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const row = (
  n: number,
  username: string,
  display_name: string,
  over: Partial<ConsoleMemberRow> = {},
): ConsoleMemberRow => ({
  id: id(n),
  username,
  display_name,
  status: 'active',
  email_verified: true,
  roles: [],
  created_at: before(n * 4),
  last_seen_at: before(0, n * 3),
  predictions: 0,
  open_reports: 0,
  open_appeals: 0,
  restrictions: 0,
  ...over,
});

export const MEMBER_ROWS: ConsoleMemberRow[] = [
  row(1, 'negar_sample', 'نگار نمونه', { email_verified: false }),
  row(2, 'arash_10', 'آرش آزمایشی', { predictions: 14 }),
  row(3, 'late_winner', 'Late Winner', { open_reports: 2, predictions: 31 }),
  row(4, 'sample_editor', 'نویسنده‌ی نمونه', { roles: ['editor'], predictions: 6 }),
  row(5, 'offside_trap', 'Offside Trap', { restrictions: 1, open_appeals: 1, predictions: 9 }),
  row(6, 'closed_one', 'حساب تعلیق‌شده', { status: 'suspended', last_seen_at: before(12) }),
  row(9, 'quiet_fan', 'هوادار بی‌خبر', { last_seen_at: null }),
];

export function membersAnswer(over: Partial<ConsoleMembersResponse> = {}): ConsoleMembersResponse {
  return {
    generated_at: MEMBERS_NOW,
    query: '',
    filter: 'all',
    sort: 'joined',
    page: 1,
    pages: 1,
    total: MEMBER_ROWS.length,
    members: MEMBER_ROWS,
    counts: {
      all: 7,
      new: 1,
      active: 5,
      predicted: 3,
      unverified: 1,
      no_prediction: 1,
      quiet: 1,
      review: 2,
      restricted: 2,
      roles: 1,
      deleted: 1,
    },
    ...over,
  };
}

/** The fifth of them: a restriction, an appeal with no answer, and what was done before. */
export function memberAnswer(over: Partial<ConsoleMemberResponse> = {}): ConsoleMemberResponse {
  return {
    generated_at: MEMBERS_NOW,
    member: MEMBER_ROWS[4]!,
    acting: 'ready',
    email_masked: 'o***@example.org',
    email_verified_at: before(20),
    verification_mail: { outcome: 'sent', at: before(20) },
    language: 'fa',
    sessions: 2,
    push_devices: 1,
    role_grants: [],
    activity: {
      predictions_28d: 5,
      last_predicted_at: before(2),
      follows: 4,
      friends: 3,
      groups: 1,
    },
    moderation: {
      reports: [
        { reason: 'abuse', day: before(6).slice(0, 10), answered: true },
        { reason: 'spam', day: before(30).slice(0, 10), answered: true },
      ],
      decisions: [
        {
          id: id(101),
          moderator: 'sample_admin',
          outcome: 'sanctioned',
          reason: 'پیام‌های توهین‌آمیز پشت سر هم در گروه.',
          created_at: before(5),
          subject_type: 'member',
        },
      ],
      sanctions: [
        {
          id: id(102),
          scope: 'messaging',
          starts_at: before(5),
          ends_at: before(-2),
          active: true,
          lifted_at: null,
          lift_reason: null,
        },
      ],
      appeals: [
        {
          id: id(103),
          body: 'فکر می‌کنم آن پیام‌ها شوخی بود و اشتباه برداشت شده است.',
          created_at: before(4),
          overdue: false,
          answer: null,
        },
      ],
    },
    history: [
      {
        at: before(5),
        actor: 'sample_admin',
        action: 'moderation.decide',
        reason: 'پیام‌های توهین‌آمیز پشت سر هم در گروه.',
        status: null,
      },
      {
        at: before(60),
        actor: 'sample_admin',
        action: 'user.status',
        reason: 'اعتراضش پذیرفته شد.',
        status: 'active',
      },
    ],
    ...over,
  };
}
