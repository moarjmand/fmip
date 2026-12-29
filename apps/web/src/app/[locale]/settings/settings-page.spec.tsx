import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SETTINGS_SECTIONS, settingsHref, settingsSectionOf } from '@/lib/settings-sections';

/**
 * Settings in four parts (T-2290): each part is an address of its own, holds
 * its own forms and no other's, and asks the API for nothing the reader does
 * not see. A guest has the one part that is the browser's (D-092).
 */

const world = vi.hoisted(() => ({
  cookie: 'fmip_session=x' as string | undefined,
  asked: [] as string[],
}));

vi.mock('@/lib/session', () => ({ sessionCookieHeader: async () => world.cookie }));
vi.mock('@/lib/theme-cookie', () => ({
  readTheme: async () => 'system',
  readAppearance: async () => ({ text_size: 'default', contrast: 'system', motion: 'system' }),
  readLite: async () => ({ preference: 'auto' }),
}));
vi.mock('@/lib/auth-actions', () => ({
  changePasswordAction: async () => ({}),
  deleteAccountAction: async () => ({}),
  setTerritoryAction: async () => ({}),
  updatePrivacyAction: async () => ({}),
  updateProfileAction: async () => ({}),
}));
vi.mock('@/components/following-section', () => ({
  FollowingSection: () => <section data-testid="following-section" />,
}));
vi.mock('@/components/account-restrictions', () => ({
  AccountRestrictions: ({ standing }: { standing: unknown }) => (
    <section id="restrictions" data-testid="account-restrictions">
      {standing === null ? 'unread' : 'read'}
    </section>
  ),
}));
vi.mock('@/components/action-form', () => ({
  ActionForm: (form: { testId: string; submitLabel: ReactNode; danger?: boolean }) => (
    <form data-testid={form.testId} data-danger={form.danger}>
      {form.submitLabel}
    </form>
  ),
}));
vi.mock('@/components/theme-switch', () => ({ ThemeSwitch: () => <i /> }));
vi.mock('@/components/appearance-switch', () => ({ AppearanceSwitch: () => <i /> }));
vi.mock('@/components/lite-setting', () => ({ LiteSetting: () => <i /> }));
vi.mock('@/lib/api', () => {
  const ask = (name: string, answer: unknown) => async () => {
    world.asked.push(name);
    return answer;
  };
  return {
    fetchOwnProfile: ask('profile', {
      ok: true,
      status: 200,
      data: {
        profile: { display_name: 'Sara', bio: null, avatar_url: null },
        account: {
          username: 'sara',
          email: 's@example.org',
          email_verified: true,
          timezone: 'UTC',
        },
        privacy: { profile_visibility: 'public', prediction_history_visibility: 'private' },
        viewing_territory: { state: 'not_chosen' },
      },
    }),
    fetchTerritories: ask('territories', []),
    fetchFollowing: ask('following', []),
    fetchTeams: ask('teams', []),
    fetchCompetitions: ask('competitions', []),
    fetchCompetitionDirectory: ask('directory', { ok: true, data: { competitions: [] } }),
    fetchOwnStanding: ask('standing', { ok: true, data: { sanctions: [], decisions: [] } }),
  };
});

async function draw(query: Record<string, string> = {}, locale = 'en'): Promise<string> {
  const { default: Page } = await import('./page');
  return renderToStaticMarkup(
    await Page({ params: Promise.resolve({ locale }), searchParams: Promise.resolve(query) }),
  );
}
const ids = (html: string) => [...html.matchAll(/data-testid="([^"]+)"/g)].map((m) => m[1]!);

/** What each part holds, and what it asks the API for beside the member's own record. */
const PARTS = {
  account: {
    holds: ['profile-form', 'territory-section', 'change-password'],
    asks: ['territories'],
  },
  appearance: { holds: ['appearance-section'], asks: [] },
  following: {
    holds: ['following-section'],
    asks: ['competitions', 'directory', 'following', 'teams'],
  },
  privacy: {
    holds: ['privacy-form', 'account-restrictions', 'download-data', 'delete-account'],
    asks: ['standing'],
  },
} as const;

beforeEach(() => {
  world.cookie = 'fmip_session=x';
  world.asked = [];
});

describe('Settings in four parts', () => {
  it.each(SETTINGS_SECTIONS)(
    '%s holds its own forms, and asks for nothing more',
    async (section) => {
      const html = await draw(section === 'account' ? {} : { section });
      const shown = ids(html);
      for (const [part, { holds }] of Object.entries(PARTS)) {
        for (const id of holds) {
          expect(shown.includes(id), `${id} on ${section}`).toBe(part === section);
        }
      }
      expect([...world.asked].sort()).toEqual([...PARTS[section].asks, 'profile'].sort());
      expect(html.match(/<h1/g)).toHaveLength(1);
      expect(html.match(/aria-current="page"/g)).toHaveLength(1);
      for (const key of SETTINGS_SECTIONS) {
        expect(html).toContain(`href="${settingsHref('en', key)}"`);
      }
    },
  );

  it('names the open part in the page title', async () => {
    const { generateMetadata } = await import('./page');
    const title = async (query: Record<string, string>) =>
      (
        await generateMetadata({
          params: Promise.resolve({ locale: 'en' }),
          searchParams: Promise.resolve(query),
        })
      ).title;
    expect(await title({})).toBe('Settings · Stadiomind');
    expect(await title({ section: 'privacy' })).toBe('Privacy · Settings · Stadiomind');
  });

  it('opens the first part for an address it does not know', async () => {
    expect(settingsSectionOf('nothing')).toBe('account');
    expect(settingsSectionOf(['privacy', 'account'])).toBe('account');
    expect(ids(await draw({ section: 'nothing' }))).toContain('profile-form');
  });

  it('marks deleting the account, and nothing else, as the button that cannot be undone', async () => {
    const html = await draw({ section: 'privacy' });
    expect(html).toContain('data-testid="delete-account-form" data-danger="true"');
    expect(html.match(/data-danger/g)).toHaveLength(1);
  });

  it('says why a download was refused, beside its form', async () => {
    const html = await draw({ section: 'privacy', export: 'signed_out' });
    expect(ids(html)).toContain('download-data-refused');
  });

  it('gives a guest the appearance alone, whatever the address, and asks nothing', async () => {
    world.cookie = undefined;
    const html = await draw({ section: 'privacy' });
    expect(ids(html)).toEqual(expect.arrayContaining(['settings-guest', 'appearance-section']));
    expect(html).not.toContain('settings-tab');
    expect(ids(html)).not.toContain('delete-account');
    expect(world.asked).toEqual([]);
  });
});

describe('the address of a part', () => {
  it('keeps the plain address for the first, and puts the anchor last', () => {
    expect(settingsHref('fa')).toBe('/fa/settings');
    expect(settingsHref('fa', 'account', 'territory')).toBe('/fa/settings#territory');
    expect(settingsHref('en', 'privacy', 'restrictions')).toBe(
      '/en/settings?section=privacy#restrictions',
    );
  });
});

describe('a part’s own message', () => {
  it('goes with its part: each is mounted afresh, so "Profile saved." never stands over another', async () => {
    const { default: Page } = await import('./page');
    const keys: (string | null)[] = [];
    for (const section of SETTINGS_SECTIONS) {
      const main = (await Page({
        params: Promise.resolve({ locale: 'en' }),
        searchParams: Promise.resolve({ section }),
      })) as ReactElement<{ children: ReactElement[] }>;
      keys.push(main.props.children.at(-1)!.key);
    }
    expect(keys).toEqual([...SETTINGS_SECTIONS]);
  });
});
