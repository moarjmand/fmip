import { describe, expect, it } from 'vitest';
import { type FixtureFacts, clipProblem, titleScore } from './highlight-vetting';

const senior = (home: number, away: number): FixtureFacts => ({
  gender: 'men',
  ageGroup: 'senior',
  scores: [{ home, away }],
});

describe('a clip’s title against its match (T-2085)', () => {
  // The content editor's list of 2026-12-11 (cnt-2026-12-11-02): the videos'
  // own titles, and our results for the matches they were placed on.
  it.each([
    // The youth clips with no team mark are refused by their score.
    ['Highlights / UEFA Youth League: Sporting CP 2-1 LASK', senior(2, 3), 'score_differs'],
    ['ZOSTRIH / ŠK Slovan Bratislava U19 – Real Betis U19 1:2', senior(0, 2), 'youth_clip'],
    ['HIGHLIGHTS / VILLARREAL 6-1 SABAH FK / UYL', senior(4, 2), 'score_differs'],
    ['🔵 [REPLAY] OM LIVE MATCH / Le match #SCOOM 🎙️', senior(2, 5), 'not_highlights'],
    ['THE DERBY DEBRIEF / Millwall (A)', senior(4, 1), 'not_highlights'],
    [
      'FC BARCELONA 2 vs 1 MANCHESTER CITY / VLOG / Un Dia De Partit',
      senior(2, 1),
      'not_highlights',
    ],
    [
      'WARMING-UP 🔥 / Viking FK - Feyenoord / Champions League 26/27',
      senior(3, 2),
      'not_highlights',
    ],
    ['Pós-jogo | UEFA Champions League: AS Roma 0-0 Sporting CP', senior(0, 0), 'not_highlights'],
    [
      'GRAD BRAMEK! / Radość w szatni po meczu Radomiak Radom - Raków Częstochowa 0:5',
      senior(0, 5),
      'not_highlights',
    ],
    [
      'GOL DE CRISTIANO RONALDO / Al Faisaly 0-2 Al Nassr / Jornada 11 / SPL 2026',
      senior(1, 3),
      'score_differs',
    ],
    ['Highlights | Arsenal FC Women 3-0 Chelsea Women', senior(3, 0), 'women_clip'],
    ['América Femenil 2-0 Chivas Femenil', senior(2, 0), 'women_clip'],
    ['Barcelona (W) 4-0 Real Madrid (W) | Highlights', senior(4, 0), 'women_clip'],
    ['Brasil Sub-20 1-1 Argentina Sub-20', senior(1, 1), 'youth_clip'],
  ] as const)('%s: %s', (title, facts, problem) => {
    expect(clipProblem(title, facts)).toBe(problem);
  });

  it.each([
    // Production titles that are highlights (all 1,523 stored on 2026-12-11 read without a false refusal).
    [
      'Real Salt Lake vs. Vancouver Whitecaps FC | Full Match Highlights | 2026 Audi MLS Cup Playoffs',
      senior(0, 1),
    ],
    [
      'Sabah vs. Slavija Prag 2:0  // Golovi sa Utakmice // Liga Šampiona // SPORT KLUB',
      senior(2, 0),
    ],
    ['Pro League: Al-Faisaly vs Al-Nassr', senior(1, 3)],
    // The away side's channel names itself first.
    ['Torreense 1-2 Sunderland | Highlights', senior(2, 1)],
    // After extra time: the title may quote either result we hold.
    [
      'Highlights: Lyon 2-2 Lens (aet)',
      {
        gender: 'men',
        ageGroup: 'senior',
        scores: [
          { home: 1, away: 1 },
          { home: 2, away: 2 },
        ],
      },
    ],
    ['ملخص مباراة الهلال والاتحاد 3-2', senior(3, 2)],
    // rev-2026-12-11-07: highlights the first rules refused.
    ['HIGHLIGHTS & REACTION | Arsenal 2-1 Chelsea', senior(2, 1)],
    ['Highlights and post-match reaction', senior(2, 1)],
    ['Chelsea hang on to win at Villa Park', senior(1, 2)],
    ['City hold on for a draw', senior(1, 1)],
    ['Spotlight on Saka as Arsenal seal the win', senior(2, 0)],
    ['Bayern beat Leverkusen 4-3 on penalties', senior(1, 1)],
    ['Bayern 1-1 Leverkusen (4-3 pens) | Highlights', senior(1, 1)],
    ['Semi-final 1 - 2nd leg | Highlights', senior(2, 1)],
    ['Jornada 12 - 3 | Resumen', senior(2, 1)],
    ['Kick-off 10:15 | Highlights', senior(2, 1)],
    ['Agg 4-2 | Arsenal 2-1 PSG', senior(2, 1)],
    ['Youth Day celebration at the Emirates', senior(2, 1)],
    ['Academy graduate scores on debut | Highlights', senior(2, 1)],
  ] as [string, FixtureFacts][])('keeps %s', (title, facts) => {
    expect(clipProblem(title, facts)).toBeNull();
  });

  it('cannot tell another match with no score, a reaction piece, or a coach named alone', () => {
    // Left to the editorial desk's removal (audited): the title rules read words, not names (rule 1).
    expect(
      clipProblem(
        'FC Augsburg – 1. FC Union Berlin | Bundesliga, 7. Spieltag 2026/27',
        senior(2, 3),
      ),
    ).toBeNull();
    expect(clipProblem('Edin Terzić | Rayo Vallecano 0-5 Athletic Club', senior(0, 5))).toBeNull();
    expect(
      clipProblem(
        'Le Bris & Sadiki on Sunderland COME BACK victory in the Europa League',
        senior(1, 2),
      ),
    ).toBeNull();
  });

  it('compares no score when none is stored, and reads youth words only on a senior match', () => {
    expect(
      clipProblem('Home 5-0 Away', { gender: 'men', ageGroup: 'senior', scores: [] }),
    ).toBeNull();
    expect(
      clipProblem('UEFA Youth League: Home U19 2-1 Away U19', {
        gender: 'men',
        ageGroup: 'u19',
        scores: [{ home: 2, away: 1 }],
      }),
    ).toBeNull();
    expect(
      clipProblem("Women's Super League: Home 1-0 Away", {
        gender: 'women',
        ageGroup: 'senior',
        scores: [{ home: 1, away: 0 }],
      }),
    ).toBeNull();
    // With no facts, only the title's own words.
    expect(clipProblem('Home 5-0 Away')).toBeNull();
    expect(clipProblem('[REPLAY] Home v Away')).toBe('not_highlights');
  });

  it('reads a score, never a season, a date or a kick-off time', () => {
    expect(titleScore('Rayo Vallecano 0-5 Athletic Club / LaLiga 2026/27 J8')).toEqual([0, 5]);
    expect(titleScore('Slovan U19 – Betis U19 1:2')).toEqual([1, 2]);
    expect(titleScore('Lens 2 – 1 Lille')).toEqual([2, 1]);
    expect(titleScore('Season 2026-27 preview')).toBeNull();
    expect(titleScore('Kick-off 20:45, 2026-12-08')).toBeNull();
    expect(titleScore('Champions League 26/27')).toBeNull();
    expect(titleScore('10:00 build-up, then 3-1')).toEqual([3, 1]);
    expect(titleScore('Bayern beat Leverkusen 4-3 on penalties')).toBeNull();
    expect(titleScore('Bayern 1-1 Leverkusen (4-3 pens)')).toEqual([1, 1]);
    expect(titleScore('Semi-final 1 - 2nd leg')).toBeNull();
    expect(titleScore('Jornada 12 - 3')).toBeNull();
    expect(titleScore('Kick-off 10:15')).toBeNull();
    expect(titleScore('Agg 4-2 | Arsenal 2-1 PSG')).toEqual([2, 1]);
    expect(titleScore('Napoli-Inter 3-1')).toEqual([3, 1]);
    expect(titleScore('2-1 | Arsenal v Chelsea')).toBeNull();
  });
});
