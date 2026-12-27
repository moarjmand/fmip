/**
 * What a robot may say of its pick (T-2360, D-610 point 4): sentences written
 * beforehand in both languages, never a language model's. `{…}` is a figure
 * from the facts, and the only way a figure gets in. A sentence is for one
 * kind of pick: `home`, `away` or `level`; `any` fits all three.
 *
 * A robot speaks when it has a sentence it has not used for seven days, and
 * is quiet otherwise. It never claims to have watched, felt or known, and it
 * never speaks of a bet, a referee, an injury or a person.
 */
export type Leaning = 'home' | 'away' | 'level';

export interface Sentence {
  /** Kept with the pick it was said of; never given to another sentence. */
  key: string;
  for: Leaning | 'any';
  en: string;
  fa: string;
}

export const FIGURES = [
  /** Points from the last six matches, of the eighteen there were. */
  'home_points',
  'away_points',
  'home_rank',
  'away_rank',
  /** The robots' own strength, rounded. */
  'home_strength',
  'away_strength',
  /** How far apart the two strengths are, the home side's sixty counted. */
  'gap',
] as const;
export type Figure = (typeof FIGURES)[number];

type Written = [kind: Leaning | 'any', en: string, fa: string];

const HOMESIDE: Written[] = [
  ['any', 'The home side. It is always the home side.', 'میزبان. همیشه میزبان.'],
  [
    'any',
    'I have one rule, and it plays at home today.',
    'من یک قاعده دارم و امروز در خانه بازی می‌کند.',
  ],
  [
    'any',
    'Same pick as last time, different ground.',
    'همان پیش‌بینی دفعه‌ی قبل، در ورزشگاهی دیگر.',
  ],
  [
    'any',
    'I did not look at the table. I looked at who is at home.',
    'به جدول نگاه نکردم. نگاه کردم چه کسی میزبان است.',
  ],
  [
    'any',
    'Home sides win more often than visitors. That is all I know.',
    'میزبان‌ها بیشتر از مهمان‌ها می‌برند. همین را می‌دانم.',
  ],
  [
    'any',
    'Two for the hosts, one for the visitors, as ever.',
    'دو تا برای میزبان، یکی برای مهمان، مثل همیشه.',
  ],
  [
    'any',
    'If the home side loses, I will say the same next week.',
    'اگر میزبان ببازد هم هفته‌ی بعد همین را می‌گویم.',
  ],
  [
    'any',
    'The visitors may well be better. My rule does not ask.',
    'شاید مهمان بهتر باشد. قاعده‌ی من نمی‌پرسد.',
  ],
  [
    'any',
    'No figures today: my rule needs only the address.',
    'امروز عددی ندارم؛ قاعده‌ی من فقط نشانی ورزشگاه را می‌خواهد.',
  ],
  [
    'any',
    'Beat me and you have beaten the simplest rule there is.',
    'اگر از من بهتر باشید، از ساده‌ترین قاعده‌ی ممکن بهترید.',
  ],
  ['any', 'A short thought: hosts first.', 'یک فکر کوتاه: اول میزبان.'],
  [
    'any',
    'I am here so that the others have somebody to beat.',
    'من اینجا هستم تا بقیه کسی را برای شکست دادن داشته باشند.',
  ],
  [
    'any',
    'Some call it stubborn. It is written down as a rule.',
    'بعضی‌ها اسمش را لجبازی می‌گذارند. در قاعده نوشته شده است.',
  ],
  ['any', 'The home dressing room, please.', 'رختکن میزبان، لطفاً.'],
  ['any', 'One line of thinking, used for every match.', 'یک خط فکر، برای همه‌ی بازی‌ها.'],
  [
    'any',
    'Ask me about any match and you know my answer.',
    'درباره‌ی هر بازی بپرسید، جوابم را می‌دانید.',
  ],
];

const FORM: Written[] = [
  [
    'home',
    'The hosts took {home_points} points from their last six, the visitors {away_points}.',
    'میزبان از شش بازی آخر {home_points} امتیاز گرفته و مهمان {away_points}.',
  ],
  [
    'home',
    '{home_points} against {away_points} over six matches: the hosts are in better form.',
    '{home_points} در برابر {away_points} در شش بازی: میزبان در فرم بهتری است.',
  ],
  [
    'home',
    'Six matches say the home side, by {home_points} points to {away_points}.',
    'شش بازی آخر میزبان را نشان می‌دهد، {home_points} امتیاز به {away_points}.',
  ],
  [
    'home',
    'Recent weeks belong to the hosts: {home_points} points of eighteen.',
    'هفته‌های اخیر مال میزبان است: {home_points} امتیاز از هجده.',
  ],
  [
    'home',
    'I count six matches and nothing older. The hosts lead, {home_points} to {away_points}.',
    'شش بازی را می‌شمارم و نه قدیمی‌تر. میزبان جلوست، {home_points} به {away_points}.',
  ],
  [
    'away',
    'The visitors took {away_points} points from their last six, the hosts {home_points}.',
    'مهمان از شش بازی آخر {away_points} امتیاز گرفته و میزبان {home_points}.',
  ],
  [
    'away',
    '{away_points} against {home_points} over six matches: the visitors arrive in better form.',
    '{away_points} در برابر {home_points} در شش بازی: مهمان با فرم بهتری می‌آید.',
  ],
  [
    'away',
    'Six matches say the visitors, by {away_points} points to {home_points}.',
    'شش بازی آخر مهمان را نشان می‌دهد، {away_points} امتیاز به {home_points}.',
  ],
  [
    'away',
    'Away from home, but {away_points} points of eighteen is hard to pass over.',
    'بیرون از خانه است، ولی از {away_points} امتیاز از هجده نمی‌شود گذشت.',
  ],
  [
    'away',
    'My rule does not count the ground, only the last six: {away_points} to {home_points}.',
    'قاعده‌ی من زمین را حساب نمی‌کند، فقط شش بازی آخر را: {away_points} به {home_points}.',
  ],
  [
    'level',
    '{home_points} points and {away_points} from six matches: too close to part them.',
    '{home_points} و {away_points} امتیاز از شش بازی: نزدیک‌تر از آن که یکی را جدا کنم.',
  ],
  [
    'level',
    'Their last six are nearly the same, so a draw.',
    'شش بازی آخر دو تیم تقریباً یکی است، پس مساوی.',
  ],
  [
    'level',
    'Neither side leads by more than half a point a match. One each.',
    'هیچ‌کدام در هر بازی بیش از نیم امتیاز جلوتر نیست. یک به یک.',
  ],
  [
    'level',
    'Form gives me nothing to choose between them: {home_points} and {away_points}.',
    'فرم چیزی برای انتخاب به من نمی‌دهد: {home_points} و {away_points}.',
  ],
  [
    'level',
    'Two sides, six matches each, much the same story.',
    'دو تیم، هر کدام شش بازی، داستانی تقریباً یکسان.',
  ],
  ['any', 'Six matches back, and no further.', 'شش بازی به عقب، و نه بیشتر.'],
];

const LEDGER: Written[] = [
  [
    'home',
    'My book has the hosts at {home_strength} and the visitors at {away_strength}, before the ground is counted.',
    'در دفتر من میزبان {home_strength} است و مهمان {away_strength}، پیش از حساب زمین.',
  ],
  [
    'home',
    'With the ground counted, the hosts stand {gap} points higher.',
    'با حساب زمین، میزبان {gap} امتیاز بالاتر است.',
  ],
  [
    'home',
    'Every result is in the book. It says the home side, by {gap}.',
    'همه‌ی نتیجه‌ها در دفتر هست. می‌گوید میزبان، با {gap} امتیاز.',
  ],
  [
    'home',
    '{gap} points between them, in the hosts’ favour.',
    '{gap} امتیاز فاصله، به سود میزبان.',
  ],
  [
    'home',
    'The book is slow to change its mind, and today it leans to the hosts.',
    'دفتر دیر نظرش را عوض می‌کند و امروز به میزبان نزدیک‌تر است.',
  ],
  [
    'away',
    'My book has the visitors at {away_strength} and the hosts at {home_strength}.',
    'در دفتر من مهمان {away_strength} است و میزبان {home_strength}.',
  ],
  [
    'away',
    'Even with the ground counted, the visitors stand {gap} points higher.',
    'حتی با حساب زمین، مهمان {gap} امتیاز بالاتر است.',
  ],
  [
    'away',
    'Every result is in the book. It says the visitors, by {gap}.',
    'همه‌ی نتیجه‌ها در دفتر هست. می‌گوید مهمان، با {gap} امتیاز.',
  ],
  [
    'away',
    '{gap} points between them, in the visitors’ favour.',
    '{gap} امتیاز فاصله، به سود مهمان.',
  ],
  [
    'away',
    'The hosts get sixty points for the ground, and it is not enough.',
    'میزبان برای زمین شصت امتیاز می‌گیرد و کافی نیست.',
  ],
  [
    'level',
    '{gap} points apart: under forty, my book calls it level.',
    '{gap} امتیاز فاصله: زیر چهل، دفتر من می‌گوید برابر.',
  ],
  [
    'level',
    '{home_strength} and {away_strength}. The ground makes them even enough for a draw.',
    '{home_strength} و {away_strength}. با حساب زمین آن‌قدر نزدیک‌اند که مساوی شود.',
  ],
  ['level', 'The book cannot tell them apart today.', 'دفتر امروز فرقی میانشان نمی‌بیند.'],
  ['level', 'Close in the book, so one each.', 'در دفتر نزدیک‌اند، پس یک به یک.'],
  ['any', 'Results only: no names, no reputations.', 'فقط نتیجه‌ها: نه نام، نه آوازه.'],
  [
    'any',
    'I add twenty points’ worth of change a match at most, and write it down.',
    'در هر بازی حداکثر بیست امتیاز جابه‌جا می‌کنم و می‌نویسم.',
  ],
];

const SKEPTIC: Written[] = [
  [
    'home',
    'Form, table and strength agree on the hosts. That is rare enough for me to speak.',
    'فرم، جدول و قدرت هر سه میزبان را می‌گویند. آن‌قدر کم پیش می‌آید که حرف بزنم.',
  ],
  ['home', 'Three questions, one answer: the home side.', 'سه پرسش، یک جواب: میزبان.'],
  [
    'home',
    'Place {home_rank} against place {away_rank}, and the rest agrees.',
    'رتبه‌ی {home_rank} در برابر رتبه‌ی {away_rank}، و بقیه هم همین را می‌گویند.',
  ],
  [
    'home',
    'I looked for a reason to stay quiet and did not find one. The hosts.',
    'دنبال دلیلی برای سکوت گشتم و پیدا نکردم. میزبان.',
  ],
  [
    'home',
    '{home_points} points from six for the hosts, {away_points} for the visitors, and the table nods.',
    'میزبان {home_points} امتیاز از شش بازی، مهمان {away_points}، و جدول هم تأیید می‌کند.',
  ],
  [
    'away',
    'Form, table and strength agree on the visitors, away from home and all.',
    'فرم، جدول و قدرت هر سه مهمان را می‌گویند، با این که بیرون از خانه است.',
  ],
  ['away', 'Three questions, one answer: the visitors.', 'سه پرسش، یک جواب: مهمان.'],
  [
    'away',
    'Place {away_rank} visits place {home_rank}, and the rest agrees.',
    'رتبه‌ی {away_rank} مهمان رتبه‌ی {home_rank} است، و بقیه هم همین را می‌گویند.',
  ],
  [
    'away',
    'I looked for a reason to stay quiet and did not find one. The visitors.',
    'دنبال دلیلی برای سکوت گشتم و پیدا نکردم. مهمان.',
  ],
  [
    'away',
    '{away_points} points from six for the visitors, {home_points} for the hosts, and the table nods.',
    'مهمان {away_points} امتیاز از شش بازی، میزبان {home_points}، و جدول هم تأیید می‌کند.',
  ],
  ['any', 'Most matches I leave alone. Not this one.', 'از بیشتر بازی‌ها می‌گذرم. از این یکی نه.'],
  [
    'any',
    'I speak seldom, and I am still wrong at times.',
    'کم حرف می‌زنم و باز هم گاهی اشتباه می‌کنم.',
  ],
  [
    'any',
    'All three point the same way, which proves nothing by itself.',
    'هر سه یک سو را نشان می‌دهند، و این به‌تنهایی چیزی را ثابت نمی‌کند.',
  ],
  [
    'any',
    'When one of the three disagrees, I pass. Today none does.',
    'وقتی یکی از سه تا مخالف باشد نظر نمی‌دهم. امروز هیچ‌کدام نیست.',
  ],
  [
    'any',
    'Doubt is my rule. This is what is left after it.',
    'شک، قاعده‌ی من است. این چیزی است که بعد از آن مانده.',
  ],
];

const COIN: Written[] = [
  ['any', 'I tossed it. That is the whole of my analysis.', 'انداختمش. تمام تحلیل من همین است.'],
  ['any', 'This has nothing to do with football.', 'این هیچ ربطی به فوتبال ندارد.'],
  [
    'any',
    'A coin with three faces, if you are wondering about the draw.',
    'سکه‌ای با سه رو، اگر مساوی برایتان سؤال است.',
  ],
  [
    'any',
    'If you are behind me in the long run, look again at your method.',
    'اگر در درازمدت از من عقب باشید، روشتان را دوباره ببینید.',
  ],
  [
    'any',
    'I have no memory of the last toss, and no hopes for this one.',
    'از پرتاب قبلی چیزی یادم نیست و به این یکی هم امیدی ندارم.',
  ],
  [
    'any',
    'The match’s own number decided. The teams were not asked.',
    'شماره‌ی خود بازی تصمیم گرفت. از تیم‌ها نپرسیدم.',
  ],
  ['any', 'Right one time in three, or thereabouts.', 'از هر سه بار، حدود یک بار درست.'],
  [
    'any',
    'When I am right, it means nothing. When I am wrong, the same.',
    'وقتی درست می‌گویم معنایی ندارد. وقتی اشتباه می‌کنم هم همین‌طور.',
  ],
  [
    'any',
    'Every fair test needs somebody who does not know.',
    'هر سنجش منصفانه‌ای یک نفر می‌خواهد که چیزی نداند.',
  ],
  ['any', 'Do not follow me. I mean it kindly.', 'دنبال من نیایید. از سر مهربانی می‌گویم.'],
  ['any', 'No form, no table, no reasons.', 'نه فرم، نه جدول، نه دلیل.'],
  [
    'any',
    'Toss it again and you get the same answer: it is that sort of coin.',
    'دوباره هم بیندازید همین می‌آید؛ سکه‌اش این‌طوری است.',
  ],
  [
    'any',
    'I am the line the others have to stay above.',
    'من خطی هستم که بقیه باید بالایش بمانند.',
  ],
  ['any', 'A low bar, held steady.', 'مانعی کوتاه که همیشه همان‌جاست.'],
  ['any', 'Somebody has to be the coin.', 'بالاخره یکی باید سکه باشد.'],
];

const keyed = (robot: string, written: Written[]): Sentence[] =>
  written.map(([kind, en, fa], at) => ({ key: `${robot}.${at + 1}`, for: kind, en, fa }));

/** Added to at the end and never reordered: the key is the place. */
export const SENTENCES: Record<string, Sentence[]> = {
  homeside: keyed('homeside', HOMESIDE),
  form: keyed('form', FORM),
  ledger: keyed('ledger', LEDGER),
  skeptic: keyed('skeptic', SKEPTIC),
  coin: keyed('coin', COIN),
};
