import type { Metadata } from 'next';
import { GateCard } from '@/components/gate-card';
import { Translated } from '@/components/translated';
import { HUB_PICKS, YouHub } from '@/components/you-hub';
import Link from '@/components/ui/link';
import { DEFAULT_LOCALE, type Locale, isLocale } from '@/i18n/locales';
import { t } from '@/i18n/messages';
import { fetchFollowing, fetchMe, fetchMyPredictions, fetchMyRating } from '@/lib/api';
import { pageTimeZone } from '@/lib/reader-time-zone-server';
import { pageMetadata } from '@/lib/seo';
import { sessionCookieHeader } from '@/lib/session';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const resolved: Locale = isLocale(locale) ? locale : DEFAULT_LOCALE;
  return pageMetadata({
    locale,
    path: '/you',
    title: `${t(resolved, 'shell.tab.you')} · Stadiomind`,
    description: t(resolved, 'gate.you'),
    index: false,
  });
}

/**
 * Where the phone's You tab leads a guest (T-1736, D-358): one sentence on
 * what an account gives, then Create account and Sign in, in that order, in
 * place of a bare sign-in form. The gate carries no return address: an
 * account action lands where it always did. A member sees their own page
 * (`YouHub`, T-2282, D-570): their picks, rating and follows, then the rest.
 */
export default async function YouPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const cookie = await sessionCookieHeader();
  const me = await fetchMe(cookie);
  if (me !== null && cookie !== undefined) {
    const [history, rating, following, { timeZone }] = await Promise.all([
      fetchMyPredictions(cookie, HUB_PICKS),
      fetchMyRating(cookie),
      fetchFollowing(cookie),
      pageTimeZone(locale, me),
    ]);
    return (
      <YouHub
        locale={locale}
        me={me}
        history={history}
        rating={rating}
        following={following}
        timeZone={timeZone}
      />
    );
  }

  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-4 p-4 sm:px-8 sm:py-14">
      <GateCard
        locale={locale}
        route="/you"
        eyebrow={<Translated locale={locale} message="shell.tab.you" />}
      />
      {/* What a guest keeps without an account, and where (T-621). */}
      <p className="flex flex-wrap items-center gap-x-2 px-1 text-sm text-muted">
        <Translated locale={locale} message="gate.you.settings" />
        <Link
          href={`/${locale}/settings`}
          className="inline-flex min-h-touch items-center underline"
          data-testid="you-settings"
        >
          <Translated locale={locale} message="nav.settings" />
        </Link>
      </p>
    </main>
  );
}
