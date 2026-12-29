/**
 * Items about another sport that shares the word "football" (T-1400, D-215).
 *
 * GNews is a search: an item reaches us because its title or description
 * carries one of the query's words, and "football" is also the word for
 * American, Canadian, Gaelic and Australian football, while "Premier League"
 * and "Champions League" also name cricket, handball and volleyball
 * competitions. This says which other code an item's own words name, or
 * `null` when they name none -- read from the publisher's title and
 * description only, never guessed from the publisher's country.
 *
 * Two rules keep it honest:
 *   - Each marker is a word or phrase that association football writing does
 *     not use: "touchdown", "quarterback", "NFL", "GAA", "hurling", "AFL",
 *     "wicket". Words both codes use ("interception", "overtime", "punt",
 *     "fantasy football", "Monday Night Football", which is also Sky's
 *     Premier League slot) are not markers. Acronyms match in capitals only
 *     ("SEC", "TD", "QB"), so an ordinary word never trips them.
 *   - An item that says "soccer" anywhere is association football, whatever
 *     else it mentions: a high-school sports round-up that lists the soccer
 *     results stays.
 *
 * The GNews job does not write such an item, and the news lists do not show
 * one stored before from a search source: the same function on both sides,
 * as `nonArticleKind` is (D-211). A publisher's own football feed is judged
 * by it only for an item filed to no club, competition or player of ours
 * (T-1619, D-290): a piece on an owner who once played in the NFL is still
 * about his club, but a feed that slips in a rugby story names none of ours.
 *
 * T-1669 (D-321): the other sports that share the query's competition names
 * (India's Women's Premier League and Indian Premier League in cricket, the
 * Kabaddi Champions League, the Tennis Premier League, Premier League Darts)
 * and the ones a publisher's general sports feed carries (wheelchair
 * basketball, wrestling, cycling, table tennis; in Persian too). And school and college sport (`school_sport`), the one kind that
 * counts even where the text says "soccer": a high-school girls' soccer
 * report is association football, but not the football this platform
 * covers, and the "soccer" in "Hermitage football adds girls soccer standout
 * as kicker" let a US high-school American football story through.
 *
 * T-1982 (D-470): cricket's other "Premier Leagues" the search brings
 * (the Indian Street, Nepal and Afghanistan Premier Leagues), rugby league's
 * governing body, Canada's university final and the NFL's forms the lists
 * still showed. A league whose initials or name are also association
 * football's (South Africa's PSL, Australia's NPL, the Canadian Premier
 * League's CPL, Bangladesh's football BPL) counts only with cricket's own
 * words beside it (`alongside`). And two kinds of marker. A few count
 * everywhere, the GNews job's write included, where a wrong call is final
 * (the item is never stored): forms that reached us in the 30 days and that
 * no football story we know of names, though one that names them in passing
 * is lost at write, as with D-215's "rugby league". The rest are
 * `unfiledOnly` (a football story's stadium, ground-share or owner's line can
 * carry them, or they never reached us): `otherCodeOf` leaves them out, and
 * only the lists read them (`unfiledSearchOtherCodeOf`), for a search's item
 * filed to none of ours, where a wrong call is undone by changing the rule.
 */
export type OtherCode =
  | 'american_football'
  | 'gaelic_games'
  | 'australian_rules'
  | 'rugby_league'
  | 'rugby_union'
  | 'other_sport'
  | 'school_sport';

export interface OtherCodeRule {
  code: OtherCode;
  /** The pattern, for `new RegExp`. */
  pattern: string;
  /** Whether letter case is part of the rule (the acronyms). */
  caseSensitive: boolean;
  /**
   * Whether the marker counts even where the text says "soccer" (T-1669,
   * D-321): school and college sport only.
   */
  despiteSoccer?: boolean;
  /**
   * A second pattern the text must also carry, matched without case
   * (T-1982, D-470): for a marker that alone is also association football's,
   * such as the "PSL" of South Africa's Premier Soccer League.
   */
  alongside?: string;
  /**
   * Whether the marker counts only on read, for an item a search brought and
   * filed to none of ours (T-1982, D-470): a marker a football story can also
   * carry. `otherCodeOf`, which the GNews job asks before writing, leaves it
   * out; `unfiledSearchOtherCodeOf` reads it.
   */
  unfiledOnly?: boolean;
}

const START = '(^|[^A-Za-z0-9])';
const END = '([^A-Za-z0-9]|$)';
const words = (alternatives: string): string => `${START}(${alternatives})${END}`;

/**
 * Cricket's own words, beside a league whose initials or name association
 * football also has (T-1982, D-470): South Africa's Premier Soccer League is
 * the PSL, Australia's National Premier Leagues the NPL, the Canadian Premier
 * League the CPL, Bangladesh's football league the BPL and "Bangladesh Premier
 * League", Afghanistan's the "Afghan Premier League" (APL). Nouns and scores a
 * football story does not use; not "batter" (Bournemouth batter Milan),
 * "runs" alone (a run of wins, runs in behind), "sixes" (at sixes and
 * sevens), "batting" (without batting an eyelid) or "bowled over"; an innings
 * only with its runs (a coach's "second innings" at a club is football's),
 * runs only as scored, "102 runs off 48 balls" (a winger's "14 runs in
 * behind" is football's), an over only as cricket counts them, "in 19.2
 * overs", never at a half (the betting "value in 2.5 overs" is goals), and
 * not "all-rounder" (said of footballers too; review of #986). T-2184
 * (aud-2026-12-15-01): cricket's board in England, the ECB, which NewsBytes'
 * "Afghanistan players could be banned from English domestic leagues" names
 * beside the Afghanistan Premier League and no other cricket word. It counts
 * only beside one of the shared leagues and only for an unfiled search item,
 * so a European Central Bank line alone is untouched; one beside, say, the
 * PSL in an unfiled search item would be read as cricket (rare, and nothing
 * is deleted: the rule applies on read).
 */
const CRICKET_WORDS = words(
  [
    'cricketers?',
    'ECB',
    '[0-9]+-run innings',
    'innings of [0-9]+',
    'bowlers?',
    'batsm[ae]n',
    'spinners?',
    'pacers?',
    '[0-9]+ runs (off|from)',
    'run[- ]chases?',
    'off [0-9]+ balls',
    'in [0-9]+(\\.[1-4])? overs',
  ].join('|'),
);

/**
 * US colleges whose football team the American press names "<college>
 * football" (T-1411, D-217), from the stored GNews items that named no other
 * code. Not a list of every college: the ones that reached us, and their
 * conference rivals in the same items.
 */
const US_COLLEGES = [
  'alabama',
  'arizona state',
  'arkansas',
  'auburn',
  'baylor',
  'boise state',
  'byu',
  'cal',
  'clemson',
  'duke',
  'east carolina',
  'florida',
  'florida state',
  'fresno state',
  'fsu',
  'georgia tech',
  'gvsu',
  'illinois',
  'indiana',
  'iowa',
  'iowa state',
  'iu',
  'kansas',
  'kansas state',
  'kentucky',
  'lsu',
  'michigan',
  'michigan state',
  'mississippi state',
  'missouri',
  'msu',
  'nebraska',
  'northwestern',
  'notre dame',
  'ohio state',
  'oklahoma',
  'oklahoma state',
  'ole miss',
  'oregon',
  'oregon ducks',
  'oregon state',
  'penn state',
  'purdue',
  'rutgers',
  'south carolina',
  'stanford',
  'syracuse',
  'tcu',
  'tennessee',
  'tennessee vols',
  'texas',
  'texas a&m',
  'texas tech',
  'ucla',
  'uconn',
  'ucf',
  'usc',
  'utah state',
  'vanderbilt',
  'virginia tech',
  'wake forest',
  'washington state',
  'west virginia',
  'wisconsin',
  'wvu',
].join('|');

/** Their teams' nicknames, matched as written (capitalised). */
const US_COLLEGE_NICKNAMES = [
  'Hawkeyes?',
  'Buckeyes',
  'Crimson Tide',
  'Longhorns',
  'Sooners',
  'Seminoles',
  'Razorbacks',
  'Tar Heels',
  'Fighting Irish',
  'Nittany Lions',
  'Cornhuskers',
  'Huskers?',
  'Jayhawks',
  'Boilermakers',
  'Hoosiers',
  'Hokies',
  'Demon Deacons',
  'Yellow Jackets',
  'Gamecocks',
  'Horned Frogs',
  'Red Raiders',
  'Sun Devils',
  'Golden Gophers',
  'Fighting Illini',
  'Scarlet Knights',
  'Wolverines',
  'Utes',
  'Vols',
].join('|');

export const OTHER_CODE_RULES: readonly OtherCodeRule[] = [
  // "Bills rule out Ed Oliver ...", "Kansas football vs Utah", "OHSAA Division III playoffs".
  {
    code: 'american_football',
    pattern: words('NFL|NCAA|NCAAF|FBS|FCS|CFP|CFL|XFL|UFL|SEC|ACC|TDs?|QBs?|SNF|TNF'),
    caseSensitive: true,
  },
  {
    code: 'american_football',
    pattern: words(
      [
        'super bowl',
        'heisman',
        'touchdowns?',
        'quarterbacks?',
        'running backs?',
        'wide receivers?',
        'linebackers?',
        'tight ends?',
        'field goals?',
        'gridiron',
        'college football',
        'high school football',
        'hs football',
        'flag football',
        'friday night football',
        'football friday',
        'friday night lights',
        'big ten',
        'big 12',
        'pac-12',
        'bowl game',
        'rushing yards',
        'passing yards',
        'sunday night football',
        'thursday night football',
        'grey cup',
      ].join('|'),
    ),
    caseSensitive: false,
  },
  // T-1411 (D-217): a US college's name or nickname, the words that carry most
  // of the GNews items that name no other code ("Iowa Hawkeyes football is now
  // 5-1", "Florida football vs South Carolina", "Grading Penn State football").
  // A college's name counts only directly before "football" -- "Kansas State
  // football", "Indiana football's" -- since many of them are also places;
  // none here is a place or a club association football writes that way
  // (Georgia, Washington, Miami, Minnesota, Utah, Colorado, Monmouth are
  // left out: a national team, a club's city, a Welsh club).
  {
    code: 'american_football',
    pattern: words(`(${US_COLLEGES})(['’]s)? football`),
    caseSensitive: false,
  },
  // Their nicknames, written as names (capitalised), which no association
  // football club in English writing carries.
  { code: 'american_football', pattern: words(US_COLLEGE_NICKNAMES), caseSensitive: true },
  // A US school's own team ("Marshfield High football", "JV football", "prep
  // football"), and the field goal and wide receiver in capitals.
  {
    code: 'american_football',
    pattern: words('(High|JV|[Vv]arsity|[Pp]rep) [Ff]ootball|FGs?|WRs?'),
    caseSensitive: true,
  },
  // T-1982 (D-470): the American and Canadian football the lists still showed
  // in the 30 days to 2026-11-28 -- "Vanier Cup preview: Can young Western
  // Mustangs topple mighty Montreal Carabins?" (Canada's university final),
  // "the Pro Football Hall of Fame Class".
  {
    code: 'american_football',
    pattern: words('vanier cup|pro football hall of fame'),
    caseSensitive: false,
  },
  // On read only, for a search's item filed to none of ours (`unfiledOnly`):
  // the forms a football story can also carry. The NFL's teams the items named
  // ("the San Francisco 49ers and Dallas Cowboys", "Bengals-Commanders goes
  // DARK", "some Detroit Lions players") -- an MLS or World Cup story names
  // "AT&T Stadium, home of the Dallas Cowboys", and the Lions are also
  // Millwall, the Eagles Crystal Palace, the Saints Southampton, the Jets
  // Newcastle's A-League club, so a shared nickname counts only with its city;
  // "has fired head football coach Mike Norvell" (a national team's "head
  // football coach" in some English); a college's nickname, "the USC Trojans
  // football team" (also malware's plural). Not "49ers" at all: 49ers
  // Enterprises owns Leeds United and is a partner in Rangers (review of #986).
  {
    code: 'american_football',
    pattern: words('Bengals|Dallas Cowboys|Detroit Lions|Trojans'),
    caseSensitive: true,
    unfiledOnly: true,
  },
  {
    code: 'american_football',
    pattern: words('head football coach(es)?'),
    caseSensitive: false,
    unfiledOnly: true,
  },
  // "Nemo Rangers v Carrigaline ... Cork Senior Football Championship semi".
  { code: 'gaelic_games', pattern: words('GAA|LGFA'), caseSensitive: true },
  {
    code: 'gaelic_games',
    pattern: words(
      [
        'gaelic',
        'hurling',
        'hurlers?',
        'camogie',
        'all-ireland',
        'croke park',
        'sam maguire',
        'ladies football',
        'county finals?',
        '(senior|intermediate|junior) (football|hurling) (championship|final)s?',
      ].join('|'),
    ),
    caseSensitive: false,
  },
  { code: 'australian_rules', pattern: words('AFL|AFLW|VFL|WAFL|SANFL'), caseSensitive: true },
  {
    code: 'australian_rules',
    pattern: words('brownlow|aussie rules|australian rules'),
    caseSensitive: false,
  },
  { code: 'rugby_league', pattern: words('NRL'), caseSensitive: true },
  {
    code: 'rugby_league',
    pattern: words('rugby league|super league grand final'),
    caseSensitive: false,
  },
  // T-1982 (D-470): and its governing body, by name and in capitals ("London
  // Broncos' promotion to Super League ... following an agreement between the
  // top-flight clubs and the Rugby Football League"), the women's NRL and
  // "Super League rugby" -- on read only, for an unfiled search item: a
  // football club's ground-share names them in passing ("shared with Super
  // League rugby side Hull FC", "the RFL approved the move" to Plough Lane;
  // review of #986). Not "Super League" alone (the Women's, Chinese and Indian
  // Super Leagues are football's), "Challenge Cup" (Scotland's is football's,
  // and Kilmarnock play at Rugby Park) or "State of Origin" (Australian
  // football measures its crowds against it).
  {
    code: 'rugby_league',
    pattern: words('NRLW|RFL'),
    caseSensitive: true,
    unfiledOnly: true,
  },
  {
    code: 'rugby_league',
    pattern: words('rugby football league|super league rugby'),
    caseSensitive: false,
    unfiledOnly: true,
  },
  // T-2155 (D-526): a rugby forward's place in the scrum, which association
  // football has no word for: Yahoo Sports' soccer feed carried "Castleford
  // sign free-agent forward Cartwright" ("Castleford sign back-row forward Jed
  // Cartwright on a one-year deal"), filed to none of ours. Either rugby code
  // uses them; the code named is the one that reached us.
  {
    code: 'rugby_league',
    pattern: words('back-?row forwards?|second-?row forwards?|front-?row forwards?'),
    caseSensitive: false,
  },
  // A college player held out a year (T-2438), beside the word "football": a
  // college soccer player is one too, and an MLS draft story need not say "soccer".
  {
    code: 'american_football',
    pattern: words('redshirt(ed)? (freshman|sophomore|junior|senior)'),
    caseSensitive: false,
    alongside: words('football'),
  },
  // Its Broncos only beside "rugby" or the NRL or RFL, and on read only for an
  // unfiled search item: London Broncos have shared a football club's ground,
  // Brisbane Broncos' has been the A-League's too, and "Super League" beside
  // them can be the Women's or the Chinese (review of #986).
  {
    code: 'rugby_league',
    pattern: words('(london|brisbane) broncos'),
    caseSensitive: false,
    alongside: words('rugby|nrl|rfl'),
    unfiledOnly: true,
  },
  // T-1619 (D-290): rugby union, which a publisher's football feed carried
  // ("Ireland prop Furlong cited ... in Leinster's United Rugby Championship
  // win"). Its competitions and positions only: "rugby" alone is also a town
  // and a ball kicked into a football ground.
  // T-1669: and its unions and English league by name ("the WRU were in
  // negotiations with the Rugby Football Union and Gallagher Prem bosses").
  { code: 'rugby_union', pattern: words('URC|WRU|RFU'), caseSensitive: true },
  {
    code: 'rugby_union',
    pattern: words(
      [
        'rugby union',
        'united rugby championship',
        'six nations',
        'premiership rugby',
        'super rugby',
        'top 14',
        'rugby championship',
        'rugby world cup',
        'rugby football union',
        'gallagher prem',
        'fly-halfs?',
        'fly-halves',
        'scrum-halfs?',
        'scrum-halves',
        'tighthead',
        'loosehead',
        'lineouts?',
      ].join('|'),
    ),
    caseSensitive: false,
  },
  // T-1982 (D-470): its league by its new name ("as they eye a Prem Rugby
  // return", Wasps), on read only for an unfiled search item: a football
  // ground's story names its rugby tenants ("Brentford's stadium once hosted
  // Prem Rugby side London Irish"; review of #986).
  { code: 'rugby_union', pattern: words('prem rugby'), caseSensitive: false, unfiledOnly: true },
  // The competition names the query uses are also cricket's, handball's and
  // volleyball's: "Indian Premier League", "EHF Champions League". Not
  // "handball": association football's own word for the foul.
  { code: 'other_sport', pattern: words('IPL|EHF|T20|ODI'), caseSensitive: true },
  // T-1841 (D-429): the chess federation and World Table Tennis, in capitals.
  // T-2155 (D-526): and volleyball's federation: Tehran Times' "Foolad lose to
  // Aluron CMC Warta Zawiercie in FIVB Men's Club World Championship" names no
  // "volleyball" and was filed to a football Foolad and our Championship.
  { code: 'other_sport', pattern: words('FIDE|WTT|FIVB'), caseSensitive: true },
  {
    code: 'other_sport',
    pattern: words('cricket|wickets?|volleyball|netball'),
    caseSensitive: false,
  },
  // T-1669 (D-321): the leagues of other sports whose names carry the query's
  // "Premier League" or "Champions League" -- "Uma Kashvi Becomes Youngest WPL
  // Player", "Robin Uthappa ... batting coach of Mumbai Indians ahead of the
  // 2027 Indian Premier League season", "Rajasthan Rangers Ahead of Tennis
  // Premier League Season 8", "Kabaddi Champions League Season 2 auction",
  // "Premier League Darts" -- and the tours, leagues and series of other
  // sports, in capitals. Not "tennis" alone ("tennis balls" thrown on to the
  // pitch in protest), "Wimbledon" (AFC Wimbledon), "hockey" alone (Van Gaal
  // wants an ice hockey style Champions League), "boxing" (Boxing Day), "golf",
  // "chess" or "swimming", which football writing uses too.
  {
    code: 'other_sport',
    pattern: words('WPL|PKL|BCCI|T20Is?|ODIs|PDC|WTA|ATP|NBA|WNBA|NHL|MLB|PGA|LPGA|UFC|F1|MotoGP'),
    caseSensitive: true,
  },
  // T-1982 (D-470): cricket's other leagues named "Premier League" or "Super
  // League" that the search brings -- "ISPL Season 4 Auction: Chennai Singams
  // retain last season's MVP", "Canadian Yuvraj Samra lights up NPL 2026 ...
  // the maiden hundred of Nepal Premier League 2026 season" -- by the names
  // and initials no football league has.
  { code: 'other_sport', pattern: words('ISPL'), caseSensitive: true },
  {
    code: 'other_sport',
    pattern: words('indian street premier league|nepal premier league'),
    caseSensitive: false,
  },
  // The others of the kind, which did not reach us in the 30 days, on read
  // only for an unfiled search item: a football story names one in an
  // owner's line ("Pakistan Super League franchise owner buys stake in a
  // Portuguese club"; review of #986).
  {
    code: 'other_sport',
    pattern: words('lanka premier league|pakistan super league|caribbean premier league'),
    caseSensitive: false,
    unfiledOnly: true,
  },
  // The ones football shares, only beside cricket's own words and on read
  // only, for an unfiled search item: "Former Pakistan fast bowler Mohammad
  // Amir joins the Afghanistan Premier League (APL) team Kandahar Warriors".
  // Alone, the Canadian Premier League's CPL final, the PSL of Mamelodi
  // Sundowns and the NPL of Australia's state leagues stay.
  {
    code: 'other_sport',
    pattern: words('NPL|APL|LPL|BPL|PSL|CPL'),
    caseSensitive: true,
    alongside: CRICKET_WORDS,
    unfiledOnly: true,
  },
  {
    code: 'other_sport',
    pattern: words('bangladesh premier league|afghanistan premier league|afghan premier league'),
    caseSensitive: false,
    alongside: CRICKET_WORDS,
    unfiledOnly: true,
  },
  {
    code: 'other_sport',
    pattern: words(
      [
        "women['’]s premier league",
        'indian premier league',
        'big bash',
        'ranji trophy',
        'batting coach',
        'bowling coach',
        'wicket-?keepers?',
        'kabaddi',
        'premier league darts',
        'tennis premier league',
        'table tennis',
        // T-2155 (D-526): "British table football champion held by ICE" (The
        // Guardian, three stories in December). Only with the game's own nouns:
        // "top-of-the-table football" is a league's.
        'table football (champions?|championships?|players?|world cup|federation)',
        'foosball',
        'basketball',
        'baseball',
        'softball',
        'field hockey',
        'handball (teams?|championships?|federation|league)',
        'water polo',
        'badminton',
        'taekwondo',
        'karate',
        'judo(ka|kas)?',
        'wushu',
        'greco-roman',
        'freestyle wrestling',
        'wrestlers?',
        // T-1681: "Hassan Yazdani makes wrestling history" (Tehran Times). Wrestling's own
        // nouns, not the verb a football story uses ("wrestling with injuries").
        'wrestling (history|championships?|federation|medals?|team|world cup|league|titles?)',
        '(olympic|world) wrestling',
        'weight class(es)?',
        'weightlift(ing|ers?)',
        'gymnast(s|ics)?',
        'cycling',
        'cyclists?',
        'archery',
        'athletics',
        'goalball',
        'swimmers?',
        'formula (1|one)',
        'ryder cup',
        'liv golf',
        // T-1841 (D-429): what a general sports feed carried past these words
        // in 30 days -- "Iranian chess players win golds at Open SCO Cup",
        // "Vafaei beats Selby at 2026 International Championship" (snooker),
        // the Asian Para Games' events ("Rouhollah Rostami wins Silver in para
        // powerlifting", "javelin thrower Bondari bags gold", "Shahi shoots
        // bronze in 50m Pistol"). Chess only with its own nouns: "a game of
        // chess" is also a football story's (D-321).
        'chess (players?|olympiad|champions?|championships?|tournaments?|federation|grandmasters?|titles?|golds?)',
        'snooker',
        'para (games|athletes?|athletics|powerlifting|powerlifters?|shooters?|shooting|archery|swimmers?|swimming|taekwondo|badminton|cycling|table tennis)',
        'para-(athletes?|athletics|powerlift(ing|ers?))',
        'paralympics?',
        'powerlift(ing|ers?)',
        'javelin( throw(ers?)?)?',
        'discus( throw(ers?)?)?',
        'shot put(ters?)?',
        'long jump(ers?)?',
        'triple jump(ers?)?',
        'boccia',
        'kickboxing',
        'beach wrestl(ing|ers?)',
        '(50|10|25)m (air )?(pistol|rifle)',
        'individual medley',
        '(breast|back)stroke',
        'sepak takraw',
        'kurash',
        'alpine ski(ing|ers?)',
        'slalom (skiers?|world cup)',
        'surfing',
      ].join('|'),
    ),
    caseSensitive: false,
  },
  // The same sports in the words of the Persian sports feeds (IRNA, Khabar
  // Varzeshi). Persian letters are outside the word boundary's Latin set, so
  // these match inside longer words too ("والیبالیست", "پاراتکواندو"); none is
  // part of a football word ("کشتی" alone is also a ship, so only wrestling's
  // own phrases; futsal and beach soccer are football's family and stay).
  // Not Portuguese: Agência Brasil's summaries carry other stories' titles
  // ("Surfe: ...", "Mundial de Ginástica") under its football reports.
  {
    code: 'other_sport',
    pattern: words(
      [
        'والیبال',
        'بسکتبال',
        'تنیس',
        'هندبال',
        'وزنه[‌ ]?برداری',
        'تکواندو',
        'کاراته',
        'جودو',
        'ووشو',
        'کشتی[‌ ]?(آزاد|فرنگی|گیر)',
        'فدراسیون کشتی',
        'بدمینتون',
        'دوچرخه[‌ ]?سوار',
        'ژیمناستیک',
        'قایقرانی',
        'روئینگ',
        'شمشیربازی',
        'دوومیدانی',
        'گلبال',
        'کوراش',
        'اسکیت',
        'کریکت',
        // T-1841 (D-429): IRNA's and Khabar Varzeshi's general feeds before
        // D-324, still stored: the Asian Para Games, archery, boxing, the
        // throws, swimming's strokes, wrestlers. Not «پارا» alone (Paraguay is
        // «پاراگوئه»), not «ناگویا» (Nagoya Grampus), not «بازی‌های آسیایی»
        // (the Asian Games have a football tournament), not «بدنساز» (a
        // football team's fitness coach).
        // A chess player, not «شطرنج بازی کردند» (they played chess, said of a match).
        'شطرنج‌?باز(ان)?(?![؀-ۿ])',
        '(فدراسیون|مسابقات|رقابت‌های|المپیاد|تیم ملی) شطرنج',
        'پاراآسیایی',
        'پارا آسیایی',
        'پارالمپیک',
        'پاراتکواندو',
        'پارا[‌ ]?ریکرو',
        'تیراندازی با[‌ ]?کمان',
        'کماندار',
        'کیک[‌ ]?بوکسینگ',
        'بوکس',
        'شمشیرباز',
        'اسبدوانی',
        'کبدی[‌ ]?کار',
        '(فدراسیون|لیگ|مسابقات|رقابت‌های|تیم ملی) کبدی',
        'وزنه[‌ ]?بردار',
        'فرنگی[‌ ]?کار',
        'آزادکار',
        'اتحادیه جهانی کشتی',
        'تیم ملی کشتی',
        'کشتی قهرمانی',
        'ترای[‌ ]?اتلون',
        'بوچیا',
        'شناگر',
        'پرتاب (نیزه|دیسک|وزنه|چکش)',
        'پرش (طول|ارتفاع|سه[‌ ]?گام)',
        'متر (کرال|قورباغه|پروانه|آزاد|مختلط)',
        'دوی [0-9۰-۹]+ ?متر',
        'زورخانه',
        'پرورش[‌ ]?اندام',
      ].join('|'),
    ),
    caseSensitive: false,
  },
  // School and college sport, whatever its code and even where the text says
  // "soccer" (T-1669, D-321, which amends D-215's round-up that stayed):
  // "High school girls soccer: Top seeds Lone Peak, Davis set for 6A final",
  // "Ocean City boys soccer holds off Lindenwold", "No. 25 Auburn ... NCAA
  // Women's Soccer RPI", "Boys Athlete of the Week". Not "academy" or "youth":
  // the clubs' own academies are football's.
  {
    code: 'school_sport',
    pattern: words('NCAA|NJCAA|NAIA|NFHS|JV'),
    caseSensitive: true,
    despiteSoccer: true,
  },
  // T-1874 (D-449): the US states' school and college athletic associations
  // production's school round-ups named ("PIAA District 3 girls soccer
  // playoffs", "2026 NJSIAA boys soccer state tournament brackets", "NJAC
  // announces field hockey awards"), in capitals, and the USA Today Network's
  // high-school brand, "Hometeam", as one capitalised word ("Vote for the
  // Hometeam Playoff Performer of the Week, presented by the YMCA of Central
  // Massachusetts"). Not "home team", football's own words, nor "YMCA" or
  // "Performer of the Week" alone.
  {
    code: 'school_sport',
    pattern: words('PIAA|MIAA|NJSIAA|IHSA|IHSAA|OHSAA|NJAC|Hometeam'),
    caseSensitive: true,
    despiteSoccer: true,
  },
  {
    code: 'school_sport',
    pattern: words(
      [
        'high schools?',
        'hs sports',
        "(girls|boys)['’]? (soccer|volleyball|tennis|basketball)",
        'prep (roundup|sports|soccer)',
        'athletes? of (the )?week',
      ].join('|'),
    ),
    caseSensitive: false,
    despiteSoccer: true,
  },
];

const SOCCER = new RegExp(words('soccer'), 'i');

const COMPILED = OTHER_CODE_RULES.map((rule) => ({
  code: rule.code,
  despiteSoccer: rule.despiteSoccer === true,
  re: new RegExp(rule.pattern, rule.caseSensitive ? '' : 'i'),
  alongside: rule.alongside === undefined ? null : new RegExp(rule.alongside, 'i'),
  unfiledOnly: rule.unfiledOnly === true,
}));

function codeOf(headline: string, summary: string | null, unfiled: boolean): OtherCode | null {
  const text = `${headline}\n${summary ?? ''}`;
  const soccer = SOCCER.test(text);
  for (const rule of COMPILED) {
    if (
      (unfiled || !rule.unfiledOnly) &&
      (rule.despiteSoccer || !soccer) &&
      rule.re.test(text) &&
      (rule.alongside === null || rule.alongside.test(text))
    ) {
      return rule.code;
    }
  }
  return null;
}

/**
 * The other sport an item's own title and description name, or `null` when
 * they name none or say "soccer" (association football) -- except school and
 * college sport, which counts either way (T-1669, D-321). A rule with a
 * second pattern counts only where the text carries both (T-1982, D-470).
 * The GNews job asks this before it writes an item, filed or not, so it reads
 * only the markers no football story uses, never the `unfiledOnly` ones.
 */
export function otherCodeOf(headline: string, summary: string | null): OtherCode | null {
  return codeOf(headline, summary, false);
}

/**
 * The same judgement with the `unfiledOnly` markers too (T-1982, D-470), for
 * a stored item a search brought and filed to none of ours, read by the
 * lists (`notFootballOf`): there a wrong call hides an item until the rule
 * changes, never loses it.
 */
export function unfiledSearchOtherCodeOf(
  headline: string,
  summary: string | null,
): OtherCode | null {
  return codeOf(headline, summary, true);
}

/**
 * Cricket's leagues whose name ends in one football also has, so the linker
 * files the story to the Premier League (T-2273: "Moeen Ali ... rejects appeals
 * over Afghanistan Premier League", filed there and shown on the news page).
 * Read only for an item filed to no club or person of ours: a club owner's
 * line can name one.
 */
const CRICKET_LEAGUES = new RegExp(
  words(
    '(afghanistan|lanka|nepal|caribbean|bangladesh|indian) premier league|pakistan super league',
  ),
  'i',
);

/** Cricket named as itself, in a headline. */
const CRICKET = new RegExp(words('cricket|cricketers?'), 'i');

/** Whether an item is cricket's by its league's name or by its headline's own word (T-2273). */
export function cricketOf(headline: string, summary: string | null): boolean {
  return CRICKET_LEAGUES.test(`${headline}\n${summary ?? ''}`) || CRICKET.test(headline);
}

/** The two football names darts has as well: its Premier League and its World Championship. */
const DARTS_SHARED = new RegExp(words('premier league|(world )?championships?'), 'gi');
const DARTS = new RegExp(words('darts'), 'i');
/**
 * A footballer at the darts, watching: a "Premier League star", an "ex-Premier
 * League ace", a "former England" player, a Premier League manager. Not
 * "champion" or "winner", which the players of the darts are.
 */
const FOOTBALLER_THERE = new RegExp(
  words(
    '(ex|former)[- ](premier league|england)|premier league (stars?|aces?|legends?|players?|icons?|hero(es)?|hard ?m[ae]n|midfielders?|strikers?|defenders?|goalkeepers?|boss(es)?|managers?|referees?)',
  ),
  'i',
);

/**
 * A headline of the darts, as `footballEvidence` should read it: without the
 * names the two sports share. `null` when it names no darts, or a footballer
 * there (T-2416: "Beau Greaves gets verdict on Premier League call-up after
 * World Darts Championship heroics", filed to both competitions and shown on
 * the news page).
 */
export function dartsHeadline(headline: string): string | null {
  if (!DARTS.test(headline) || FOOTBALLER_THERE.test(headline)) return null;
  return headline.replace(DARTS_SHARED, ' ');
}

/**
 * Other sports whose own events a headline can name (T-1833): polo,
 * wrestling, weightlifting and the rest of a general sports feed's sports.
 * Not futsal or beach soccer, which are football's family (D-321). Not
 * "handball" or "shooting" either: those are also football's words (the foul,
 * a team's shooting), so they count only in `OTHER_SPORT_EVENT_NAMES`' forms.
 */
export const OTHER_SPORT_EVENT_SPORTS: readonly string[] = [
  'polo',
  'water polo',
  'volleyball',
  'basketball',
  'wrestling',
  'weightlifting',
  'judo',
  'taekwondo',
  'karate',
  'badminton',
  'table tennis',
  'squash',
  'cricket',
  'field hockey',
  'ice hockey',
  'kabaddi',
  'athletics',
  'swimming',
  'cycling',
  'gymnastics',
  'archery',
  'fencing',
  'boxing',
  'netball',
  'baseball',
  'softball',
  'rowing',
  'chess',
];

/**
 * The events of a sport whose name is also a football word, in forms a
 * football headline does not use (review of PR #891): "Handball
 * Championship" ("World Handball Championship", "Asian Women's Handball
 * Championship"), "Shooting Championship", and the federations' own
 * initials, EHF, IHF and ISSF, in capitals. A handball in a World Cup
 * qualifier, a league table of handball decisions or a team's shooting stays.
 */
export const OTHER_SPORT_EVENT_NAMES: readonly string[] = [
  'handball championships?',
  'shooting championships?',
];

const OTHER_SPORT_EVENT = new RegExp(
  words(
    `(${OTHER_SPORT_EVENT_SPORTS.join('|')})( world| asian| european| african)? ` +
      '(championships?|world cup|asian cup|nations cup|league|grand prix|qualifiers?)' +
      `|${OTHER_SPORT_EVENT_NAMES.join('|')}`,
  ),
  'i',
);

/** The federations of those sports, in capitals only (T-1833). */
const OTHER_SPORT_FEDERATION = new RegExp(words('EHF|IHF|ISSF'));

/**
 * Whether a headline names another sport's own event -- "2026 Asian Women's
 * Handball Championship", "FIP World Polo Championship" (T-1833). Such a
 * story is left out even when it is filed to one of ours: the filing came
 * from the bare word "Championship" (our English Championship), so D-290's
 * exemption for a filed story does not apply. On production's 60 days it
 * named three filed stories, all handball or polo, and no football one.
 */
export function otherSportEventOf(headline: string): boolean {
  return OTHER_SPORT_EVENT.test(headline) || OTHER_SPORT_FEDERATION.test(headline);
}
