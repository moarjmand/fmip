import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PostgresNewsStore, type LinkRule } from './internal/news-store';
import { FIXTURE_WINDOW, MINIMUM_NAME_LENGTH } from './news-clustering.service';

/**
 * Women's and youth football are not filed under men's senior teams,
 * competitions or matches (T-1996, D-476), against the real schema. Every
 * headline, summary and address below stood on production between
 * 2026-10-31 and 2026-11-29 (the architect's paper of 2026-11-30), filed
 * under the men's side named in the test; those written for the spec say so.
 * The articles are dated 2012-03-14 12:00 UTC, a day no other spec writes
 * news on, the fixtures placed around it.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const ENGLAND_COUNTRY = '00000000-0000-4000-8000-000000000101';
const PL_2025 = '00000000-0000-4000-8000-000000000302';
const REGULAR_SEASON = '00000000-0000-4000-8000-000000000401';
// The seed's catalogue: the men's competitions and clubs these stories name.
const PREMIER_LEAGUE = '00000000-0000-4000-8000-000000000201';
const CHAMPIONS_LEAGUE = '00000000-0000-4000-8000-000000000205';
const MAN_UTD = '00000000-0000-4000-8000-000000000601';
const LIVERPOOL = '00000000-0000-4000-8000-000000000602';
const REAL_MADRID = '00000000-0000-4000-8000-000000000603';
const ENGLAND = '00000000-0000-4000-8000-000000000606';
const AT = '2012-03-14T12:00:00Z';
const RULE: LinkRule = {
  minimumKeyLength: MINIMUM_NAME_LENGTH,
  fixtureWindow: FIXTURE_WINDOW,
  persons: false,
};

const ids = {
  manCity: randomUUID(),
  westHam: randomUUID(),
  spurs: randomUUID(),
  chelsea: randomUUID(),
  arsenal: randomUUID(),
  arsenalWomen: randomUUID(),
  barcelona: randomUUID(),
  alaves: randomUUID(),
  dortmund: randomUUID(),
  frankfurt: randomUUID(),
  leipzig: randomUUID(),
  france: randomUUID(),
  italy: randomUUID(),
  championship: randomUUID(),
};
const seeded = [PREMIER_LEAGUE, CHAMPIONS_LEAGUE, MAN_UTD, LIVERPOOL, REAL_MADRID, ENGLAND];
const REECE_JAMES = randomUUID();
const fixtures: Record<string, string> = {};

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  "women's and youth news links (T-1996)",
  () => {
    let pool: Pool;
    let store: PostgresNewsStore;
    let source: string;
    const stories: string[] = [];

    /** An article placed as the news job places it; its team, competition and match links among ours. */
    async function filed(
      headline: string,
      summary: string | null = null,
      url = `https://men.test/football/${randomUUID()}`,
      categories: string[] = [],
    ): Promise<{ id: string; links: string[] }> {
      const { id } = await store.upsertArticle(source, randomUUID(), url);
      await store.replaceCategories(id, categories);
      await store.addVersion(id, 'en', 1, { headline, summary, byline: null, published_at: AT });
      stories.push(await store.storyOf(id));
      await store.linkEntities(id, RULE);
      const { rows } = await pool.query<{ entity_id: string }>(
        `SELECT entity_id FROM article_entity WHERE article_id = $1`,
        [id],
      );
      const ours = [...Object.values(ids), ...Object.values(fixtures), ...seeded];
      return {
        id,
        links: rows
          .map((r) => r.entity_id)
          .filter((e) => ours.includes(e))
          .sort(),
      };
    }

    const links = async (...args: Parameters<typeof filed>): Promise<string[]> =>
      (await filed(...args)).links;

    const sorted = (...list: string[]): string[] => [...list].sort();

    async function evidence(id: string): Promise<{ women: string[]; youth: string[] }> {
      const { rows } = await pool.query<{ women: string[]; youth: string[] }>(
        `SELECT news_womens_evidence($1) AS women, news_youth_evidence($1) AS youth`,
        [id],
      );
      return rows[0]!;
    }

    async function fixture(
      label: string,
      kickoff: string,
      home: string,
      away: string,
    ): Promise<void> {
      const id = randomUUID();
      fixtures[label] = id;
      await pool.query(
        `INSERT INTO fixture (id, season_id, stage_id, round, kickoff_at, status)
         VALUES ($1, $2, $3, 'Matchday 1', $4, 'finished')`,
        [id, PL_2025, REGULAR_SEASON, kickoff],
      );
      await pool.query(
        `INSERT INTO fixture_participant (fixture_id, team_id, side)
         VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
        [id, home, away],
      );
    }

    beforeAll(async () => {
      pool = new Pool({ connectionString: DATABASE_URL });
      store = new PostgresNewsStore(pool);
      const teams: [string, string, 'club' | 'national', 'men' | 'women'][] = [
        [ids.manCity, 'Manchester City', 'club', 'men'],
        [ids.westHam, 'West Ham United', 'club', 'men'],
        [ids.spurs, 'Tottenham Hotspur', 'club', 'men'],
        [ids.chelsea, 'Chelsea', 'club', 'men'],
        [ids.arsenal, 'Arsenal', 'club', 'men'],
        [ids.arsenalWomen, 'Arsenal', 'club', 'women'],
        [ids.barcelona, 'Barcelona', 'club', 'men'],
        [ids.alaves, 'Deportivo Alavés', 'club', 'men'],
        [ids.dortmund, 'Borussia Dortmund', 'club', 'men'],
        [ids.frankfurt, 'Eintracht Frankfurt', 'club', 'men'],
        [ids.leipzig, 'RB Leipzig', 'club', 'men'],
        [ids.france, 'France', 'national', 'men'],
        [ids.italy, 'Italy', 'national', 'men'],
      ];
      for (const [id, name, kind, gender] of teams) {
        await pool.query(
          `INSERT INTO team (id, country_id, name, kind, gender) VALUES ($1, $2, $3, $4, $5)`,
          [id, ENGLAND_COUNTRY, name, kind, gender],
        );
      }
      // T-1843's aliases, as production holds them.
      await pool.query(
        `INSERT INTO entity_alias (entity_type, entity_id, alias, kind, source)
         VALUES ('team', $1, 'Man City', 'alias', 'test'),
                ('team', $2, 'West Ham', 'alias', 'test'),
                ('team', $3, 'Spurs', 'alias', 'test'),
                ('team', $4, 'Dortmund', 'alias', 'test')`,
        [ids.manCity, ids.westHam, ids.spurs, ids.dortmund],
      );
      await pool.query(
        `INSERT INTO competition (id, country_id, name, kind, scope, gender)
         VALUES ($1, $2, 'Championship', 'league', 'domestic', 'men')`,
        [ids.championship, ENGLAND_COUNTRY],
      );
      // The senior matches the youth and women's reports were filed under.
      await fixture('franceItaly', '2012-03-13T19:45:00Z', ids.france, ids.italy);
      await fixture('cityWestHam', '2012-03-15T15:00:00Z', ids.manCity, ids.westHam);
      await fixture('barcelonaAlaves', '2012-03-14T20:00:00Z', ids.barcelona, ids.alaves);
      await fixture('arsenalChelsea', '2012-03-14T17:30:00Z', ids.arsenal, ids.chelsea);
      // A men's player whose sister is on the list (review rev-2026-12-01).
      await pool.query(`INSERT INTO person (id, full_name) VALUES ($1, 'Reece James')`, [
        REECE_JAMES,
      ]);
      const src = await pool.query<{ id: string }>(
        `INSERT INTO news_source (name, homepage_url, feed_url, kind, rights, language)
         VALUES ($1, 'https://women-youth.test', NULL, 'licensed', 'summary', 'en') RETURNING id`,
        [`Women and youth ${randomUUID()}`],
      );
      source = src.rows[0]!.id;
    });

    afterAll(async () => {
      await pool.query(`DELETE FROM news_source WHERE id = $1`, [source]);
      if (stories.length > 0) {
        await pool.query(`DELETE FROM story WHERE id = ANY($1::uuid[])`, [stories]);
      }
      const matches = Object.values(fixtures);
      await pool.query(`DELETE FROM fixture_participant WHERE fixture_id = ANY($1::uuid[])`, [
        matches,
      ]);
      await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [matches]);
      const all = Object.values(ids);
      await pool.query(`DELETE FROM entity_alias WHERE entity_id = ANY($1::uuid[])`, [all]);
      await pool.query(`DELETE FROM competition WHERE id = $1`, [ids.championship]);
      await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [all]);
      await pool.query(`DELETE FROM person WHERE id = $1`, [REECE_JAMES]);
      await pool.end();
    });

    it('judges women’s and youth football once for an article, however many sides it names', async () => {
      // A ticker page of 65 versions naming 17 clubs asked both questions 17
      // times, each a read of every person per version: 19 minutes (T-2197).
      const { id, links: filedUnder } = await filed(
        'Chelsea, Barcelona and Borussia Dortmund wait for news',
        'Written for the spec.',
      );
      expect(filedUnder).toEqual(sorted(ids.chelsea, ids.barcelona, ids.dortmund));
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(`SET LOCAL track_functions = 'all'`);
        await client.query(`SELECT * FROM news_named_entities($1, $2, false)`, [
          id,
          MINIMUM_NAME_LENGTH,
        ]);
        const { rows } = await client.query<{ women: string; youth: string }>(
          `SELECT pg_stat_get_xact_function_calls('news_womens_evidence(uuid)'::regprocedure) AS women,
                  pg_stat_get_xact_function_calls('news_youth_evidence(uuid)'::regprocedure) AS youth`,
        );
        expect({ women: Number(rows[0]!.women), youth: Number(rows[0]!.youth) }).toEqual({
          women: 1,
          youth: 1,
        });
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    });

    it('keeps a man’s own surname from reading as a listed woman’s, by either of his names', async () => {
      // The same rule as Reece James below, through `known_as` (T-2197 reads the
      // two names apart); written for the spec.
      const known = randomUUID();
      await pool.query(
        `INSERT INTO person (id, full_name, known_as) VALUES ($1, 'Zzq Testperson', 'Colin Fowler')`,
        [known],
      );
      try {
        const story = await filed(
          'Fowler sends Chelsea top',
          'Colin Fowler scored twice while Mary Fowler watched from the stands.',
        );
        expect((await evidence(story.id)).women).toEqual([]);
        expect(story.links).toEqual([ids.chelsea]);
      } finally {
        await pool.query(`DELETE FROM person WHERE id = $1`, [known]);
      }
    });

    it('files no men’s side from a story that names only a women’s player or coach', async () => {
      // PerthNow and The Canberra Times, 2026-11-10: filed under the UEFA
      // Champions League. No word of D-215's list in either.
      const fowler = await filed(
        'Fowler helps Man City fly to Champions League win',
        "Mary Fowler has played a key role in Manchester City's first win of the Champions League competition...",
        'https://www.perthnow.com.au/sport/soccer/fowler-helps-man-city-fly-to-champions-league-win-c-20733213',
      );
      expect(fowler.links).toEqual([]);
      expect(await evidence(fowler.id)).toEqual({ women: ['name Mary Fowler'], youth: [] });
      const { rows } = await pool.query<{ words: boolean }>(
        `SELECT news_names_women($1) OR news_names_women($2) AS words`,
        [
          'Fowler helps Man City fly to Champions League win',
          "Mary Fowler has played a key role in Manchester City's first win",
        ],
      );
      expect(rows[0]!.words).toBe(false);

      // Yahoo Sports: struck by hand from the re-link plan of 2026-11-30.
      const ho = await filed(
        'Spurs full of confidence and belief off the back of big wins says Ho',
        'Tottenham Hotspur head coach Martin Ho says ... wins against Bristol City and Birmingham City',
        'https://www.yahoo.com/articles/spurs-full-confidence-belief-off-104600358.html',
      );
      expect(ho.links).toEqual([]);
      expect((await evidence(ho.id)).women).toEqual(['name Martin Ho']);

      // The Independent and Yahoo Sports, 2026-11-14: left in the applied plan.
      expect(
        await links('How Sonia Bompastor’s ruthless changes inspired Chelsea’s win over Man City'),
      ).toEqual([]);
    });

    it("reads the publisher's address path, never its host", async () => {
      // The Independent, 2026-11-07: filed under West Ham by the news job.
      const url =
        'https://www.independent.co.uk/sport/football/manchester-city-west-ham-wsl-results-chelsea-everton-shaw-bronze-b3081015.html';
      const shaw = await filed(
        'Khadija Shaw’s hat-trick leads dominant Man City to victory over West Ham',
        null,
        url,
      );
      expect(shaw.links).toEqual([]);
      expect((await evidence(shaw.id)).women).toEqual([
        'address /sport/football/manchester-city-west-ham-wsl-results-chelsea-everton-shaw-bronze-b3081015.html',
        'name Khadija Shaw',
      ]);
      // Written for the spec: the surname alone, so only the address speaks.
      const surname = await filed(
        'Shaw’s hat-trick leads dominant Man City to victory over West Ham',
        null,
        url,
      );
      expect(surname.links).toEqual([]);
      expect((await evidence(surname.id)).women).toEqual([
        'address /sport/football/manchester-city-west-ham-wsl-results-chelsea-everton-shaw-bronze-b3081015.html',
      ]);
      // The same headline at a men's address is the men's match.
      expect(
        await links(
          'Shaw’s hat-trick leads dominant Man City to victory over West Ham',
          null,
          'https://www.independent.co.uk/sport/football/manchester-city-west-ham-result-b3081016.html',
        ),
      ).toEqual(sorted(ids.manCity, ids.westHam, fixtures.cityWestHam!));
      // Yahoo's women's football under a basketball path still says "womens":
      // not the men's club, and the women's side this spec holds.
      expect(
        await links(
          'Arsenal head coach Slegers leaves by mutual consent',
          null,
          'https://www.yahoo.com/womens-college-basketball/articles/arsenal-head-coach-slegers-leaves-153538516.html',
        ),
      ).toEqual([ids.arsenalWomen]);
      // "frauen" after a catalogued team's name (Sportschau, 2026-11-01), and in
      // a directory (Sportschau, 2026-11-03; written for the spec with the
      // club of this spec).
      expect(
        await links(
          'Eintracht Frankfurt nach Elfmeterschießen in Nürnberg weiter',
          null,
          'https://www.sportschau.de/regional/hr/hr-eintracht-frankfurt-frauen-nach-elfmeterschiessen-in-nuernberg-weiter-100.html',
        ),
      ).toEqual([]);
      expect(
        await links(
          'RB Leipzig gegen Eintracht Frankfurt',
          null,
          'https://www.sportschau.de/video/kurzfassungen/uefa-champions-league-der-frauen-highlights-100/rb-leipzig-eintracht.html',
        ),
      ).toEqual([]);
      // Review rev-2026-12-01: other stories' slugs carry "women" and "frauen"
      // (written for the spec after the reviewer's examples): a crime story,
      // a board's quota, a racecourse's Ladies Day.
      expect(
        await links(
          'Arsenal star charged after an incident in north London',
          null,
          'https://www.dailymail.co.uk/sport/football/article-1/Arsenal-star-charged-two-women.html',
        ),
      ).toEqual([ids.arsenal]);
      expect(
        await links(
          'Eintracht Frankfurt: Frauenquote im Präsidium beschlossen',
          null,
          'https://www.sportschau.de/fussball/frauen-quote-im-praesidium-eintracht-100.html',
        ),
      ).toEqual([ids.frankfurt]);
      expect(
        await links(
          'Chelsea squad enjoy a day at the races',
          'The players were guests at Ladies Day at Aintree.',
          'https://men.test/football/chelsea-squad-at-aintree-ladies-day',
        ),
      ).toEqual([ids.chelsea]);
      // A host is never read; "woman" in the singular is no marker.
      const { rows } = await pool.query<{ host: boolean; woman: boolean; query: boolean }>(
        `SELECT news_womens_address('https://womens.example.com/football/arsenal-win') AS host,
                news_womens_address('https://x.test/football/first-woman-referee') AS woman,
                news_womens_address('https://x.test/football/arsenal-win?utm_campaign=womens') AS query`,
      );
      expect(rows[0]).toEqual({ host: false, woman: false, query: false });
    });

    it("reads the publisher's own category", async () => {
      // Sportschau, 2026-11-15: no word, no name; only its category says it.
      expect(
        await links(
          'Eintracht Frankfurt zerlegt RB Leipzig',
          null,
          'https://www.sportschau.de/regional/hr/hr-schuetzenfest-eintracht-frankfurt-zerlegt-rb-leipzig-100.html',
          ['Fußball', 'Google Pixel Frauen-Bundesliga'],
        ),
      ).toEqual([]);
      // Written for the spec: the same words under the men's league.
      expect(
        await links('Eintracht Frankfurt zerlegt RB Leipzig', null, undefined, [
          'Fußball',
          'Bundesliga',
        ]),
      ).toEqual(sorted(ids.frankfurt, ids.leipzig));
    });

    it("judges competitions as teams: the Women's Champions League is not the men's", async () => {
      // The Independent, 2026-11-12: filed under the UEFA Champions League.
      expect(
        await links(
          'Arsenal earn impressive Women’s Champions League draw at reigning champions Barcelona',
        ),
      ).toEqual([ids.arsenalWomen]);
      // Written for the spec: the men's competition, the men's clubs.
      expect(
        await links(
          'Arsenal earn impressive Champions League draw at reigning champions Barcelona',
        ),
      ).toEqual(sorted(CHAMPIONS_LEAGUE, ids.arsenal, ids.barcelona));
      // The Guardian, 2026-11-12: "WCL" in capitals, at an address without
      // the evidence (written for the spec).
      expect(
        await links('Arsenal dig deep to earn WCL draw in face of Barcelona dominance'),
      ).toEqual([ids.arsenalWomen]);
      // Yardbarker, 2026-11-22: filed under the Championship.
      expect(await links('Kansas City Current win 2026 NWSL Championship')).toEqual([]);
      expect(
        await links('Championship title race: five clubs in the hunt for automatic promotion'),
      ).toEqual([ids.championship]);
    });

    it('files no senior national team, match or competition from youth football', async () => {
      // Yahoo Sports, 2026-11-13: filed under France v Italy of 2026-11-12.
      const u21 = await filed('U21 | France 1-2 Italy: Camarda and Lipani secure another victory');
      expect(u21.links).toEqual([]);
      expect((await evidence(u21.id)).youth).toEqual(['age-group label']);
      // Written for the spec: the senior report is the senior match's.
      expect(await links('France 1-2 Italy: Camarda and Lipani secure another victory')).toEqual(
        sorted(ids.france, ids.italy, fixtures.franceItaly!),
      );
      // Yahoo Sports, 2026-11-16: filed under France.
      const dowman = await filed("Dowman's late winner as England Under-21s beat France");
      expect(dowman.links).toEqual([]);
      expect((await evidence(dowman.id)).youth).toEqual(['side with an age group']);
      // Yahoo Sports, 2026-11-26: filed under Italy.
      expect(await links('U17 World Cup: Italy maintain perfect record with 3-1 victory')).toEqual(
        [],
      );
      // EUROPE SAYS, 2026-11-17: filed under the Championship.
      expect(
        await links(
          'Greece U21 vs Iceland U21: UEFA U21 Championship Qualification stats & head-to-head',
        ),
      ).toEqual([]);
      // Yahoo Sports, 2026-11-24: filed under the Premier League; the club stays.
      expect(await links('Arsenal learn u18 Premier League Cup quarter-final draw')).toEqual([
        ids.arsenal,
      ]);
      // Yahoo Sports, 2026-11-24: Dortmund's under-19s are not Dortmund.
      expect(
        await links('Arsenal 14yo Munoz shines in 2-goal comeback win over Dortmund u19s'),
      ).toEqual([ids.arsenal]);
      // Written for the spec: Premier League 2 as the competition's name; the
      // clubs stay, the senior league and the senior match do not.
      const pl2 = await filed('Arsenal beat Chelsea in Premier League 2');
      expect(pl2.links).toEqual(sorted(ids.arsenal, ids.chelsea));
      expect((await evidence(pl2.id)).youth).toEqual(['youth competition']);
      // Written for the spec: a label with the match's kind.
      expect(await links('U21 Friendly | France 2-2 Italy: a late equaliser')).toEqual([]);
    });

    it('keeps a senior story whose age group is a count, a ranking or a record (review rev-2026-12-01-01)', async () => {
      // The reviewer's examples: each is the senior league's, and the ones
      // about Arsenal v Chelsea are the senior match's.
      expect(await links('Haaland hits 20 goals in under 20 Premier League games')).toEqual([
        PREMIER_LEAGUE,
      ]);
      expect(await links('Arsenal eight points clear with under 20 league games to go')).toEqual([
        ids.arsenal,
      ]);
      expect(await links('Premier League: 2 things we learned from Arsenal v Chelsea')).toEqual(
        sorted(PREMIER_LEAGUE, ids.arsenal, ids.chelsea, fixtures.arsenalChelsea!),
      );
      expect(await links('Ranking the best under-21 Premier League stars this season')).toEqual([
        PREMIER_LEAGUE,
      ]);
      expect(
        await links('Under-23 Premier League record for Saka as Arsenal beat Chelsea'),
      ).toEqual(sorted(PREMIER_LEAGUE, ids.arsenal, ids.chelsea, fixtures.arsenalChelsea!));
      expect(await links('Under 20 seconds: the fastest goals in Premier League history')).toEqual([
        PREMIER_LEAGUE,
      ]);
      expect(await links('Arsenal go Premier League 2 points clear')).toEqual(
        sorted(PREMIER_LEAGUE, ids.arsenal),
      );
      const { rows } = await pool.query<{ kind: string | null; side: boolean }>(
        `SELECT news_youth_kind(h) AS kind, news_youth_side(h) AS side
           FROM unnest($1::text[]) AS h`,
        [
          [
            'Haaland hits 20 goals in under 20 Premier League games',
            'Premier League: 2 things we learned from Arsenal v Chelsea',
            'Ranking the best under-21 Premier League stars this season',
            'Under-23 Premier League record for Saka as Arsenal beat Chelsea',
            'Under 20 seconds: the fastest goals in Premier League history',
            'Arsenal go Premier League 2 points clear',
          ],
        ],
      );
      expect(rows.every((r) => r.kind === null && r.side === false)).toBe(true);
    });

    it("keeps a club's academy with the club, and an age group that is no youth side or competition", async () => {
      // Yahoo Sports, 2026-11-16 and 2026-10-31: filed rightly.
      expect(
        await links(
          'Real Madrid academy talent raises eyebrows at Valdebebas with impressive performances',
        ),
      ).toEqual([REAL_MADRID]);
      expect(
        await links(
          'Confirmed: Barcelona starting lineup against Deportivo Alavés – academy product debuts',
        ),
      ).toEqual(sorted(ids.barcelona, ids.alaves, fixtures.barcelonaAlaves!));
      // Yahoo Sports, 2026-11-07 and 2026-11-06.
      expect(await links('3 Arsenal players get senior Spain calls, 1 in u21 squad')).toEqual([
        ids.arsenal,
      ]);
      const record = await filed(
        'Lamine Yamal takes Mbappé’s Champions League under-20 scoring record as Barça beat Villa 3-0',
      );
      expect(record.links).toEqual([CHAMPIONS_LEAGUE]);
      expect(await evidence(record.id)).toEqual({ women: [], youth: [] });
      // Written for the spec: a youth side as a player's description is no
      // youth match; the senior match keeps its teams and itself.
      const star = await filed('France beat Italy 2-1 as Arsenal’s England U21 star impresses');
      expect(star.links).toEqual(sorted(ids.arsenal, ids.france, ids.italy, fixtures.franceItaly!));
      expect(await evidence(star.id)).toEqual({ women: [], youth: [] });
    });

    it("still files a men's story that names a woman or shares a women's coach's surname", async () => {
      // "woman" in the singular, in the summary and the address (written for
      // the spec after the paper's negative case).
      expect(
        await links(
          'Rebecca Welch to referee Man City v West Ham',
          'Welch will become the first woman to referee a match between the two clubs this weekend.',
          'https://men.test/football/rebecca-welch-first-woman-referee-man-city-west-ham',
        ),
      ).toEqual(sorted(ids.manCity, ids.westHam, fixtures.cityWestHam!));
      // A surname alone is never on the list: Luke Shaw, Robbie Fowler, and
      // Graham Potter beside the list's Jo Potter (written for the spec).
      expect(await links('Luke Shaw ruled out of Manchester United’s trip to Liverpool')).toEqual(
        sorted(MAN_UTD, LIVERPOOL),
      );
      expect(await links('Robbie Fowler: Liverpool must keep faith in their manager')).toEqual([
        LIVERPOOL,
      ]);
      expect(
        await links(
          'Potter: West Ham must be at their best against Chelsea',
          'West Ham head coach Graham Potter says his side must be at their best against Chelsea.',
        ),
      ).toEqual(sorted(ids.westHam, ids.chelsea));
      // Review rev-2026-12-01: a listed name in a summary counts only where
      // she is the subject. Her brother's story is the men's (the catalogue
      // holds Reece James), and so is a story she only watched (written for
      // the spec).
      const brother = await filed(
        'Reece James back for Chelsea against Arsenal',
        'The defender, whose sister Lauren James also plays for the club, returns from injury.',
      );
      expect(brother.links).toEqual(sorted(ids.arsenal, ids.chelsea, fixtures.arsenalChelsea!));
      expect((await evidence(brother.id)).women).toEqual([]);
      expect(
        await links(
          'Arsenal beat Chelsea in a thriller',
          'Emma Hayes was among the crowd as Arsenal came from behind.',
        ),
      ).toEqual(sorted(ids.arsenal, ids.chelsea, fixtures.arsenalChelsea!));
      // Her own story is women's football: no men's club (the women's Arsenal
      // this spec holds is filed).
      expect(
        await links(
          'Lauren James inspires Chelsea against Arsenal',
          'Lauren James scored twice for Chelsea.',
        ),
      ).toEqual([ids.arsenalWomen]);
      // And by the summary where the headline writes only her surname.
      expect(
        await links('James inspires Chelsea against Arsenal', 'Lauren James scored twice.'),
      ).toEqual([ids.arsenalWomen]);
    });

    it('holds the list to full names with a role and a source', async () => {
      const { rows } = await pool.query<{ n: string; single: string }>(
        `SELECT count(*)::text AS n,
                count(*) FILTER (WHERE key !~ ' ')::text AS single
           FROM news_womens_name`,
      );
      expect(Number(rows[0]!.n)).toBeGreaterThan(100);
      expect(rows[0]!.single).toBe('0');
      await expect(
        pool.query(
          `INSERT INTO news_womens_name (name, role, source) VALUES ('Shaw', 'player', 'spec')`,
        ),
      ).rejects.toThrow(/news_womens_name_full/);
      // A double-barrelled surname alone is a surname too (review nit).
      await expect(
        pool.query(
          `INSERT INTO news_womens_name (name, role, source) VALUES ('Beever-Jones', 'player', 'spec')`,
        ),
      ).rejects.toThrow(/news_womens_name_full/);
      await expect(
        pool.query(
          `INSERT INTO news_womens_name (name, role, source) VALUES ('Jane Doe', 'fan', 'spec')`,
        ),
      ).rejects.toThrow(/news_womens_name_role/);
    });
  },
);
