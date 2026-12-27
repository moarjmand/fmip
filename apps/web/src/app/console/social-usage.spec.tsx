import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SOCIAL_VIEW } from './social.fixture';
import { UsagePanel, bytesWords, llmCost, llmTotals, msWords, usageRange } from './social-usage';
import { CONSOLE_T } from '@/lib/console-lang';

const panel = (range: 1 | 7 | 30, usage = SOCIAL_VIEW.usage) =>
  renderToStaticMarkup(
    <UsagePanel
      usage={usage}
      range={range}
      rangeHref={(r) => `/agents/social?tab=use&range=${r}`}
    />,
  );

describe('the usage tab (T-2147 over T-2146)', () => {
  it('labels every tile as measured, zero by design, not measured or measured from now on', () => {
    const html = panel(1);
    for (const words of ['اندازه‌گیری‌شده', 'صفر، طبق طراحی', 'اندازه‌گیری نمی‌شود'])
      expect(html).toContain(words);
    // Not measured, with why: the cards drawn and the bytes served.
    expect(html).toContain('تصویرهای کارت کشیده‌شده');
    expect(html).toContain('Cloudflare');
  });

  it("counts today's figures from the answer, and the range's sums over its days", () => {
    const today = panel(1);
    expect(today).toContain('۶ کلیپ اندازه‌گیری‌شده از ۲۲ کلیپ');
    expect(today).toContain(msWords(246_000, CONSOLE_T.fa));
    expect(today).toContain(bytesWords(19_431_475, CONSOLE_T.fa));
    expect(today).toContain('۰ منتشر شد، ۱۲ رد شد');
    // Seven days: the card posts of the six days before today are added.
    const week = panel(7);
    expect(week).toContain('۴ کارتی، ۱۲ ویدیویی'.replace('۴', '۱۸۴'));
    expect(week).toContain('۲ منتشر شد، ۱۲ رد شد');
  });

  it('says a day with no measure as «—», never zero, and the range as links', () => {
    const html = panel(7);
    expect(html).toMatch(/aria-current="true"[^>]*>۷ روز/);
    expect(html).toContain('href="/agents/social?tab=use&amp;range=30"');
    expect(html.match(/>—</g)!.length).toBeGreaterThanOrEqual(6);
    expect(usageRange('30')).toBe(30);
    expect(usageRange('x')).toBe(1);
  });

  it('says measuring has not begun when no clip carries a measure', () => {
    const usage = {
      ...SOCIAL_VIEW.usage,
      measured_since: null,
      days: SOCIAL_VIEW.usage.days.map((d) => ({
        ...d,
        clips: { ...d.clips, measured: 0 },
        render_ms: null,
        cpu_ms: null,
        peak_memory_bytes: null,
      })),
    };
    const html = panel(1, usage);
    expect(html).toContain('از این پس اندازه‌گیری می‌شود');
    expect(html).not.toContain(msWords(246_000, CONSOLE_T.fa));
  });
});

describe('the language model in the usage tab (T-2150)', () => {
  it('counts the site’s tokens by purpose, posts apart, with an estimated cost', () => {
    const today = llmTotals(SOCIAL_VIEW.usage, 1);
    expect(today.map((u) => u.purpose)).toEqual(['summary', 'ask']);
    // 64,500 tokens at $0.2 a million.
    expect(llmCost(today)).toBeCloseTo(0.0129, 6);
    expect(llmTotals(SOCIAL_VIEW.usage, 7)[0]).toMatchObject({
      purpose: 'summary',
      calls: 22,
      input_tokens: 88_000,
    });
    const html = panel(1);
    expect(html).toContain('توکن مدل زبانی کل سایت');
    expect(html).toContain('۶۴٬۵۰۰');
    expect(html).toContain('$0.0129');
    // Posts use none, by design; Claude's sessions are not the server's to see.
    expect(html).toContain('توکن مدل زبانی برای ساخت پست');
    expect(html).toContain('صفر، طبق طراحی');
    expect(html).toMatch(/نشست‌های <bdi dir="ltr">Claude<\/bdi>/);
  });

  it('says recording has not begun before the first call, never zero', () => {
    const html = panel(1, { ...SOCIAL_VIEW.usage, llm: { since: null, days: [] } });
    expect(html).toContain('از این به‌روزرسانی به بعد هر فراخوانی ثبت می‌شود');
  });

  it('gives no cost for a model whose price it does not hold', () => {
    expect(
      llmCost([
        {
          purpose: 'ask',
          model: 'unknown-model',
          calls: 1,
          failed: 0,
          input_tokens: 1,
          output_tokens: 1,
        },
      ]),
    ).toBeNull();
  });
});
