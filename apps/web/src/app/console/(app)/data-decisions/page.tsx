import type { Metadata } from 'next';
import { consoleCommands, consoleSnapshot } from '@/lib/console-api';
import { consoleBase } from '@/lib/console-base';
import { siteUrl } from '@/lib/seo';
import { DataDecisionsTab, dataFilterOf } from '../../data-decisions';
import { Card, PageTitle } from '../../ui';

export const metadata: Metadata = { title: 'منتظر تصمیم مدیر' };

type Search = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (value: string | string[] | undefined): string | undefined =>
  typeof value === 'string' ? value : undefined;

/**
 * «منتظر تصمیم مدیر» (T-2137): the desk's questions on the site's football
 * data and content, filtered by `?show=` (open, decided, all) and `?kind=`
 * (match, player, team, competition, other). When the snapshot cannot be
 * read the page says so, never an empty list that looks real (rule 3).
 */
export default async function ConsoleDataDecisionsPage({ searchParams }: Search) {
  const query = await searchParams;
  const filter = dataFilterOf({ show: one(query.show), kind: one(query.kind) });
  const [snapshotResult, commandsResult, base] = await Promise.all([
    consoleSnapshot(),
    consoleCommands(),
    consoleBase(),
  ]);
  if (!snapshotResult.ok) {
    return (
      <>
        <PageTitle>منتظر تصمیم مدیر</PageTitle>
        <Card>
          <p role="alert" className="text-sm text-danger">
            پرسش‌ها اکنون خوانده نمی‌شوند؛ این یعنی نمی‌دانیم، نه این‌که پرسشی نیست. کمی بعد صفحه را
            دوباره باز کنید.
          </p>
        </Card>
      </>
    );
  }
  return (
    <DataDecisionsTab
      decisions={snapshotResult.data.snapshot?.decisions ?? []}
      commands={commandsResult.ok ? commandsResult.data.commands : []}
      filter={filter}
      site={siteUrl()}
      now={new Date()}
      base={base}
    />
  );
}
