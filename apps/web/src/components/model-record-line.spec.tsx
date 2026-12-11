import type { AccuracyMetrics, PublicModelAccuracyResponse } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ModelRecordLine,
  competitionModelRecord,
  forgetSharedModelAccuracy,
  sharedModelAccuracy,
} from './model-record-line';

/**
 * The model's record in the match's competition on the match page (T-2058,
 * readiness 8836c94a): the figures as the accuracy page has them, an early
 * record said as one, nothing at all with nothing scored (rule 3), and one
 * answer shared by every match page for five minutes.
 */

const metrics = (over: Partial<AccuracyMetrics>): AccuracyMetrics => ({
  forecasts: 0,
  matches: 0,
  coverage: 'not_supplied',
  accuracy: null,
  rps: null,
  brier: null,
  log_loss: null,
  uniform_rps: null,
  ...over,
});

const answer = (competitions: PublicModelAccuracyResponse['competitions']) =>
  ({
    period: 'month',
    minimum_matches: 30,
    competitions,
  }) as unknown as PublicModelAccuracyResponse;

const LIGA = {
  competition: { id: 'liga', name: 'LaLiga' },
  model_versions: ['dixon-coles-elo@0.7.0'],
  total: metrics({
    forecasts: 90,
    matches: 82,
    coverage: 'available',
    accuracy: 0.573,
    rps: 0.198,
    uniform_rps: 0.245,
  }),
  points: [],
};
const CUP = {
  competition: { id: 'cup', name: 'Copa' },
  model_versions: ['dixon-coles-elo@0.7.0'],
  total: metrics({
    forecasts: 12,
    matches: 6,
    coverage: 'limited',
    accuracy: 0.5,
    rps: 0.26,
    uniform_rps: 0.245,
  }),
  points: [],
};
const NONE = {
  competition: { id: 'none', name: 'Nothing' },
  model_versions: [],
  total: metrics({}),
  points: [],
};

const text = (html: string) => html.replace(/<[^>]+>/g, '');
const draw = (id: string, name: string, locale = 'en') =>
  renderToStaticMarkup(
    <ModelRecordLine
      record={competitionModelRecord(answer([LIGA, CUP, NONE]), id, name)}
      locale={locale}
    />,
  );

describe('the model’s record on the match page', () => {
  it('says the count, how often it was right and its error against a guess, with a link', () => {
    const html = draw('liga', 'LaLiga');
    expect(html).toContain('data-early="false"');
    expect(text(html)).toBe(
      'LaLiga: the published model, all its versions together, has been scored on 82 matches here, and its likeliest outcome happened 57.3% of the time. ' +
        'Its probabilities had 19% less error than a guess of one third each. The model’s record',
    );
    expect(html).toContain('href="/en/model-accuracy"');
    expect(html).not.toContain('model-record-early');
  });

  it('counts every published version together, never one version (T-2082)', () => {
    // The forecast card beside it names one version (e.g. 0.7.0); this line's
    // figures are the competition's whole record, so it says so.
    expect(text(draw('liga', 'LaLiga'))).toContain('all its versions together');
    expect(text(draw('liga', 'لالیگا', 'fa'))).toContain('همه‌ی نسخه‌هایش با هم');
    expect(text(draw('liga', 'LaLiga'))).not.toMatch(/\d+\.\d+\.\d+/);
  });

  it('marks an early record, and says more error when it was worse than a guess', () => {
    const html = draw('cup', 'Copa');
    expect(html).toContain('data-early="true"');
    expect(text(html)).toContain('scored on 6 matches here');
    expect(text(html)).toContain('6% more error than a guess of one third each.');
    expect(text(html)).toContain('Early record: fewer than 30 matches, not a verdict.');
  });

  it('says the same error when it ties a guess, and nothing about error without the figures', () => {
    const tie = { ...LIGA, total: { ...LIGA.total, rps: 0.245 } };
    const none = { ...LIGA, total: { ...LIGA.total, rps: null } };
    const line = (series: typeof LIGA) =>
      text(
        renderToStaticMarkup(
          <ModelRecordLine
            record={competitionModelRecord(answer([series]), 'liga', 'LaLiga')}
            locale="en"
          />,
        ),
      );
    expect(line(tie)).toContain(
      'Its probabilities had the same error as a guess of one third each.',
    );
    expect(line(none)).not.toContain('error');
    expect(line(none)).toContain('57.3% of the time.');
  });

  it('marks an English fallback as English on a page whose language has no translation', () => {
    const html = draw('liga', 'LaLiga', 'ar');
    expect(html).toContain('lang="en"');
  });

  it('draws nothing with nothing scored, an unknown competition or no answer (rule 3)', () => {
    expect(draw('none', 'Nothing')).toBe('');
    expect(draw('elsewhere', 'Elsewhere')).toBe('');
    expect(competitionModelRecord(null, 'liga', 'LaLiga')).toBeNull();
  });

  it('writes Persian in Persian digits, the competition by the name the page uses', () => {
    const fa = text(draw('liga', 'لالیگا', 'fa'));
    expect(fa).toContain(
      'لالیگا: مدل منتشرشده، همه‌ی نسخه‌هایش با هم، در این رقابت روی ۸۲ بازی ارزیابی شده',
    );
    // A Latin name in a Persian sentence keeps its own direction.
    expect(draw('liga', 'LaLiga', 'fa')).toContain('<bdi>LaLiga</bdi>');
    expect(fa).toContain('۱۹٪ خطای کمتر از حدسِ یک‌سوم برای هر نتیجه داشت.');
    expect(draw('liga', 'لالیگا', 'fa')).toContain('href="/fa/model-accuracy"');
  });
});

describe('one answer for every match page', () => {
  beforeEach(() => forgetSharedModelAccuracy());

  it('reads once in five minutes, then again', async () => {
    const read = vi.fn(async () => answer([LIGA]));
    await sharedModelAccuracy(read, 0);
    await sharedModelAccuracy(read, 4 * 60 * 1000);
    expect(read).toHaveBeenCalledTimes(1);
    await sharedModelAccuracy(read, 5 * 60 * 1000);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('turns a read that throws into no answer, and asks again', async () => {
    const read = vi
      .fn<() => Promise<PublicModelAccuracyResponse | null>>()
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValueOnce(answer([LIGA]));
    expect(await sharedModelAccuracy(read, 0)).toBeNull();
    expect(await sharedModelAccuracy(read, 1000)).not.toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('does not keep a failed answer', async () => {
    const read = vi
      .fn<() => Promise<PublicModelAccuracyResponse | null>>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(answer([LIGA]));
    expect(await sharedModelAccuracy(read, 0)).toBeNull();
    expect(await sharedModelAccuracy(read, 1000)).not.toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
  });
});
