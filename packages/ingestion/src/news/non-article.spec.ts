import { describe, expect, it } from 'vitest';
import { NON_ARTICLE_RULES, nonArticleKind } from './non-article';

/**
 * Items that are not articles (T-1396, D-211). The headlines are as they
 * stood on the English news page of production on 2026-10-12.
 */
describe('nonArticleKind', () => {
  it.each([
    [
      'Liverpool vs Manchester City LIVE: Rayan Cherki adds third goal as City cruise to victory at Anfield',
      'live_ticker',
    ],
    ['Serie A Liveblog including Como-Roma, Sassuolo-Milan, Cagliari-Juventus', 'live_ticker'],
    ['Live updates: Kalen DeBoer speaks after Alabama’s Georgia loss', 'live_ticker'],
    ['Syracuse football at Virginia: Live score, updates', 'live_ticker'],
    ['Live Game Thread & Updates for Kansas Football vs. Utah Utes', 'live_ticker'],
    [
      'How to watch Liverpool v Manchester City as City return to action after guilty verdict',
      'watch_guide',
    ],
    ['Serie A: Where to watch Como vs. Roma on TV', 'watch_guide'],
    ['Serie A: Cagliari vs. Juventus – probable line-ups, where to watch on TV', 'watch_guide'],
    [
      'Courtwood vs Portarlington streaming and TV information for Laois Football Final',
      'watch_guide',
    ],
    ['Where to Stream Georgia vs. Alabama Football Game Online Free', 'watch_guide'],
    [
      'What TV channel is Boise State vs Fresno State football on? Streaming options, kickoff time',
      'watch_guide',
    ],
    [
      'Best Kalshi promo code CBSSPORTS55: Earn $55 bonus for Georgia-Alabama, Penn State-USC, college football',
      'betting_offer',
    ],
    [
      'Use DraftKings promo code to get $150 bonus bets by betting Georgia-Alabama, USC-Penn State, college football',
      'betting_offer',
    ],
    // T-1862: on the English news page of production on 2026-11-17.
    [
      'Football accumulator tips for Tuesday November 17: Back our Nations League acca at 8-1',
      'betting_offer',
    ],
    ['Arsenal vs Spurs prediction and betting tips', 'betting_offer'],
    ['Premier League best bets for the weekend', 'betting_offer'],
    ['Saturday acca: four picks at 12-1', 'betting_offer'],
    // T-2113 (qa-2026-11-28-01): stored on production between 10 and 12 December 2026.
    ['Sky Bet free bet offer: get £30 for Arsenal vs Wolves', 'betting_offer'],
    ['Bet Builder tip: back Haaland and Foden against Brentford', 'betting_offer'],
    ['Football Bet of the Day: Chelsea vs Everton', 'betting_offer'],
    ['Premier League bet-builder tips for the weekend', 'betting_offer'],
    ['Claim a free-bet when Liverpool score', 'betting_offer'],
    ['Best betting offers for Manchester derby', 'betting_offer'],
    ['William Hill sign-up offer for Spurs v Newcastle', 'betting_offer'],
    ['Paddy Power sign up offer: £20 in bonuses', 'betting_offer'],
    ['Villa vs Juventus: our bet tip at 5-2', 'betting_offer'],
    ['Five bet tips for the Champions League', 'betting_offer'],
  ])('%s is %s', (headline, kind) => {
    expect(nonArticleKind(headline)).toBe(kind);
  });

  it.each([
    // "Live" in a sentence, and words that merely contain "live".
    'College Football Week 6 Live Winners and Losers: Nebraska Can’t Capitalize on Matt Rhule’s Superpowers',
    'Liverpool counting the cost of £85m Richard Hughes transfer botch',
    'Real Madrid TV launches fresh criticism at referees as relationship reaches breaking point',
    'Oliver Glasner delivers verdict on a lively draw',
    'Chiesa earns first minutes of 2026-27 season for Liverpool in 3-0 Man City defeat',
    'Man City blow Liverpool away at Anfield – but was it all meaningless?',
    // Words that merely contain "acca", and a bet that is a figure of speech.
    'Accrington Stanley sign striker on loan',
    'Club 3 report 7 1f2e3acca5-90ab',
    'Arsenal’s best bet up front is Havertz, says Arteta',
    // T-2113: a ground and a league carry a bookmaker's name; a bet as a figure of speech.
    'Stoke City 2-1 Sunderland at the bet365 Stadium',
    'Bet365 Stadium to host Stoke’s FA Cup tie against Leeds',
    'Sky Bet Championship: Leeds go top after win at Coventry',
    'Sky Bet League One round-up: Bolton beat Wigan',
    'Free agent Pogba signs for Monaco on a bet that he stays fit',
    'Club sign up striker after offer accepted',
    'Betting firms face new rules on shirt sponsorship in the Premier League',
  ])('%s is an article', (headline) => {
    expect(nonArticleKind(headline)).toBeNull();
  });

  it('keeps the ticker label to its capitals', () => {
    const cased = NON_ARTICLE_RULES.filter((r) => r.caseSensitive);
    expect(cased.map((r) => r.kind)).toEqual(['live_ticker']);
    expect(nonArticleKind('Arsenal v Spurs LIVE!')).toBe('live_ticker');
    expect(nonArticleKind('Arsenal v Spurs live')).toBeNull();
    expect(nonArticleKind('PROMO CODE inside')).toBe('betting_offer');
  });
});
