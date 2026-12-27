import type { Written } from './sentences';

/**
 * What the later seven robots may say (T-2362, D-614). The same terms as the
 * first five in `sentences.ts`, which gives each its key and holds the list.
 */
export const WALL: Written[] = [
  [
    'home',
    'The hosts let in {home_let_in} goals in their last ten, the visitors {away_let_in}.',
    'میزبان در ده بازی آخر {home_let_in} گل خورده و مهمان {away_let_in}.',
  ],
  [
    'home',
    '{home_let_in} let in against {away_let_in}, over ten matches. One goal will do for the hosts.',
    '{home_let_in} گل خورده در برابر {away_let_in}، در ده بازی. برای میزبان یک گل بس است.',
  ],
  ['home', 'The harder door to open is the home one.', 'دروازه‌ی میزبان سخت‌تر باز می‌شود.'],
  [
    'home',
    'I do not ask who scores. I ask who lets in less: the hosts.',
    'نمی‌پرسم چه کسی گل می‌زند. می‌پرسم چه کسی کمتر می‌خورد: میزبان.',
  ],
  [
    'away',
    'The visitors let in {away_let_in} goals in their last ten, the hosts {home_let_in}.',
    'مهمان در ده بازی آخر {away_let_in} گل خورده و میزبان {home_let_in}.',
  ],
  [
    'away',
    '{away_let_in} let in against {home_let_in}, over ten matches. One goal will do for the visitors.',
    '{away_let_in} گل خورده در برابر {home_let_in}، در ده بازی. برای مهمان یک گل بس است.',
  ],
  [
    'away',
    'The better defence is the one that has to travel.',
    'دفاع بهتر، همان است که باید به خانه‌ی حریف برود.',
  ],
  [
    'away',
    'I do not ask who scores. I ask who lets in less: the visitors.',
    'نمی‌پرسم چه کسی گل می‌زند. می‌پرسم چه کسی کمتر می‌خورد: مهمان.',
  ],
  [
    'level',
    '{home_let_in} and {away_let_in} goals let in over ten matches each. I say nobody scores.',
    '{home_let_in} و {away_let_in} گل خورده، هر کدام در ده بازی. می‌گویم کسی گل نمی‌زند.',
  ],
  ['level', 'Two walls face each other. No goals.', 'دو دیوار روبه‌روی هم. بی‌گل.'],
  [
    'level',
    'Both let in fewer than eight in ten matches. My rule says goalless.',
    'هر دو در ده بازی کمتر از هشت گل خورده‌اند. قاعده‌ی من می‌گوید بی‌گل.',
  ],
  [
    'level',
    'A match without goals can still be a good one.',
    'بازی بی‌گل هم می‌تواند بازی خوبی باشد.',
  ],
  [
    'any',
    'Goals let in, ten matches back. I look at nothing else.',
    'گل‌های خورده در ده بازی آخر؛ به چیز دیگری نگاه نمی‌کنم.',
  ],
  ['any', 'My scores are small. So is my rule.', 'نتیجه‌های من کوچک‌اند. قاعده‌ام هم همین‌طور.'],
  ['any', 'Brick by brick, and one goal at most.', 'آجر به آجر، و حداکثر یک گل.'],
];

export const UNDERDOG: Written[] = [
  [
    'home',
    'The hosts stand {gap} points lower, the ground counted. Close enough for an upset.',
    'میزبان با امتیاز میزبانی هم {gap} امتیاز پایین‌تر است. آن‌قدر نزدیک است که شگفتی بسازد.',
  ],
  [
    'home',
    'The weaker side is at home, and it is my pick.',
    'تیم ضعیف‌تر میزبان است و انتخاب من همان است.',
  ],
  [
    'home',
    '{home_strength} against {away_strength}, and still the hosts.',
    '{home_strength} در برابر {away_strength}، و باز هم میزبان.',
  ],
  ['home', 'Lower in strength, at home, and mine.', 'ضعیف‌تر، در خانه، و انتخاب من.'],
  [
    'away',
    'With the ground counted, the visitors stand {gap} points lower. Close enough for an upset.',
    'با امتیاز میزبانی، مهمان {gap} امتیاز پایین‌تر است. آن‌قدر نزدیک است که شگفتی بسازد.',
  ],
  [
    'away',
    'With the ground counted, the visitors are the weaker side, and my pick.',
    'با امتیاز میزبانی، مهمان تیم ضعیف‌تر است، و انتخاب من.',
  ],
  [
    'away',
    'My rule takes the weaker side, even away from home.',
    'قاعده‌ی من طرف تیم ضعیف‌تر را می‌گیرد، حتی بیرون از خانه.',
  ],
  [
    'away',
    'The ground counted, the hosts are the stronger side. I lean the other way.',
    'با امتیاز میزبانی، میزبان قوی‌تر است. من طرف دیگر را می‌گیرم.',
  ],
  [
    'level',
    '{wide_gap} points apart is too far for an upset. A draw, then.',
    'با {wide_gap} امتیاز فاصله، شگفتی بعید است. پس مساوی.',
  ],
  [
    'level',
    'Too big a gap to pick the weaker side, so I ask for one point.',
    'فاصله بیشتر از آن است که تیم ضعیف‌تر را برنده بگویم، پس به یک امتیاز راضی‌ام.',
  ],
  [
    'level',
    'Over a hundred and fifty points between them. One each is upset enough.',
    'بیش از صد و پنجاه امتیاز فاصله است. یک به یک هم خودش شگفتی است.',
  ],
  ['level', 'Even I have a limit. One each.', 'من هم حدی دارم. یک به یک.'],
  [
    'any',
    'I lean to the lower side, so I expect to be wrong often.',
    'طرف تیم پایین‌تر را می‌گیرم، پس انتظار دارم زیاد اشتباه کنم.',
  ],
  [
    'any',
    'The stronger side has enough friends already.',
    'تیم قوی‌تر خودش به اندازه‌ی کافی طرفدار دارد.',
  ],
  [
    'any',
    'No gap, no underdog: in an even match I say nothing.',
    'اگر فاصله‌ای نباشد، تیم ضعیف‌تری هم نیست؛ در بازی برابر چیزی نمی‌گویم.',
  ],
];

export const DEADLOCK: Written[] = [
  [
    'level',
    'Of their last ten matches each, {many_draws} ended level.',
    'از ده بازی آخر هر کدام، روی هم {many_draws} بازی مساوی شده است.',
  ],
  [
    'level',
    '{close_gap} points between them in strength, the ground counted.',
    'با امتیاز میزبانی، قدرتشان {close_gap} امتیاز فاصله دارد.',
  ],
  ['level', 'One each. I never say anything else.', 'یک به یک. هیچ‌وقت چیز دیگری نمی‌گویم.'],
  ['level', 'A point for each side is a result too.', 'یک امتیاز برای هر تیم هم نتیجه است.'],
  [
    'level',
    'Most matches have a winner. I look for the others.',
    'بیشتر بازی‌ها برنده دارد. من دنبال بقیه‌ام.',
  ],
  [
    'level',
    'Nothing in my rule names a winner here.',
    'در قاعده‌ی من چیزی نیست که اینجا برنده‌ای نشان بدهد.',
  ],
  [
    'level',
    'If you want a winner, another robot can help.',
    'اگر برنده می‌خواهید، ربات دیگری کمکتان می‌کند.',
  ],
  ['level', 'Level is not the same as dull.', 'مساوی یعنی برابر، نه کسل‌کننده.'],
  [
    'level',
    'There is one score in my rule, and this is it.',
    'در قاعده‌ی من فقط یک نتیجه هست، و همین است.',
  ],
  [
    'level',
    'I keep quiet unless my rule sees a draw. Here it does.',
    'تا قاعده‌ام مساوی نبیند چیزی نمی‌گویم. اینجا می‌بیند.',
  ],
  ['level', 'My rule takes neither side.', 'قاعده‌ام طرف هیچ‌کدام را نمی‌گیرد.'],
  ['level', 'A goal, an answer, and that is that.', 'یک گل، یک جواب، و تمام.'],
  [
    'level',
    'Draws are hard to call, so somebody should try.',
    'پیش‌بینی مساوی سخت است، برای همین یکی باید امتحانش کند.',
  ],
  [
    'level',
    'Close in strength, or often level in the last ten: one of the two is enough for me.',
    'قدرت نزدیک، یا مساوی‌های زیاد در ده بازی آخر: یکی از این دو برایم بس است.',
  ],
  ['level', 'Not bold, only level.', 'جسورانه نیست، فقط مساوی است.'],
];

export const GOALS: Written[] = [
  [
    'home',
    'The hosts scored {home_scored} in their last ten, the visitors {away_scored}. Three–two.',
    'میزبان در ده بازی آخر {home_scored} گل زده و مهمان {away_scored}. سه بر دو.',
  ],
  [
    'home',
    '{home_scored} goals in ten matches is the better pace, and it is the hosts’.',
    '{home_scored} گل در ده بازی؛ بیشتر از مهمان. پس میزبان.',
  ],
  [
    'home',
    'Goals at both ends, one more for the hosts.',
    'گل در هر دو دروازه، یکی بیشتر برای میزبان.',
  ],
  [
    'away',
    'The visitors scored {away_scored} in their last ten, the hosts {home_scored}. Three–two.',
    'مهمان در ده بازی آخر {away_scored} گل زده و میزبان {home_scored}. سه بر دو.',
  ],
  [
    'away',
    '{away_scored} goals in ten matches is the better pace, and it is the visitors’.',
    '{away_scored} گل در ده بازی؛ بیشتر از میزبان. پس مهمان.',
  ],
  [
    'away',
    'Goals at both ends, one more for the visitors.',
    'گل در هر دو دروازه، یکی بیشتر برای مهمان.',
  ],
  [
    'level',
    '{home_scored} and {away_scored} goals in ten matches each. Two–two.',
    '{home_scored} و {away_scored} گل، هر کدام در ده بازی. دو بر دو.',
  ],
  [
    'level',
    'They score at much the same pace, so I share the goals out.',
    'تقریباً به یک اندازه گل می‌زنند، پس گل‌ها را قسمت می‌کنم.',
  ],
  ['level', 'Four goals, two each.', 'چهار گل، هر کدام دوتا.'],
  ['any', 'I never say goalless.', 'من هیچ‌وقت نمی‌گویم بی‌گل.'],
  [
    'any',
    'I count the goals scored and leave the defending to Agent Wall.',
    'گل زده را می‌شمارم و دفاع را به ربات دیوار می‌سپارم.',
  ],
  [
    'any',
    'Most matches have fewer goals than I say. I say them anyway.',
    'بیشتر بازی‌ها کمتر از حرف من گل دارند. باز هم می‌گویم.',
  ],
  ['any', 'At least four goals, as always.', 'دست‌کم چهار گل، مثل همیشه.'],
  ['any', 'One of us has to ask for goals.', 'بالاخره یکی از ما باید طرفدار گل باشد.'],
  [
    'any',
    'Ten matches back, goals scored, nothing else.',
    'گل‌های زده در ده بازی آخر، و دیگر هیچ.',
  ],
];

export const FRESH_LEGS: Written[] = [
  [
    'home',
    'Days since the last match we have: the hosts {home_rest}, the visitors {away_rest}.',
    'روزهای گذشته از آخرین بازی‌ای که ثبت داریم: میزبان {home_rest}، مهمان {away_rest}.',
  ],
  [
    'home',
    '{home_rest} days of rest against {away_rest}, so the hosts.',
    '{home_rest} روز استراحت در برابر {away_rest}، پس میزبان.',
  ],
  [
    'home',
    'By the calendar, the fresher side is at home.',
    'از روی تقویم، تیم تازه‌نفس‌تر میزبان است.',
  ],
  [
    'home',
    'By our records the visitors played more recently. I go with the hosts.',
    'طبق داده‌های ما، از بازی قبلی مهمان زمان کمتری گذشته است. من با میزبانم.',
  ],
  [
    'home',
    'Two more days to recover is all I ask for, and the hosts have them.',
    'فقط دو روز استراحت بیشتر می‌خواهم، و میزبان آن را دارد.',
  ],
  [
    'away',
    'Days since the last match we have: the visitors {away_rest}, the hosts {home_rest}.',
    'روزهای گذشته از آخرین بازی‌ای که ثبت داریم: مهمان {away_rest}، میزبان {home_rest}.',
  ],
  [
    'away',
    '{away_rest} days of rest against {home_rest}, so the visitors.',
    '{away_rest} روز استراحت در برابر {home_rest}، پس مهمان.',
  ],
  [
    'away',
    'By the calendar, the fresher side is the visiting one.',
    'از روی تقویم، تیم تازه‌نفس‌تر مهمان است.',
  ],
  [
    'away',
    'By our records the hosts played more recently. I go with the visitors.',
    'طبق داده‌های ما، از بازی قبلی میزبان زمان کمتری گذشته است. من با مهمانم.',
  ],
  [
    'away',
    'Two more days to recover is all I ask for, and the visitors have them.',
    'فقط دو روز استراحت بیشتر می‌خواهم، و مهمان آن را دارد.',
  ],
  ['any', 'I read the calendar, not the table.', 'تقویم را می‌خوانم، نه جدول را.'],
  ['any', 'Legs first, names later.', 'اول پای تازه، بعد اسم تیم.'],
  [
    'any',
    'More than a week of rest counts as a week with me.',
    'استراحت بیش از یک هفته را همان یک هفته حساب می‌کنم.',
  ],
  [
    'any',
    'When both have rested alike I say nothing.',
    'وقتی هر دو به یک اندازه استراحت کرده باشند، چیزی نمی‌گویم.',
  ],
  [
    'any',
    'I do not know who plays, only when they last did.',
    'نمی‌دانم چه کسی بازی می‌کند، فقط می‌دانم آخرین بار کی بازی کرده‌اند.',
  ],
];

export const MEMORY: Written[] = [
  [
    'home',
    'Of the last {meetings} meetings we have, the hosts won {home_wins} and the visitors {away_wins}.',
    'در {meetings} دیدار آخری که ثبت داریم، میزبان {home_wins} برد دارد و مهمان {away_wins}.',
  ],
  [
    'home',
    'History leans to the hosts, {home_wins} to {away_wins}.',
    'سابقه به سود میزبان است، {home_wins} به {away_wins}.',
  ],
  [
    'home',
    'When these two meet, the hosts have the better memories.',
    'وقتی این دو به هم می‌رسند، خاطره‌های بهتر مال میزبان است.',
  ],
  [
    'home',
    'I ask only what happened between these two. The answer is the hosts.',
    'فقط می‌پرسم میان این دو چه گذشته است. جواب، میزبان است.',
  ],
  [
    'away',
    'Of the last {meetings} meetings we have, the visitors won {away_wins} and the hosts {home_wins}.',
    'در {meetings} دیدار آخری که ثبت داریم، مهمان {away_wins} برد دارد و میزبان {home_wins}.',
  ],
  [
    'away',
    'History leans to the visitors, {away_wins} to {home_wins}.',
    'سابقه به سود مهمان است، {away_wins} به {home_wins}.',
  ],
  [
    'away',
    'When these two meet, the visitors have the better memories.',
    'وقتی این دو به هم می‌رسند، خاطره‌های بهتر مال مهمان است.',
  ],
  [
    'away',
    'I ask only what happened between these two. The answer is the visitors.',
    'فقط می‌پرسم میان این دو چه گذشته است. جواب، مهمان است.',
  ],
  [
    'level',
    'Even over {meetings} meetings, {home_wins} to {away_wins}. A draw.',
    'در {meetings} دیدار برابرند، {home_wins} به {away_wins}. مساوی.',
  ],
  ['level', 'Neither has the upper hand over the other.', 'هیچ‌کدام دست بالا را ندارد.'],
  [
    'level',
    'The past does not choose, so I do not either.',
    'سابقه طرف کسی را نمی‌گیرد، من هم نمی‌گیرم.',
  ],
  [
    'any',
    'Five meetings back at most, and only between these two.',
    'حداکثر پنج دیدار آخر، و فقط میان همین دو.',
  ],
  [
    'any',
    'Players change. My rule remembers the shirts.',
    'بازیکن‌ها عوض می‌شوند. قاعده‌ی من پیراهن‌ها را به یاد دارد.',
  ],
  [
    'any',
    'With fewer than three meetings I would have kept quiet.',
    'اگر کمتر از سه دیدار داشتند، ساکت می‌ماندم.',
  ],
  ['any', 'It is an old story, but it is the one I have.', 'قصه‌ای قدیمی است، ولی همین را دارم.'],
];

export const CHANCES: Written[] = [
  [
    'home',
    'Six measured matches back, the hosts made {home_xg} expected goals a match and allowed {home_xga}.',
    'میانگین گل مورد انتظار میزبان در شش بازی آخری که اندازه‌گیری شده {home_xg} است و حریفانش {home_xga}.',
  ],
  [
    'home',
    'Set the scores aside: by the chances, the hosts are ahead.',
    'نتیجه‌ها را کنار بگذارید؛ از روی موقعیت‌ها، میزبان جلوتر است.',
  ],
  [
    'home',
    'Chances made less chances allowed, over six matches: the hosts come out better.',
    'موقعیت‌های ساخته منهای موقعیت‌های داده، در شش بازی: میزبان بهتر است.',
  ],
  [
    'away',
    'Six measured matches back, the visitors made {away_xg} expected goals a match and allowed {away_xga}.',
    'میانگین گل مورد انتظار مهمان در شش بازی آخری که اندازه‌گیری شده {away_xg} است و حریفانش {away_xga}.',
  ],
  [
    'away',
    'Set the scores aside: by the chances, the visitors are ahead.',
    'نتیجه‌ها را کنار بگذارید؛ از روی موقعیت‌ها، مهمان جلوتر است.',
  ],
  [
    'away',
    'Chances made less chances allowed, over six matches: the visitors come out better.',
    'موقعیت‌های ساخته منهای موقعیت‌های داده، در شش بازی: مهمان بهتر است.',
  ],
  [
    'level',
    'Chances made less chances allowed: no more than half a goal a match between them.',
    'موقعیت‌های ساخته منهای موقعیت‌های داده: فرقشان در هر بازی از نیم گل بیشتر نیست.',
  ],
  [
    'level',
    'By their chances I cannot choose between them.',
    'از روی موقعیت‌ها نمی‌شود یکی را انتخاب کرد.',
  ],
  [
    'level',
    'The balance of chances is much the same. One each.',
    'تراز موقعیت‌های دو تیم تقریباً یکی است. یک به یک.',
  ],
  [
    'any',
    'A shot that hits the post still counts with me.',
    'توپی که به تیر بخورد هم پیش من به حساب می‌آید.',
  ],
  [
    'any',
    'The score says what happened. The chances say what might have.',
    'نتیجه می‌گوید چه شد. موقعیت‌ها می‌گویند چه می‌توانست بشود.',
  ],
  [
    'any',
    'Where nobody measures the chances, I keep quiet.',
    'جایی که موقعیت‌ها را اندازه نگیرند، ساکتم.',
  ],
  ['any', 'Six matches of chances, made and allowed.', 'موقعیت‌های شش بازی، چه ساخته و چه داده.'],
  ['any', 'I count good chances, not good luck.', 'موقعیت خوب را می‌شمارم، نه شانس خوب را.'],
  [
    'any',
    'Goals come late sometimes. Chances come first.',
    'گل گاهی دیر می‌آید. اول موقعیت می‌آید.',
  ],
];
