import type {
  ConsoleCommand,
  ConsoleDesk,
  ConsoleRequestCounts,
  ConsoleSnapshot,
  SocialConsoleWaiting,
} from '@fmip/contracts';
import { ConsoleLink as Link } from './console-link';
import { DESK_TITLE, deskHref, deskView, deskWaiting, otherDesk } from './desks';
import { WITHHELD_WORDS, titleWithheld } from './triage';
import { Card } from './ui';
import { useT } from '#console-t';
import { plural, type ConsoleT } from '@/lib/console-lang';
import { direction } from './markdown';

/**
 * «منتظر شما» (T-2209): everything in the console that waits on a person, one
 * row a kind, the nearest deadline first. It replaces four counts that led
 * nowhere and one flat list of every open question.
 */

/** How long before its deadline a row says so in the warning colour. */
const SOON_MS = 6 * 60 * 60 * 1000;

export interface InboxRow {
  key: 'social' | 'requests' | ConsoleDesk;
  href: string;
  label: string;
  /** `null` when it could not be read: said as such, never as none (rule 3). */
  count: number | null;
  /** The first thing waiting, in its own words; `null` where there are none to show. */
  first: string | null;
  /** How many of them are critical findings. */
  critical?: number;
  deadline: string | null;
}

/** The rows, from what the page read; a source that could not be read gives a row without a count. */
export function inboxRows(
  sources: {
    snapshot: ConsoleSnapshot;
    commands: readonly ConsoleCommand[];
    counts: ConsoleRequestCounts | null;
    social: SocialConsoleWaiting | null;
    /** The desk of the person who reads: theirs comes before the other's (T-2230). */
    desk: ConsoleDesk;
  },
  t: ConsoleT,
): InboxRow[] {
  const { snapshot, commands, counts, social } = sources;
  const deskRow = (desk: ConsoleDesk): InboxRow => {
    const view = deskView(snapshot, commands, desk);
    const critical = view.important.filter((f) => f.severity === 'critical');
    // A critical finding is said before the question that has waited longest.
    const [finding, question] = [critical[0], view.questions[0]];
    return {
      key: desk,
      href: deskHref(desk),
      label: t(DESK_TITLE[desk]),
      count: deskWaiting(view),
      first:
        finding !== undefined
          ? titleWithheld(finding)
            ? t(WITHHELD_WORDS)
            : finding.title
          : (question?.title ?? view.important[0]?.title ?? null),
      deadline: null,
      critical: critical.length,
    };
  };
  const rows: InboxRow[] = [
    {
      key: 'social',
      href: '/social',
      label: t('پست منتظر تأیید', 'Posts waiting for approval'),
      count: social?.posts ?? null,
      first: null,
      deadline: social?.deadline ?? null,
    },
    deskRow(sources.desk),
    deskRow(otherDesk(sources.desk)),
    {
      key: 'requests',
      href: '/requests',
      label: t('درخواست باز هم‌تیمی', 'Open teammate requests'),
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
  const t = useT();
  return (
    <Card title={t('منتظر شما', 'Waiting for you')}>
      {rows.length === 0 ? (
        <p className="text-sm text-muted">
          {t('چیزی منتظر شما نیست.', 'Nothing is waiting for you.')}
        </p>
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
                    {row.count === null ? t('؟', '?') : t.n(row.count)}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-sm font-bold text-fg underline decoration-transparent underline-offset-4 group-hover:decoration-fg">
                      {row.label}
                    </span>
                    {row.count === null && (
                      <span className="text-xs text-warning">
                        {t(
                          'شمارش خوانده نشد؛ یعنی نمی‌دانیم، نه این‌که چیزی نیست.',
                          'The count could not be read; that means we do not know, not that there is nothing.',
                        )}
                      </span>
                    )}
                    {row.critical !== undefined && row.critical > 0 && (
                      <span className="text-xs text-danger">
                        {t(
                          <>{t.n(row.critical)} یافته‌ی بحرانی</>,
                          <>{plural(row.critical, 'critical finding')}</>,
                        )}
                      </span>
                    )}
                    {row.first !== null && (
                      <bdi
                        dir={direction(row.first)}
                        className={`line-clamp-1 text-xs text-muted ${t.lang === 'en' ? 'self-start' : ''}`.trim()}
                      >
                        {row.first}
                      </bdi>
                    )}
                    {row.deadline !== null && (
                      <span className={`text-xs ${soon ? 'text-warning' : 'text-muted'}`}>
                        {t(
                          <>نخستین مهلت: {t.when(row.deadline)}</>,
                          <>First deadline: {t.when(row.deadline)}</>,
                        )}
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
