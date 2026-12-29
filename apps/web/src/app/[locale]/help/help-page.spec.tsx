import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Help and FAQ (T-2034, qa-2026-12-06-02): every answer with the page it
 * comes from, the model's record read from the accuracy API (never written),
 * the provisional threshold from the leaderboard, the contact line on the
 * footer's `SITE_CONTACT_EMAIL` switch, and `/faq` and `/contact` as 308s
 * to it. Rendered whole with the API mocked.
 */

const api = vi.hoisted(() => ({
  fetchModelAccuracy: vi.fn(),
  fetchLeaderboard: vi.fn(),
  fetchCrew: vi.fn(),
}));
vi.mock('@/lib/api', () => api);
// The feedback link's request scope (T-1965): asked for before the variable is read.
vi.mock('next/server', () => ({ connection: async () => undefined }));
const navigation = vi.hoisted(() => ({
  usePathname: () => '/en/help',
  permanentRedirect: vi.fn((to: string) => {
    throw new Error(`308 ${to}`);
  }),
}));
vi.mock('next/navigation', () => navigation);

const { default: HelpPage, generateMetadata } = await import('./page');
const { default: FaqRedirect } = await import('../faq/page');
const { default: ContactRedirect } = await import('../contact/page');

const SOURCE = readFileSync(join(__dirname, 'page.tsx'), 'utf8');
const PHYSICAL = /\b(?:m|p|border|rounded)-?[lr]-|\b(?:left|right)-\d|text-(?:left|right)\b/;

const draw = async (locale: string) =>
  renderToStaticMarkup(await HelpPage({ params: Promise.resolve({ locale }) }));

/** A record no literal on the page could match by accident. */
const total = (overrides: Record<string, unknown> = {}) => ({
  matches: 1234,
  correct: 700,
  accuracy: 0.5673,
  rps: 0.2,
  uniform_rps: 0.25,
  brier: 0.6,
  log_loss: 1,
  coverage: 'available',
  ...overrides,
});
const week = (period: string, start: string) => ({
  period,
  period_start: start,
  complete: true,
  ...total({ matches: 400 }),
});
const report = (overrides: Record<string, unknown> = {}) => ({
  ok: true,
  data: {
    minimum_matches: 30,
    last_updated_at: '2026-12-06T21:00:00Z',
    reference: { uniform_accuracy: 1 / 3 },
    overall: {
      total: total(overrides),
      points: [
        week('2026-W47', '2026-11-16'),
        week('2026-W48', '2026-11-23'),
        week('2026-W49', '2026-11-30'),
      ],
    },
  },
});

beforeEach(() => {
  api.fetchModelAccuracy.mockResolvedValue(report());
  api.fetchLeaderboard.mockResolvedValue({ ok: true, data: { floor: 27 } });
  api.fetchCrew.mockResolvedValue({ ok: true, data: { crew: [] } });
  vi.stubEnv('SITE_CONTACT_EMAIL', '');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('Help and FAQ (T-2034)', () => {
  it('is titled and described in each language, at /help', async () => {
    for (const [locale, title] of [
      ['en', 'Help &amp; FAQ'],
      ['fa', 'راهنما و پرسش‌های پرتکرار'],
    ] as const) {
      const html = await draw(locale);
      expect(html, locale).toContain(`data-testid="title">${title}</h1>`);
      const meta = await generateMetadata({ params: Promise.resolve({ locale }) });
      expect(String(meta.title), locale).toContain(' · Stadiomind');
      expect(meta.alternates?.canonical, locale).toContain(`/${locale}/help`);
    }
  });

  it('answers in six sections and a contact section, each listed under "On this page"', async () => {
    const html = await draw('en');
    const ids = [...html.matchAll(/data-testid="help-section-([a-z]+)"/g)].map((m) => m[1]);
    expect(ids).toEqual(['predict', 'three', 'model', 'data', 'rules', 'leave', 'contact']);
    for (const id of ids) {
      expect(html).toContain(`<section id="${id}"`);
      expect(html.match(new RegExp(`href="#${id}"`, 'g'))).toHaveLength(2);
    }
    expect(html).toContain('data-testid="help-index-phone"');
    expect(html).toContain('data-testid="help-index"');
  });

  it('puts a "From:" line under every answer, each linking the page it comes from', async () => {
    for (const [locale, from] of [
      ['en', 'From:'],
      ['fa', 'منبع:'],
    ] as const) {
      const html = await draw(locale);
      const questions = html.match(/data-testid="help-question"/g) ?? [];
      const sources = [...html.matchAll(/<p[^>]*data-testid="help-source">([\s\S]*?)<\/p>/g)];
      // One per question, plus the model's record.
      expect(sources, locale).toHaveLength(questions.length + 1);
      expect(questions.length, locale).toBe(11);
      for (const [, line] of sources) {
        expect(line, locale).toContain(from);
        expect(line, locale).toMatch(
          new RegExp(`href="/${locale}/(about|rules|leaderboard|model-accuracy)`),
        );
      }
    }
    const html = await draw('en');
    expect(html).toContain(`href="/en/rules#in-plain-words"`);
    expect(html).toContain(`href="/en/about#data"`);
    expect(html).toContain(`href="/en/model-accuracy"`);
  });

  it('answers with the very sentences What Stadiomind is says, the three products apart (rule 6)', async () => {
    const html = await draw('en');
    expect(html).toContain('Predicting needs an account with a verified email address.');
    expect(html).toContain('Missing data is labelled, never invented');
    expect(html).toContain('The statistical model.');
    expect(html).toContain('The founder’s analysis.');
    expect(html).toContain('The community.');
    expect(html).toContain('never blended into one number');
  });

  it('reads the provisional threshold from the leaderboard, and says none without it', async () => {
    expect(await draw('en')).toContain(
      'A rating is provisional until 27 predictions have been settled.',
    );
    expect(await draw('fa')).toContain('امتیاز عملکرد تا تسویه‌ی ۲۷ پیش‌بینی موقت است.');
    api.fetchLeaderboard.mockResolvedValue({ ok: false, status: 503 });
    expect(await draw('en')).not.toContain('help-provisional');
  });

  describe('the model’s record', () => {
    it('comes from the accuracy API, the same answer /model-accuracy draws', async () => {
      const html = await draw('en');
      expect(api.fetchModelAccuracy).toHaveBeenCalledWith('week', { calibration: false });
      expect(html).toContain(
        'Over 1,234 matches, the model picked the right result 57% of the time; a blind guess gets about 33%.',
      );
      expect(html).toContain(
        'Its probabilities also had 20% less error than a guess of one third each.',
      );
      const figures = [...html.matchAll(/data-figure="(right|error)"><span[^>]*>([^<]+)</g)];
      expect(figures.map((m) => [m[1], m[2]])).toEqual([
        ['right', '57%'],
        ['error', '20%'],
      ]);
      expect(html).toContain('3 weeks and 1,234 matches are an early record, not a verdict.');
      expect(html).toContain('A guess of one third each is the weakest benchmark.');
      expect(html).toContain('Figures as of 6 Dec 2026');
    });

    it('moves with the data: other figures in, other figures out', async () => {
      api.fetchModelAccuracy.mockResolvedValue(
        report({ matches: 2001, accuracy: 0.612, rps: 0.19 }),
      );
      const html = await draw('en');
      expect(html).toContain('Over 2,001 matches');
      expect(html).toContain('61%');
      expect(html).toContain('24% less error');
      expect(html).not.toContain('1,234');
    });

    it('writes no figure into the page’s source', () => {
      const body = SOURCE.slice(SOURCE.indexOf('function ModelRecord'));
      expect(body).not.toMatch(/\d+(?:[.,]\d+)?\s*%|\b1[,.]?5\d\d\b/);
    });

    it('in Persian, in the page’s digits', async () => {
      const html = await draw('fa');
      expect(html).toContain('۱٬۲۳۴');
      expect(html).not.toMatch(/data-figure="right"><span[^>]*>57/);
    });

    it('draws no figure under the sample rule, with nothing scored, or when the API is down', async () => {
      api.fetchModelAccuracy.mockResolvedValue(report({ matches: 12, coverage: 'limited' }));
      let html = await draw('en');
      expect(html).toContain('data-testid="help-model-limited"');
      expect(html).not.toContain('help-model-figure');

      api.fetchModelAccuracy.mockResolvedValue(
        report({ matches: 0, coverage: 'not_supplied', accuracy: null, rps: null }),
      );
      html = await draw('en');
      expect(html).toContain('data-testid="help-model-empty"');
      expect(html).not.toContain('help-model-figure');

      api.fetchModelAccuracy.mockResolvedValue({ ok: false, status: 503 });
      html = await draw('en');
      expect(html).toContain('data-testid="help-model-unreachable"');
      expect(html).not.toContain('help-model-figure');
    });
  });

  describe('the contact line, on the footer’s SITE_CONTACT_EMAIL switch (T-1965)', () => {
    it('says an address will be announced while the switch is unset', async () => {
      expect(await draw('en')).toContain('A contact address will be announced soon.');
      expect(await draw('fa')).toContain('نشانی تماس به‌زودی اعلام می‌شود.');
      expect(await draw('en')).not.toContain('mailto:');
    });

    it('is the footer’s "Send feedback" link once the address is set, and nothing else', async () => {
      vi.stubEnv('SITE_CONTACT_EMAIL', 'hello@example.test');
      const html = await draw('en');
      expect(html).not.toContain('help-contact-soon');
      const contact = html.slice(html.indexOf('data-testid="help-contact"'));
      expect(contact).toContain('href="mailto:hello@example.test?subject=');
      expect(contact).toContain('>Send feedback</a>');
      // Not an address: no link to nobody (rule 3).
      vi.stubEnv('SITE_CONTACT_EMAIL', 'not an address');
      expect(await draw('en')).toContain('help-contact-soon');
    });
  });

  it('answers for the robots only while one can be met, from their own page (T-2469)', async () => {
    const without = await draw('en');
    expect(without).not.toContain('id="robots"');
    expect(without).not.toContain('#robots');
    api.fetchCrew.mockResolvedValue({
      ok: true,
      data: { crew: [{ username: 'agent-crew-rabona' }] },
    });
    const html = await draw('en');
    expect(html).toContain('href="#robots"');
    const part = html.slice(html.indexOf('id="robots"'), html.indexOf('id="leave"'));
    expect(part).toContain('Does a robot read what I write');
    expect(part).toContain('It is not told who wrote them');
    expect(part.split('href="/en/robots"')).toHaveLength(4);
    api.fetchCrew.mockResolvedValue({ ok: false });
    expect(await draw('en')).not.toContain('id="robots"');
  });

  it('uses logical classes only, so it mirrors in Persian (rule 7)', async () => {
    const classes = [...(await draw('fa')).matchAll(/class="([^"]*)"/g)].map((m) => m[1]!);
    for (const value of classes) expect(value).not.toMatch(PHYSICAL);
    expect(SOURCE).not.toMatch(PHYSICAL);
  });
});

describe('/faq and /contact (T-2034)', () => {
  it('redirect permanently to Help, contact to its #contact section', async () => {
    await expect(FaqRedirect({ params: Promise.resolve({ locale: 'fa' }) })).rejects.toThrow(
      '308 /fa/help',
    );
    await expect(ContactRedirect({ params: Promise.resolve({ locale: 'en' }) })).rejects.toThrow(
      '308 /en/help#contact',
    );
    expect(navigation.permanentRedirect).toHaveBeenCalledTimes(2);
  });
});
