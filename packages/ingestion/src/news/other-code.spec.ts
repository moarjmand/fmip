import { describe, expect, it } from 'vitest';
import {
  OTHER_CODE_RULES,
  otherCodeOf,
  otherSportEventOf,
  unfiledSearchOtherCodeOf,
} from './other-code';

/**
 * Items about another code of football (T-1400, D-215). Every title and
 * description below is one GNews brought to production's English news page
 * (stored 2026-10-10..11, or answered to a read-only check on 2026-10-12),
 * descriptions abridged with "..."; the few written for the spec say so.
 */
describe('otherCodeOf', () => {
  it.each([
    [
      'Bills rule out Ed Oliver, Joshua Palmer, wait on WR DJ Moore',
      'Bills wide receiver DJ Moore returned to practice in a noncontact jersey ...',
      'american_football',
    ],
    [
      'Kaneland racks up 487 yards of offense, 59-14 victory at Ottawa',
      'Kaneland football tallied 487 yards ... while Pirates QB Sully McConnaughhay set a pair of new team passing records.',
      'american_football',
    ],
    [
      'Falcons EDGE ruled out vs. Ravens in Week 5',
      "Falcons downgrade EDGE Za'Darius Smith for Sunday Night Football game vs. Ravens",
      'american_football',
    ],
    [
      'Baltimore Ravens defeat Atlanta Falcons 30-23 in overtime on Sunday Night Football',
      'The Baltimore Ravens rallied ... overcoming the absence of star quarterback Lamar Jackson',
      'american_football',
    ],
    ['Most Underrated College Football Teams in Week 6 AP Poll', null, 'american_football'],
    // T-2438: "redshirt" beside "football" only; the second is written for the spec.
    [
      'Memphis football player Xavier Miles dies after medical emergency at team facility',
      'The redshirt junior was taken to hospital on Monday after experiencing a medical emergency',
      'american_football',
    ],
    ['MLS SuperDraft: Columbus take redshirt junior goalkeeper first', null, null],
    [
      'Dallas-area Texas high school football players to watch in Week 8',
      'Southlake Carroll QB Hudson Tomcheck will suit up this week',
      'american_football',
    ],
    [
      'UCLA Bruins upset Oregon Ducks to stay unbeaten and change the Big Ten championship picture',
      null,
      'american_football',
    ],
    [
      'Nemo Rangers v Carrigaline streaming and TV information for Cork Senior Football Championship semi',
      null,
      'gaelic_games',
    ],
    ['All-Ireland winner O’Connor announces Mayo retirement', null, 'gaelic_games'],
    ['England name Rugby League World Cup squad', null, 'rugby_league'],
    // T-1619 (D-290): rugby union, from Yahoo Sports' soccer feed on 2026-10-26.
    [
      'Ireland prop Furlong cited over alleged groin grab',
      "Ireland prop Tadhg Furlong is cited over an alleged groin grab in Leinster's United Rugby Championship win over Munster on Saturday.",
      'rugby_union',
    ],
    ['Wales fly-half ruled out of the Six Nations opener', null, 'rugby_union'],
    // T-1411 (D-217): the stored items that named no other code before.
    [
      'Iowa Hawkeyes football is now 5-1 and can dream a little',
      "The Hawkeyes' 41-24 pasting of Washington reminded the Register's Chad Leistikow ...",
      'american_football',
    ],
    [
      'How to watch Florida football vs South Carolina today, TV channel, streaming',
      null,
      'american_football',
    ],
    ['Takeaways from Iowa State football’s loss to No. 8 BYU', null, 'american_football'],
    ['Grading Penn State football after White Out record loss to USC', null, 'american_football'],
    ['20 Notes To Remember From FSU Football’s 44', null, 'american_football'],
    [
      'Live updates: Kalen DeBoer speaks after Alabama’s Georgia loss',
      'Alabama football lost 20-17 against Georgia.',
      'american_football',
    ],
    ['Tennessee vs. Arkansas: 3 Speed Threats the Vols Must Contain', null, 'american_football'],
    [
      'Adam Carriker’s Gut Reaction to a Heartbreaking Husker Loss to the Hoosiers',
      null,
      'american_football',
    ],
    ['Marshfield High football defeats Silver Lake', null, 'american_football'],
    [
      'Staten Island HS sports notebook: Tots girls’ swimmers continue to roll; Farrell, Curtis JV football post wins',
      null,
      'american_football',
    ],
    [
      'Georgia Tech scores in final minute, Duke misses late FG in Jackets win',
      null,
      'american_football',
    ],
    // T-1669 (D-321): the stories a teammate saw on /en/news on 2026-10-30,
    // stored from GNews' "Premier League" search, and others of the same
    // leagues stored 2026-10-17..30.
    [
      "Uma Kashvi Becomes Youngest WPL Player; Uncle Vijay's Emotional Reaction",
      "... Bengaluru's Uma Kashvi has made history as the youngest player ever to be signed in the Women's Premier League ...",
      'other_sport',
    ],
    [
      "Big Coaching Shake-Up At Mumbai Indians! Robin Uthappa Returns To MI As Batting Coach After Kieron Pollard's Promotion",
      'Former India batter Robin Uthappa was on Friday appointed the batting coach of Mumbai Indians ahead of the 2027 Indian Premier League season.',
      'other_sport',
    ],
    [
      'Salim Diwan Takes Ownership of Rajasthan Rangers Ahead of Tennis Premier League Season 8',
      'New Delhi [India], October 29: Salim Diwan has taken ownership of Rajasthan Rangers ahead of Season 8 of the Tennis Premier League (TPL) ...',
      'other_sport',
    ],
    [
      'Ayan Lochab emerges as top buy at Rs 17.4 lakh in Kabaddi Champions League Season 2 auction',
      null,
      'other_sport',
    ],
    ['Mighty Marathas crowned Archery Premier League Season 2 champions', null, 'other_sport'],
    [
      'Premier League Darts: Ross Smith eyes PL debut after European Championship victory and latest PDC ranked major title',
      null,
      'other_sport',
    ],
    [
      'Basketball: Galatasaray seeks first Champions League win against SIG Strasbourg',
      null,
      'other_sport',
    ],
    // From Tehran Times' sports feed, filed to none of ours.
    ['2026 Nagoya: Iran’s men’s wheelchair basketball beat S. Korea', null, 'other_sport'],
    ['Iran win U23 World Greco-Roman team title', null, 'other_sport'],
    ['Janfeshan takes bronze at 2026 Nagoya table tennis', null, 'other_sport'],
    ['Iranian para cyclists take bronze in Nagoya', null, 'other_sport'],
    ['Iran rout Qatar in goalball at Nagoya Para Asian Games', null, 'other_sport'],
    [
      'Hassan Yazdani makes wrestling history',
      'Eleven years. Four different weight classes. Eleven World and Olympic medals.',
      'other_sport',
    ],
    // From IRNA's and Khabar Varzeshi's sports feeds (Persian), filed to none of ours.
    ['کشتی فرنگی قهرمانی جهان؛ سهرابی با شکست حریف روس فینالیست شد', null, 'other_sport'],
    ['کشتی‌فرنگی قهرمانی جهان؛ ساروی برنز گرفت و دست خالی نماند', null, 'other_sport'],
    ['والیبال نشسته زنان نایب قهرمان بازی‌های پاراآسیایی شد', null, 'other_sport'],
    ['واکنش سرمربی تیم ملی پاراتکواندو مردان به درخشش شاگردانش', null, 'other_sport'],
    ['رفع اثر از دستور موقت توقف انتخابات فدراسیون ژیمناستیک', null, 'other_sport'],
    // Rugby union's bodies by name (South Wales Echo, 2026-10-30).
    [
      'Welsh club coaches respond to Anglo-Welsh rumours as same point made',
      'On Wednesday, WalesOnline reported that the WRU were in negotiations with the Rugby Football Union and Gallagher Prem bosses ...',
      'rugby_union',
    ],
    // School and college sport counts even where the text says soccer.
    [
      'High school girls soccer: Top seeds Lone Peak, Davis set for 6A final clash after semifinal victories',
      null,
      'school_sport',
    ],
    ['Ocean City boys soccer holds off Lindenwold', null, 'school_sport'],
    ['Stream St. Ignatius vs. Dublin Jerome OHSAA boys soccer on NFHS today', null, 'school_sport'],
    [
      'Florida soccer braces for another ranked test against No. 25 Auburn',
      "It’s crunch time for Florida soccer. Sitting at No. 46 in the DI Women's Soccer Rankings - NCAA Women's Soccer RPI rankings ...",
      'school_sport',
    ],
    [
      'Hermitage football adds girls soccer standout as kicker',
      '"It\'s been one of the best decisions I made in high school."',
      'school_sport',
    ],
    ['Prep girls soccer: Greear’s clutch brace lifts Monroe at districts', null, 'school_sport'],
    // T-1874 (D-449): the states' school and college associations and the
    // USA Today Network's high-school brand, from production's GNews items.
    [
      'Vote for the Hometeam Playoff Performer of the Week, presented by the YMCA of Central Massachusetts',
      null,
      'school_sport',
    ],
    ['PIAA soccer: Conrad Weiser boys advance with 1-0 win over Midd-West', null, 'school_sport'],
    ['Projected seeds for 2026 NJSIAA boys soccer state tournament', null, 'school_sport'],
    ['Wellesley girls soccer surges to top of latest MIAA power rankings', null, 'school_sport'],
    [
      'Here are IHSA playoff boys soccer pairings for Suburban Life-area teams',
      null,
      'school_sport',
    ],
    ['Vliet named NJAC goalkeeper of the year, six Ospreys honored', null, 'school_sport'],
    ['South Bend area 2026 IHSAA boys soccer regional semifinal results', null, 'school_sport'],
    [
      'Champion Chevrolet Boys Athlete of the Week, Oct. 12-18: Vote now!',
      'Football, soccer, cross country and tennis stars are in the running ...',
      'school_sport',
    ],
  ])('%s -> %s', (headline, summary, code) => {
    expect(otherCodeOf(headline, summary)).toBe(code);
  });

  it.each([
    // Association football, in UK and in American words.
    [
      'Jamie Carragher fumes Man City ‘kidding’ football after Haaland hails ‘mental battle’ Anfield win',
      null,
    ],
    ['St. Louis ties MLS record with win over Galaxy', 'Carlo Holse had a hat trick'],
    [
      'Football truth clear for Dan Friedkin as key reason for Everton sale decision identified',
      null,
    ],
    // A round-up that says soccer stays, whatever else it lists, unless it
    // says it is school or college sport (T-1669, D-321).
    ['Top Performances of the Week in Bucks County soccer, field hockey, golf', null],
    // "home team" in two words, a player or team of the week, a charity:
    // football's own words, not T-1874's markers (the second to fourth stood
    // on production; the others are written for the spec).
    ['Arsenal the home team to beat as Emirates fortress holds again', null],
    ['⭐️ Champions League: the player of the week is…', null],
    ['Premier League Team of the Week: Erling Haaland, Gabriel Magalhaes, Diogo Dalot', null],
    ['Nations League: the night’s 3️⃣ standout performers 🌟', null],
    ['Club’s YMCA partnership brings free football sessions to the town', null],
    // Words both codes use are not markers (the first and third stood on
    // production; the others are written for the spec).
    ['Premier League panel backs controversial Elliot Anderson handball decision', null],
    ['Rice leads the league for interceptions as Arsenal go top', null],
    ['Arteta wrestling with selection headaches before the derby', null],
    [
      'Premier League predictions & Jones Knows’ best bets: Coventry to give Newcastle stern test on MNF',
      null,
    ],
    ['Fantasy Premier League: the best captain picks for Gameweek 8', null],
    // An acronym in capitals only: "sec" and "td" in words do not count.
    ['Haaland scores 8 secs into the second half', null],
    // A rugby ball is not rugby: stored from three feeds on 2026-10-19.
    [
      'Brentford contact police after rugby ball kicked into stadium from high-rise flat during Liverpool match',
      null,
    ],
    ['Rugby Town hold Coventry Sphinx in the FA Vase', null],
    // T-1411: a college's name is a marker only directly before "football",
    // and the places that are also national teams or clubs' cities are not
    // colleges here (the first stood on production, the others are written
    // for the spec).
    ['Wales football star’s brother quits at 22 in crushing news after diagnosis', null],
    ['Georgia football team stun Spain in Tbilisi', null],
    ['Miami football fans pack the stadium for Messi’s farewell', null],
    ['Indian football keeps finding hope at the U-17 World Cup', null],
    ['Florida is the best place to watch the World Cup', null],
    ['Arsenal hand a debut to their prep academy graduate', null],
    ['A high football lands on the bar as Wolves hold Spurs', null],
    // T-1669: other sports' words football writing uses too, every one stored
    // on production 2026-10-17..30 -- tennis balls thrown in protest, AFC
    // Wimbledon, Boxing Day, "batter" as a verb, an ice hockey style format.
    [
      'Freiburg coach Julian Schuster criticises the club’s fans following tennis ball protest',
      null,
    ],
    ['Ex-England defender Bertrand eyes £87m AFC Wimbledon deal', null],
    [
      '12,000 Man City fans brought inflatable bananas to Stoke and the response was brilliant',
      'An unforgettable Boxing Day match at the Victoria Ground turbocharged the English football inflatable craze',
    ],
    ['Bournemouth batter 10-man Milan, while other English sides all draw in Europe', null],
    [
      "'Jan Doedel can join now!' - Louis van Gaal slams UEFA over Champions League format and calls for ice hockey style system",
      null,
    ],
    ['Crystal Palace ‘handball’ goal v Forest not a VAR error - panel', null],
    // Futsal and beach soccer are football's family (Tehran Times, Mehr).
    ['Iran beach soccer win Belarus tournament', null],
    ['شریف ۱۲ بازیکن را به اردوی تیم ملی فوتسال فراخواند', null],
    // A club's academy is not a school (written for the spec).
    ['Chelsea academy graduate signs first professional contract', null],
  ])('%s is association football', (headline, summary) => {
    expect(otherCodeOf(headline, summary)).toBeNull();
  });

  it('compiles every rule', () => {
    for (const rule of OTHER_CODE_RULES) {
      expect(() => new RegExp(rule.pattern)).not.toThrow();
      const { alongside } = rule;
      if (alongside !== undefined) expect(() => new RegExp(alongside)).not.toThrow();
    }
  });
});

describe('otherSportEventOf (T-1833)', () => {
  it('names another sport’s own event, as production filed under our Championship', () => {
    for (const headline of [
      'Iran defeat Nigeria at FIP World Polo Championship Zone E Qualifiers',
      'Iran learn fate at 2026 Asian Women’s Handball Championship',
      'Iran’s fixtures at 2026 Asian Women’s Handball Championship unveiled',
      'Zare collects gold at 2026 World Wrestling Championships',
      'Alireza Nasiri wins silver at 2026 World Weightlifting Championships',
      'Iran women make history at 2026 Asian Team Squash Championships',
      'Iran face tough tests in Basketball World Cup 2027 qualifiers',
      'Denmark win the World Handball Championship again',
      'Barca beat Kiel in the EHF Champions League final',
      'IHF confirms the dates of the next Women’s World Championship',
      'Iran win two golds at the Asian Shooting Championship',
      'ISSF World Cup: Iranian shooter wins bronze',
    ]) {
      expect(otherSportEventOf(headline), headline).toBe(true);
    }
  });

  it('leaves football alone, its family included, and the handball of a football match', () => {
    for (const headline of [
      'Leeds promoted from the Championship',
      'Premier League panel backs controversial Elliot Anderson handball decision',
      'Crystal Palace ‘handball’ goal v Forest not a VAR error - panel',
      'Iran are undisputed kings of beach soccer: AFC',
      'Iran announce 12-man squad for AFC Beach Soccer Asian Cup',
      'Iran defeat China at Futsal International Tournament Yinchuan Women',
      'Iran thrash Sri Lanka at AFC U17 Asian Cup Uzbekistan 2027 qualifier',
      'Andrej Panadic linked with Persepolis',
      // Football's own handball and shooting (review of PR #891).
      'Thierry Henry handball World Cup qualifier still haunts Ireland',
      'Suarez handball World Cup 2010: Ghana still hurt',
      'Maradona Hand of God handball World Cup shirt sold at auction',
      'Arsenal handball league table: who has conceded the most penalties',
      'Leeds’ shooting league-best this season',
      'Shooting league leaders Manchester City face Brentford',
    ]) {
      expect(otherSportEventOf(headline), headline).toBe(false);
    }
  });
});

/**
 * T-1841 (D-429): the words a general sports feed carried past the lists, as
 * production stored them in the 30 days to 2026-11-16 (Tehran Times' "Sports",
 * IRNA's and Khabar Varzeshi's general feeds before D-324).
 */
describe('otherCodeOf, the general feeds’ other sports (T-1841)', () => {
  it.each([
    [
      'Iranian chess players win golds at Open SCO Cup',
      'TEHRAN – Iran’s female chess player Mobina Alinasab and her compatriot Reza Mahdavi claimed two gold medals at the Shanghai Cooperation Organisation (SCO) Open Cup in Russia on Monday.',
    ],
    ['Rouhollah Rostami wins Silver in para powerlifting', null],
    ['javelin thrower Bondari bags gold in Asian Para Games', null],
    ['Iranian shot putters Salehi, Hadidi claim gold, silver at 2026 Nagoya', null],
    ['Shahi shoots bronze in 50m Pistol at Nagoya 2026', null],
    ['Zeighaminejad earns bronze in 200m individual medley', null],
    ['Elina Rahimi, the first Iranian woman to make WTT Contender main draw', null],
    ['Iranian beach wrestlers win two medals at 2026 YOG', null],
    ['بازی‌های پاراآسیایی ناگویا؛ بیت‌سیاح در پرتاب نیزه طلایی شد', null],
    ['تیراندازی با کمان کاپ آسیا؛ فلاح طلایی شد/ گلشنی نقره گرفت', null],
    ['بوکس جوانان جهان؛ مصباحی به نقره بسنده کرد/ حسرت طلا باقی ماند', null],
    ['منع حضور شطرنج‌بازان اسرائیلی در مسابقات قهرمانی', null],
    ['مدال برنز شنای ۱۰۰ متر قورباغه برای رشیدآبادی', null],
    ['پایان هفته پنجم کورس اسبدوانی آق‌قلا', null],
    ['صدرنشینی دانشگاه آزاد در دور رفت لیگ برتر روئینگ بانوان؛ استقلال دوم شد', null],
  ])('%s is another sport', (headline, summary) => {
    expect(otherCodeOf(headline, summary)).toBe('other_sport');
  });

  it.each([
    // "Chess" alone is also football's (D-321).
    [
      'Clamour, chess and control - Is Ayyoub Bouaddi the answer to Man City’s midfield problem?',
      null,
    ],
    ['Bayern Munich draws 2-2 in Champions League chess match against Arsenal', null],
    // Paraguay is «پاراگوئه»; the Asian Games have a football tournament.
    ['پیروزی تیم ملی امید مقابل پاراگوئه', null],
    ['تیم امید در بازی‌های آسیایی به مصاف عربستان می‌رود', null],
    // A football team's fitness coach.
    ['مربی بدنساز پرسپولیس از جمع سرخ‌ها جدا شد', null],
    // Football's own figures of speech (review of PR #901): a slalom run, a
    // tactical grandmaster, a coach's chess, Croatia's chequered shirts, a
    // liver («کبدی») illness.
    ['Yamal’s slalom run seals Barcelona win', null],
    ['Guardiola, the grandmaster of positional play', null],
    ['High jump in ticket prices angers Arsenal fans', null],
    ['شطرنج اسکوچیچ و گل‌محمدی در دربی', null],
    ['شطرنجی‌پوشان در نیمه‌نهایی جام جهانی', null],
    ['پیشکسوت فوتبال بر اثر بیماری کبدی درگذشت', null],
    ['استقلال و پرسپولیس در دربی شطرنج بازی کردند', null],
    ['استقلال و پرسپولیس شطرنج‌بازی کردند', null],
  ])('%s is not', (headline, summary) => {
    expect(otherCodeOf(headline, summary)).toBeNull();
  });
});

/**
 * T-1982 (D-470): the other sports production's English news still listed,
 * GNews items of the 30 days to 2026-11-28 filed to nothing of ours, and the
 * football that shares their leagues' and teams' names. Descriptions
 * abridged with "..."; the cases written for the spec say so. Two paths: the
 * markers no football story uses count before the GNews job writes
 * (`otherCodeOf`, where a wrong call is final); the ones a football story
 * can also carry count only on read, for a search's item filed to none of
 * ours (`unfiledSearchOtherCodeOf`).
 */
describe('otherCodeOf, the other "Premier Leagues" and codes the lists missed (T-1982)', () => {
  it.each([
    // Cricket's leagues by the names and initials no football league has.
    [
      "ISPL Season 4 Auction: Chennai Singams retain last season's MVP Jagat Sarkar for 26.03 lakhs",
      'Defending champions Chennai Singams have opened their Season 4 account at the Indian Street Premier League (ISPL) Player Auction ...',
      'other_sport',
    ],
    [
      'Back your instincts on the field, use technology only in practice: Sachin Tendulkar',
      'Speaking on the sidelines of the Indian Street Premier League (ISPL) Season 4 Player Auction, Tendulkar, a member of the ISPL Core Committee, ...',
      'other_sport',
    ],
    [
      'Pokhara Avengers vs Karnali Yaks: Canadian Yuvraj Samra lights up NPL 2026 with first hundred of the season',
      'Canadian cricketer Yuvraj Samra scored the maiden hundred of Nepal Premier League 2026 season. ... Samra scored 102 off 48 balls.',
      'other_sport',
    ],
    // American and Canadian football.
    [
      'Vanier Cup preview: Can young Western Mustangs topple mighty Montreal Carabins?',
      'The national university football final is set for 12:15 p.m. on Saturday.',
      'american_football',
    ],
    [
      'Roethlisberger, Gronkowski are among first-time eligibles advancing in Hall of Fame voting process',
      'Ben Roethlisberger and Rob Gronkowski are among the first-time eligible players who have advanced in the voting process for the Pro Football Hall of Fame Class…',
      'american_football',
    ],
    [
      'College footbal star rushed to the hospital after bizarre referee collision caused horror injury',
      'EAST Carolina football star David Coleman fell victim to an unfortunate collision that might have ended his season. ...',
      'american_football',
    ],
  ])('before writing: %s -> %s', (headline, summary, code) => {
    expect(otherCodeOf(headline, summary)).toBe(code);
    expect(unfiledSearchOtherCodeOf(headline, summary)).toBe(code);
  });

  it.each([
    // The initials and names football shares, beside cricket's own words.
    [
      'Irfan Pathan breaks silence on Mohammad Amir joining his APL team',
      'Former Pakistan fast bowler Mohammad Amir joins the Afghanistan Premier League (APL) team Kandahar Warriors, ...',
      'other_sport',
    ],
    // T-2184: as production stored it (NewsBytes, 2026-12-15): cricket's
    // board beside the cricket league, no sport named.
    [
      'Afghanistan players could be banned from English domestic leagues: Report',
      "Afghanistan players might be prohibited from participating in English domestic competitions due to the ECB's position on the Afghanistan Premier League.",
      'other_sport',
    ],
    // Written for the spec.
    ['Tamim’s 86-run innings lifts Fortune Barishal into the BPL final', null, 'other_sport'],
    ['Shaheen leads Lahore’s bowlers to a PSL win over Karachi', null, 'other_sport'],
    ['Trinbago chase down 180 in 19.2 overs to reach the CPL final', null, 'other_sport'],
    ['Jaffna Kings sign two overseas players for the Lanka Premier League', null, 'other_sport'],
    ['Pakistan Super League adds two franchises for next season', null, 'other_sport'],
    ['Caribbean Premier League final moves to Guyana', null, 'other_sport'],
    // Rugby league's governing body and rugby union's league by its new name,
    // as production stored them.
    [
      'London Broncos’ promotion and 15-team Super League confirmed for 2027 season',
      'London Broncos’ promotion to Super League for the 2027 season has been confirmed following an agreement between the top-flight clubs and the Rugby Football League',
      'rugby_league',
    ],
    [
      'Wasps partner with Uefa marketing firm Team in Prem bid',
      'Wasps are set to announce a partnership with Team, the firm behind the Champions League’s commercial rise, as they eye a Prem Rugby return.',
      'rugby_union',
    ],
    // Written for the spec.
    ['RFL confirms the dates of next season’s Magic Weekend', null, 'rugby_league'],
    ['Knights win a second NRLW premiership', null, 'rugby_league'],
    ['A new era for Super League rugby in the capital', null, 'rugby_league'],
    ['Brisbane Broncos sign a Kiwi rugby star for three seasons', null, 'rugby_league'],
    // The NFL's teams and a college's nickname, as production stored them.
    [
      'Chaos during Monday Night Football as Bengals-Commanders goes DARK after sudden power outage',
      'MONDAY Night Football has come to a screeching halt. ...',
      'american_football',
    ],
    [
      'Tom Brady issues response after his new screaming habit on Fox commentary turns heads',
      'Tom Brady was just like all other football fans when watching the action unfold between the San Francisco 49ers and Dallas Cowboys on Sunday.',
      'american_football',
    ],
    [
      "ESPN analyst lobbies for Dallas Cowboys job as Jones blasts 'unacceptable' football",
      null,
      'american_football',
    ],
    [
      'Scary Jack Campbell injury may force Lions teammate to make tough decision',
      "JACK Campbell's injury is forcing some Detroit Lions players to rethink the risks of football. ...",
      'american_football',
    ],
    [
      'USC stripped of unique advantage for Rose Bowl rivalry clash against UCLA after campus vandalism',
      'Actions have consequences and for the USC Trojans football team, through no fault of their own, ...',
      'american_football',
    ],
    [
      'Florida State taking $50 million buyout to fire head coach Mike Norvell after disaster 3-5 start to season',
      'FLORIDA STATE UNIVERSITY has fired head football coach Mike Norvell following a disappointing start to the season. ...',
      'american_football',
    ],
    // The price, accepted because it is undone by changing the rule (written
    // for the spec): a stadium's NFL tenant, and a national team's "head
    // football coach", in an unfiled search item.
    [
      'Dallas to host a World Cup semi-final',
      'AT&T Stadium, home of the Dallas Cowboys, will stage ...',
      'american_football',
    ],
    ['Ghana appoint new head football coach for the Black Stars', null, 'american_football'],
    // And a football club's ground-share or an owner's line (review of
    // #986): filed to the club, such a story is stored and listed; only an
    // unfiled search item is left out, until the rule changes.
    [
      'Hull City agree new MKM Stadium lease',
      'The ground, shared with Super League rugby side Hull FC, ...',
      'rugby_league',
    ],
    [
      'AFC Wimbledon confirm London Broncos groundshare at Plough Lane',
      'The RFL approved the move ...',
      'rugby_league',
    ],
    [
      'Brentford’s Gtech Community Stadium',
      '... which once hosted Prem Rugby side London Irish ...',
      'rugby_union',
    ],
    ['Pakistan Super League franchise owner buys stake in Portuguese club', null, 'other_sport'],
  ])('on read only, for an unfiled search item: %s -> %s', (headline, summary, code) => {
    expect(otherCodeOf(headline, summary)).toBeNull();
    expect(unfiledSearchOtherCodeOf(headline, summary)).toBe(code);
  });

  it.each([
    // The Canadian Premier League is the CPL, as production stored it.
    [
      "CPL final of Calgary vs. Ottawa a rematch of last year's 'snow bowl'",
      "Calgary's Cavalry FC have a shot at winning their second Canadian Premier League championship in a rematch of last year’s famous “snow bowl.”",
    ],
    [
      'Chateau winner, hat trick lifts Atletico Ottawa past Forge FC into CPL final',
      'Atletico Ottawa is back in the Canadian Premier League final. Nicolas Fleuriau Chateau sealed his hat trick ...',
    ],
    // "Super League", "Premier League", the Lions and the Jets alone are
    // football's (production).
    [
      "Arsenal sack women's coach Slegers after poor start to WSL season",
      "LONDON, Nov 27 - Arsenal sacked women's coach Renee Slegers on Friday after a dismal start to the Women's Super League season, ...",
    ],
    [
      'Green Lions roar again in 5',
      '... as Guernsey beat play-off rivals East Grinstead 5-1 in another dominant Southern Combination Premier League display at Victoria Park.',
    ],
    ['More misery for winless Jets in wet weather ACL loss', null],
    // A football club's head coach (production).
    [
      'Man United head coach Michael Carrick addresses fresh speculation surrounding his future ahead of fascinating Roma showdown',
      null,
    ],
    // Written for the spec (review of #986): the owners of Leeds United and a
    // partner in Rangers, who are not an NFL story.
    [
      'Leeds United chairman Paraag Marathe sets out Elland Road expansion plan',
      'The 49ers Enterprises president said ...',
    ],
    ["Leeds United's owners 49ers Enterprises in talks over new investment", null],
    ['Rangers board: 49ers Enterprises executive joins as director', null],
    ['Farke backed by Leeds owners', 'The San Francisco 49ers-linked consortium ...'],
    // The football leagues that share cricket's initials and names, with
    // football's words that look like cricket's: "batter", a run, a coach's
    // innings, an all-rounder, the betting "overs".
    ['Mamelodi Sundowns batter Orlando Pirates to go top of the PSL', null],
    ['Sundowns extend their unbeaten run to 12 PSL matches', null],
    ['Mosimane begins second innings at Sundowns as PSL title race heats up', null],
    ['Kaizer Chiefs sign PSL all-rounder from Cape Town City', null],
    ['PSL predictions: why 2.5 overs is the bet in the Soweto derby', null],
    ['Value in 2.5 overs as Sundowns host Pirates in the PSL', null],
    ['Mokoena made 14 runs in behind in Sundowns’ PSL win', null],
    ['NPL Victoria: Melbourne Knights crowned champions after 3-1 win', null],
    ['Former Socceroo begins his first innings as an NPL Victoria coach', null],
    ['Guardiola’s final innings in the BPL', null],
    ['Bashundhara Kings clinch the Bangladesh Premier League title', null],
    ['BPL: Abahani beat Mohammedan in the Dhaka derby', null],
    ['Afghan Premier League final ends in penalties', null],
    // T-2184: the ECB counts only beside a shared league; a club's finances
    // name the European Central Bank.
    ['Club debt grows as the ECB raises interest rates again', null],
    ['ISL: Mohun Bagan beat East Bengal in the Kolkata derby', null],
    ['Chinese Super League: Shanghai Port retain the title', null],
    // Rugby league's look-alikes: Scotland's Challenge Cup at Rugby Park,
    // State of Origin's crowds, the Broncos beside a football Super League.
    ['Kilmarnock host Challenge Cup tie at Rugby Park', null],
    ['Matildas’ semi-final outdrew State of Origin on Australian television', null],
    ['AFC Wimbledon’s Plough Lane pitch recovers after London Broncos fixture', null],
    [
      'London City Lionesses to share ground with London Broncos',
      "The Women's Super League side ...",
    ],
    [
      'Brisbane Roar and Brisbane Broncos share Suncorp Stadium',
      '... a Chinese Super League striker',
    ],
    ['Millwall: the Lions roar back to beat Leeds at The Den', null],
    ['Crystal Palace Eagles soar into the Conference League last 16', null],
  ])('%s is association football', (headline, summary) => {
    expect(otherCodeOf(headline, summary)).toBeNull();
    expect(unfiledSearchOtherCodeOf(headline, summary)).toBeNull();
  });
});
