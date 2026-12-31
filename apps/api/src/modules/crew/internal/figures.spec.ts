import type { ContextStanding, FormResult, ScoreCard } from '@fmip/contracts';
import { describe, expect, it } from 'vitest';
import { matchFacts } from './acts/facts';
import { misread } from './figures';
import type { CrewLanguage } from './persona';
import { misscored } from './scores';

/**
 * What a figure counts (T-2488): the lines below are the two models' own, of
 * the trial of 2026-12-30, and every figure in them was in the facts.
 */
const score = (home: number, away: number) => ({ current: { home, away }, penalties: null });
const side = (position: number, points: number, played: number, form: string) =>
  ({ position, points, played, form: [...form] as FormResult[] }) as ContextStanding;
const facts = (
  language: CrewLanguage,
  [home, away]: [string, string],
  sides: [ContextStanding, ContextStanding],
  over: object = {},
  picked: string[] = [],
): string =>
  [
    ...matchFacts(
      language,
      {
        status: 'scheduled',
        minute: null,
        freshness: null,
        competition: { name: language === 'fa' ? 'لیگ برتر' : 'Premier League' },
        home: { name: home },
        away: { name: away },
        scores: { current: null, full_time: null, penalties: null },
        ...over,
      } as unknown as ScoreCard,
      { home: sides[0], away: sides[1] },
    ),
    ...picked,
  ]
    .map((fact) => `- ${fact}`)
    .join('\n');
const live = { status: 'live', minute: 63, scores: score(1, 1) };
const LEEDS: [ContextStanding, ContextStanding] = [
  side(15, 16, 17, 'LDLWL'),
  side(2, 37, 17, 'WWDWW'),
];
const LEVEL: [ContextStanding, ContextStanding] = [
  side(3, 28, 15, 'WDWWL'),
  side(1, 31, 15, 'WWWDW'),
];
const SOURCES = {
  leeds: facts('en', ['Leeds', 'Arsenal'], LEEDS, {}, [
    'Your own pick: Arsenal to win, Leeds 0, Arsenal 2',
  ]),
  won: facts('en', ['Leeds', 'Arsenal'], LEEDS, { status: 'finished', scores: score(1, 2) }),
  behind: facts('en', ['Leeds', 'Arsenal'], LEEDS, { ...live, scores: score(1, 2) }),
  pens: facts('en', ['Leeds', 'Arsenal'], LEEDS, {
    status: 'finished',
    scores: { ...score(1, 1), penalties: { home: 4, away: 2 } },
  }),
  nil: facts('en', ['Leeds', 'Arsenal'], LEEDS, { ...live, scores: score(0, 1) }),
  none: facts('en', ['Leeds', 'Arsenal'], LEEDS, { ...live, scores: score(0, 0) }),
  stale: facts('en', ['Leeds', 'Arsenal'], LEEDS, { ...live, freshness: 'stale' }),
  desk: facts('en', ['Leeds', 'Arsenal'], LEEDS, { status: 'awarded' }),
  cup: 'Match: Torino at home to Cagliari, Coppa Italia\nIt has not started',
  جام: 'بازی: تورینو میزبان، کالیاری مهمان، جام حذفی ایتالیا\nهنوز شروع نشده است',
  mainz: facts('en', ['Mainz 05', 'Leeds'], LEEDS),
  tehran: facts('en', ['Persepolis', 'Sepahan'], LEVEL, live),
  ahead: facts('en', ['Persepolis', 'Sepahan'], LEVEL, { ...live, scores: score(2, 1) }),
  sociedad: facts(
    'en',
    ['Real Sociedad', 'Real Madrid'],
    [side(9, 23, 17, 'DDWLD'), side(1, 40, 17, 'WWWWW')],
  ),
  لیدز: facts('fa', ['لیدز', 'آرسنال'], LEEDS, {}, [
    'پیش‌بینی خودت: برد آرسنال، لیدز ۰ و آرسنال ۲',
  ]),
  برده: facts('fa', ['لیدز', 'آرسنال'], LEEDS, { status: 'finished', scores: score(1, 2) }),
  عقب: facts('fa', ['لیدز', 'آرسنال'], LEEDS, { ...live, scores: score(1, 2) }),
  صفر: facts('fa', ['لیدز', 'آرسنال'], LEEDS, { ...live, scores: score(0, 1) }),
  کهنه: facts('fa', ['لیدز', 'آرسنال'], LEEDS, { ...live, freshness: 'stale' }),
  تهران: facts('fa', ['پرسپولیس', 'سپاهان'], LEVEL, live),
};
const wrong = (of: keyof typeof SOURCES, text: string): boolean => {
  const language = /[a-z]/.test(of) ? 'en' : 'fa';
  return misread(text, SOURCES[of], language) || misscored(text, SOURCES[of], language);
};

describe('what a figure counts', () => {
  it('is kept, in the usual ways of saying it', () => {
    const lines: [keyof typeof SOURCES, string][] = [
      ['leeds', 'Leeds have 16 points, Arsenal 37 points: 21 points apart.'],
      ['leeds', 'Arsenal’s 21-point cushion says enough. 15th against 2nd.'],
      ['leeds', 'Second place, four wins in five and two in a row: Arsenal are flying.'],
      ['leeds', 'Leeds have one win in five, one draw and three losses.'],
      ['leeds', 'Two straight wins for Arsenal. Three points here would lift Leeds.'],
      ['leeds', 'Arsenal won 4 of the last five. I went for 0-2.'],
      ['tehran', '63 minutes gone and nothing between them. Sepahan have won three in a row.'],
      ['tehran', 'Sepahan are top of the table, three points ahead.'],
      ['leeds', 'Leeds trail by 21 points, and Arsenal lead Leeds by 21 points.'],
      ['leeds', 'With 37 points, Arsenal can wait. Leeds have won one of their last five.'],
      ['leeds', 'Arsenal are second, Leeds are not. 21 points behind Arsenal is a lot.'],
      ['leeds', 'My pick is a 2-0 win for Arsenal. Arsenal beat Leeds 2-0, I say.'],
      ['won', 'Arsenal won 2-1. Leeds lost by the odd goal, and Arsenal beat Leeds at home.'],
      ['won', 'Arsenal have beaten them, and Leeds were beaten 2-1.'],
      ['won', 'A 2-1 win for Arsenal, a 2-1 defeat for Leeds.'],
      ['behind', 'Arsenal lead 2-1 and Leeds are a goal down. Leeds have 16 points.'],
      ['pens', 'Leeds won 4-2 on penalties after a 1-1 draw.'],
      ['mainz', 'Can Mainz 05 win this one?'],
      ['mainz', 'Mainz 05: 16 points. Leeds have played 17 matches.'],
      ['tehran', 'Persepolis trail Sepahan by three points.'],
      ['tehran', 'Sepahan are ahead of Persepolis in the table.'],
      ['leeds', "Arsenal's last five: four wins. Their last two matches ended in wins."],
      ['behind', 'It is 2-1 to Arsenal. Arsenal are on a run of two wins straight.'],
      ['stale', 'Leeds have won one of their last five.'],
      ['leeds', 'Twenty-one points between them. Arsenal have thirty-seven, Leeds sixteen.'],
      ['leeds', 'Leeds need a spark. Fifteen in the table, one win in five.'],
      ['cup', 'Torino are at home to Cagliari. Ninety minutes, one winner.'],
      ['ahead', 'Persepolis lead by one with Sepahan pressing. One goal up is not much.'],
      ['sociedad', 'Real Sociedad have drawn two in a row. Madrid have won five in a row.'],
      ['لیدز', 'لیدز با ۱۶ امتیاز و آرسنال با ۳۷ امتیاز روبه‌رو می‌شوند.'],
      ['لیدز', 'آرسنال در پنج بازی آخرش چهار برد دارد و دو برد پشت‌سرهم گرفته است.'],
      ['تهران', 'پرسپولیس باید از سپاهان که با ۳ برد پیاپی صدرنشین است بگذرد.'],
      ['لیدز', 'لیدز یک برد، یک مساوی و سه باخت داشته. فاصله ۲۱ امتیاز است.'],
      ['لیدز', 'آرسنال دومین تیم جدول است، ۲۱ امتیاز جلوتر از لیدز. من ۲-۰ زدم.'],
      ['لیدز', 'آرسنال از لیدز ۲۱ امتیاز جلوتر است و دو بازی آخرش را برده.'],
      ['لیدز', 'انتخاب من برد آرسنال با نتیجه‌ی دو بر صفر است. لیدز ۱۷ بازی کرده است.'],
      ['تهران', 'سپاهان سه امتیاز جلوست و در جدول جلو است.'],
      ['تهران', 'سپاهان در جدول از پرسپولیس جلوتر است، سه امتیاز از پرسپولیس جلو.'],
      ['تهران', 'سپاهان بهتر از پرسپولیس است که ۲۸ امتیاز دارد.'],
      ['لیدز', 'لیدز بدتر از آرسنال است که دو برد پیاپی دارد.'],
      ['لیدز', 'آرسنال در دو بازی آخرش خوب بود و دوم است.'],
      ['لیدز', 'فاصله‌ی دو تیم بیست و یک امتیاز است. آرسنال سی و هفت امتیاز دارد.'],
      ['تهران', 'دقیقه شصت و سه، بازی مساوی است.'],
      ['لیدز', 'لیدز یک باخت آخرش را فراموش کند. آرسنال دو برد آخرش را گرفت.'],
      ['جام', 'جام حذفی همیشه غافلگیری دارد. نود دقیقه صبر کنید.'],
      ['برده', 'برد ۲-۱ آرسنال. آرسنال با برد ۲-۱ لیدز را شکست داد.'],
      ['برده', 'آرسنال ۲-۱ برد. برد آرسنال با نتیجه‌ی دو بر یک عجیب نبود.'],
      ['برده', 'لیدز از آرسنال ۲-۱ باخت. لیدز با این باخت کار سختی دارد.'],
      ['عقب', 'آرسنال دو بر یک جلوست و لیدز یک گل عقب است.'],
      ['تهران', 'دقیقه‌ی ۶۳ است. سپاهان با سه برد متوالی صدرنشین است.'],
      ['تهران', 'پرسپولیس در رده‌ی سوم است و سه امتیاز این بازی برایش مهم است.'],
    ];
    expect(lines.filter(([of, text]) => wrong(of, text))).toEqual([]);
  });

  it('of goals is held to the side it is told of (T-2492)', () => {
    const right: [keyof typeof SOURCES, string][] = [
      ['behind', 'Arsenal scored twice. Leeds have one goal so far.'],
      ['behind', 'Two goals for Arsenal, and Leeds have scored too.'],
      ['behind', 'Arsenal have conceded once, Leeds have conceded two.'],
      ['behind', 'Arsenal lead, and Arsenal’s two goals are a lot. Three goals in all.'],
      ['behind', 'If Leeds scored twice I would sing. Leeds need two goals.'],
      ['behind', 'One goal for Leeds changes everything. Have Leeds scored enough?'],
      ['behind', 'Arsenal are here, and they scored twice. Who scored for Leeds?'],
      ['ahead', 'Sepahan have not scored twice in a while. Persepolis have two goals.'],
      ['leeds', 'I went for two goals for Arsenal. Leeds have yet to score.'],
      ['leeds', 'Two goals for Leeds, please.'],
      ['pens', 'Leeds scored four on penalties.'],
      ['pens', 'It went to penalties. Leeds scored four, Arsenal two.'],
      ['nil', 'Arsenal have not conceded. Leeds have scored nothing.'],
      ['nil', 'Arsenal have not conceded a goal. Arsenal lead without conceding a goal.'],
      ['nil', 'Arsenal have conceded no goals. Leeds have still not scored.'],
      ['none', 'Leeds v Arsenal, no goals scored yet.'],
      ['behind', 'Leeds and Arsenal have three goals between them.'],
      ['behind', 'Arsenal lead Leeds and have scored twice.'],
      ['behind', 'Arsenal have scored one more than Leeds. Leeds have not scored a second.'],
      [
        'behind',
        'If Leeds had not scored, this would be over. It takes two goals for Leeds to win.',
      ],
      ['stale', 'I do not know how many Arsenal scored.'],
      ['عقب', 'آرسنال دو گل زده و لیدز یک گل زد.'],
      ['عقب', 'دو گل برای آرسنال، سه گل در کل بازی.'],
      ['عقب', 'لیدز دو گل خورده است. آرسنال هم یک گل خورده.'],
      ['صفر', 'آرسنال هنوز گل نخورده. لیدز گلی نزده است.'],
      ['عقب', 'در بازی لیدز و آرسنال سه گل زده شده. لیدز و آرسنال سه گل زده‌اند.'],
      ['عقب', 'آرسنال در خانه‌ی لیدز دو گل زده. لیدز میزبان آرسنال است و یک گل زده.'],
      ['عقب', 'آرسنال به لیدز دو گل زده. لیدز از آرسنال دو گل خورده.'],
      ['عقب', 'آرسنال مقابل لیدز دو گل زده.'],
      ['عقب', 'لیدز دیگر گل نزد. لیدز بیشتر از یک گل نزده. اگر لیدز گل نزده بود، تمام بود.'],
      ['کهنه', 'نمی‌دانم لیدز گل زده یا نه. چه کسی برای لیدز گل زده؟'],
      ['عقب', 'لیدز باید دو گل بزند. اگر لیدز دو گل زد، جشن می‌گیرم.'],
      ['عقب', 'یک گل برای لیدز همه‌چیز را عوض می‌کند. لیدز گل زده است.'],
      ['لیدز', 'لیدز هنوز گلی نزده. دو گل برای آرسنال، پیش‌بینی من است.'],
    ];
    expect(right.filter(([of, text]) => wrong(of, text))).toEqual([]);

    const mistold: [keyof typeof SOURCES, string][] = [
      ['behind', 'Leeds scored twice.'],
      ['behind', 'Two goals for Leeds, one for Arsenal.'],
      ['behind', 'Leeds have two goals already.'],
      ['behind', 'Arsenal have scored just once.'],
      ['behind', 'Arsenal have conceded twice.'],
      ['behind', 'Leeds have not scored.'],
      ['behind', 'Arsenal have not conceded.'],
      ['behind', 'Arsenal lead, but Leeds have scored twice.'],
      ['nil', 'Leeds have scored.'],
      ['behind', 'Leeds at home to Arsenal have scored twice.'],
      ['behind', 'Arsenal are yet to score.'],
      ['won', 'Leeds scored 2 goals and still lost.'],
      ['won', 'No joy: Leeds have no goals.'],
      ['leeds', 'Arsenal scored twice.'],
      ['leeds', 'I went for two goals for Leeds.'],
      ['stale', 'Leeds have scored.'],
      ['عقب', 'لیدز دو گل زد.'],
      ['عقب', 'دو گل برای لیدز، چه نیمه‌ای.'],
      ['عقب', 'لیدز هنوز گلی نزده است.'],
      ['عقب', 'آرسنال دو گل خورده.'],
      ['عقب', 'آرسنال گلی نخورده است.'],
      ['عقب', 'لیدز به آرسنال دو گل زده.'],
      ['عقب', 'آرسنال جلوست ولی لیدز دو گل زده.'],
      ['برده', 'آرسنال یک گل زد و تمام.'],
      ['لیدز', 'لیدز دو گل زده است.'],
    ];
    expect(mistold.filter(([of, text]) => !wrong(of, text))).toEqual([]);
  });

  it('is not given to something else, to the other side, or to what nobody told', () => {
    const lines: [keyof typeof SOURCES, string][] = [
      // A place read as points, and a tally as a run.
      ['لیدز', 'لیدز با 15 امتیاز و آرسنال با 37 امتیاز وارد می‌شوند.'],
      ['لیدز', 'آرسنال با ۳۷ امتیاز و ۴ برد متوالی آماده است.'],
      ['لیدز', 'لیدز با ۳ باخت پیاپی در آخر، دچار افت است.'],
      ['لیدز', 'آرسنال با برد چهارم پیاپی به صدر می‌رود.'],
      ['leeds', 'Arsenal’s last five wins show it.'],
      ['leeds', 'Leeds have lost three in a row.'],
      ['leeds', 'Arsenal are on a 4-match winning run.'],
      ['leeds', 'Leeds are on 15 points.'],
      // The other side's.
      ['leeds', 'Leeds have 37 points and a plan.'],
      ['leeds', 'Leeds are 2nd, no less.'],
      ['تهران', 'پرسپولیس با ۳ برد پیاپی به سپاهان فشار می‌آورد.'],
      ['تهران', 'پرسپولیس باید از سپاهان که ۲۸ امتیاز دارد بگذرد.'],
      ['sociedad', 'Real Sociedad have won five in a row.'],
      // A score that is level, and a gap that is another.
      ['تهران', 'پرسپولیس با یک گل عقب، هنوز امید دارد.'],
      ['تهران', 'سپاهان با یک امتیاز جلوتر است.'],
      ['tehran', 'Persepolis are a goal down.'],
      ['tehran', 'Sepahan lead by 1.'],
      ['ahead', 'Persepolis lead by 2.'],
      // What we hold nothing on.
      ['leeds', 'Their first win in two months.'],
      ['leeds', 'Arsenal are unbeaten.'],
      ['leeds', 'Leeds climb for the first time this season.'],
      ['tehran', '63 minutes left.'],
      // A run said without "in a row" (rev-2026-12-30-02).
      ['leeds', 'Arsenal have won their last four.'],
      ['leeds', 'Leeds lost their last three.'],
      ['leeds', 'The last three were defeats for Leeds.'],
      ['تهران', 'پرسپولیس با ۲۸ امتیاز در رتبه سوم است و سه بازی آخرش را برد.'],
      ['تهران', 'سپاهان اول جدول است و چهار بازی آخرش را برده است.'],
      ['لیدز', 'لیدز سه بازی آخرش را باخته.'],
      // The winner and the leader (rev-2026-12-30-03).
      ['behind', 'Leeds lead 2-1.'],
      ['behind', 'Leeds lead by one.'],
      ['behind', 'Arsenal are a goal down.'],
      ['behind', 'It is level after 63 minutes.'],
      ['behind', 'Leeds are 2-2 with Arsenal.'],
      ['won', 'Leeds won 2-1.'],
      ['won', 'Leeds have beaten Arsenal.'],
      ['leeds', 'Neither has won in their last five.'],
      ['leeds', 'Arsenal have 4 wins straight.'],
      ['leeds', 'Leeds have played 16 matches.'],
      ['behind', 'It is 2-1 to Leeds.'],
      ['stale', 'Leeds are ahead.'],
      ['leeds', 'Leeds have thirty-seven points.'],
      ['tehran', 'Sixty-three minutes left.'],
      ['cup', 'Cagliari’s recent form is better.'],
      ['cup', 'Torino are above them in the table.'],
      ['جام', 'تورینو در سری آ رتبه‌ی بهتری دارد.'],
      ['لیدز', 'لیدز سی و هفت امتیاز دارد.'],
      ['لیدز', 'لیدز با ۱۶ امتیاز و ۳ باخت آخرش میزبان است.'],
      ['stale', 'It is still level.'],
      ['desk', 'Leeds won.'],
      ['عقب', 'لیدز جلو افتاده.'],
      ['برده', 'برد ۲-۱ لیدز.'],
      ['لیدز', 'لیدز دوم است.'],
      ['won', 'Leeds beat Arsenal 2-1.'],
      ['won', 'Arsenal lost 2-1.'],
      ['won', 'Leeds won tonight.'],
      ['won', 'Arsenal won and have 37 points.'],
      ['pens', 'Arsenal won 4-2 on penalties.'],
      ['leeds', 'Arsenal won 2-0.'],
      ['leeds', 'Leeds to win 2-0 is my pick.'],
      ['عقب', 'لیدز ۲-۱ جلوست.'],
      // Of the match, with the table in the same breath.
      ['عقب', 'لیدز ۱۶ امتیاز دارد و جلو است.'],
      ['عقب', 'لیدز با ۱۶ امتیاز حالا جلو است.'],
      ['عقب', 'آرسنال با ۳۷ امتیاز فعلا عقب است.'],
      ['عقب', 'لیدز در لیگ برتر ۲-۱ جلو است.'],
      ['عقب', 'لیدز در لیگ برتر امشب جلو است.'],
      ['عقب', 'لیدز در جدول پانزدهم است ولی جلو است.'],
      ['behind', 'Leeds are ahead here but not in the table.'],
      ['behind', 'Leeds are up here but down in the table.'],
      ['behind', 'Leeds lead and move up in the table.'],
      ['عقب', 'آرسنال یک گل عقب است.'],
      ['برده', 'لیدز دو بر یک برد.'],
      ['برده', 'آرسنال ۲-۱ باخت.'],
      ['برده', 'برد لیدز شیرین بود.'],
      ['برده', 'آرسنال پنج بر یک برد.'],
      // Where in the table, and which way the gap goes.
      ['leeds', 'Leeds are second.'],
      ['leeds', 'Leeds sit second in the table.'],
      ['leeds', 'With 37 points, Leeds have a plan.'],
      ['leeds', 'Leeds are 21 points clear.'],
      ['leeds', 'Arsenal lead the league by 21.'],
      ['لیدز', 'لیدز دوم جدول است.'],
      ['لیدز', 'لیدز ۲۱ امتیاز جلوتر است.'],
      ['لیدز', 'لیدز ۱۶ بازی کرده.'],
      ['لیدز', 'دو ساعت تا شروع بازی مانده.'],
      ['لیدز', 'اولین برد لیدز نزدیک است.'],
      ['تهران', 'سپاهان سه بازی است نباخته.'],
    ];
    expect(lines.filter(([of, text]) => !wrong(of, text))).toEqual([]);
  });
});
