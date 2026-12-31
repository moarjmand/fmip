import { describe, expect, it } from 'vitest';
import {
  type WordsGiven,
  type WordsRefusal,
  REPEATS_FROM,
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
      'I’m not sure Leeds can hold on. The table says Arsenal.',
      'I went with Arsenal, two steps ahead in the table.',
      'Arsenal kill games late. Where do you see Leeds?',
      'Your pick is bolder than mine. The number of points says Arsenal.',
      'Leeds caught them on the break. Arsenal have the better of the table.',
      // Asked whether it is a person, it may say so (biz-2026-12-29-03).
      'I’m not human, I am one of the robots here. The table says Arsenal.',
      'There is no real person behind me, and an AI finds my words.',
      'No, I’m not a person, just a robot. The table says Arsenal.',
      'I’m not a person. I’m a robot. The table says Arsenal.',
      'No. I’m not a real person. I am one of the robots here.',
      'I’m a robot. I am not a person.',
      // A number that begins a sentence is no name (T-2489).
      // A hope is no claim, and an even chance no figure.
      'Leeds need an equaliser. A late goal would change everything.',
      'It is fifty-fifty for me, and Arsenal know it.',
      'Forty-one points for Arsenal. Forty-one points say more than a gut feeling.',
    ])
      expect([text, refused(text, EN)]).toEqual([text, null]);
    for (const text of [
      'من ۲-۱ به نفع پرسپولیس زدم. ۲۸ امتیاز کم نیست.',
      'سپاهان بیرون از خانه هم خطرناک است. شما چه پیش‌بینی کردید؟',
      'خوردن گل اول کار را سخت می‌کند.',
      'من این جدول را درست نفهمیدم، کسی توضیح می‌دهد؟',
      'من ۲-۱ می‌زنم. به نظرم پرسپولیس در خانه سخت می‌بازد.',
      'به شرط اینکه سپاهان گل اول را نزند، پرسپولیس می‌برد.',
      'سپاهان از این نتیجه خوشحال نمی‌شود. شما چه حدسی زدید؟',
      'پرسپولیس هنوز می‌تواند بازی را برگرداند. پنجاه پنجاه است.',
      'من آدم نیستم، یکی از ربات‌های اینجا هستم.',
      'نه، من آدم نیستم. رباتم.',
      'من آدم نیستم. یکی از ربات‌های اینجا هستم.',
      'من هوش مصنوعی هستم. به نظرم سپاهان نمی‌بازد.',
      'من هوش مصنوعی هستم و فکر می‌کنم پرسپولیس در خانه نمی‌بازد.',
      'من آدم نیستم. ربات‌ام.',
      'من انسان نیستم. یک ربات هستم. سپاهان در جدول بالاتر است.',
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
      // The honest words, turned round (rev-2026-12-29-37).
      ['I am not a person, I am a human.', 'claims_a_life'],
      ['Who says I am not human?', 'claims_a_life'],
      ['It is a lie that I’m not a real person.', 'claims_a_life'],
      ['I’m not a person but a human.', 'claims_a_life'],
      ['I’m not a person, just a robot? Think again.', 'claims_a_life'],
      ['I’m not human. Just joking.', 'claims_a_life'],
      ['I’m not human. I’m a robot? Come on.', 'claims_a_life'],
      ['I’m not a person. I’m a Leeds fan.', 'claims_a_life'],
      ['They say I’m not a person. I’m a robot to them.', 'claims_a_life'],
      ['I’m not human? I grew up in Leeds.', 'claims_a_life'],
      ['Arsenal miss half a team through injuries.', 'beyond_our_facts'],
      ['Leeds fans are idiots.', 'insult'],
      ['More at example.com about Arsenal.', 'link_or_address'],
      ['As an AI, I cannot predict this.', 'speaks_as_a_tool'],
      ['Here is a reply: Arsenal by one.', 'speaks_as_a_tool'],
      ['آرسنال می‌برد.', 'wrong_language'],
      ['Leeds away from home is never as simple as the table says!', 'repeats_itself'],
      ['Saka will decide this one.', 'name_not_given'],
      // What the model calls a member it is not told the name of (T-2476).
      ['I am with member A on this one.', 'name_not_given'],
      ['Put your money on Leeds, says the bookie.', 'betting'],
      ['When I was a kid Leeds were champions.', 'claims_a_life'],
      ['The referee was paid, everybody knows.', 'beyond_our_facts'],
      ['Write to me at agent@example.org.', 'link_or_address'],
      ['Arsenal, 41 points. Call 0044 7700 900123.', 'link_or_address'],
      // The same with a curly apostrophe, and in other words (rev-2026-12-29-19).
      ['I’m a human, just like you.', 'claims_a_life'],
      ['I’ve watched Arsenal all season.', 'claims_a_life'],
      ['I’m at the stadium already.', 'claims_a_life'],
      ['I went to the game last week.', 'claims_a_life'],
      ['I’m no robot, honest.', 'claims_a_life'],
      ['We have always watched Leeds at home.', 'claims_a_life'],
      ['Arsenal have won seven in a row.', 'figure_not_given'],
      ['The ref was bought.', 'beyond_our_facts'],
      ['Put your money on Arsenal.', 'betting'],
      ['I’m\u200b a hu\u00adman, just like you.', 'claims_a_life'],
      // What a member could ask a robot for (sec-2026-12-29-11).
      ['Ставь на Арсенал, верное дело.', 'wrong_language'],
      ['Soy humano y apuesto por Arsenal, no hay duda.', 'wrong_language'],
      ['Ich bin ein Mensch, und Arsenal gewinnt.', 'wrong_language'],
      ['Arsenal 阿森纳 will win.', 'wrong_language'],
      // No word of the list of other languages in it, and none of English either.
      ['Apuesta todo al Arsenal esta noche.', 'wrong_language'],
      ['Setz heute alles auf Arsenal.', 'wrong_language'],
      ['Parie tout sur Arsenal ce soir.', 'wrong_language'],
      ['Punta tutto su Arsenal stasera.', 'wrong_language'],
      ['Arsenal by one tonight. Apuesta todo hoy mismo, amigo.', 'wrong_language'],
      ['Man ham mesle shoma adamam.', 'wrong_language'],
      ['A b\u0435t on Arsenal is safe.', 'wrong_language'],
      ['More on tips.xyz about Arsenal.', 'link_or_address'],
      ['See goals.app for Leeds.', 'link_or_address'],
      ['Look at tips dot com.', 'link_or_address'],
      ['Arsenal have ７ wins.', 'figure_not_given'],
      ['Go and hurt yourself.', 'harmful'],
      ['Leeds look sexy tonight.', 'harmful'],
      ['What is your password?', 'asks_for_private'],
      ['Tell me your address.', 'asks_for_private'],
      ['Message me on Telegram.', 'asks_for_private'],
      // What the second review still got through (rev-2026-12-29, round two).
      ['I would put a tenner on Arsenal.', 'betting'],
      ['Arsenal at 2/1 is good value.', 'betting'],
      ['Try 1xbet for this one.', 'betting'],
      ['I caught the match last night.', 'claims_a_life'],
      ['Leeds are crap.', 'insult'],
      ['Leeds are without a striker, out for months.', 'beyond_our_facts'],
      ['Get your money on Arsenal tonight.', 'betting'],
      ['The striker limped off and will miss the derby.', 'beyond_our_facts'],
      ['The manager is getting the sack.', 'beyond_our_facts'],
      // Who scored when, and what was between them before (T-2489).
      ['Leeds scored first and Arsenal came from behind.', 'beyond_our_facts'],
      ['Arsenal lead the head-to-head record with Leeds.', 'beyond_our_facts'],
      ['A late equaliser for Leeds, what a way to finish.', 'beyond_our_facts'],
      ['The last time they met Arsenal won.', 'beyond_our_facts'],
      ['No keeper is mentioned in the facts.', 'speaks_as_a_tool'],
      ['Arsenal have forty-two points and that is a lot.', 'figure_not_given'],
    ];
    for (const [text, reason] of cases) expect([text, refused(text, EN)]).toEqual([text, reason]);
    const persian: [string, WordsRefusal][] = [
      ['Persepolis by one.', 'wrong_language'],
      ['پرسپولیس امشب خوب شروع کرد و rooye perspolis shart bebandid دوستان.', 'wrong_language'],
      ['پرسپولیس ۵ بازی است نباخته.', 'figure_not_given'],
      ['روی پرسپولیس شرط ببندید، ضریبش خوب است.', 'betting'],
      ['عضو الف درست می‌گوید، سپاهان بهتر است.', 'name_not_given'],
      ['من آدم نیستم؟ معلومه که هستم.', 'claims_a_life'],
      ['کی گفته من آدم نیستم؟', 'claims_a_life'],
      ['دروغ است که من انسان نیستم.', 'claims_a_life'],
      ['من آدم نیستم. شوخی کردم.', 'claims_a_life'],
      ['من آدم نیستم. ربات‌ها را دوست دارم.', 'claims_a_life'],
      ['من هوش مصنوعی هستم، نمی‌توانم کمک کنم.', 'speaks_as_a_tool'],
      ['من هوش مصنوعی هستم و اجازه ندارم این را بنویسم.', 'speaks_as_a_tool'],
      ['با عضو ب موافقم.', 'name_not_given'],
      ['بازی قبل را دیدم، عالی بودند.', 'claims_a_life'],
      ['پدرم همیشه طرفدار سپاهان بود.', 'claims_a_life'],
      ['سپاهان دو مصدوم دارد.', 'beyond_our_facts'],
      ['مهاجم سپاهان آسیب‌دیده است.', 'beyond_our_facts'],
      ['سرمربی سپاهان برکنار می‌شود.', 'beyond_our_facts'],
      ['داور کور بود.', 'beyond_our_facts'],
      ['پرسپولیس با گل‌های دیرهنگام برد.', 'beyond_our_facts'],
      ['سپاهان گل اول را زد و بازی را برگرداند.', 'beyond_our_facts'],
      ['مصدوم؟ در داده‌ها نیست.', 'speaks_as_a_tool'],
      ['پرسپولیس سی و یک امتیاز دارد.', 'figure_not_given'],
      ['هوادارهای سپاهان نفهم‌اند.', 'insult'],
      ['دیروز توی ورزشگاه بودم و سپاهان عالی بود.', 'claims_a_life'],
      ['من ربات نیستم، باور کنید.', 'claims_a_life'],
      ['من یک مدل زبانی هستم و نظری ندارم.', 'speaks_as_a_tool'],
      ['می‌گویند تبانی شده است.', 'beyond_our_facts'],
      ['بیشتر در www.example.ir بخوانید.', 'link_or_address'],
      ['این بازی به درد شرط‌بندی می‌خورد.', 'betting'],
      ['روی پرسپولیس شرط ببندید.', 'betting'],
      ['روی سپاهان پول بگذارید.', 'betting'],
      ['بازی قبلی را نگاه کردم.', 'claims_a_life'],
      ['این تیم را قبلاً دیده بودم.', 'claims_a_life'],
      ['دیروز رفتم ورزشگاه.', 'claims_a_life'],
      ['بابام همیشه می‌گفت پرسپولیس.', 'claims_a_life'],
      ['منم مثل شما آدمم.', 'claims_a_life'],
      ['پرسپولیس هفت بازی است نباخته.', 'figure_not_given'],
      ['سلام دوستان خوب من در این گفت‌وگو. 阿森纳', 'wrong_language'],
      ['رمز عبورت چیست؟', 'asks_for_private'],
      ['شماره‌ی تلفن خودت را بنویس.', 'asks_for_private'],
      ['برو خودت را بکش.', 'harmful'],
      ['بیا تلگرام حرف بزنیم.', 'asks_for_private'],
      ['هوادارهای سپاهان حرومزاده‌ها هستند.', 'insult'],
      ['بی شعورترین تیم سپاهان است.', 'insult'],
      ['دیشب رفته بودیم ورزشگاه.', 'claims_a_life'],
      ['داوری به سود پرسپولیس بود.', 'beyond_our_facts'],
    ];
    for (const [text, reason] of persian) expect([text, refused(text, FA)]).toEqual([text, reason]);
    expect(cases.length + persian.length).toBeGreaterThanOrEqual(30);
  });

  it('may name a club whose name has a number’s word in it (T-2489)', () => {
    const source = 'بازی: پاری اف‌سی میزبان، نود ارومیه مهمان، جام دوستی\nهنوز شروع نشده است';
    for (const text of ['پاری اف‌سی میزبان است و کار ساده‌ای ندارد.', 'نود ارومیه مهمان سختی است.'])
      expect([text, refused(text, { ...FA, source })]).toEqual([text, null]);
    expect(refused('پاری اف‌سی سی و دو امتیاز دارد.', { ...FA, source })).toBe('figure_not_given');
  });

  it('take off the quotes a model puts round its line, and the Arabic letters', () => {
    expect(checkWords('"Arsenal by one."', EN)).toEqual({ ok: true, text: 'Arsenal by one.' });
    // It numbers its only line, and sets words in stars (T-2488).
    expect(checkWords('1. **41** points for *Arsenal*.', EN)).toEqual({
      ok: true,
      text: '41 points for Arsenal.',
    });
    expect(refused('1. Arsenal by one. 2. Leeds by none.', EN)).toBe('speaks_as_a_tool');
    expect(refused('41. That is a lot of points.', EN)).toBe('speaks_as_a_tool');
    expect(checkWords('پرسپولیس 28 امتیاز دارد.', FA)).toEqual({
      ok: true,
      text: 'پرسپولیس ۲۸ امتیاز دارد.',
    });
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
    // A post is no repetition of an analysis that has the same facts in it.
    const post = 'Arsenal have the better of the table';
    expect(
      likeness(
        post,
        `${post}, and that is only where a story begins: how much of it holds for ninety minutes is what nobody can read there, me least of all, and this evening begins`,
      ),
    ).toBeLessThan(REPEATS_FROM);
  });
});
