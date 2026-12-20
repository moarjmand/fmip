import { describe, expect, it } from 'vitest';
import { t } from '@/i18n/messages';
import { stageName } from '@/lib/competition';
import {
  STAGE_KEYS,
  roundBesideStage,
  roundText,
  stageAndRound,
  stageAndRoundLabels,
  stageLabel,
  type StageKey,
} from '@/lib/stage-label';

const sayIn =
  (locale: 'en' | 'fa') =>
  (key: StageKey): string =>
    t(locale, key);
const fa = (text: string): string | null => stageLabel(text, sayIn('fa'), 'fa');
const en = (text: string): string | null => stageLabel(text, sayIn('en'), 'en');

/** Every form the provider sends that the helper knows (T-1339). */
const KNOWN = [
  'Regular Season',
  'League Stage',
  'Group Stage',
  'Groups',
  'Preliminary Round',
  '1st Qualifying Round',
  '2nd Qualifying Round',
  '3rd Qualifying Round',
  'Play-offs',
  'Knockout Round Play-offs',
  'Round of 32',
  'Round of 16',
  'Quarter-finals',
  'Semi-finals',
  'Final',
  '3rd Place Final',
  'League A',
  'League D',
  'Group A',
  'Group 2',
  'Regular Season - 12',
  'League A - 1',
  'League Stage - 8',
  'Group Stage - 2',
];

describe('stage and round labels (T-1339)', () => {
  it('reads every known form in English, the rounds in our words (T-1391, D-207)', () => {
    // A round is said the English way, never as the feed writes it.
    const ROUNDS: Record<string, string> = {
      'Regular Season - 12': 'Matchweek 12',
      'League A - 1': 'League A, matchday 1',
      'League Stage - 8': 'League phase, matchday 8',
      'Group Stage - 2': 'Group Stage, matchday 2',
      'League Stage': 'League phase',
    };
    for (const text of KNOWN) expect(en(text)).toBe(ROUNDS[text] ?? text);
  });

  it('names stages in Persian', () => {
    expect(fa('League A')).toBe('لیگ A');
    expect(fa('Group Stage')).toBe('مرحله‌ی گروهی');
    expect(fa('League Stage')).toBe('مرحله‌ی لیگ');
    expect(fa('Preliminary Round')).toBe('دور مقدماتی');
    expect(fa('Play-offs')).toBe('پلی‌آف');
    expect(fa('Round of 16')).toBe('یک‌هشتم نهایی');
    expect(fa('Quarter-finals')).toBe('یک‌چهارم نهایی');
    expect(fa('Semi-finals')).toBe('نیمه‌نهایی');
    expect(fa('Final')).toBe('فینال');
    expect(fa('Group A')).toBe('گروه A');
  });

  it('writes a round as the matchday, in Persian digits', () => {
    expect(fa('Regular Season - 12')).toBe('هفته‌ی ۱۲');
    expect(fa('League A - 1')).toBe('لیگ A، هفته‌ی ۱');
    expect(fa('Group Stage - 2')).toBe('مرحله‌ی گروهی، هفته‌ی ۲');
    expect(fa('League Stage - 8')).toBe('مرحله‌ی لیگ، هفته‌ی ۸');
    expect(fa('Group 2')).toBe('گروه ۲');
  });

  it('leaves out what it does not know, in every locale, never the provider’s text (T-1375)', () => {
    for (const text of [
      'Semi-finals Qualifying',
      'Regular Season - 03',
      'League AB',
      'Group Stage - ',
      'Round of 016',
      '',
    ]) {
      expect(fa(text)).toBeNull();
      expect(en(text)).toBeNull();
    }
  });

  it('names the forms the live site showed raw or could (T-1375)', () => {
    // 83 national-team friendlies on /fa/scores in September and October 2026.
    expect(fa('Friendly International')).toBe('دوستانه');
    expect(en('Friendly International')).toBe('Friendly');
    expect(fa('Club Friendlies')).toBe('دوستانه');
    expect(fa('Relegation Round')).toBe('مرحله‌ی سقوط');
    expect(fa('Championship Round')).toBe('مرحله‌ی قهرمانی');
    expect(fa('Qualifying Round')).toBe('مرحله‌ی مقدماتی');
    expect(fa('Round of 64')).toBe('مرحله‌ی ۶۴ تیمی');
    expect(en('Round of 64')).toBe('Round of 64');
    expect(fa('4th Qualifying Round')).toBe('دور ۴ مقدماتی');
    expect(fa('3rd Round')).toBe('دور ۳');
    expect(fa('Round 5')).toBe('دور ۵');
    expect(fa('Matchweek 20')).toBe('دور ۲۰');
    expect(en('Matchday 4')).toBe('Round 4');
    expect(fa('Group A - 2')).toBe('گروه A، هفته‌ی ۲');
    expect(fa('Relegation Round - 3')).toBe('مرحله‌ی سقوط، هفته‌ی ۳');
    // Argentina's two halves (T-1668): once unnamed, so both read "Groups".
    expect(en('Apertura')).toBe('Apertura');
    expect(fa('Clausura')).toBe('کلاسورا');
    expect(fa('Apertura - 5')).toBe('آپرتورا، هفته‌ی ۵');
    // Each half's knockout rounds (T-1676), once not shown at all.
    expect(en('Apertura - Round of 16')).toBe('Apertura, Round of 16');
    expect(fa('Apertura - Quarter-finals')).toBe('آپرتورا، یک‌چهارم نهایی');
    expect(fa('Clausura - Final')).toBe('کلاسورا، فینال');
    // The MLS Cup play-offs in the league's own names (T-1946).
    expect(en('Wild Card')).toBe('Wild Card');
    expect(en('Round One')).toBe('Round One');
    expect(en('Conference Semifinals')).toBe('Conference Semifinals');
    expect(en('Conference Finals')).toBe('Conference Finals');
    expect(en('MLS Cup')).toBe('MLS Cup');
    expect(fa('Wild Card')).toBe('وایلد کارت');
    expect(fa('Round One')).toBe('دور اول');
    expect(fa('Conference Semifinals')).toBe('نیمه‌نهایی کنفرانس');
    expect(fa('Conference Finals')).toBe('فینال کنفرانس');
    expect(fa('MLS Cup')).toBe('ام‌ال‌اس کاپ');
    // A named round under a stage we cannot name is still not shown.
    expect(fa('Unknown Stage - Final')).toBeNull();
  });

  it('keeps the round number of a stage it cannot name, and nothing of the stage', () => {
    expect(fa('Unknown Stage - 3')).toBe('دور ۳');
    expect(en('Unknown Stage - 3')).toBe('Round 3');
  });

  it('has a Persian text for every key it uses', () => {
    for (const key of STAGE_KEYS) expect(t('fa', key)).not.toBe(t('en', key));
  });

  it('serves server pages through stageName', () => {
    expect(stageName('fa', 'League A - 1')).toBe('لیگ A، هفته‌ی ۱');
    expect(stageName('en', 'League A - 1')).toBe('League A, matchday 1');
  });
});

describe('stageAndRound (T-1343)', () => {
  it('drops the stage when the round already names it', () => {
    expect(stageAndRound('League A', 'League A - 2')).toEqual(['League A - 2']);
    expect(stageAndRound('Regular Season', 'Regular Season - 12')).toEqual(['Regular Season - 12']);
    expect(stageAndRound('Final', 'Final')).toEqual(['Final']);
    expect(fa(stageAndRound('League A', 'League A - 2').join())).toBe('لیگ A، هفته‌ی ۲');
  });

  it('keeps both when they differ, and leaves out what is missing', () => {
    expect(stageAndRound('Group Stage', 'Group A - 2')).toEqual(['Group Stage', 'Group A - 2']);
    expect(stageAndRound('League A', 'League AB - 2')).toEqual(['League A', 'League AB - 2']);
    expect(stageAndRound(null, 'Round of 16')).toEqual(['Round of 16']);
    expect(stageAndRound('League Stage', null)).toEqual(['League Stage']);
    expect(stageAndRound(undefined, '')).toEqual([]);
  });
});

describe("MLS's Round One with no stage (T-1946)", () => {
  it('shows its name from the round alone, and once when a stage names it too', () => {
    // A best-of-three series has no stage of ours; the round carries the name.
    expect(stageAndRoundLabels(null, 'Round One', sayIn('en'), 'en')).toEqual(['Round One']);
    expect(stageAndRoundLabels(null, 'Round One', sayIn('fa'), 'fa')).toEqual(['دور اول']);
    expect(stageAndRoundLabels('Wild Card', 'Wild Card', sayIn('fa'), 'fa')).toEqual([
      'وایلد کارت',
    ]);
  });
});

describe("the FA Cup's rounds (T-2191)", () => {
  /** Every name stored for the 2026/27 FA Cup, and the rounds still to come. */
  const FA_CUP: Record<string, [string, string]> = {
    'Extra Preliminary Round': ['Extra Preliminary Round', 'دور پیش‌مقدماتی'],
    'Preliminary Round': ['Preliminary Round', 'دور مقدماتی'],
    '1st Round Qualifying': ['First Round Qualifying', 'دور اول مقدماتی'],
    '2nd Round Qualifying': ['Second Round Qualifying', 'دور دوم مقدماتی'],
    '3rd Round Qualifying': ['Third Round Qualifying', 'دور سوم مقدماتی'],
    '4th Round Qualifying': ['Fourth Round Qualifying', 'دور چهارم مقدماتی'],
    'Fourth Round Qualifying': ['Fourth Round Qualifying', 'دور چهارم مقدماتی'],
    'First Round Proper': ['First Round Proper', 'دور اول اصلی'],
    'Second Round Proper': ['Second Round Proper', 'دور دوم اصلی'],
    'Third Round Proper': ['Third Round Proper', 'دور سوم اصلی'],
    'Fourth Round Proper': ['Fourth Round Proper', 'دور چهارم اصلی'],
    'Fifth Round Proper': ['Fifth Round Proper', 'دور پنجم اصلی'],
    'Quarter-Final': ['Quarter-finals', 'یک‌چهارم نهایی'],
    'Quarter-final': ['Quarter-finals', 'یک‌چهارم نهایی'],
    'Semi-Final': ['Semi-finals', 'نیمه‌نهایی'],
    'Semi-final': ['Semi-finals', 'نیمه‌نهایی'],
    Final: ['Final', 'فینال'],
  };

  it('names every round, qualifying and proper, in English and Persian', () => {
    for (const [text, [english, persian]] of Object.entries(FA_CUP)) {
      expect(en(text)).toBe(english);
      expect(fa(text)).toBe(persian);
    }
  });

  it("names a round's replays after the round, and no replays of a name it cannot read", () => {
    expect(en('1st Round Qualifying Replays')).toBe('First Round Qualifying replays');
    expect(fa('3rd Round Qualifying Replays')).toBe('دور سوم مقدماتی، بازی‌های تکراری');
    expect(fa('Preliminary Round Replays')).toBe('دور مقدماتی، بازی‌های تکراری');
    expect(en('Something New Replays')).toBeNull();
  });

  it("gives a single-name place the editor's stage, else the feed's round", () => {
    const name = 'Third Round Proper';
    expect(roundText({ name, source: 'editor' }, 'Round of 64')).toBe(name);
    expect(roundText({ name, source: 'provider' }, 'Round of 64')).toBe('Round of 64');
    expect(roundText({ name }, 'Round of 64')).toBe('Round of 64');
    expect(roundText(null, null)).toBeNull();
  });

  it("drops the provider's round beside an editor's stage, keeps it beside the feed's", () => {
    const editor = { source: 'editor' as const };
    expect(roundBesideStage(editor, 'Round of 128')).toBeNull();
    expect(roundBesideStage({ source: 'provider' as const }, 'Round of 128')).toBe('Round of 128');
    expect(roundBesideStage({}, 'Round of 128')).toBe('Round of 128');
    expect(roundBesideStage(null, 'Round of 128')).toBe('Round of 128');
    expect(roundBesideStage(editor, null)).toBeNull();
    // Second round proper, linked by the editor: one name, not two.
    expect(
      stageAndRoundLabels(
        'Second Round Proper',
        roundBesideStage(editor, 'Round of 128'),
        sayIn('fa'),
        'fa',
      ),
    ).toEqual(['دور دوم اصلی']);
    expect(stageAndRoundLabels('Second Round Proper', 'Round of 128', sayIn('en'), 'en')).toEqual([
      'Second Round Proper',
      'Round of 128',
    ]);
  });
});
