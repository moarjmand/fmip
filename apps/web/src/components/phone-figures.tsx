import type { ReactNode } from 'react';
import { Translated } from '@/components/translated';
import type { MessageKey } from '@/i18n/messages';

/**
 * A wide table's lesser figures on a phone (T-2285, D-573): under the row's
 * name, each behind its column's word, so the two columns the reader came for
 * fit on the screen. Drawn below 768px only, where these figures' own columns
 * are `max-md:hidden`, so a figure is read once at every width. A server
 * component.
 */
export function PhoneFigures({
  locale,
  figures,
}: {
  locale: string;
  figures: readonly PhoneFigure[];
}) {
  return (
    <dl className="text-xs text-caption md:hidden" data-testid="phone-figures">
      {figures.map(({ label, value }) => (
        // One run of text: a label of two words stays whole and keeps its number.
        <div key={label} className="inline">
          <dt className="inline whitespace-nowrap">
            <Translated locale={locale} message={label} />
          </dt>
          {'\u00a0'}
          <dd className="me-1.5 inline text-muted">{value}</dd>{' '}
        </div>
      ))}
    </dl>
  );
}

/** One of a table row's figures: its column's own word, and the value as the column writes it. */
export interface PhoneFigure {
  label: MessageKey;
  value: ReactNode;
}
