import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DISCLOSURE, clipProblems, parseClipProps } from './props.ts';
import { badgeLetters, countdownText, persianDigits, shareRank } from './text.ts';
import { NIGHT } from './tokens.ts';

const fixture = (): Record<string, unknown> =>
  JSON.parse(
    readFileSync(new URL('../fixtures/matchday-preview.json', import.meta.url), 'utf8'),
  ) as Record<string, unknown>;

describe('clip props', () => {
  it('takes the fixture, in English and in Persian', () => {
    expect(clipProblems(fixture())).toEqual([]);
    expect(clipProblems({ ...fixture(), locale: 'fa' })).toEqual([]);
  });

  it('refuses a clip that mixes two prediction products (rule 6)', () => {
    const community = { product: 'community_consensus', percent: { home: 50, draw: 20, away: 30 } };
    // Under any name, not only the products' own (T-2120).
    for (const key of ['community', 'founder_analysis', 'predictions', 'tips', 'crowd', 'x']) {
      const problems = clipProblems({ ...fixture(), [key]: community });
      expect(problems.join('\n'), key).toMatch(/second prediction product/);
    }
    // Nested beside the model's figures as well.
    const nested = fixture();
    (nested.prediction as Record<string, unknown>).founder = { pick: 'home' };
    (nested.prediction as Record<string, unknown>).second = { pick: 'away' };
    expect(clipProblems(nested).join('\n')).toMatch(
      /prediction\.second: not a matchday-preview prop/,
    );
    expect(clipProblems(nested).join('\n')).toMatch(
      /prediction\.founder: not a matchday-preview prop/,
    );
    expect(() => parseClipProps(nested)).toThrow(/Refused clip props/);
  });

  it("takes a club's colour as #rrggbb or null and nothing else there (T-2140)", () => {
    const withColour = (colour: unknown): Record<string, unknown> => {
      const props = fixture();
      (props.home as Record<string, unknown>).colour = colour;
      return props;
    };
    for (const colour of ['#1d4e9e', null]) expect(clipProblems(withColour(colour))).toEqual([]);
    for (const colour of [
      '#1D4E9E',
      'red',
      '#fff',
      '#1d4e9e80',
      'url(#crest)',
      'rgb(1,2,3)',
      7,
      '',
    ])
      expect(clipProblems(withColour(colour)), String(colour)).toContain(
        'home.colour: not a lower-case #rrggbb or null',
      );
    expect(clipProblems(withColour('https://example.com/crest.png')).join('\n')).toMatch(
      /home\.colour: an address is not allowed/,
    );
    expect(clipProblems(withColour({ primary: '#1d4e9e' })).join('\n')).toMatch(
      /home\.colour: an object where a single value belongs/,
    );
  });

  it('takes both fixtures: the real one (no usable colour) and the sample colours', () => {
    const sample = JSON.parse(
      readFileSync(
        new URL('../fixtures/matchday-preview-sample-colours.json', import.meta.url),
        'utf8',
      ),
    ) as Record<string, unknown>;
    expect(clipProblems(sample)).toEqual([]);
    expect((fixture().away as Record<string, unknown>).colour).toBe('#0000ff');
  });

  it("refuses another product in the model's place", () => {
    const props = fixture();
    (props.prediction as Record<string, unknown>).product = 'community_consensus';
    expect(clipProblems(props).join('\n')).toMatch(/statistical model's clip/);
  });

  it('refuses a missing or malformed model version (rule 5)', () => {
    for (const version of [undefined, '', 'latest', '0.7']) {
      const props = fixture();
      const model = (props.prediction as { model: Record<string, unknown> }).model;
      if (version === undefined) delete model.version;
      else model.version = version;
      expect(clipProblems(props).join('\n'), String(version)).toMatch(/model\.version/);
    }
  });

  it('refuses a picture or an address under any key, at every depth (T-2120)', () => {
    const props = fixture();
    (props.home as Record<string, unknown>).crest = 'https://example.org/crest.png';
    expect(clipProblems(props).join('\n')).toMatch(/home\.crest: not a matchday-preview prop/);
    // Keys no deny-list would have named, at the top, nested and deep.
    for (const [where, key] of [
      [[], 'badge'],
      [['home'], 'emblem'],
      [['competition', 'name'], 'artwork'],
      [['prediction', 'model'], 'thumbnail'],
    ] as const) {
      const probe = fixture();
      let bag = probe as Record<string, unknown>;
      for (const step of where) bag = bag[step] as Record<string, unknown>;
      bag[key] = { href: 'x' };
      const path = [...where, key].join('.');
      expect(clipProblems(probe), path).toContain(
        `${path}: not a matchday-preview prop; no picture, address or second prediction product (rule 6) rides along`,
      );
    }
    // A list or a bag where a single value belongs.
    const listed = fixture();
    (listed.home as Record<string, unknown>).code = ['ESG'];
    expect(clipProblems(listed)).toContain('home.code: a list is not a matchday-preview prop');
    const bagged = fixture();
    (bagged.home as Record<string, unknown>).code = { src: 'crest.png' };
    expect(clipProblems(bagged)).toContain('home.code: an object where a single value belongs');
  });

  it('refuses a string that reads as an address, under an allowed key (T-2120)', () => {
    for (const value of [
      'http://example.org/a.png',
      'https://example.org/a.png',
      '//cdn.example.org/a.png',
      'data:image/png;base64,AAAA',
      'file:///C:/crest.png',
      'FC https://example.org',
    ]) {
      const props = fixture();
      (props.away as { name: Record<string, unknown> }).name.en = value;
      expect(clipProblems(props), value).toContain(
        'away.name.en: an address is not allowed (D-454 point 5)',
      );
    }
    // Ordinary words with a colon pass.
    const plain = fixture();
    (plain.competition as { round: Record<string, unknown> }).round.en = 'Round: 13';
    expect(clipProblems(plain)).toEqual([]);
  });

  it('refuses a forecast computed after as_of (T-2120)', () => {
    const props = fixture();
    (props.prediction as { model: Record<string, unknown> }).model.computed_at =
      '2026-11-19T07:00:01Z';
    expect(clipProblems(props).join('\n')).toMatch(/computed_at: after as_of/);
    const same = fixture();
    (same.prediction as { model: Record<string, unknown> }).model.computed_at = same.as_of;
    expect(clipProblems(same)).toEqual([]);
  });

  it('keeps the attribution line a constant, never a prop (T-2120)', () => {
    expect(DISCLOSURE.en).toMatch(/Stadiomind/);
    expect(DISCLOSURE.fa).toMatch(/Stadiomind/);
    const props = { ...fixture(), disclosure: { en: 'Visit https://example.org' } };
    expect(clipProblems(props).join('\n')).toMatch(/^disclosure: not a matchday-preview prop/m);
  });

  it('refuses shares that do not sum to 100, and a Persian clip with no Persian name', () => {
    const shares = fixture();
    (shares.prediction as Record<string, unknown>).percent = { home: 50, draw: 30, away: 30 };
    expect(clipProblems(shares).join('\n')).toMatch(/sums to 110\.0/);
    const persian = { ...fixture(), locale: 'fa', away: { name: { en: 'Esteghlal' }, code: null } };
    expect(clipProblems(persian)).toContain('away.name.fa: missing for a Persian clip');
  });
});

describe('clip words', () => {
  it('counts down from as_of by whole seconds of the clip, never from the clock', () => {
    const times = { as_of: '2026-11-19T07:00:00Z', kickoff_at: '2026-11-19T13:00:00Z' };
    expect(countdownText(times, 0, 30, 'en')).toBe('06:00:00');
    expect(countdownText(times, 29, 30, 'en')).toBe('06:00:00');
    expect(countdownText(times, 449, 30, 'en')).toBe('05:59:46');
    expect(countdownText(times, 449, 30, 'fa')).toBe('۰۵:۵۹:۴۶');
  });

  it('letters a badge and ranks the shares as the card does', () => {
    expect(badgeLetters({ name: { en: 'Kheybar Khorramabad' }, code: null })).toBe('KK');
    expect(badgeLetters({ name: { en: 'Esteghlal' }, code: null })).toBe('ES');
    expect(badgeLetters({ name: { en: 'Newcastle United' }, code: 'new' })).toBe('NEW');
    expect(shareRank({ home: 24.8, draw: 35.2, away: 40 }, 'away')).toBe(1);
    expect(shareRank({ home: 40, draw: 20, away: 40 }, 'home')).toBe(1);
    expect(persianDigits('24.8')).toBe('۲۴٫۸');
  });
});

describe('tokens', () => {
  it("are the social card's Night values", () => {
    const source = readFileSync(
      new URL('../../../apps/web/src/lib/brand-colours.ts', import.meta.url),
      'utf8',
    );
    const night = /export const NIGHT_COLOURS = \{([^}]*)\}/.exec(source)?.[1] ?? '';
    for (const [name, value] of Object.entries(NIGHT)) {
      expect(night, name).toMatch(new RegExp(`['"]?${name}['"]?: '${value}'`));
    }
  });
});
