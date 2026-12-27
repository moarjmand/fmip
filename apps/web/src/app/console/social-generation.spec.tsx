import type * as ConsoleActions from '@/lib/console-actions';
import type { SocialConsoleView } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { SOCIAL_VIEW } from './social.fixture';
import { GenerationPanel, OUTCOMES, clipsRun, drafted } from './social-generation';
import { apiErrorWords, auditActionWords } from './words';
import { CONSOLE_T } from '@/lib/console-lang';

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('@/lib/console-actions', () => {
  const action = async () => ({ error: null, done: null });
  return { setSocialDailyLimits: action, setSocialGeneration: action, chooseSocialMatch: action };
});

const calls = vi.hoisted(() => [] as { path: string; body: unknown }[]);
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('@/lib/console-api', () => ({
  consoleCall: async (path: string, init: { body: unknown }) => {
    calls.push({ path, body: init.body });
    return { ok: true };
  },
}));

const panel = (view: SocialConsoleView = SOCIAL_VIEW) =>
  renderToStaticMarkup(<GenerationPanel view={view} />);
const forms = (html: string) => [...html.matchAll(/<form[\s\S]*?<\/form>/g)].map((m) => m[0]);
const withGen = (g: Partial<SocialConsoleView['generation']>): SocialConsoleView => ({
  ...SOCIAL_VIEW,
  generation: { ...SOCIAL_VIEW.generation, ...g },
});

describe('the generation controls (T-2145, D-522)', () => {
  it('offers stop all, the clip and card switches, the kinds per network and the matches, each with a reason', () => {
    const html = panel();
    expect(html).toContain('توقف همه‌ی تولید');
    expect(html).toContain('ساخت کلیپ ویدیویی');
    expect(html).toContain('ساخت تصویر (کارت)');
    const all = forms(html);
    // Stop all, two switches, the director, the kinds, the day's numbers, one form per match.
    expect(all).toHaveLength(6 + SOCIAL_VIEW.matches.length);
    for (const form of all) expect(form).toMatch(/<input required=""[^>]*name="reason"/);
    expect(html).toContain('name="target" value="all"');
    expect(html).toContain('name="target" value="clips"');
    expect(html).toContain('name="target" value="cards"');
  });

  it('ticks every kind on each network except the pairs left out', () => {
    const html = panel();
    const boxes = [...html.matchAll(/<input[^>]*name="pair"[^>]*>/g)].map((m) => m[0]);
    expect(boxes).toHaveLength(6);
    for (const box of boxes) {
      expect(box).toContain('role="switch"');
      expect(box.includes('checked')).toBe(!box.includes('value="result:x"'));
    }
    expect(html).toContain('هنوز ساخته نشده');
  });

  it('says the server key is off, and marks the cards-only state current, when SOCIAL_VIDEO is off', () => {
    const view = withGen({ server_video: false });
    const html = panel(view);
    expect(html).toContain('خاموش روی سرور');
    expect(html).toMatch(/<bdi dir="ltr"[^>]*>SOCIAL_VIDEO<\/bdi>/);
    expect(clipsRun(view.generation)).toBe(false);
    const current = [...html.matchAll(/<li aria-current="true"[\s\S]*?<\/li>/g)];
    expect(current).toHaveLength(1);
    expect(current[0]![0]).toContain(OUTCOMES[1]!.words.fa);
  });

  it('offers resuming all when both media are off, and marks nothing-new current', () => {
    const html = panel(withGen({ clips_on: false, cards_on: false }));
    expect(html).toContain('همه‌ی تولید متوقف است');
    expect(html).toContain('name="on" value="true"');
    expect(html).toMatch(/aria-current="true"[\s\S]*?هیچ پیش‌نویس تازه‌ای ساخته نمی‌شود/);
  });

  it('lists the matches drafted (shortlisted and not skipped, or added) apart from the others', () => {
    const [benfica, hull, gaziantep, naft] = SOCIAL_VIEW.matches;
    expect([benfica, hull, gaziantep, naft].map((m) => drafted(m!))).toEqual([
      true,
      false,
      true,
      false,
    ]);
    const html = panel();
    // Grouped by London day; the fixture's matches are all on one day.
    expect(html).toMatch(/برای ۲ بازی ساخته می‌شود/);
    expect(html).toContain('۲ بازی دیگر این روز (برای افزودن)');
    // Each match's action: skip a listed one, add another, undo a person's choice.
    expect(html).toContain(`name="fixture" value="${benfica!.fixture_id}"`);
    expect(html).toMatch(/حذف از تولید/);
    expect(html).toMatch(/افزودن به تولید/);
    expect(html.match(/برگرداندن به فهرست خودکار/g)!.length).toBeGreaterThanOrEqual(2);
    // Who chose, and why.
    expect(html).toContain('بازی بزرگ');
    expect(html).toMatch(/<bdi dir="ltr">Gaziantep v Besiktas<\/bdi>/);
  });

  it("words the API's new refusals and audit actions in Persian", () => {
    expect(apiErrorWords('No such match.', 'x', CONSOLE_T.fa)).toBe('این بازی پیدا نشد.');
    expect(apiErrorWords('A choice is skip, add or null.', 'x', CONSOLE_T.fa)).toBe(
      'انتخاب بازی درست فرستاده نشد.',
    );
    expect(apiErrorWords('pairs_off lists only forecast_pre_match:x.', 'x', CONSOLE_T.fa)).toBe(
      'نوع یا شبکه‌ی ناشناخته‌ای فرستاده شد.',
    );
    expect(auditActionWords('social.generation', CONSOLE_T.fa).words).toBe('کلیدهای تولید');
    expect(auditActionWords('social.generation_match', CONSOLE_T.fa).words).toBe(
      'انتخاب بازی برای تولید',
    );
  });
});

describe('how many posts a day (T-2276, D-567)', () => {
  it('offers two to five for each network, the stored number chosen, with a reason', () => {
    const html = panel();
    expect(html).toContain('تعداد پست در روز');
    expect(html).toContain('این عدد سقف است، نه هدف');
    expect(html).not.toContain('هر روز تا ۶ بازی');
    const form = forms(html).find((x) => x.includes('name="limit-x"'))!;
    for (const [network, limit] of [
      ['x', 4],
      ['instagram', 2],
    ] as const) {
      const radios = [...form.matchAll(/<input[^>]*type="radio"[^>]*>/g)]
        .map((m) => m[0])
        .filter((r) => r.includes(`name="limit-${network}"`));
      expect(radios.map((r) => /value="(\d)"/.exec(r)![1])).toEqual(['2', '3', '4', '5']);
      expect(radios.filter((r) => r.includes('checked'))).toHaveLength(1);
      expect(radios.find((r) => r.includes('checked'))).toContain(`value="${limit}"`);
      // What the page showed goes along, so an untouched network is not sent.
      expect(form).toContain(`name="was-${network}" value="${limit}"`);
    }
    // First in the matches' card, before the days.
    expect(html.indexOf('id="daily-limit"')).toBeLessThan(html.indexOf('بازی ساخته می‌شود'));
  });

  it('says what went out today against it, the priority, and who changed it last', () => {
    const text = panel().replace(/<[^>]+>/g, '');
    expect(text).toContain('امروز: X ۲ از ۴ · Instagram ۳ از ۲');
    expect(text).toMatch(/اولویت: اول بررسی پیش‌بینی‌ای که خودمان منتشر کرده‌ایم/);
    expect(text).toContain('آخرین تغییر X: mostafa');
    expect(text).toContain('هفته‌ی شلوغ');
    expect(text).not.toContain('آخرین تغییر Instagram');
  });

  it('sends only the network whose number changed', async () => {
    const { setSocialDailyLimits } =
      await vi.importActual<typeof ConsoleActions>('@/lib/console-actions');
    const form = new FormData();
    for (const [name, value] of [
      ['was-x', '4'],
      ['limit-x', '3'],
      ['was-instagram', '2'],
      ['limit-instagram', '2'],
      ['reason', 'هفته‌ی آرام'],
    ] as const) {
      form.set(name, value);
    }
    expect(await setSocialDailyLimits({ error: null, done: null }, form)).toEqual({
      error: null,
      done: 'ذخیره شد.',
    });
    expect(calls).toEqual([
      { path: 'social/daily-limits', body: { limits: { x: 3 }, reason: 'هفته‌ی آرام' } },
    ]);
  });

  it('words its audit action and refusals in Persian', () => {
    expect(auditActionWords('social.daily_limit', CONSOLE_T.fa).words).toBe('تعداد پست در روز');
    expect(apiErrorWords('A daily limit is 2, 3, 4 or 5.', 'x', CONSOLE_T.fa)).toBe(
      'تعداد پست در روز باید از ۲ تا ۵ باشد.',
    );
    expect(apiErrorWords('limits names a number for a network.', 'x', CONSOLE_T.fa)).toBe(
      'تعداد پست در روز درست فرستاده نشد.',
    );
  });
});

describe('the clips’ director’s switch (T-1939)', () => {
  it('is off by default, turned on with a reason, and says when the server has no model', () => {
    const html = panel();
    expect(html).toContain('نوشتن متن کلیپ با مدل زبانی');
    expect(html).toContain('name="target" value="llm"');
    expect(html).toMatch(/name="target" value="llm"\/><input type="hidden" name="on" value="true"/);
    const absent = panel(withGen({ language_model: false }));
    expect(absent).toContain('مدل زبانی روی سرور نیست');
    expect(absent).not.toContain('name="target" value="llm"');
  });
});
