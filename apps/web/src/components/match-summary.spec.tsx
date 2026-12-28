import type { MatchSummaryResponse } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { EN } from '@/i18n/messages';

vi.mock('@/lib/summary-actions', () => ({ regenerateSummaryAction: () => undefined }));

const { MatchSummaryPanel, plainSummary } = await import('./match-summary');

/**
 * A draft held back is not the reader's business (T-1799, F4): the public
 * page says only that there is no written summary (rule 3); an editor, who
 * can write a new version, still reads why.
 */
const rejected: MatchSummaryResponse = {
  fixture_id: 'f1',
  summary: { coverage: 'not_supplied', last_updated_at: null, data: null },
  reason: 'rejected',
  versions: 1,
};
const panel = (editor: boolean, locale = 'en', summary = rejected) =>
  renderToStaticMarkup(
    <MatchSummaryPanel
      locale={locale}
      timeZone="Europe/London"
      fixtureId="f1"
      status="finished"
      summary={summary}
      editor={editor}
    />,
  );

describe('the match summary when the last draft was held back (T-1799, F4)', () => {
  it('tells a reader only that there is no written summary', () => {
    const html = panel(false);
    expect(html).toContain('data-state="rejected"');
    expect(html).toContain(EN['summary.reason.held']);
    expect(html).not.toContain('did not agree');
    expect(html).not.toContain('held back');
    expect(panel(false, 'fa')).toContain('برای این بازی خلاصه‌ی نوشته‌شده‌ای نیست');
  });

  it('tells an editor why', () => {
    expect(panel(true)).toContain(EN['summary.reason.rejected']);
  });

  it('says the same of a match whose texts are all held back, and why only to an editor (D-644)', () => {
    const withheld = { ...rejected, reason: 'withheld' as const, versions: 0 };
    const html = panel(false, 'en', withheld);
    expect(html).toContain(EN['summary.reason.held']);
    expect(html).not.toContain(EN['summary.reason.withheld']);
    expect(panel(true, 'en', withheld)).toContain(EN['summary.reason.withheld']);
  });

  it('keeps the other reasons as they were', () => {
    expect(panel(false, 'en', { ...rejected, reason: 'not_generated' })).toContain(
      EN['summary.reason.notGenerated'],
    );
  });
});

describe('plainSummary (T-2044)', () => {
  it('drops markdown emphasis and keeps the words', () => {
    expect(
      plainSummary(
        'The **CONMEBOL Libertadores Final** between **Palmeiras** and __Estudiantes__ ended **1-0**.',
      ),
    ).toBe('The CONMEBOL Libertadores Final between Palmeiras and Estudiantes ended 1-0.');
  });

  it('leaves a lone star, an underscore in a name and plain prose alone', () => {
    expect(plainSummary('A 5* rating; snake_case_name; 2 ** 3')).toBe(
      'A 5* rating; snake_case_name; 2 ** 3',
    );
    expect(plainSummary('First paragraph.\n\nSecond.')).toBe('First paragraph.\n\nSecond.');
    expect(plainSummary('my__init__x, a__b__c and 2**3 and 4**5')).toBe(
      'my__init__x, a__b__c and 2**3 and 4**5',
    );
    expect(plainSummary('بازی **پرسپولیس** و (__استقلال__).')).toBe('بازی پرسپولیس و (استقلال).');
  });
});
