import { describe, expect, it } from 'vitest';
import { cutHeadline, namesNothing } from './cut-headline';
import { notFootballOf, type NewsItemSignals } from './football-only';
import { nonArticleKind } from './non-article';

/** T-2264 (D-561). Every headline and address below was stored on production in December 2026. */
const LOKMAT = 'https://www.lokmattimes.com/football/';
const TRIBUNE = 'https://www.tribuneindia.com/news/sports/';

const CUT: [string, string | null][] = [
  [
    'point lead at Christmas as Premier League returns for festive fixtures',
    `${TRIBUNE}matchweek-17-preview-arsenal-aim-to-extend-6-point-lead-at-christmas-as-premier-league-returns-for-festive-fixtures/`,
  ],
  [
    'Premier League Matchweek 17 Preview: Arsenal Aim to Extend 6',
    `${LOKMAT}premier-league-matchweek-17-preview-arsenal-aim-to-extend-6-point-lead-at-christmas-a001-w01/`,
  ],
  [
    'man Aston Villa stun Chelsea with 2',
    `${TRIBUNE}premier-league-10-man-aston-villa-stun-chelsea-with-2-0-win/`,
  ],
  [
    'destroying" decline in grim Arsenal prediction (exclusive)',
    'https://www.sportsmole.co.uk/football/man-utd/news/exclusive-sheringham-slams-man-utds-soul-destroying-decline-before-arsenal_611552.html',
  ],
  [
    'topper Real Madrid outclass Arsenal 4',
    `${LOKMAT}uefa-champions-league-table-topper-real-madrid-outclass-arsenal-4-2-as-mbappe-shines-with-brace-a001-w01/`,
  ],
  [
    'Manchester United overcome Carrington protests to beat Coventry City 3',
    'https://example.test/sport/manchester-united-overcome-carrington-protests-to-beat-coventry-city-3-1',
  ],
  [
    'Green Lions roar again in 5',
    'https://guernseypress.com/sport/2026/11/16/green-lions-roar-again-in-5-1-win-over-east-grinstead',
  ],
  [
    'White brace punishes Chelsea as Forest prevail in five',
    'https://example.test/sport/white-brace-punishes-chelsea-as-forest-prevail-in-five-goal-thriller',
  ],
  // T-2394: the first half of a word, the other half in the address.
  [
    "Premier League: Joao Pedro's Hat",
    `${LOKMAT}premier-league-joao-pedros-hat-trick-powers-chelsea-to-3-1-win-over-coventry-city-a001-w01/`,
  ],
  [
    'AFC Champions League: Cristiano Ronaldo nets 987th goal, Al Nassr beats Al',
    `${TRIBUNE}afc-champions-league-cristiano-ronaldo-nets-987th-goal-al-nassr-beats-al-sadd-2-1/`,
  ],
  [
    'Inter Miami news: Luis Suarez issues contract update ahead of must',
    'https://www.sportsmole.co.uk/football/inter-miami/news/suarez-issues-inter-miami-contract-update-ahead-of-must-win-game_609933.html',
  ],
  [
    "Tottenham transfer news: Spurs willing to pay 'significant' fee to sign in",
    'https://www.sportsmole.co.uk/football/spurs/transfer-talk/news/spurs-willing-to-pay-significant-fee-to-sign-in-form-serie-a-forward_609576.html',
  ],
  [
    'Ireland win to serve up precious pot two and play',
    'https://www.rte.ie/sport/soccer/2026/1117/1599556-ireland-win-to-serve-up-precious-pot-two-and-play-off/',
  ],
  // The address says nothing here; the last word is enough.
  [
    'Conor Coady reduced to tears as supporters pay emotional tribute to ex',
    'https://www.liverpoolecho.co.uk/sport/football/football-news/conor-coady-reduced-tears-supporters-35025687',
  ],
  ["Court upholds Luis Rubiales's conviction for non", null],
  // Written for the spec, from the sample's addresses: a player's name, and a joined word.
  [
    'Manchester City weigh up a move for Rayan Ait',
    'https://example.test/sport/manchester-city-weigh-up-a-move-for-rayan-ait-nouri',
  ],
  [
    'Two players banned for betting and match',
    'https://example.test/sport/two-players-banned-for-betting-and-match-fixing',
  ],
];

const WHOLE: [string, string | null][] = [
  [
    'Matchweek 17 Preview: Arsenal aim to extend 6-point lead at Christmas as Premier League returns for festive fixtures',
    'https://www.devdiscourse.com/article/sports-games/4025755-matchweek-17-preview-arsenal-aim-to-extend-6-point-lead-at-christmas-as-premier-league-returns-for-festive-fixtures',
  ],
  [
    'talkSPORT tips - Best football bets and expert advice for Friday 11 December',
    'https://talksport.com/football/4759146/talksport-tips-best-football-bets-friday-11-december/',
  ],
  ["beIN Sports' plan to broadcast Ligue 1", 'https://www.europesays.com/3432901/'],
  [
    'Rennes beat AS Monaco 4-2 in Ligue 1',
    'https://www.straitstimes.com/sport/football/monaco-miss-chance-to-close-ligue-1-gap-after-4-2-defeat-by-rennes',
  ],
  [
    'PSG Open 11-Point Lead At Top After Securing 11th Straight Win In Ligue 1',
    'https://www.news18.com/sports/football/psg-open-11-point-lead-at-top-after-11th-straight-win-in-ligue-1-france-ws-l-10464482.html',
  ],
  [
    'Nicolas Jackson hits hat-trick as Aston Villa thrash Coventry 6-0',
    'https://www.lbc.co.uk/article/nicolas-jackson-hat-trick-aston-villa-thrash-coventry-6-0-premier-league-5HjdpMj_2/',
  ],
  [
    'AC Milan CEO Adriano Galliani elected president of Italian soccer at 82',
    'https://example.test/sport/adriano-galliani-elected-president-of-italian-soccer-at-82-2',
  ],
  [
    'La Liga: Four key takeaways from Spain’s Matchday 17',
    `${LOKMAT}la-liga-four-key-takeaways-from-spains-matchday-17-a001-w02/`,
  ],
  // Written for the spec, from the review: names that open in lower case, and a round's number.
  ['van Dijk signs new Liverpool deal', null],
  ['ex-Arsenal striker joins Lyon', null],
  ['al-Nassr held by Al-Fateh', null],
  ['adidas unveil World Cup ball', null],
  [
    'Rennes beat Monaco in Ligue 1',
    'https://example.test/sport/rennes-beat-monaco-in-ligue-1-match-report',
  ],
  [
    'Predicted line-ups for Gameweek 17',
    'https://example.test/sport/predicted-line-ups-for-gameweek-17-team-news',
  ],
  // T-2394: a headline shorter than its address, and first halves that are whole words.
  [
    'Prince William slams Premier League financial rules',
    'https://example.test/sport/prince-william-slams-premier-league-financial-rules-not-fit-for-purpose',
  ],
  [
    'The unbearable weight of being a Manchester United fan',
    'https://example.test/sport/the-unbearable-weight-of-being-a-manchester-united-fan-michael-carrick',
  ],
  ['Arsenal reach the FA Cup semi', 'https://example.test/sport/arsenal-reach-the-fa-cup-semi'],
  [
    'Spurs reach Carabao Cup semi',
    'https://example.test/sport/spurs-reach-carabao-cup-semi-with-win-over-fulham',
  ],
  [
    'Premier League table: Where do Man Utd stand?',
    'https://example.test/sport/where-do-man-utd-stand-in-the-race-for-europe',
  ],
  [
    'Where Arsenal stand',
    'https://example.test/sport/where-arsenal-stand-in-the-premier-league-table',
  ],
  [
    'Which players could Man Utd sell',
    'https://example.test/sport/which-players-could-man-utd-sell-out-of-favour-stars',
  ],
  [
    'Shakira takes brutal swipe at her ex',
    'https://example.test/sport/shakira-takes-brutal-swipe-at-her-ex_611002.html',
  ],
  [
    'Where the race for the Premier League stands',
    'https://example.test/sport/premier-league-winning-odds-where-the-race-stands',
  ],
  ['Neymar renews contract with boyhood club Santos through 2027', null],
  ['هواداران استقلال در دوحه', null],
];

describe('cutHeadline (T-2264, D-561)', () => {
  it.each(CUT)('is cut: %s', (headline, url) => {
    expect(cutHeadline(headline, url)).toBe(true);
  });

  it.each(WHOLE)('is whole: %s', (headline, url) => {
    expect(cutHeadline(headline, url)).toBe(false);
  });

  it('reads an address it cannot parse as saying nothing', () => {
    expect(cutHeadline('Villa stun Chelsea with 2', 'not a url with-2-0')).toBe(false);
  });
});

describe('what the lists leave out (T-2264, D-561)', () => {
  const item = (over: Partial<NewsItemSignals>): NewsItemSignals => ({
    headline: CUT[0]![0],
    summary: 'The Premier League returns with a packed festive schedule in Matchweek 17.',
    categories: [],
    feedUrl: null,
    url: CUT[0]![1],
    searched: true,
    filedTo: ['competition'],
    ...over,
  });

  it("leaves out a search's cut headline, filed or not", () => {
    expect(notFootballOf(item({}))).toBe('cut_headline');
    expect(notFootballOf(item({ filedTo: ['team', 'fixture'] }))).toBe('cut_headline');
  });

  it('leaves out a headline that names nothing, whoever wrote it (T-2416)', () => {
    for (const headline of [
      'Match Report & Highlights',
      'TV channel, live stream and kick',
      'Team News and Predicted Lineups',
      'Tips, odds and bet builder',
    ])
      for (const searched of [true, false])
        expect(
          notFootballOf(item({ headline, url: null, searched, filedTo: ['team'] })),
          headline,
        ).toBe('headline_names_nothing');
    for (const headline of [
      'Football latest news & gossip',
      'Who has qualified?',
      'Preview: Roma vs Sporting Lisbon',
      'Liverpool player ratings',
      'Toronto’s year in photos',
      'گزارش بازی',
      '',
    ])
      expect(namesNothing(headline), headline).toBe(false);
  });

  it("keeps a publisher's own feed as it writes its headlines", () => {
    expect(notFootballOf(item({ searched: false }))).toBeNull();
  });

  it('leaves out a shopping page, and keeps a page that only says "shop"', () => {
    const url =
      'https://www.derbytelegraph.co.uk/whats-on/shopping/premier-league-boxing-day-football-tv';
    const headline =
      "'Perfect for football' TV now £170 off as Boxing Day Premier League fixtures confirmed";
    expect(notFootballOf(item({ headline, url }))).toBe('shopping_section');
    const feature =
      'https://www.fourfourtwo.com/products-kit/may-i-present-the-perfect-football-shirt-sponsor';
    expect(
      notFootballOf(item({ headline: 'The perfect football shirt sponsor', url: feature })),
    ).toBeNull();
    const news = 'https://example.test/sport/football/player-opens-shopping-centre';
    expect(notFootballOf(item({ headline: 'Football star opens a shop', url: news }))).toBeNull();
  });

  it('knows a magazine advert by both its ends', () => {
    expect(nonArticleKind('Buy Women’s Football News - January 2027 edition')).toBe(
      'magazine_advert',
    );
    expect(nonArticleKind('Buy the hype: Arsenal are the real thing')).toBeNull();
    expect(nonArticleKind('Order restored at Celtic Park after crowd issue')).toBeNull();
    expect(nonArticleKind('Chelsea to buy striker in record January edition')).toBeNull();
  });
});
