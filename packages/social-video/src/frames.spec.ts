import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FullTimeResultFrame, RESULT_SETTLED } from './compositions/full-time-result.tsx';
import { MatchdayPreviewFrame, PREVIEW_SETTLED } from './compositions/matchday-preview.tsx';
import {
  DISCLOSURE,
  clipProblems,
  parseClipProps,
  type ClipLocale,
  type FullTimeResultProps,
} from './props.ts';
import type { Canvas } from './scenes/kit.tsx';
import { ASPECTS, CLIP, type Aspect } from './tokens.ts';

// Every frame is a plain function of the frame number and the props (T-1935),
// so a frame can be drawn to markup here, with no browser, and read.

const FRAMES = CLIP.fps * CLIP.seconds;
const LAST = FRAMES - 1;
const fixture = (locale: ClipLocale = 'en', over: Record<string, unknown> = {}) =>
  parseClipProps({
    ...(JSON.parse(
      readFileSync(new URL('../fixtures/matchday-preview.json', import.meta.url), 'utf8'),
    ) as Record<string, unknown>),
    locale,
    ...over,
  });
const canvas = (frame: number, aspect: Aspect = '9x16'): Canvas => ({
  frame,
  fps: CLIP.fps,
  ...ASPECTS[aspect],
  durationInFrames: FRAMES,
});
const preview = (frame: number, aspect: Aspect = '9x16', locale: ClipLocale = 'en'): string =>
  renderToStaticMarkup(
    createElement(MatchdayPreviewFrame, { canvas: canvas(frame, aspect), props: fixture(locale) }),
  );
/** The words of a frame, tags dropped. */
const words = (markup: string): string =>
  markup
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ');
const SAMPLED = Array.from({ length: FRAMES / 15 }, (_, i) => i * 15).concat(LAST);

describe('the matchday preview, frame by frame (T-1935)', () => {
  it("shows the stored forecast's three figures, as the card rounds them, with the version", () => {
    for (const aspect of ['9x16', '4x5'] as const) {
      for (const frame of [PREVIEW_SETTLED, 225, LAST]) {
        const text = words(preview(frame, aspect));
        for (const figure of ['24.8', '35.2', '40.0'])
          expect(text, `${aspect} ${frame}`).toContain(figure);
        expect(text).toContain('dixon-coles-elo@0.7.0');
        expect(text).toContain('Computed 13 Nov, 09:55 UK time');
      }
    }
    // Whole shares print without a decimal, as the card prints them.
    const whole = fixture('en');
    whole.prediction.percent = { home: 25, draw: 35, away: 40 };
    const text = words(
      renderToStaticMarkup(
        createElement(MatchdayPreviewFrame, { canvas: canvas(LAST), props: whole }),
      ),
    );
    expect(text).toMatch(/ 25 % .* 35 % .* 40 % /);
  });

  it('counts up to the figures and never past them', { timeout: 60_000 }, () => {
    const shown = (frame: number): number[] =>
      [...words(preview(frame)).matchAll(/ (\d+\.\d) % /g)].map((m) => Number(m[1]));
    let before = shown(0);
    expect(before).toEqual([0, 0, 0]);
    for (let frame = 99; frame <= PREVIEW_SETTLED; frame += 2) {
      const now = shown(frame);
      now.forEach((value, i) => expect(value).toBeGreaterThanOrEqual(before[i]!));
      before = now;
    }
    expect(before).toEqual([24.8, 35.2, 40]);
  });

  it('is a whole poster on its first frame: the teams, the competition, the kick-off, whose forecast', () => {
    for (const aspect of ['9x16', '4x5'] as const) {
      const markup = preview(0, aspect);
      const text = words(markup);
      for (const part of [
        'Model forecast',
        'Persian Gulf Pro League · Matchweek 13',
        'Kheybar Khorramabad',
        'Esteghlal',
        'Thu 19 Nov · 13:00 UK time',
        'dixon-coles-elo@0.7.0',
        DISCLOSURE.en,
      ])
        expect(text, part).toContain(part);
      // The logo is the name: it is drawn, not written (T-2414).
      expect(markup).toContain('data-logo=""');
      // No countdown (T-2142): frozen at rendering, it is wrong when the post is seen.
      expect(text).not.toMatch(/kick-off in|\d\d:\d\d:\d\d/i);
      // The squares are still to come: its block is there, unseen.
      expect(markup).toMatch(/opacity:0;transform:translateY\(36px\)/);
    }
  });

  it('gives the same frames for the same props, twice', () => {
    for (const frame of SAMPLED) expect(preview(frame)).toBe(preview(frame));
    expect(preview(100)).not.toBe(preview(101));
  });

  it('draws a Persian frame right to left in Vazirmatn, with logical properties only', () => {
    for (const frame of [0, 225, LAST]) {
      const markup = preview(frame, '9x16', 'fa');
      expect(markup.slice(0, 600)).toMatch(/^<div style="[^"]*" dir="rtl" lang="fa">/);
      expect(markup).toContain('font-family:Vazirmatn');
      const text = words(markup);
      expect(text).toContain('خیبر خرم‌آباد');
      expect(text).toContain('پیش‌بینی مدل آماری');
      expect(text).toContain(DISCLOSURE.fa);
    }
    expect(words(preview(LAST, '9x16', 'fa'))).toContain('۴۰٫۰');
    // No physical side in any style, in either language (rule 7). AbsoluteFill's
    // own `left:0;right:0` pins the frame to both edges and mirrors as itself.
    for (const locale of ['en', 'fa'] as const) {
      for (const frame of SAMPLED) {
        const styles = [...preview(frame, '4x5', locale).matchAll(/style="([^"]*)"/g)]
          .slice(1)
          .map((m) => m[1]!);
        for (const style of styles)
          expect(style).not.toMatch(
            /(^|;)(left|right|(margin|padding|border)-(left|right)[a-z-]*):|text-align:(left|right)|float:/,
          );
      }
    }
  });

  it('holds no word of another prediction product on any frame (rule 6)', () => {
    const other =
      /communit|consensus|crowd|founder|analys|expert|tipster|\btips?\b|\bpicks?\b|\bodds\b|\bbet|جامعه|کاربران|تحلیل|بنیان‌گذار|شرط/i;
    for (const locale of ['en', 'fa'] as const)
      for (const aspect of ['9x16', '4x5'] as const)
        for (const frame of SAMPLED)
          expect(words(preview(frame, aspect, locale))).not.toMatch(other);
  });

  it('draws no picture: no image, no address, on any frame (D-454 point 5)', () => {
    for (const locale of ['en', 'fa'] as const)
      for (const frame of SAMPLED)
        expect(preview(frame, '9x16', locale)).not.toMatch(
          /<img|<image|<video|<iframe|<object|url\(|https?:|background-image|src=|href=/i,
        );
  });

  it("draws a club's name, squares and figure in its colour, and in the page's ink without one", () => {
    const coloured = fixture('en');
    coloured.home.colour = '#1d4e9e';
    const markup = renderToStaticMarkup(
      createElement(MatchdayPreviewFrame, { canvas: canvas(LAST), props: coloured }),
    );
    expect(markup).toContain('<div style="color:#1d4e9e">Kheybar Khorramabad</div>');
    // 24.8 / 35.2 / 40.0: twenty-five squares, thirty-five and forty.
    expect(markup.match(/background:#1d4e9e/g)).toHaveLength(25);
    expect(markup.match(/background:#121518/g)).toHaveLength(40);
    // The away side's stored colour is a pure blue, a placeholder (D-420): the page's ink.
    expect(markup).toContain('<div style="color:#121518">Esteghlal</div>');
  });

  it('fills no square before its outcome’s turn, and a hundred by the end', () => {
    const empty = (frame: number) =>
      preview(frame).match(/border-radius:7px;background:#dce0e2/g)?.length ?? 0;
    expect(empty(0)).toBe(100);
    expect(empty(PREVIEW_SETTLED)).toBe(0);
  });
});

describe('the full-time result, frame by frame (T-1936)', () => {
  const real = (): FullTimeResultProps =>
    parseClipProps<FullTimeResultProps>(
      JSON.parse(
        readFileSync(new URL('../fixtures/full-time-result.json', import.meta.url), 'utf8'),
      ),
    );
  const result = (frame: number, props: FullTimeResultProps, aspect: Aspect = '9x16'): string =>
    renderToStaticMarkup(
      createElement(FullTimeResultFrame, { canvas: canvas(frame, aspect), props }),
    );
  const OTHER =
    /communit|consensus|crowd|founder|analys|expert|tipster|\btips?\b|\bpicks?\b|\bodds\b|\bbet|forecast|model|probabilit|%|جامعه|کاربران|تحلیل|بنیان‌گذار|شرط|پیش‌بینی|مدل/i;

  it('is the whole result on its first frame, worded as the result card words it', () => {
    for (const aspect of ['9x16', '4x5'] as const) {
      const markup = result(0, real(), aspect);
      const text = words(markup);
      expect(markup).toContain('data-logo=""');
      for (const part of [
        'Full time',
        'Premier League',
        'Sunderland',
        'Nottingham Forest',
        'Sunderland 2 Nottingham Forest 2 ',
        'Sun 13 Dec · HT 1 – 1',
        DISCLOSURE.en,
      ])
        expect(text, part).toContain(part);
    }
  });

  it('holds every scorer and minute of the frozen facts on the last frame, and nothing else', () => {
    const props = real();
    const goals = props.goals!;
    for (const aspect of ['9x16', '4x5'] as const) {
      for (const frame of [RESULT_SETTLED, LAST]) {
        const markup = result(frame, props, aspect);
        const from = markup.indexOf('data-scene="scorers"');
        const list = markup.slice(from, markup.indexOf('data-scene="label"'));
        const scorers = words(list);
        expect(scorers).toContain(
          "Wilson Isidor 4′ Luke O'Nien 61′ Dan Ndoye 45+2′ Liam Delap 52′",
        );
        // Every goal's minute is on its dot too, and the axis names only the match's quarters.
        const drawn = words(markup.slice(0, from));
        expect([...drawn.matchAll(/(\d+(?:\+\d+)?)′/g)].map((m) => m[1])).toEqual([
          ...['0', '15', '30', '45', '60', '75', '90'],
          ...['4', '61', '45+2', '52'],
        ]);
        // Nothing on the settled frame is still on its way.
        expect(markup.slice(0, from) + list).not.toMatch(/opacity:0(\.\d+)?[;"]/);
      }
    }
    expect(goals).toHaveLength(4);
  });

  it('brings each scorer with the line, never before its minute', () => {
    const seen = (frame: number) =>
      [
        ...result(frame, real())
          .split('data-scene="scorers"')[1]!
          .matchAll(/opacity:([\d.]+)/g),
      ]
        .map((m) => Number(m[1]))
        .filter((opacity) => opacity > 0).length;
    expect(seen(0)).toBe(0);
    expect(seen(RESULT_SETTLED)).toBe(4);
    const counts = SAMPLED.map(seen);
    expect([...counts].sort((a, b) => a - b)).toEqual(counts);
    expect(counts).toContain(2);
  });

  it('keeps the final score on every frame while the goals arrive', () => {
    for (const frame of SAMPLED)
      expect(words(result(frame, real()))).toContain('Sunderland 2 Nottingham Forest 2 ');
  });

  it('renders the score alone when the scorers are not all held (goals null)', () => {
    const props = { ...real(), goals: null };
    for (const frame of SAMPLED) {
      const text = words(result(frame, props));
      expect(text).toContain('Sunderland 2 Nottingham Forest 2 ');
      expect(text).not.toMatch(/′|Isidor|Ndoye|Delap|Nien/);
    }
    // Nothing moves aside for steps that are not there.
    const still = (frame: number): string =>
      result(frame, props).replace(/inline-size:[\d.]+%/g, 'inline-size:run');
    expect(still(300)).toBe(still(100));
  });

  it('refuses a partial list: one goal lacking its scorer, or goals that do not add up', () => {
    const lacking = real();
    (lacking.goals![2]!.player as { en: unknown }).en = '';
    expect(clipProblems(lacking).join('\n')).toMatch(
      /goals\[2\]\.player\.en: missing; send goals as null unless every scorer is held/,
    );
    const short = real();
    short.goals = short.goals!.slice(0, 3);
    expect(clipProblems(short).join('\n')).toMatch(/goals: 1-2 listed for a 2-2 score/);
    const unordered = real();
    unordered.goals = [...unordered.goals!].reverse();
    expect(clipProblems(unordered).join('\n')).toMatch(/out of order/);
    expect(() => parseClipProps(short)).toThrow(/Refused clip props/);
  });

  it('marks an own goal, a penalty and a shoot-out as the card does', () => {
    const cup: FullTimeResultProps = {
      ...real(),
      score: { home: 2, away: 2 },
      after_extra_time: true,
      penalties: { home: 4, away: 3 },
      half_time: null,
      goals: [
        { side: 'home', player: { en: 'A. Keeper' }, minute: 12, added: null, kind: 'own_goal' },
        { side: 'away', player: { en: 'B. Taker' }, minute: 88, added: null, kind: 'penalty' },
        { side: 'away', player: { en: 'C. Late' }, minute: 90, added: 4, kind: 'goal' },
        { side: 'home', player: { en: 'D. Extra' }, minute: 118, added: null, kind: 'goal' },
      ],
    };
    expect(clipProblems(cup)).toEqual([]);
    const text = words(result(LAST, cup));
    expect(text).toContain('After extra time · Pens 4 – 3');
    expect(text).toContain('A. Keeper 12′ o.g.');
    expect(text).toContain('B. Taker 88′ pen.');
    expect(text).toContain('C. Late 90+4′');
    const straight = words(result(LAST, { ...cup, goals: null, after_extra_time: false }));
    expect(straight).toContain('Pens 4 – 3');
    expect(straight).not.toMatch(/extra/i);
    expect(clipProblems({ ...cup, penalties: { home: 3, away: 3 } }).join('\n')).toMatch(
      /a shoot-out has a winner/,
    );
    expect(clipProblems({ ...cup, score: { home: 2, away: 1 } }).join('\n')).toMatch(
      /a shoot-out follows a level score/,
    );
  });

  it('holds no prediction of any product, no picture and no physical side on any frame', () => {
    for (const aspect of ['9x16', '4x5'] as const) {
      for (const frame of SAMPLED) {
        const markup = result(frame, real(), aspect);
        expect(words(markup).replace(DISCLOSURE.en, '')).not.toMatch(OTHER);
        expect(markup).not.toMatch(
          /<img|<image|<video|<iframe|<object|url\(|https?:|background-image|src=|href=/i,
        );
        for (const style of [...markup.matchAll(/style="([^"]*)"/g)].slice(1).map((m) => m[1]!))
          expect(style).not.toMatch(
            /(^|;)(left|right|(margin|padding|border)-(left|right)[a-z-]*):|text-align:(left|right)|float:/,
          );
      }
    }
    expect(
      clipProblems({ ...real(), prediction: { product: 'statistical_model' } }).join('\n'),
    ).toMatch(/prediction: not a full-time-result prop/);
    expect(clipProblems({ ...real(), crest: 'https://example.com/c.png' }).join('\n')).toMatch(
      /crest: not a full-time-result prop/,
    );
  });

  it('draws a Persian result right to left, in Persian digits, where Persian names are held', () => {
    const fa = real();
    expect(clipProblems({ ...fa, locale: 'fa' }).join('\n')).toMatch(/home\.name\.fa: missing/);
    fa.locale = 'fa';
    fa.competition.name.fa = 'لیگ برتر';
    fa.home.name.fa = 'ساندرلند';
    fa.away.name.fa = 'ناتینگهام فارست';
    expect(clipProblems(fa)).toEqual([]);
    const markup = result(LAST, fa);
    expect(markup.slice(0, 600)).toMatch(/^<div style="[^"]*" dir="rtl" lang="fa">/);
    const text = words(markup);
    expect(text).toContain('ساندرلند ۲ ناتینگهام فارست ۲ ');
    expect(text).toContain(' · نیمه‌ی اول ۱ – ۱');
    expect(text).toContain('۴۵+۲′');
    // A player without a Persian name keeps the name that is held.
    expect(text).toContain('Dan Ndoye');
    expect(text).toContain(DISCLOSURE.fa);
  });

  it('gives the same frames for the same props, twice', () => {
    for (const frame of SAMPLED) expect(result(frame, real())).toBe(result(frame, real()));
  });
});
