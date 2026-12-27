import type { ConsoleServerReport } from '@fmip/contracts';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { linePaths } from './server-chart';
import { NOW, condition, serverReport as report } from './server-report.fixture';
import { conditionWords, duration, groupOf } from './server-words';
import { CONSOLE_T } from '@/lib/console-lang';

/**
 * The console's server page (T-2274, D-566): what it says when all is well,
 * when something is not, and when a part did not answer, which is never shown
 * as a zero or as healthy (rules 3 and 4).
 */

const state = vi.hoisted(() => ({ report: null as unknown, ok: true, asked: '' }));

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined }) }));
vi.mock('@/app/console/console-link', () => ({
  ConsoleLink: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/console-api', () => ({
  consoleServer: (range: string) => {
    state.asked = range;
    return Promise.resolve(
      state.ok
        ? { ok: true, status: 200, data: state.report, setCookie: null }
        : { ok: false, status: 0, error: null, setCookie: null },
    );
  },
}));

async function page(range?: string): Promise<string> {
  const { default: Page } = await import('./(app)/server/page');
  return renderToStaticMarkup(
    await Page({ searchParams: Promise.resolve(range === undefined ? {} : { range }) }),
  );
}

beforeEach(() => {
  state.ok = true;
  state.report = report();
});

describe('the server page', () => {
  it('says in one sentence that all is well, with the four things that run out', async () => {
    const html = await page();
    expect(html).toContain('همه‌چیز روبه‌راه است.');
    for (const text of ['۲۳٪', '۴۶٪', '۵۲٪', '۲ هسته', '۱۴۲ روز', '۲ ساعت و ۴۷ دقیقه']) {
      expect(html, text).toContain(text);
    }
    expect(html).toContain('۶۴٫۵٪ از ۱۰ گیگابایت');
    expect(html).toContain('۱۶ ساعت پیش');
  });

  it('names what needs attention, with its figure and since when', async () => {
    state.report = report({
      watchdog: {
        freshness: 'current',
        checked_at: NOW,
        conditions: [condition('server_memory', 'failing', 95.2), condition('live_feed')],
        events: [],
      },
    });
    const html = await page();
    expect(html).toContain('۱ مورد به توجه نیاز دارد.');
    expect(html).toContain('حافظه (ماندگار، ده دقیقه)');
    expect(html).toContain('۹۵٫۲٪');
    expect(html).not.toContain('همه‌چیز روبه‌راه است.');
  });

  it('never calls the server well when the watchdog is silent', async () => {
    state.report = report({ watchdog: null });
    expect(await page()).toContain('نگهبان سرور کار نمی‌کند');
    state.report = report({
      watchdog: { ...report().watchdog!, freshness: 'stale' },
    } as Partial<ConsoleServerReport>);
    expect(await page()).not.toContain('همه‌چیز روبه‌راه است.');
  });

  it('says the watchdog stopped beside a Redis that is down, and shows none of its levels as today’s', async () => {
    const old = '2026-12-23T20:00:00.000Z';
    state.report = report({
      redis: null,
      watchdog: {
        freshness: 'stale',
        checked_at: old,
        conditions: [{ ...condition('backup', 'ok', 57_600), checked_at: old }],
        events: [],
      },
    });
    const html = await page();
    expect(html).toContain('Redis پاسخ نداد');
    expect(html).toContain('data-testid="watchdog-stopped"');
    expect(html).not.toContain('هر دقیقه سنجیده می‌شود');
    // Sixteen hours when it looked, two days ago.
    expect(html).toContain('۲ روز و ۱۶ ساعت پیش');
    expect(html).toContain('۱ نامعلوم');
  });

  it('does not read an unknown condition as a healthy one', async () => {
    state.report = report({
      watchdog: {
        freshness: 'current',
        checked_at: NOW,
        conditions: [condition('server_cpu', 'unknown', null), condition('live_feed')],
        events: [],
      },
    });
    const html = await page();
    expect(html).not.toContain('همه‌چیز روبه‌راه است.');
    expect(html).toContain('خطایی دیده نمی‌شود، ولی ۱ مورد نامعلوم است.');
  });

  it('tells samples that could not be read from none, and counts no error as zero without them', async () => {
    state.report = report({ points: [], history_read: false });
    const html = await page();
    expect(html).toContain('نمونه‌های ثبت‌شده خوانده نشد.');
    expect(html).not.toContain('هنوز نمونه‌ای ثبت نشده است');
    expect(html).toMatch(/خطاهای سرور<\/span><span[^>]*>—/);
  });

  it('draws nothing outside the chosen window, whose first bucket may begin before it', async () => {
    const one = report().points[0]!;
    const at = (iso: string) => ({ ...one, at: iso });
    state.report = report({
      range: 'hour',
      bucket_seconds: 60,
      points: [
        at('2026-12-25T18:30:00.000Z'),
        at('2026-12-25T18:59:30.000Z'),
        at('2026-12-25T19:30:00.000Z'),
      ],
    });
    const xs = [...(await page('hour')).matchAll(/[ML](-?[\d.]+)[ ,]/g)].map((m) => Number(m[1]));
    expect(xs.length).toBeGreaterThan(0);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
  });

  it('says a part did not answer, and shows no zero in its place', async () => {
    const now = report().now;
    state.report = report({
      database: null,
      redis: null,
      now: { ...now, cpu_percent: null, disk: null },
      disk_trend: null,
    });
    const html = await page();
    expect(html.split('پاسخ نداد.').length - 1).toBeGreaterThanOrEqual(3);
    expect(html).toContain('خوانده نشد');
    expect(html).toContain('۲ مورد به توجه نیاز دارد.');
    expect(html).not.toContain('همه‌چیز روبه‌راه است.');
    expect(html).toContain('<p class="text-3xl font-bold tabular-nums text-fg">—</p>');
    expect(html).not.toContain('<p class="text-3xl font-bold tabular-nums text-fg">۰٪</p>');
  });

  it('is honest before the first samples, and when sampling stopped', async () => {
    state.report = report({ points: [], newest_sample_at: null, oldest_sample_at: null });
    expect(await page()).toContain('هنوز نمونه‌ای ثبت نشده است');
    state.report = report({ newest_sample_at: '2026-12-25T19:00:00.000Z' });
    expect(await page()).toContain('نمونه‌برداری ایستاده');
    state.report = report({ oldest_sample_at: '2026-12-25T18:00:00.000Z' });
    expect(await page()).toContain('پیش از آن داده‌ای نیست');
  });

  it('asks for the chosen range, and for a day when the address holds anything else', async () => {
    await page('week');
    expect(state.asked).toBe('week');
    await page('<script>');
    expect(state.asked).toBe('day');
  });

  it('says the site did not answer when the API does not', async () => {
    state.ok = false;
    expect(await page()).toContain('سرویس سایت پاسخ نداد');
  });
});

describe('the words', () => {
  it('names every kind of condition in Persian and puts it in a group', () => {
    for (const key of [
      'server_cpu',
      'ingest:live',
      'jobs:social-publishing',
      'backlog:news',
      'delivery:email',
      'delivery:push',
      'candidate:dixon-coles-elo@0.9.0',
      'http_5xx',
      'db_pool_wait',
      'backup',
      'cloudflare_ranges',
      'elo_source',
    ]) {
      expect(conditionWords(key, CONSOLE_T.fa), key).toMatch(/[آ-ی]/);
    }
    expect(groupOf('server_disk')).toBe('server');
    expect(groupOf('ingest:live')).toBe('data');
    expect(groupOf('backlog:news')).toBe('jobs');
    expect(groupOf('restore_drill')).toBe('backup');
    expect(groupOf('model_service')).toBe('site');
  });

  it('says a length of time in its two largest units', () => {
    expect(duration(42, CONSOLE_T.fa)).toBe('۴۲ ثانیه');
    expect(duration(3600, CONSOLE_T.fa)).toBe('۱ ساعت');
    expect(duration(93_600, CONSOLE_T.fa)).toBe('۱ روز و ۲ ساعت');
  });
});

describe('a line over time', () => {
  const x = (at: number) => at;
  const y = (v: number) => v;

  it('breaks where samples are missing instead of joining over the gap', () => {
    const at = (value: number | null, i: number) => ({ at: i * 10, value });
    expect(linePaths([at(1, 0), at(2, 1), at(3, 5)], x, y, 10).runs).toHaveLength(2);
    expect(linePaths([at(1, 0), at(null, 1), at(3, 2)], x, y, 10).runs).toHaveLength(2);
    expect(linePaths([at(1, 0), at(2, 1), at(3, 2)], x, y, 10).runs).toHaveLength(1);
  });
});
