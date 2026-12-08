import type { PowerIndex, PowerIndexComponentValue, PowerIndexResponse } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { noteSentence } from '@/lib/power-index';
import { PowerIndexPanel } from './power-index-panel';

/**
 * T-2019 (qa-2026-12-04-03): the Persian match page showed the measures'
 * English notes ("7 days since the previous match, 2 in the last 14; travel
 * not modelled") inside the Power Index block. The API already reads each note
 * back to a code and its numbers (T-1602); the panel now says that in the
 * reader's words, and a note it cannot read is silence, never English.
 */

function component(over: Partial<PowerIndexComponentValue>): PowerIndexComponentValue {
  return {
    key: 'underlying_strength',
    weight: 0.3,
    value: 0.6,
    state: 'available',
    note: null,
    explanation: null,
    ...over,
  };
}

/** Every note production holds, as the API sends it (note + explanation). */
const COMPONENTS: PowerIndexComponentValue[] = [
  component({
    key: 'rest_and_congestion',
    state: 'limited',
    note: '7 days since the previous match, 2 in the last 14; travel not modelled',
    explanation: { code: 'rest_days', values: { days: 7, matches: 2, window: 14 } },
  }),
  component({
    key: 'competition_context',
    value: null,
    state: 'not_supplied',
    note: 'not modelled: needs the stakes of this stage and the team’s other commitments',
    explanation: { code: 'context_not_modelled', values: {} },
  }),
  component({
    key: 'recent_form',
    state: 'limited',
    note: 'last 6 matches, adjusted for opponent strength',
    explanation: { code: 'form_window', values: { matches: 6 } },
  }),
  component({
    key: 'venue',
    state: 'limited',
    note: 'away record over the last 19 matches',
    explanation: { code: 'venue_record', values: { side: 'away', matches: 19 } },
  }),
  component({
    key: 'lineup_quality',
    state: 'limited',
    note: 'expected: the last starting XI less 2 reported out, by their ratings this season',
    explanation: { code: 'expected_xi_less_out', values: { out: 2 } },
  }),
  component({
    key: 'stability',
    value: null,
    state: 'not_supplied',
    note: 'no manager or squad-stability feed on the free data (D-049)',
    explanation: { code: 'no_stability_feed', values: {} },
  }),
  // A note the API could not read: English to an English reader, silence to anyone else.
  component({
    key: 'underlying_strength',
    state: 'limited',
    note: 'a sentence nobody has a code for yet',
    explanation: null,
  }),
];

function side(id: string, name: string): PowerIndex {
  return {
    team: { id, name },
    value: 61.4,
    completeness: 0.85,
    formula_version: 'power-index@1.2.0',
    computed_at: '2026-12-04T18:00:00.000Z',
    components: COMPONENTS,
    leading: ['recent_form'],
  };
}

const POWER: PowerIndexResponse = {
  index: { home: side('h', 'استقلال'), away: side('a', 'پرسپولیس') },
  unavailable_reason: null,
};

function text(locale: string): string {
  const html = renderToStaticMarkup(
    <PowerIndexPanel power={POWER} timeZone="Asia/Tehran" locale={locale} />,
  );
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

/** Three or more Latin words in a row: a sentence, not a version tag or a name. */
const LATIN_SENTENCE = /[A-Za-z]+(?:[\s,;:’'()]+[A-Za-z]+){2,}/g;

describe('the Power Index block in Persian (T-2019)', () => {
  it('holds no Latin sentence', () => {
    const shown = text('fa');
    expect(shown.match(LATIN_SENTENCE) ?? []).toEqual([]);
  });

  it('says the rest note in Persian, with Persian digits', () => {
    const shown = text('fa');
    expect(shown).toContain('۷ روز از بازی قبلی، ۲ بازی در ۱۴ روز اخیر');
    expect(shown).toContain('کارنامه‌ی خارج از خانه در ۱۹ بازی اخیر');
    expect(shown).not.toContain('travel not modelled');
  });

  it('still says every note in English to an English reader', () => {
    const shown = text('en');
    expect(shown).toContain(
      '7 days since the previous match, 2 in the last 14; travel not modelled',
    );
    expect(shown).toContain('away record over the last 19 matches');
    expect(shown).toContain('a sentence nobody has a code for yet');
  });
});

describe('noteSentence (T-2019)', () => {
  it('is silent for an unread note outside English, and passes it through in English', () => {
    const unread = COMPONENTS[COMPONENTS.length - 1] as PowerIndexComponentValue;
    expect(noteSentence(unread, 'fa')).toBeNull();
    expect(noteSentence(unread, 'en')).toBe('a sentence nobody has a code for yet');
  });

  it('is null when there is no note at all', () => {
    expect(noteSentence(component({}), 'fa')).toBeNull();
    expect(noteSentence(component({}), 'en')).toBeNull();
  });
});

/**
 * T-2028 (qa-2026-11-10-02): with no index computed, the Persian match page
 * showed the API's English sentence. The API now sends a code beside it; the
 * page says the code in the reader's words, and still recognises the sentence
 * from an API deployed before the code (the API rolls out first).
 */
describe('no index yet (T-2028)', () => {
  const NONE_YET = 'no Power Index has been computed for this match yet';
  function none(power: PowerIndexResponse, locale: string): string {
    return renderToStaticMarkup(
      <PowerIndexPanel power={power} timeZone="Asia/Tehran" locale={locale} />,
    ).replace(/<[^>]+>/g, ' ');
  }

  it('says the code in Persian, never the English sentence', () => {
    const shown = none(
      { index: null, unavailable_reason: NONE_YET, unavailable_code: 'none_yet' },
      'fa',
    );
    expect(shown).toContain('هنوز برای این بازی شاخص قدرتی محاسبه نشده است.');
    expect(shown).not.toContain(NONE_YET);
  });

  it('recognises the sentence from an API without the code', () => {
    const shown = none({ index: null, unavailable_reason: NONE_YET }, 'fa');
    expect(shown).toContain('هنوز برای این بازی شاخص قدرتی محاسبه نشده است.');
    expect(shown.match(LATIN_SENTENCE) ?? []).toEqual([]);
  });

  it('says it in English to an English reader', () => {
    const shown = none(
      { index: null, unavailable_reason: NONE_YET, unavailable_code: 'none_yet' },
      'en',
    );
    expect(shown).toContain('No Power Index has been computed for this match yet.');
  });

  it('falls back to the plain "none" for a reason it has no code for', () => {
    const shown = none({ index: null, unavailable_reason: 'some operator detail' }, 'fa');
    expect(shown).toContain('برای این بازی شاخص قدرتی موجود نیست.');
    expect(shown).not.toContain('some operator detail');
  });
});
