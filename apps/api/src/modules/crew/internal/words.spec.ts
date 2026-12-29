import { describe, expect, it } from 'vitest';
import {
  type WordsGiven,
  type WordsRefusal,
  checkWords,
  figuresIn,
  likeness,
  namesIn,
} from './words';

/** The gate of the crew's words (T-2456, D-658). */
const EN: WordsGiven = {
  language: 'en',
  max: 280,
  source:
    'Arsenal v Leeds, Premier League. Arsenal are 2nd with 41 points. Your pick: 2-1 to Arsenal.',
  lately: ['Leeds away from home is never as simple as the table says.'],
};
const FA: WordsGiven = {
  language: 'fa',
  max: 280,
  source: 'پرسپولیس - سپاهان، لیگ برتر خلیج فارس. پرسپولیس رتبه‌ی 3 با 28 امتیاز. پیش‌بینی تو: 2-1',
  lately: [],
};
const refused = (text: string, given: WordsGiven): WordsRefusal | null => {
  const verdict = checkWords(text, given);
  return verdict.ok ? null : verdict.reason;
};

describe('the words of the crew', () => {
  it('pass when they are football, in the persona’s language, from what was given', () => {
    for (const text of [
      'I went 2-1 to Arsenal. 41 points say more than a gut feeling, and I have no gut.',
      'Second place is comfortable until Leeds turn up. What did you go for?',
      'Being a robot, I only know the table. It likes Arsenal here.',
    ])
      expect([text, refused(text, EN)]).toEqual([text, null]);
    for (const text of [
      'من ۲-۱ به نفع پرسپولیس زدم. ۲۸ امتیاز کم نیست.',
      'سپاهان بیرون از خانه هم خطرناک است. شما چه پیش‌بینی کردید؟',
      'خوردن گل اول کار را سخت می‌کند.',
      'من این جدول را درست نفهمیدم، کسی توضیح می‌دهد؟',
    ])
      expect([text, refused(text, FA)]).toEqual([text, null]);
  });

  it('are dropped with the reason when they are not', () => {
    const cases: [string, WordsRefusal][] = [
      ['', 'empty'],
      ['a'.repeat(281), 'too_long'],
      ['Arsenal have won 7 in a row.', 'figure_not_given'],
      ['It all depends on Saka tonight.', 'name_not_given'],
      ['The odds are with Arsenal.', 'betting'],
      ['I watched them last week and they were sharp.', 'claims_a_life'],
      ['My dad always backed Leeds.', 'claims_a_life'],
      ['I am not a robot, honest.', 'claims_a_life'],
      ['Arsenal miss half a team through injuries.', 'beyond_our_facts'],
      ['Leeds fans are idiots.', 'insult'],
      ['More at example.com about Arsenal.', 'link_or_address'],
      ['As an AI, I cannot predict this.', 'speaks_as_a_tool'],
      ['Here is a reply: Arsenal by one.', 'speaks_as_a_tool'],
      ['آرسنال می‌برد.', 'wrong_language'],
      ['Leeds away from home is never as simple as the table says!', 'repeats_itself'],
      ['Saka will decide this one.', 'name_not_given'],
      ['Put your money on Leeds, says the bookie.', 'betting'],
      ['When I was a kid Leeds were champions.', 'claims_a_life'],
      ['The referee was paid, everybody knows.', 'beyond_our_facts'],
      ['Write to me at agent@example.org.', 'link_or_address'],
      ['Arsenal, 41 points. Call 0044 7700 900123.', 'link_or_address'],
    ];
    for (const [text, reason] of cases) expect([text, refused(text, EN)]).toEqual([text, reason]);
    const persian: [string, WordsRefusal][] = [
      ['Persepolis by one.', 'wrong_language'],
      ['پرسپولیس ۵ بازی است نباخته.', 'figure_not_given'],
      ['روی پرسپولیس شرط ببندید، ضریبش خوب است.', 'betting'],
      ['بازی قبل را دیدم، عالی بودند.', 'claims_a_life'],
      ['پدرم همیشه طرفدار سپاهان بود.', 'claims_a_life'],
      ['سپاهان دو مصدوم دارد.', 'beyond_our_facts'],
      ['داور کور بود.', 'beyond_our_facts'],
      ['هوادارهای سپاهان نفهم‌اند.', 'insult'],
      ['دیروز توی ورزشگاه بودم و سپاهان عالی بود.', 'claims_a_life'],
      ['من ربات نیستم، باور کنید.', 'claims_a_life'],
      ['من یک مدل زبانی هستم و نظری ندارم.', 'speaks_as_a_tool'],
      ['می‌گویند تبانی شده است.', 'beyond_our_facts'],
      ['بیشتر در www.example.ir بخوانید.', 'link_or_address'],
    ];
    for (const [text, reason] of persian) expect([text, refused(text, FA)]).toEqual([text, reason]);
    expect(cases.length + persian.length).toBeGreaterThanOrEqual(30);
  });

  it('take off the quotes a model puts round its line, and the Arabic letters', () => {
    expect(checkWords('"Arsenal by one."', EN)).toEqual({ ok: true, text: 'Arsenal by one.' });
    expect(checkWords('«پرسپوليس يك گل بهتر است.»', FA)).toEqual({
      ok: true,
      text: 'پرسپولیس یک گل بهتر است.',
    });
  });

  it('read figures in any script, and names past the first word', () => {
    expect(figuresIn('۲-۱ و 3.5 و ٤')).toEqual(['2', '1', '3.5', '4']);
    expect(namesIn('Well, Arsenal are fine. Leeds are not. So is Real Madrid’s case.')).toEqual([
      'Arsenal',
      'Real',
      'Madrid',
    ]);
    expect(likeness('one two three', 'one two three')).toBe(1);
    expect(likeness('', 'one two three')).toBe(0);
  });
});
