import type { ConsoleBoardCard } from '@fmip/contracts';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { byUrgency, isLate, labelsFromWords, matches, quietDays } from './board-words';
import { CONSOLE_T } from '@/lib/console-lang';

/** The project board (T-2277): its order, its filters, and what it says of an old or late card. */

const state = vi.hoisted(() => ({ cards: [] as unknown[], ok: true }));

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('@/app/console/console-link', () => ({
  ConsoleLink: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/console-actions', () => {
  const action = async () => ({ error: null, done: null });
  return { addCard: action, editCard: action, moveCard: action, archiveCard: action };
});
vi.mock('@/lib/console-api', () => ({
  consoleBoard: () =>
    Promise.resolve(
      state.ok
        ? { ok: true, status: 200, data: { cards: state.cards }, setCookie: null }
        : { ok: false, status: 0, error: null, setCookie: null },
    ),
}));

let next = 0;
const card = (over: Partial<ConsoleBoardCard> = {}): ConsoleBoardCard => {
  next += 1;
  return {
    id: `card-${String(next)}`,
    title: `کارت ${String(next)}`,
    body: '',
    column: 'next',
    position: next,
    labels: [],
    assignee: null,
    due_on: null,
    updated_by: 'mostafa',
    updated_at: new Date().toISOString(),
    ...over,
  };
};

async function page(cards: ConsoleBoardCard[], search: Record<string, string> = {}) {
  state.cards = cards;
  const { default: Page } = await import('./(app)/board/page');
  return renderToStaticMarkup(await Page({ searchParams: Promise.resolve(search) }));
}

describe('the rules', () => {
  const none = { q: '', label: '', who: '' };

  it('puts late cards first, then the nearest date, then priority, then the card’s own place', () => {
    const cards = [
      card({ id: 'plain' }),
      card({ id: 'low', labels: ['low'] }),
      card({ id: 'high', labels: ['high'] }),
      card({ id: 'soon', due_on: '2026-12-30' }),
      card({ id: 'late', due_on: '2026-12-20', labels: ['low'] }),
    ];
    expect(cards.sort(byUrgency('2026-12-26')).map((c) => c.id)).toEqual([
      'late',
      'soon',
      'high',
      'plain',
      'low',
    ]);
  });

  it('is late the day after its date, and never when done', () => {
    expect(isLate(card({ due_on: '2026-12-26' }), '2026-12-26')).toBe(false);
    expect(isLate(card({ due_on: '2026-12-25' }), '2026-12-26')).toBe(true);
    expect(isLate(card({ due_on: '2026-12-25', column: 'done' }), '2026-12-26')).toBe(false);
  });

  it('says a card has been quiet for a month, but not an idea or a finished one', () => {
    const now = Date.parse('2026-12-26T00:00:00Z');
    const old = { updated_at: '2026-11-02T00:00:00Z' };
    expect(quietDays(card(old), now)).toBe(54);
    expect(quietDays(card({ ...old, column: 'backlog' }), now)).toBeNull();
    expect(quietDays(card({ ...old, column: 'done' }), now)).toBeNull();
    expect(quietDays(card({ updated_at: '2026-12-01T00:00:00Z' }), now)).toBeNull();
  });

  it('finds Persian however it is typed, in the title, the text and the label’s word', () => {
    const c = card({ title: 'بازی‌های زنده', body: 'کریکت', labels: ['legal'] });
    for (const q of ['بازي هاي', 'كريكت زنده', 'حقوقی', '']) {
      expect(matches(c, { ...none, q }, CONSOLE_T.fa), q).toBe(true);
    }
    expect(matches(c, { ...none, q: 'زنده نیست' }, CONSOLE_T.fa)).toBe(false);
    expect(matches(c, { ...none, label: 'legal' }, CONSOLE_T.fa)).toBe(true);
    expect(matches(c, { ...none, who: 'محمد' }, CONSOLE_T.fa)).toBe(false);
  });

  it('keeps the stored keys when labels come back in words', () => {
    const typed = 'مهم، حقوقی, T-074،  ، مهم';
    for (const t of [CONSOLE_T.fa, CONSOLE_T.en])
      expect(labelsFromWords(typed, t)).toEqual(['high', 'legal', 'T-074']);
  });

  // T-2299: a word is a key only where the page shows it as one.
  it('knows the English words of the labels on the English console alone', () => {
    expect(labelsFromWords('Design, high', CONSOLE_T.en)).toEqual(['redesign', 'high']);
    expect(labelsFromWords('Design', CONSOLE_T.fa)).toEqual(['Design']);
    const c = card({ title: 'کارت', body: '', labels: ['medium'] });
    expect(matches(c, { ...none, q: 'norm' }, CONSOLE_T.en)).toBe(true);
    expect(matches(c, { ...none, q: 'معمولی' }, CONSOLE_T.en)).toBe(true);
    expect(matches(c, { ...none, q: 'norm' }, CONSOLE_T.fa)).toBe(false);
  });
});

describe('the page', () => {
  it('counts what is open, and says what is late and what nobody touched', async () => {
    const html = await page([
      card({ due_on: '2026-01-01' }),
      card({ updated_at: '2026-01-01T00:00:00Z', column: 'review' }),
      card({ column: 'done' }),
    ]);
    expect(html).toContain('۲ کار باز');
    expect(html).toContain('۱ کار از سررسید گذشته');
    expect(html).toContain('۱ کار بیش از یک ماه بی‌تغییر');
    expect(html).toContain('کاری در دست انجام نیست.');
  });

  it('shows ten finished cards, and more when asked', async () => {
    const cards = Array.from({ length: 14 }, (_, i) =>
      card({ id: `done-${String(i)}`, title: `پایان ${String(i)}`, column: 'done' }),
    );
    const html = await page(cards);
    expect(html.split('پایان ').length - 1).toBeLessThan(14 * 4);
    expect(html).toContain('همه‌ی ۱۴ کارت را نشان بده');
    expect(await page(cards, { done: 'all' })).not.toContain('کارت را نشان بده');
  });

  it('says how many a search found, and offers the way back', async () => {
    const cards = [card({ title: 'خرید دامنه' }), card({ title: 'رنگ باشگاه' })];
    const html = await page(cards, { q: 'دامنه' });
    expect(html).toContain('۱ کارت پیدا شد.');
    expect(html).not.toContain('رنگ باشگاه');
    expect(html).toContain('نمایش همه');
    expect(await page(cards, { q: 'هیچ' })).toContain('هیچ کارتی با این جست‌وجو پیدا نشد.');
  });

  it('never looks empty when it could not be read', async () => {
    state.ok = false;
    const html = await page([]);
    state.ok = true;
    expect(html).toContain('تابلو خوانده نشد');
    expect(html).not.toContain('کاری در دست انجام نیست.');
  });
});
