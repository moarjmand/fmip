import { redirect } from 'next/navigation';
import { ConsoleLink as Link } from '@/app/console/console-link';
import type { ReactNode } from 'react';
import { signOut } from '@/lib/console-actions';
import { consoleHeartbeat, consoleMe, consoleRequestCounts } from '@/lib/console-api';
import { consoleBase, consoleUrl } from '@/lib/console-base';
import { ConsoleNav, type ConsoleNavGroup } from '@/app/console/console-nav';
import { LangSwitch } from '@/app/console/lang-switch';
import { DESK_TITLE, menuBadge } from '@/app/console/desks';
import { LiveHeartbeat } from '@/app/console/heartbeat-clock';
import { PRACTICE_PATH, PRACTICE_TITLE } from '../practice-words';
import { ROBOTS_PATH, ROBOTS_TITLE } from '@/app/console/robot-words';
import { SITE_PATH, SITE_TITLE } from '@/app/console/site-words';
import { consoleT } from '@/lib/console-t-server';

export const dynamic = 'force-dynamic';

/**
 * The menu in the order of a day (T-2207): what waits on a person, what there
 * is to read, what is planned, and the system under it.
 */
const NAV = [
  {
    title: { fa: 'کارهای شما', en: 'Your work' },
    links: [
      ['/', { fa: 'نمای کلی', en: 'Overview' }],
      // T-2230 (D-542): one desk a person, in place of «تصمیم‌ها» and «تصمیم‌های داده».
      ['/desk/mostafa', DESK_TITLE.mostafa],
      ['/desk/mohammad', DESK_TITLE.mohammad],
      ['/requests', { fa: 'درخواست‌های هم‌تیمی', en: 'Teammate requests' }],
      ['/social', { fa: 'شبکه‌های اجتماعی', en: 'Social media' }],
      ['/findings', { fa: 'یافته‌ها', en: 'Findings' }],
    ],
  },
  {
    title: { fa: 'خواندن', en: 'Reading' },
    links: [
      ['/reports', { fa: 'گزارش‌ها', en: 'Reports' }],
      ['/model', { fa: 'مدل پیش‌بینی', en: 'Forecast model' }],
      [PRACTICE_PATH, PRACTICE_TITLE],
      ['/competitors', { fa: 'رقیب‌ها', en: 'Competitors' }],
    ],
  },
  {
    title: { fa: 'برنامه', en: 'Planning' },
    links: [
      ['/board', { fa: 'تابلوی پروژه', en: 'Project board' }],
      ['/calendar', { fa: 'تقویم و یادآورها', en: 'Calendar and reminders' }],
      ['/checklist', { fa: 'فهرست راه‌اندازی', en: 'Launch checklist' }],
      ['/canvas', { fa: 'بوم کسب‌وکار', en: 'Business canvas' }],
    ],
  },
  {
    title: { fa: 'سامانه', en: 'System' },
    links: [
      [SITE_PATH, SITE_TITLE],
      ['/members', { fa: 'کاربران سایت', en: 'Site members' }],
      [ROBOTS_PATH, ROBOTS_TITLE],
      ['/server', { fa: 'وضعیت سرور', en: 'Server status' }],
      ['/providers', { fa: 'ارائه‌دهنده‌های داده', en: 'Data providers' }],
      ['/audit', { fa: 'کارنامه‌ی کنسول', en: 'Console log' }],
    ],
  },
] as const;

/**
 * Every console page but sign-in and the invitation (D-340): no session, no
 * page. Links are the console's own paths, under its base (D-341); the proxy
 * maps them under `app/console`.
 */
export default async function ConsoleAppLayout({ children }: { children: ReactNode }) {
  const t = await consoleT();
  const me = await consoleMe();
  if (!me.ok) redirect(await consoleUrl('/login'));
  // The open requests' count for the menu (T-1728), and the computer's
  // heartbeat on every page (T-1906), said as unread when it cannot be read.
  const [counts, heartbeat] = await Promise.all([consoleRequestCounts(), consoleHeartbeat()]);
  const now = new Date();
  // What waits behind a link: the requests' count, and each desk's questions
  // and important findings with no answer waiting (T-2230), from the heartbeat.
  // «؟» where it could not be read: no badge would look like nothing waiting.
  const beat = heartbeat.ok ? heartbeat.data : null;
  const waiting: Record<string, { count: number | null | undefined; label: string }> = {
    '/requests': {
      count: counts.ok ? counts.data.open : null,
      label: t('درخواست باز', 'open requests'),
    },
    '/desk/mostafa': {
      count: beat?.desks?.mostafa,
      label: t('مورد منتظر تصمیم', 'items waiting for a decision'),
    },
    '/desk/mohammad': {
      count: beat?.desks?.mohammad,
      label: t('مورد منتظر تصمیم', 'items waiting for a decision'),
    },
  };
  const base = await consoleBase();
  const groups: ConsoleNavGroup[] = await Promise.all(
    NAV.map(async (group) => ({
      title: t(group.title),
      items: await Promise.all(
        group.links.map(async ([path, label]) => {
          const badge = waiting[path];
          return {
            path,
            label: t(label),
            href: await consoleUrl(path),
            ...(badge === undefined ? {} : menuBadge(badge.count, badge.label, t)),
          };
        }),
      ),
    })),
  );
  // T-1871: the menu is a column at the inline-start edge (the right in
  // Persian, the left in English) from 1024px, sticky at the window's height with its own scroll.
  // Below that one row that stays at the top (T-2207): the menu's button and
  // the console's name; the account is inside the menu it opens.
  return (
    <div className="lg:flex lg:items-start">
      <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-default bg-surface px-4 py-1.5 md:px-8 lg:h-dvh lg:w-64 lg:shrink-0 lg:flex-col lg:items-stretch lg:border-e lg:border-b-0 lg:px-0 lg:py-4">
        <Link
          href="/"
          className="me-auto inline-flex min-h-touch items-center text-base font-bold text-fg lg:me-0 lg:px-6"
        >
          {t(
            <>
              کنسول عامل‌ها
              <span className="ms-2 text-xs font-normal text-caption">Stadiomind</span>
            </>,
            <>
              Agents console{' '}
              <span className="ms-2 text-xs font-normal text-caption">Stadiomind</span>
            </>,
          )}
        </Link>
        <ConsoleNav groups={groups} base={base} renderedAt={now.getTime()}>
          <span dir={t.own(me.data.display_name)} className="min-w-0 truncate text-muted">
            {me.data.display_name}
          </span>
          <div className="ms-auto">
            <LangSwitch />
          </div>
          <form action={signOut}>
            <button
              type="submit"
              className="min-h-touch rounded-control border border-strong px-3 text-sm text-fg"
            >
              {t('خروج', 'Sign out')}
            </button>
          </form>
        </ConsoleNav>
      </header>
      <main className="page-frame flex min-w-0 flex-col gap-4 py-4 lg:flex-1 lg:gap-5 lg:py-5">
        <LiveHeartbeat heartbeat={beat} renderedAt={now.getTime()} />
        {children}
      </main>
    </div>
  );
}
