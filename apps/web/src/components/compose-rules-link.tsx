import { Translated } from '@/components/translated';

/**
 * "Community rules" beside a composer's send button (T-2039, design
 * des-2026-12-06 3(b)): the rules in plain words, one tap from where a member
 * writes. It opens in a new tab so a half-written message is not lost, and
 * says so to a screen reader. A 44px target, underlined like any link.
 */
export function ComposeRulesLink({ locale, testId }: { locale: string; testId: string }) {
  return (
    <a
      href={`/${locale}/rules#in-plain-words`}
      target="_blank"
      rel="noopener"
      className="inline-flex min-h-touch items-center text-sm font-semibold text-muted underline underline-offset-2 hover:text-fg"
      data-testid={testId}
    >
      <Translated locale={locale} message="rules.composeLink" />
      <span className="sr-only">
        {' '}
        <Translated locale={locale} message="rules.composeLinkNewTab" />
      </span>
    </a>
  );
}
