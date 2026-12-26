import type { ConsoleModelLab, ConsoleModelReport } from '@fmip/contracts';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MODEL_LAB,
  MODEL_LAB_DECEMBER,
  MODEL_REPORT,
  MODEL_REPORT_DECEMBER,
  MODEL_REPORT_EMPTY,
  MODEL_REPORT_THIN,
} from './model-report.fixture';

/**
 * The console's forecast-model page (T-1729, D-355; every version, T-1752,
 * D-371): each section on the API's real answer of 2026-11-06, then the
 * states with too little to show -- nothing published, a version just
 * promoted, no ledger -- and the rule that a version in shadow now is never
 * given a figure of its promotion conditions. Its Persian-only scan is in
 * `console-persian.spec.tsx` with every other console page.
 */

const state = vi.hoisted(() => ({
  report: null as unknown,
  ok: true,
  lab: null as unknown,
  decisions: [] as unknown[],
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, set: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock('@/app/console/console-link', () => ({
  ConsoleLink: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/console-api', () => ({
  consoleModel: () =>
    Promise.resolve(
      state.ok
        ? { ok: true, status: 200, data: state.report, setCookie: null }
        : { ok: false, status: 0, error: null, setCookie: null },
    ),
  consoleSnapshot: () =>
    Promise.resolve({
      ok: true,
      status: 200,
      setCookie: null,
      data: {
        loaded_at: '2026-11-06T20:00:00Z',
        snapshot: {
          schema: 1,
          generated_at: '2026-11-06T20:00:00Z',
          agents: [],
          findings: [],
          brief: null,
          decisions: state.decisions,
          reports: [
            {
              agent: 'model-scientist',
              date: '2026-11-02',
              title: 'پایش هفتگی مدل',
              path: 'ops/reports/model-scientist/2026-11-02.md',
              text: 'متن',
            },
          ],
          model_lab: state.lab,
        },
      },
    }),
}));

async function render(report: ConsoleModelReport, lab: ConsoleModelLab | null = MODEL_LAB) {
  state.report = report;
  state.lab = lab;
  const page = (await import('./(app)/model/page')).default;
  return renderToStaticMarkup(
    <>{await page({ searchParams: Promise.resolve({ part: 'all' }) })}</>,
  );
}

const section = (html: string, id: string): string => {
  const start = html.indexOf(`data-testid="section-${id}"`);
  const end = html.indexOf('data-testid="section-', start + 10);
  return html.slice(start, end === -1 ? undefined : end);
};
const count = (html: string, needle: string): number => html.split(needle).length - 1;

beforeEach(() => {
  state.ok = true;
  state.decisions = [];
});

describe('the parts (T-2213)', () => {
  it('opens on the summary alone, and on one part when it is asked for', async () => {
    await render(MODEL_REPORT);
    const page = (await import('./(app)/model/page')).default;
    const of = async (part?: string) => {
      const html = renderToStaticMarkup(
        <>{await page({ searchParams: Promise.resolve({ part }) })}</>,
      );
      return [...html.matchAll(/data-testid="section-(\w+)"/g)].map((m) => m[1]);
    };
    expect(await of()).toEqual(['now']);
    expect(await of('ledger')).toEqual(['ledger']);
    expect(await of('nonsense')).toEqual(['now']);
    expect(await of('all')).toHaveLength(8);
  });
});

describe('now', () => {
  it('names the published version, its four figures against the guess, and what the record leaves out', async () => {
    const html = await render(MODEL_REPORT);
    const now = section(html, 'now');
    expect(now).toContain('data-testid="published-version"');
    expect(now).toContain('dixon-coles-elo@0.6.0');
    expect(count(now, 'data-testid="tile-strip"')).toBe(4);
    expect(now).toContain('RPS');
    expect(now).toContain('حدس یک‌سوم روی همین مسابقه‌ها');
    expect(now).toContain('data-testid="unscored"');
    expect(now).toContain('data-testid="limited"');
  });

  it("shows the candidate's counts toward its conditions, and that no verdict is recorded", async () => {
    const html = await render(MODEL_REPORT);
    const now = section(html, 'now');
    expect(now).toContain('data-testid="candidate"');
    expect(count(now, 'role="meter"')).toBe(2);
    expect(now).toContain('رسید');
    expect(now).toContain('data-testid="judgement-slot"');
    expect(now).toContain('هنوز ثبت نشده');
    expect(now).not.toContain('data-testid="judgements"');
  });

  it('shows a recorded judgement when the ledger carries one', async () => {
    const html = await render(MODEL_REPORT, {
      ...MODEL_LAB,
      judgements: [
        {
          model_version: 'dixon-coles-elo@0.7.0',
          rule: 'D-336',
          condition: 'no_worse',
          result: 'met',
          judged_on: '2026-11-09',
          matches: 352,
          text: 'بدتر نیست: بالای بازه زیر سقف است.',
          report: null,
        },
      ],
    });
    expect(section(html, 'now')).toContain('data-testid="judgements"');
    expect(section(html, 'now')).toContain('برقرار');
  });
});

describe('the model', () => {
  it('draws the pipeline twice with a pill per stored version, and the matrix of every version', async () => {
    const html = await render(MODEL_REPORT);
    const model = section(html, 'model');
    expect(model).toContain('data-layout="wide"');
    expect(model).toContain('data-layout="narrow"');
    // Four stored versions, so four pills on the first input, in each drawing.
    expect(count(model, '0.1.0: به‌کار می‌رود')).toBeGreaterThanOrEqual(2);
    expect(count(model, '+0.5')).toBeGreaterThanOrEqual(2);
    expect(model).toContain('data-testid="makeup-matrix"');
    for (const number of ['0.2.0', '0.3.0', '0.4.0', '0.8.0']) expect(model).toContain(number);
    // 0.8.0 ran, in the lab, and was refused there.
    expect(model).toContain('فقط در آزمایشگاه؛ رد شد');
    expect(model).toContain('data-testid="version-deltas"');
    expect(model).toContain('۲۳٬۹۰۴ مسابقه');
    expect(model).toContain('هنوز نیامده');
  });
});

describe("every version's record", () => {
  it('lists one row per version and role, the one on the site first, with its lead time', async () => {
    const html = await render(MODEL_REPORT);
    const records = section(html, 'records');
    expect(count(records, 'data-testid="version-row"')).toBe(4);
    expect(records.indexOf('منتشرشده‌ی الان')).toBeLessThan(records.indexOf('در shadow الان'));
    expect(records).toContain('دقیقه');
    expect(records).toContain('روز');
    expect(records).toContain('data-testid="records-warning"');
  });

  it('gives a version in shadow now its competitions as counts only', async () => {
    const html = await render(MODEL_REPORT);
    const records = section(html, 'records');
    const blocks = records.split('data-testid="version-competitions"').slice(1);
    const shadow = blocks.find((b) => b.includes('dixon-coles-elo@0.7.0')) as string;
    expect(shadow).toContain('فقط شمارش');
    expect(shadow).not.toContain('data-testid="interval-strip"');
  });
});

describe('the comparison', () => {
  it('shows the pair under judgement as counts, a withheld strip and the verdict slot, never a figure', async () => {
    const html = await render(MODEL_REPORT);
    const compare = section(html, 'compare');
    expect(compare).toContain('data-testid="method-schematic"');
    expect(compare).toContain('data-testid="rules"');
    const judging = compare
      .split('data-testid="pair"')
      .find((b) => b.startsWith(' data-kind="judging"')) as string;
    expect(judging).toContain('۳۵۳ مسابقه‌ی مشترک');
    expect(judging).toContain('data-testid="withheld-strip"');
    expect(judging).toContain('data-testid="judgement-slot"');
    expect(judging).not.toContain('data-testid="pair-figures"');
    expect(judging).not.toContain('data-testid="difference-strip"');
  });

  it('shows the record pairs with both sides, the difference strip and the words when zero is inside', async () => {
    const html = await render(MODEL_REPORT);
    const compare = section(html, 'compare');
    const records = compare
      .split('data-testid="pair"')
      .filter((b) => b.startsWith(' data-kind="record"'));
    expect(records).toHaveLength(3);
    for (const pair of records) {
      expect(pair).toContain('data-testid="pair-figures"');
      expect(pair).toContain('data-testid="difference-strip"');
      expect(pair).toContain('بازه صفر را در بر می‌گیرد');
    }
    expect(compare).toContain('data-testid="unshared"');
  });
});

describe('calibration and the trend', () => {
  it('draws one set of panels and one trend panel per version with enough matches, the published one open', async () => {
    const html = await render(MODEL_REPORT);
    const cal = section(html, 'calibration');
    // The version being judged has no panels: its calibration and trend wait for the verdict.
    expect(count(cal, 'data-testid="version-calibration"')).toBe(3);
    expect(cal).toContain('data-testid="withheld-versions"');
    expect(cal).toContain('<details open="" data-testid="version-calibration"');
    expect(count(cal, 'data-testid="calibration-draw"')).toBe(9);
    expect(cal).toContain('data-testid="calibration-off"');
    expect(count(cal, 'data-testid="version-trend"')).toBe(3);
  });
});

describe('the ledger', () => {
  it('shows the forest and a card per entry, the large family as one row and one card', async () => {
    const html = await render(MODEL_REPORT);
    const ledger = section(html, 'ledger');
    expect(ledger).toContain('data-testid="ledger-state"');
    expect(ledger).toContain('data-testid="forest"');
    expect(count(ledger, 'data-testid="ledger-entry"')).toBe(MODEL_LAB.entries.length - 5);
    expect(count(ledger, 'data-testid="ledger-family"')).toBe(1);
    expect(ledger).toContain('رد شد');
    expect(ledger).toContain('D-335');
    expect(ledger).toContain('چرا آزموده شد');
  });

  it('says the ledger was not supplied rather than showing an empty section', async () => {
    const html = await render(MODEL_REPORT, null);
    expect(section(html, 'ledger')).toContain('data-testid="ledger-missing"');
    expect(section(html, 'model')).toContain('data-layout="wide"');
  });

  it('says how many entries of the file were left out', async () => {
    const html = await render(MODEL_REPORT, { ...MODEL_LAB, skipped: 2 });
    expect(section(html, 'ledger')).toContain('۲ مورد فایل خوانا نبود');
  });
});

describe('what is not known', () => {
  it('lists the lead times, the limited share, the unscored matches and the late leagues from the answer', async () => {
    const html = await render(MODEL_REPORT);
    const unknown = section(html, 'unknown');
    expect(unknown).toContain('data-testid="unknown-list"');
    expect(unknown).toContain('۳۵۴ مسابقه از ۷۱۵');
    expect(unknown).toContain('۱۰۰ مسابقه از ۸۱۵');
    // An answer that does not say of how many: the count alone.
    expect(unknown).toContain('در ۲۰ لیگ، سایت');
  });
});

describe('with too little to show', () => {
  it('says nothing is published, draws the model anyway and lists no record', async () => {
    const html = await render(MODEL_REPORT_EMPTY, null);
    expect(html).toContain('data-testid="no-published"');
    expect(html).toContain('سرویس مدل پاسخ نداد');
    expect(html).toContain('data-testid="model-schematic"');
    expect(html).toContain('هنوز هیچ نسخه‌ای پیش‌بینی ذخیره نکرده');
    expect(html).toContain('هنوز دو نسخه‌ای مسابقه‌ی مشترک ندارند');
    expect(html).toContain('هنوز هیچ باندی پیش‌بینی کافی ندارد');
    expect(html).toContain('دست‌کم دو هفته');
  });

  it('calls a dozen matches an early record and keeps every section', async () => {
    const html = await render(MODEL_REPORT_THIN);
    expect(section(html, 'now')).toContain('رکورد اولیه');
    expect(section(html, 'records')).toContain('رکورد اولیه');
    expect(count(html, 'data-testid="version-row"')).toBe(1);
    // No band has its hundred matches: the calibration is not known, not good.
    expect(section(html, 'unknown')).toContain('هنوز سنجیدنی نیست');
    expect(section(html, 'unknown')).not.toContain('نشانه‌ی بدی ندارد');
  });

  it('says the figures did not arrive when the API fails or answers an older shape', async () => {
    state.ok = false;
    expect(await render(MODEL_REPORT)).toContain('اعداد مدل از API نرسید');
    state.ok = true;
    expect(await render({ published: null } as unknown as ConsoleModelReport)).toContain(
      'اعداد مدل از API نرسید',
    );
  });
});

describe('a version being judged', () => {
  it('gives its record as counts only, with the note, and no calibration or trend panel', async () => {
    const html = await render(MODEL_REPORT);
    const records = section(html, 'records');
    expect(records).toContain('data-testid="withheld-note"');
    const judged = MODEL_REPORT.versions.find((v) => v.withheld)!;
    expect(judged.record.log_loss).toBeNull();
    expect(judged.record.matches).toBeGreaterThan(0);
    expect(judged.calibration).toEqual([]);
    expect(judged.trend.every((p) => p.log_loss === null)).toBe(true);
  });
});

/** The page as it stood on 2026-12-25: 0.7.0 on the site, 0.9.0 judged and refused (T-2275). */
describe('a version whose one look is taken', () => {
  const december = () => render(MODEL_REPORT_DECEMBER, MODEL_LAB_DECEMBER);

  it('reads judged and refused on every part, never under judgement', async () => {
    const html = await december();
    for (const id of ['now', 'model', 'records', 'compare', 'calibration', 'unknown'])
      expect(section(html, id), id).not.toContain('در حال داوری');
    expect(section(html, 'records')).toContain('داوری شد: رد شد');
    expect(section(html, 'calibration')).toContain('داوری شد: رد شد');
    expect(section(html, 'model')).toContain('در shadow الان؛ رد شد');
    const judged = section(html, 'compare')
      .split('data-testid="pair"')
      .find((b) => b.startsWith(' data-kind="judging"')) as string;
    expect(judged).toContain('داوری شد: رد شد');
    // Its reference is on the site today, not a former version.
    expect(judged).toContain('منتشرشده‌ی الان');
    expect(judged).not.toContain('منتشرشده‌ی پیشین');
    expect(judged).toContain('حکم گرفته شده؛ عددهای بعد از آن نشان داده نمی‌شود');
    // The recorded verdict, and no figure of the matches since (D-450).
    expect(judged).toContain('data-testid="judgements"');
    expect(judged).not.toContain('data-testid="pair-figures"');
    expect(judged).not.toContain('data-testid="difference-strip"');
  });

  it('says a version the service stopped is stopped, on every part alike', async () => {
    const [candidate] = MODEL_REPORT_DECEMBER.candidates;
    const stopped = {
      ...MODEL_REPORT_DECEMBER,
      candidates: [{ ...candidate!, in_service: false }],
    };
    for (const lab of [MODEL_LAB_DECEMBER, null]) {
      const html = await render(stopped, lab);
      expect(html).not.toContain('در shadow الان');
      expect(html).not.toContain('در shadow آزموده می‌شود');
      expect(section(html, 'model')).toContain('دیگر در shadow اجرا نمی‌شود');
      expect(section(html, 'records')).toContain('دیگر در shadow اجرا نمی‌شود');
    }
  });

  it('does not say what runs in shadow when the model service did not answer', async () => {
    const [candidate] = MODEL_REPORT_DECEMBER.candidates;
    const silent = { ...MODEL_REPORT_DECEMBER, service: 'unreachable' as const };
    const none = await render({ ...silent, candidates: [] }, MODEL_LAB_DECEMBER);
    expect(section(none, 'now')).toContain('معلوم نیست الان نسخه‌ای در shadow اجرا می‌شود یا نه');
    expect(none).not.toContain('چیزی در shadow اجرا نمی‌شود');
    const one = await render(
      { ...silent, candidates: [{ ...candidate!, in_service: null }] },
      MODEL_LAB_DECEMBER,
    );
    expect(one).not.toContain('در shadow الان');
    expect(section(one, 'model')).toContain('در shadow (سرویس مدل پاسخ نداد)؛ رد شد');
  });

  it("counts toward the decision's own thousand, not 300, and says the look was taken", async () => {
    const now = section(await december(), 'now');
    expect(now).toContain('data-testid="look-taken"');
    expect(now).toContain('۱٬۰۲۷ مسابقه');
    expect(now).toContain('هدف ۱٬۰۰۰، D-450');
    expect(now).toContain('۱٬۰۵۴ مسابقه‌ی مشترک');
    expect(now).not.toContain('— رسید');
    const before = section(
      await render(
        { ...MODEL_REPORT_DECEMBER, generated_at: '2026-12-20T20:00:00.000Z' },
        { ...MODEL_LAB_DECEMBER, judgements: [] },
      ),
      'now',
    );
    expect(before).toContain('۱٬۰۵۴ از ۱٬۰۰۰');
    expect(before).toContain('قاعده‌ی این نسخه: D-139');
  });

  it('keeps the dated verdict when the ledger does not arrive', async () => {
    const html = await render(MODEL_REPORT_DECEMBER, null);
    expect(section(html, 'now')).toContain('داوری شد: رد شد');
    expect(html).not.toContain('در حال داوری');
  });

  it('keeps the verdict beside the live figures of an earlier pair', async () => {
    const compare = section(await december(), 'compare');
    expect(count(compare, 'data-testid="pair-verdict"')).toBe(1);
    const pair = compare.slice(compare.indexOf('data-testid="pair-verdict"'));
    expect(pair).toContain('حکم را عوض نمی‌کند');
    expect(pair).toContain('۴۹۶ مسابقه');
  });

  it('says one condition of two is not a verdict', async () => {
    const [first] = MODEL_LAB_DECEMBER.judgements;
    const html = await render(MODEL_REPORT, { ...MODEL_LAB, judgements: [first!] });
    expect(section(html, 'compare')).toContain('بخشی از شرط‌ها داوری شده است');
    expect(section(html, 'compare')).toContain('در حال داوری');
  });
});

describe('what a reader needs first (T-2275)', () => {
  it('opens with a plain summary computed from the answer', async () => {
    const now = section(await render(MODEL_REPORT_DECEMBER, MODEL_LAB_DECEMBER), 'now');
    const summary = now.slice(now.indexOf('data-testid="summary"'), now.indexOf('</ul>'));
    expect(count(summary, '<li>')).toBe(5);
    expect(summary).toContain('نسخه‌ی 0.7.0');
    expect(summary).toContain('۱٬۱۴۲ مسابقه');
    expect(summary).toContain('حدود ۵۲ تا');
    expect(summary).toContain('حدود ۳۳ تا');
    expect(summary).toContain('۴۴ تا');
    expect(summary).toContain('از حدس یک‌سوم بهتر است');
    expect(summary).toContain('الان هیچ نسخه‌ای نامزد ارتقا نیست');
  });

  it('says too little is known on a thin record, and that nothing is published on none', async () => {
    const thin = section(await render(MODEL_REPORT_THIN), 'now');
    expect(thin).toContain('هنوز برای نتیجه‌گیری کم است');
    expect(thin).not.toContain('data-testid="drift"');
    expect(thin).not.toContain('data-testid="always-home"');
    const none = section(await render(MODEL_REPORT_EMPTY, null), 'now');
    expect(none).toContain('هیچ نسخه‌ای از مدل روی سایت پیش‌بینی نمی‌کند');
  });

  it('raises the 28-day alarm with its rule, and says the interval includes zero', async () => {
    const now = section(await render(MODEL_REPORT_DECEMBER, MODEL_LAB_DECEMBER), 'now');
    const drift = now.slice(
      now.indexOf('data-testid="drift"'),
      now.indexOf('data-testid="missing"'),
    );
    expect(drift).toContain('زنگ هشدار روشن');
    expect(drift).toContain('۸۳۷');
    expect(drift).toContain('۳۰۵');
    expect(drift).toContain('۰٫۰۲');
    expect(drift).toContain('بازه صفر را در بر می‌گیرد');
    expect(drift).toContain('ثابت نشده است');
    expect(drift).toContain('پنجره‌ی پیشین کامل نیست');
  });

  it('judges no drift under 300, and claims no interval where there is none', async () => {
    const published = MODEL_REPORT_DECEMBER.published!;
    const now = section(
      await render(
        {
          ...MODEL_REPORT_DECEMBER,
          published: {
            ...published,
            drift: {
              last: published.drift!.last,
              previous: { ...published.drift!.previous, matches: 1 },
              difference: { mean: 0.2, low: null, high: null },
              state: 'not_judgeable',
            },
          },
        },
        MODEL_LAB_DECEMBER,
      ),
      'now',
    );
    expect(now).toContain('هنوز سنجیدنی نیست');
    expect(now).toContain('بازه‌ای در کار نیست');
    expect(now).not.toContain('زنگ هشدار روشن');
  });

  it('gives the missing matches by competition and reason, and the cups that are limited', async () => {
    const now = section(await render(MODEL_REPORT_DECEMBER, MODEL_LAB_DECEMBER), 'now');
    const missing = now.slice(now.indexOf('data-testid="missing"'));
    expect(missing).toContain('۱۱۰ مسابقه از ۱٬۲۵۲');
    expect(missing).toContain('علت ۱۰۸ تا');
    expect(missing).toContain('Türkiye Kupası');
    expect(missing).toContain('عمداً وارد انبار آموزش نمی‌شود (D-304)');
    expect(missing).toContain('سنجیده نشد');
    expect(now).toContain('همه‌ی ۲۶۱ مسابقه‌ی جامی');
  });

  it('lists what comes next: the scheduled look, the open question about the shadow version', async () => {
    state.decisions = [
      {
        id: 'd-1',
        title: 'نسخهٔ 0.9.0 رد شد؛ بازنشسته شود؟',
        status: 'open',
        from: 'chief-of-staff',
      },
      { id: 'd-2', title: 'پرسشی دیگر', status: 'open', from: 'marketing-manager' },
    ];
    const now = section(await render(MODEL_REPORT_DECEMBER, MODEL_LAB_DECEMBER), 'now');
    const next = now.slice(now.indexOf('data-testid="next"'));
    // The ledger's day, 2027-01-05, in the console's calendar.
    expect(next).toContain('۱۵ دی');
    expect(next).toContain('D-334');
    expect(next).toContain('بازنشسته شود؟');
    expect(next).not.toContain('پرسشی دیگر');
    const without = section(await render(MODEL_REPORT_DECEMBER, null), 'now');
    expect(without.slice(without.indexOf('data-testid="next"'))).toContain('D-334');
  });

  it("puts every version's verdict in one table", async () => {
    const records = section(await render(MODEL_REPORT_DECEMBER, MODEL_LAB_DECEMBER), 'records');
    const rows = records.split('data-testid="verdict-row"').slice(1);
    expect(rows).toHaveLength(9);
    const of = (n: string) => rows.find((r) => r.startsWith(` data-version="${n}"`)) as string;
    expect(of('0.9.0')).toContain('رد شد');
    expect(of('0.9.0')).toContain('۱٬۰۲۷ مسابقه');
    expect(of('0.8.0')).toContain('فقط در آزمایشگاه؛ رد شد');
    expect(of('0.7.0')).toContain('الان روی سایت');
    expect(of('0.6.0')).toContain('روی سایت بود؛ بازنشسته');
    expect(of('0.3.0')).toContain('بدون حکم');
  });

  it('shows no market figure anywhere', async () => {
    const html = await render(MODEL_REPORT_DECEMBER, { ...MODEL_LAB_DECEMBER, entries: [] });
    expect(html).not.toContain('بازار');
    expect(html).not.toContain('ضریب پایانی');
  });
});

describe('the corrections of 2026-12-25 (T-2275)', () => {
  const december = () => render(MODEL_REPORT_DECEMBER, MODEL_LAB_DECEMBER);

  it('names the ends of the competitions from 50 matches on, and never as a verdict', async () => {
    const records = section(await december(), 'records');
    const row = (name: string) =>
      (records.split('<tr').find((r) => r.includes(`>${name}</span>`)) ?? '') as string;
    // Greece has the lowest log loss of all, on 36 matches: no label.
    expect(row('Super League Greece')).not.toContain('تا اینجا');
    expect(row('UEFA Conference League')).toContain('کمترین تا اینجا');
    expect(row('Championship')).toContain('بیشترین تا اینجا');
    expect(records).toContain('این ترتیب حکم نیست');
    expect(records).not.toContain('بهترین');
  });

  it('builds the calibration sentence from the live bands', async () => {
    const unknown = section(await december(), 'unknown');
    expect(unknown).toContain('مدل در ۱ باند');
    expect(unknown).toContain('مدل ۵۴٫۰٪ گفته و ۴۵٫۱٪ رخ داده (۱۰۲ مسابقه)');
    expect(unknown).toContain('۵ لیگ از ۲۳ لیگی');
    expect(unknown).toContain('Swiss Super League');
    expect(unknown).toContain('0.7.0 (منتشرشده‌ی الان)');
    expect(unknown).not.toContain('mod-2026-11-06');
  });

  it("measures a short test against the bar's 300, not the window's total", async () => {
    const ledger = section(await december(), 'ledger');
    expect(ledger).toContain('۲۳۲ از ۳۰۰ مسابقه‌ی لازم');
    expect(ledger).toContain('۲۸۹ از ۳۰۰ مسابقه‌ی لازم');
    expect(ledger).toContain('در برابر حدس یک‌سوم');
    expect(ledger).toContain('بدتر در ۲ از ۳ رقابت');
  });
});
