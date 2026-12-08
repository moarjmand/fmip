import { describe, expect, it } from 'vitest';
import { GET } from '../app/[locale]/manifest.webmanifest/route';
import manifest from '../app/manifest';
import { LOCALISED_MANIFEST_LOCALES, manifestHref, webManifest } from './web-manifest';

/** The manifest in the reader's language (T-2017). */
describe('webManifest', () => {
  it('keeps the English manifest at the root as it was, left to right', () => {
    const en = manifest();
    expect(en).toEqual(webManifest('en'));
    expect(en).toMatchObject({
      name: 'Stadiomind',
      short_name: 'Stadiomind',
      description:
        'Football match intelligence: live scores, match centre, forecasts and predictions.',
      id: '/en',
      start_url: '/en/scores',
      scope: '/',
      lang: 'en',
      dir: 'ltr',
    });
  });

  it('gives Persian its language, direction, words and start page, as the same app', () => {
    const fa = webManifest('fa');
    expect(fa).toMatchObject({
      name: 'Stadiomind',
      lang: 'fa',
      dir: 'rtl',
      start_url: '/fa/scores',
      // One id: installing from /fa or /en is the same app.
      id: '/en',
    });
    expect(fa.description).toMatch(/[؀-ۿ]/);
    expect(fa.icons).toEqual(webManifest('en').icons);
  });

  it('links the Persian manifest from Persian pages, the root one from the rest', () => {
    expect(LOCALISED_MANIFEST_LOCALES).toEqual(['fa']);
    expect(manifestHref('fa')).toBe('/fa/manifest.webmanifest');
    expect(manifestHref('en')).toBe('/manifest.webmanifest');
    expect(manifestHref('de')).toBe('/manifest.webmanifest');
    expect(manifestHref('x-rtl')).toBe('/manifest.webmanifest');
  });

  it('serves /fa/manifest.webmanifest as a manifest, and nothing for another locale', async () => {
    const fa = await GET(new Request('http://x/fa/manifest.webmanifest'), {
      params: Promise.resolve({ locale: 'fa' }),
    });
    expect(fa.status).toBe(200);
    expect(fa.headers.get('content-type')).toBe('application/manifest+json');
    expect(await fa.json()).toEqual(JSON.parse(JSON.stringify(webManifest('fa'))));
    const de = await GET(new Request('http://x/de/manifest.webmanifest'), {
      params: Promise.resolve({ locale: 'de' }),
    });
    expect(de.status).toBe(404);
  });
});
