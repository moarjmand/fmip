import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const jar = vi.hoisted(() => ({ lang: undefined as string | undefined, set: vi.fn() }));
const paths = vi.hoisted(() => ({ base: '' }));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: () => (jar.lang === undefined ? undefined : { value: jar.lang }),
    set: jar.set,
  }),
}));
const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock('next/cache', () => ({ revalidatePath }));
vi.mock('@/lib/console-base', () => ({ consoleBase: async () => paths.base }));

import { setConsoleLang } from '@/lib/console-lang-action';
import { ConsoleLangProvider } from './lang-context';
import { LangSwitch } from './lang-switch';

const shown = (lang: 'fa' | 'en') =>
  renderToStaticMarkup(
    <ConsoleLangProvider lang={lang}>
      <LangSwitch />
    </ConsoleLangProvider>,
  );
const form = (lang: string) => {
  const data = new FormData();
  data.set('lang', lang);
  return data;
};

describe('the button that reads the console in the other language (T-2320)', () => {
  beforeEach(() => {
    jar.set.mockClear();
    revalidatePath.mockClear();
    paths.base = '';
  });

  it('is named in the language it leads to, and says which that is', () => {
    expect(shown('fa')).toMatch(/name="lang" value="en"/);
    expect(shown('fa')).toMatch(/<button[^>]* lang="en" dir="ltr"[^>]*>English<\/button>/);
    expect(shown('en')).toMatch(/name="lang" value="fa"/);
    expect(shown('en')).toMatch(/<button[^>]* lang="fa" dir="rtl"[^>]*>فارسی<\/button>/);
  });

  it('keeps the choice a year in a cookie of the console alone, and draws the page again', async () => {
    await setConsoleLang(form('en'));
    expect(jar.set).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'fmip_console_lang',
        value: 'en',
        httpOnly: true,
        sameSite: 'strict',
        path: '/',
        maxAge: 60 * 60 * 24 * 365,
      }),
    );
    expect(revalidatePath).toHaveBeenCalledWith('/console', 'layout');
    paths.base = '/console';
    await setConsoleLang(form('fa'));
    expect(jar.set).toHaveBeenLastCalledWith(
      expect.objectContaining({ value: 'fa', path: '/console' }),
    );
  });

  it('takes nothing but its two languages', async () => {
    for (const odd of ['', 'de', 'EN', '<script>']) {
      await setConsoleLang(form(odd));
      expect(jar.set).toHaveBeenLastCalledWith(expect.objectContaining({ value: 'fa' }));
    }
  });
});
