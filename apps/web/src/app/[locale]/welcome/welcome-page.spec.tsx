import { prerender } from 'react-dom/static';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `/welcome` (T-620), rendered whole with the API mocked, on its time-zone
 * step (the one step drawn without a fetch of its own). What it is checked
 * for here: the testers' "Send feedback" line under the steps when the
 * contact mailbox is set, and nothing when it is not (T-1965, D-466).
 */

const club = (id: string, name: string) => ({
  id,
  name,
  short_name: null,
  code: null,
  kind: 'club',
  country_id: null,
  crest: { coverage: 'available', url: `/media/team/${id}.png` },
});
const popular = [club('a1', 'Persepolis'), club('b2', 'Arsenal')];

vi.mock('@/lib/api', () => ({
  fetchMe: async () => null,
  fetchOwnProfile: async () => ({ ok: false, status: 401 }),
  fetchFollowing: async () => null,
  fetchTeams: async () => [],
  fetchPopularTeams: async () => popular,
  fetchTerritories: async () => [],
}));
vi.mock('@/lib/session', () => ({ sessionCookieHeader: async () => undefined }));
vi.mock('@/lib/first-run-cookie', () => ({ readGuestChoices: async () => ({}) }));
vi.mock('@/lib/first-run-actions', () => ({
  saveFirstRunStepAction: async () => undefined,
  finishFirstRunAction: async () => undefined,
}));
let pathname = '/en/welcome';
vi.mock('next/navigation', () => ({ usePathname: () => pathname }));
vi.mock('next/server', () => ({ connection: async () => undefined }));

const { default: WelcomePage } = await import('./page');

async function render(locale = 'en', step = 'timezone'): Promise<string> {
  pathname = `/${locale}/welcome`;
  const element = await WelcomePage({
    params: Promise.resolve({ locale }),
    searchParams: Promise.resolve({ step }),
  });
  // The steps read what they offer themselves, so the render waits for them.
  const { prelude } = await prerender(element);
  return new Response(prelude).text();
}

beforeEach(() => {
  vi.stubEnv('SITE_CONTACT_EMAIL', '');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('/welcome', () => {
  it('offers the clubs the news is about with their crests, and says so (T-2271)', async () => {
    const html = await render('en', 'teams');
    expect(html).toContain('Most in the news');
    expect(html.match(/data-kind="crest"/g)).toHaveLength(2);
    expect(html).toMatch(/type="checkbox"[^>]*name="team"[^>]*value="a1"/);
    expect(html.indexOf('Persepolis')).toBeLessThan(html.indexOf('Arsenal'));
    expect(await render('fa', 'teams')).toContain('پرخبرترین‌ها');
  });

  it('has no feedback line without a contact mailbox (rule 3)', async () => {
    const html = await render();
    expect(html).toContain('data-testid="first-run-steps"');
    expect(html).not.toContain('feedback');
  });

  it('ends on "Send feedback", an e-mail naming this page, in English and in Persian', async () => {
    vi.stubEnv('SITE_CONTACT_EMAIL', 'feedback@example.test');
    const html = await render();
    expect(html).toContain('data-testid="welcome-feedback-line"');
    expect(html.indexOf('first-run-finish')).toBeLessThan(html.indexOf('welcome-feedback-line'));
    expect(html).toContain('Something unclear, wrong or missing? Write to us by e-mail:');
    const subject = encodeURIComponent('Feedback on Stadiomind, from /en/welcome');
    expect(html).toContain(`href="mailto:feedback@example.test?subject=${subject}"`);
    const fa = await render('fa');
    expect(fa).toContain('چیزی نامفهوم، نادرست یا ناقص است؟ با ایمیل برای ما بنویسید:');
    expect(fa).toContain('>ارسال بازخورد</a>');
    const faSubject = encodeURIComponent(
      'بازخورد درباره‌ی Stadiomind، از صفحه‌ی \u200e/fa/welcome\u200e',
    );
    expect(fa).toContain(`href="mailto:feedback@example.test?subject=${faSubject}"`);
  });
});
