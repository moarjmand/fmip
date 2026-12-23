import type {
  ConsoleCommand,
  ConsoleRequestCounts,
  ConsoleSnapshot,
  SocialConsoleView,
} from '@fmip/contracts';
import { ConsoleLink as Link } from './console-link';
import { isDataDecision, pendingAnswer } from './data-decisions';
import { titleWithheld, triageGroup } from './triage';
import { Card, fa, when } from './ui';

/**
 * «منتظر شما» (T-2209): everything in the console that waits on a person, one
 * row a kind, the nearest deadline first. It replaces four counts that led
 * nowhere and one flat list of every open question.
 */

/** How long before its deadline a row says so in the warning colour. */
const SOON_MS = 6 * 60 * 60 * 1000;

export interface InboxRow {
  key: 'social' | 'decisions' | 'data' | 'requests' | 'findings';
  href: string;
  label: string;
  /** `null` when it could not be read: said as such, never as none (rule 3). */
  count: number | null;
  /** The first thing waiting, in its own words; `null` where there are none to show. */
  first: string | null;
  deadline: string | null;
}

/** The rows, from what the page read; a source that could not be read gives a row without a count. */
export function inboxRows(
  sources: {
    snapshot: ConsoleSnapshot;
    commands: readonly ConsoleCommand[];
    counts: ConsoleRequestCounts | null;
    social: Pick<SocialConsoleView, 'queue'> | null;
  },
  now: Date,
): InboxRow[] {
  const { snapshot, commands, counts, social } = sources;
  const unanswered = snapshot.decisions.filter(
    (d) => d.status === 'open' && pendingAnswer(d, commands) === null,
  );
  // The oldest question first: it has waited longest.
  const oldest = [...unanswered].sort((a, b) =>
    (a.raised ?? '9999').localeCompare(b.raised ?? '9999'),
  );
  const desk = oldest.filter((d) => !isDataDecision(d));
  const data = oldest.filter(isDataDecision);
  const posts = (social?.queue ?? [])
    .filter(
      (post) => post.state === 'pending_approval' && Date.parse(post.expires_at) > now.getTime(),
    )
    .sort((a, b) => a.expires_at.localeCompare(b.expires_at));
  const critical = snapshot.findings.filter(
    (f) => f.severity === 'critical' && f.pending == null && triageGroup(f) === 'needs',
  );
  const rows: InboxRow[] = [
    {
      key: 'social',
      href: '/social',
      label: 'پست منتظر تأیید',
      count: social === null ? null : posts.length,
      first: null,
      deadline: posts[0]?.expires_at ?? null,
    },
    {
      key: 'findings',
      href: '/findings?severity=critical',
      label: 'یافته‌ی بحرانی بی‌تصمیم',
      count: critical.length,
      first: critical[0] === undefined || titleWithheld(critical[0]) ? null : critical[0].title,
      deadline: null,
    },
    {
      key: 'decisions',
      href: '/decisions',
      label: 'تصمیم',
      count: desk.length,
      first: desk[0]?.title ?? null,
      deadline: null,
    },
    {
      key: 'data',
      href: '/data-decisions',
      label: 'پرسش درباره‌ی داده',
      count: data.length,
      first: data[0]?.title ?? null,
      deadline: null,
    },
    {
      key: 'requests',
      href: '/requests',
      label: 'درخواست باز هم‌تیمی',
      count: counts?.open ?? null,
      first: null,
      deadline: null,
    },
  ];
  // Only a row with a deadline moves; the rest keep the order above.
  return rows
    .filter((row) => row.count !== 0)
    .sort((a, b) => (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999'));
}

export function Inbox({ rows, now }: { rows: readonly InboxRow[]; now: Date }) {
  return (
    <Card title="منتظر شما">
      {rows.length === 0 ? (
        <p className="text-sm text-muted">چیزی منتظر شما نیست.</p>
      ) : (
        <ul className="flex flex-col">
          {rows.map((row) => {
            const soon =
              row.deadline !== null && Date.parse(row.deadline) - now.getTime() < SOON_MS;
            return (
              <li key={row.key} className="border-b border-default last:border-b-0">
                <Link
                  href={row.href}
                  data-inbox={row.key}
                  className="group flex min-h-touch items-center gap-3 rounded-control py-2.5"
                >
                  <span className="grid h-9 min-w-9 flex-none place-items-center rounded-control bg-surface-raised px-2 text-base font-bold text-accent">
                    {row.count === null ? '؟' : fa(row.count)}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-sm font-bold text-fg underline decoration-transparent underline-offset-4 group-hover:decoration-current">
                      {row.label}
                    </span>
                    {row.count === null && (
                      <span className="text-xs text-warning">
                        شمارش خوانده نشد؛ یعنی نمی‌دانیم، نه این‌که چیزی نیست.
                      </span>
                    )}
                    {row.first !== null && (
                      <bdi dir="auto" className="line-clamp-1 text-xs text-muted">
                        {row.first}
                      </bdi>
                    )}
                    {row.deadline !== null && (
                      <span className={`text-xs ${soon ? 'text-warning' : 'text-muted'}`}>
                        نخستین مهلت: {when(row.deadline)}
                      </span>
                    )}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
