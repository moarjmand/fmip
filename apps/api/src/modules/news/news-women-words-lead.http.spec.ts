import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PostgresNewsStore, type LinkRule } from './internal/news-store';
import { FIXTURE_WINDOW, MINIMUM_NAME_LENGTH } from './news-clustering.service';

/**
 * The women's words count only in a headline or a summary's first sentence,
 * and a men's word in the same text cancels them (T-2001, D-476 amended),
 * against the real schema. Every headline below stood in production's
 * removal plan of 2026-12-01 (runbook section 10); every summary is that
 * item's own, shortened where it says "...". Agência Brasil's summaries are
 * nearly the whole text and end with "Notícias relacionadas", which names
 * the women's game; its men's items carried the word at character 470 or
 * later. The articles are dated 2013-04-10 12:00 UTC, a day no other spec
 * writes news on.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const ENGLAND_COUNTRY = '00000000-0000-4000-8000-000000000101';
const PL_2025 = '00000000-0000-4000-8000-000000000302';
const REGULAR_SEASON = '00000000-0000-4000-8000-000000000401';
const FA_CUP = '00000000-0000-4000-8000-000000000204';
const CHAMPIONS_LEAGUE = '00000000-0000-4000-8000-000000000205';
const REAL_MADRID = '00000000-0000-4000-8000-000000000603';
const AT = '2013-04-10T12:00:00Z';
const RULE: LinkRule = {
  minimumKeyLength: MINIMUM_NAME_LENGTH,
  fixtureWindow: FIXTURE_WINDOW,
  persons: false,
};
/** Agência Brasil's related news, as its summaries end. */
const RELATED =
  ' Notícias relacionadas: CBF divulga calendário masculino para 2027 com pausa da Copa Feminina.' +
  ' São Paulo e Corinthians decidem campeão brasileiro feminino de 2026.';

const ids = {
  corinthians: randomUUID(),
  flamengo: randomUUID(),
  fluminense: randomUUID(),
  santos: randomUUID(),
  coritiba: randomUUID(),
  botafogo: randomUUID(),
  atleticoMg: randomUUID(),
  palmeiras: randomUUID(),
  cruzeiro: randomUUID(),
  barcelona: randomUUID(),
  oxford: randomUUID(),
  newcastle: randomUUID(),
  sunderland: randomUUID(),
  coppaItalia: randomUUID(),
};
const seeded = [FA_CUP, CHAMPIONS_LEAGUE, REAL_MADRID];
const fixtures: Record<string, string> = {};

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  "women's words in a summary's lead only (T-2001)",
  () => {
    let pool: Pool;
    let store: PostgresNewsStore;
    let source: string;
    const stories: string[] = [];

    /** An article placed as the news job places it; its links among ours. */
    async function filed(
      headline: string,
      summary: string | null,
    ): Promise<{ id: string; links: string[] }> {
      const { id } = await store.upsertArticle(
        source,
        randomUUID(),
        `https://lead.test/esportes/${randomUUID()}`,
      );
      await store.addVersion(id, 'pt-br', 1, {
        headline,
        summary,
        byline: null,
        published_at: AT,
      });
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

    const links = async (headline: string, summary: string | null): Promise<string[]> =>
      (await filed(headline, summary)).links;

    const sorted = (...list: string[]): string[] => [...list].sort();

    async function fixture(label: string, kickoff: string, home: string, away: string) {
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
      const teams: [string, string][] = [
        [ids.corinthians, 'Corinthians'],
        [ids.flamengo, 'Flamengo'],
        [ids.fluminense, 'Fluminense'],
        [ids.santos, 'Santos'],
        [ids.coritiba, 'Coritiba'],
        [ids.botafogo, 'Botafogo'],
        [ids.atleticoMg, 'Atlético-MG'],
        [ids.palmeiras, 'Palmeiras'],
        [ids.cruzeiro, 'Cruzeiro'],
        [ids.barcelona, 'Barcelona'],
        [ids.oxford, 'Oxford United'],
        [ids.newcastle, 'Newcastle United'],
        [ids.sunderland, 'Sunderland'],
      ];
      for (const [id, name] of teams) {
        await pool.query(
          `INSERT INTO team (id, country_id, name, kind, gender) VALUES ($1, $2, $3, 'club', 'men')`,
          [id, ENGLAND_COUNTRY, name],
        );
      }
      await pool.query(
        `INSERT INTO competition (id, country_id, name, kind, scope, gender)
         VALUES ($1, $2, 'Coppa Italia', 'cup', 'domestic', 'men')`,
        [ids.coppaItalia, ENGLAND_COUNTRY],
      );
      await fixture('coritibaBotafogo', '2013-04-09T22:00:00Z', ids.coritiba, ids.botafogo);
      await fixture('fluminenseSantos', '2013-04-11T22:00:00Z', ids.fluminense, ids.santos);
      const src = await pool.query<{ id: string }>(
        `INSERT INTO news_source (name, homepage_url, feed_url, kind, rights, language)
         VALUES ($1, 'https://lead.test', NULL, 'licensed', 'summary', 'pt-br') RETURNING id`,
        [`Lead ${randomUUID()}`],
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
      await pool.query(`DELETE FROM competition WHERE id = $1`, [ids.coppaItalia]);
      await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [all]);
      await pool.end();
    });

    it("files a men's story whose summary names the women's game only after its first sentence", async () => {
      // Agência Brasil, 2026-10-11 (9ce7a427): the related news names the
      // women's cup at character 925.
      const seedorf = await filed(
        'Corinthians anuncia Seedorf como novo técnico até dezembro de 2027',
        'O Corinthians anunciou neste domingo (11) a contratação do holandês Clarence Seedorf, de ' +
          '50 anos, como novo técnico do time masculino, até o fim da temporada de 2027. O treinador ' +
          'substituirá Fernando Diniz, demitido pelo clube na última quarta-feira (7) ...' +
          RELATED,
      );
      expect(seedorf.links).toEqual([ids.corinthians]);
      const { rows } = await pool.query<{ women: string[] }>(
        `SELECT news_womens_evidence($1) AS women`,
        [seedorf.id],
      );
      expect(rows[0]!.women).toEqual([]);
      // Agência Brasil, 2026-10-12 (641386f3).
      expect(
        await links(
          'Flamengo mantém a liderança do Brasileirão após rodada de clássicos',
          'A rodada do fim de semana do Campeonato Brasileiro separou diversos clássicos estaduais ' +
            'pelo Brasil, em um momento chave da competição. O Flamengo derrotou o Fluminense por 1 ' +
            'a 0 no Maracanã ...' +
            RELATED,
        ),
      ).toEqual([ids.flamengo]);
      // Agência Brasil, 2026-10-12 (19cb44ef): the match too.
      expect(
        await links(
          'Coritiba e Botafogo empatam e mantêm jejum de vitórias no Brasileirão',
          'O jogo entre Coritiba e Botafogo terminou empatado neste domingo, e os dois times seguem ' +
            'sem vencer no Campeonato Brasileiro. ...' +
            RELATED,
        ),
      ).toEqual(sorted(ids.coritiba, ids.botafogo, fixtures.coritibaBotafogo!));
      // Agência Brasil, 2026-10-18 (50070ea7).
      expect(
        await links(
          'Rádio Nacional transmite duelo Fluminense x Santos pelo Brasileirão',
          'A Rádio Nacional transmite neste sábado o duelo entre Fluminense e Santos, pela rodada do ' +
            'Campeonato Brasileiro masculino. ...' +
            RELATED,
        ),
      ).toEqual(sorted(ids.fluminense, ids.santos, fixtures.fluminenseSantos!));
      // Yahoo Sports, 2026-11 (3ca92b71): "women's" after the first sentence,
      // whose end the run-on "WFi.Steinar" does not make.
      expect(
        await links(
          'Steinar Pedersen On Dortmund, Norway, And The Champions League',
          'An interview with Steinar Pedersen, by Ben McFadyean for WFi.Steinar Pedersen is the ' +
            'Sporting Director of 5-time Norwegian champions Vålerenga. The former Right-back started ' +
            'with the women’s team i...',
        ),
      ).toEqual([CHAMPIONS_LEAGUE]);
      // Yahoo Sports (826f7a1e): Milan's youth sector, women's and men's.
      expect(
        await links(
          'THE WEEKEND SCHEDULE: COPPA ITALIA RETURNS',
          'Another busy weekend awaits the Rossoneri Youth Sector. After a narrow defeat to Roma, the ' +
            "Women's Primavera team travels to face Genoa in the Coppa Italia. The Men's Primavera team, " +
            'fresh off a convi...',
        ),
      ).toEqual([ids.coppaItalia]);
      // The Daily Star (c197cd8e): Mitre's ball; the first sentence is a
      // question, and "men's and women's game" is mixed.
      expect(
        await links(
          'Mitre has unveiled the ball for the FA Cup and launched a nationwide football pairs competition',
          'The What Do You Call It? competition, hosted by Tom Garratt and Olivia Buzaglo, will see ' +
            'teams of two compete to be crowned the nation’s top pairing in the men’s and women’s game.',
        ),
      ).toEqual([FA_CUP]);
      // Yahoo Sports (e3c76ccc): "La Liga f..." is "La Liga football" cut at 200
      // characters, not Liga F.
      expect(
        await links(
          'Today’s 5️⃣ top stories: Cristiano punished, Atleti-Real Madrid chaos',
          "Before a football-packed Saturday gets underway, here are the five stories you can't miss " +
            'to start your day... La Rosaleda: "Bryan [Zaragoza], drop dead" La Liga f...',
        ),
      ).toEqual([REAL_MADRID]);
    }, 60_000);

    it("cancels the women's words of a text that names the men's side too", async () => {
      // Written for the spec: both in the first sentence, and both in a headline.
      expect(
        await links(
          'Corinthians anuncia novo técnico',
          'O Corinthians anunciou o novo técnico do time masculino, enquanto o time feminino segue ' +
            'com Lucas Piccinato.',
        ),
      ).toEqual([ids.corinthians]);
      expect(
        await links('Brasileirão Feminino e Masculino: a rodada do Corinthians', null),
      ).toEqual([ids.corinthians]);
    });

    it('still keeps women’s football off the men’s side by its headline or its first sentence', async () => {
      // Agência Brasil, 2026-11-28 (d4aa17bf) and 2026-10-31: the women's
      // Copinha and Paulista by their own short names.
      expect(
        await links(
          'TV Brasil acompanha Corinthians x Atlético-MG pela Copinha F Petrobras',
          'A TV Brasil transmite ao vivo neste sábado (28/11) o duelo entre Corinthians e ' +
            'Atlético-MG, válido pela 2ª rodada do Grupo B da Copa São Paulo de Futebol Júnior ' +
            'Feminino, a Copinha F Petrobras 2026. ...',
        ),
      ).toEqual([]);
      expect(
        await links('Com virada, Corinthians bate Palmeiras na semi do Paulista F Sub-20', null),
      ).toEqual([]);
      // Agência Brasil, 2026-11-01: the women's Libertadores, in the lead
      // (written for the spec after it).
      expect(
        await links(
          'Com reação incrível, Cruzeiro bate Corinthians e leva Libertadores',
          'O Cruzeiro conquistou neste sábado a Copa Libertadores Feminina pela primeira vez ao ' +
            'vencer o Corinthians de virada. ...' +
            RELATED,
        ),
      ).toEqual([]);
      // Yahoo Sports, 2026-11-11 (a240f0d5): the Liga F Clásico.
      expect(
        await links(
          'Seven-goal Clásico keeps Barcelona five points clear',
          'Barcelona beat Real Madrid 7-0 in Liga F on Sunday, with Clàudia Pina scoring four goals ' +
            'to extend the Blaugrana’s perfect start and open a five-point lead at the top. The ' +
            'Guardian reported that mo...',
        ),
      ).toEqual([]);
      // Yahoo Sports, 2026-11-18 (1fb4d8a9): Real Madrid's women.
      expect(
        await links(
          '🚨 Confirmed Champions League line-ups for Real Madrid - Inter Milan',
          'Real Madrid host Inter Milan today at 18:45 at the Alfredo Di Stéfano Stadium in a crucial ' +
            "match on Matchday 5 of the UEFA Women's Champions League league phase. Sitting seventh...",
        ),
      ).toEqual([]);
      // The Canberra Times, 2026-11-18 (8084b02e): Fowler's City.
      expect(
        await links(
          'Tough night for Fowler as City rise in Champions League',
          "Manchester City have earned their second away win in the Women's Champions League as they " +
            'boosted their chances...',
        ),
      ).toEqual([]);
      // Yahoo Sports (f3bbc9fd, a6e3f267): the Women's FA Cup.
      expect(
        await links(
          'Oxford United cruise past Gwalia in FA Cup',
          'Southern Premier Division leaders Oxford United book their place in the third round of ' +
            "the Women's FA Cup as they cruise to win at Gwalia United.",
        ),
      ).toEqual([]);
      expect(
        await links(
          'FA CUP DRAW: Newcastle United and Sunderland handed away ties in the third round',
          'The top two clubs in Barclays WSL2, Newcastle United and Sunderland, will both face away ' +
            'ties in the third round of this season’s Women’s FA Cup.The third round draw was ...',
        ),
      ).toEqual([]);
    }, 60_000);

    it("reads a summary's first sentence, not after a number, a letter or an abbreviation", async () => {
      const { rows } = await pool.query<{ lead: string }>(
        `SELECT news_summary_lead(s) AS lead FROM unnest($1::text[]) WITH ORDINALITY AS t(s, o) ORDER BY o`,
        [
          [
            'Der 1. FC Köln spielt gegen die Frauen von Werder. Danach mehr.',
            'The U.S. women beat Spain 2-0 on Sunday. More follows.',
            'Short. Arsenal Women beat Chelsea Women 2-1 at the Emirates on Sunday. More.',
            'No sentence ends here at all',
          ],
        ],
      );
      expect(rows.map((r) => r.lead)).toEqual([
        'Der 1. FC Köln spielt gegen die Frauen von Werder.',
        'The U.S. women beat Spain 2-0 on Sunday.',
        'Short. Arsenal Women beat Chelsea Women 2-1 at the Emirates on Sunday.',
        'No sentence ends here at all',
      ]);
    });

    it('ends a sentence after a score and after a year, and not after an ordinal (T-2439)', async () => {
      const women = ' As mulheres jogam amanhã.';
      const first = [
        'Arsenal beat Chelsea at the Emirates 2-1.',
        'Bayern schlägt Dortmund im Topspiel mit 3:1.',
        'El Betis venció al Sevilla en el derbi 2 a 1.',
        'Botafogo won the title for the first time in 2025.',
      ];
      const { rows } = await pool.query<{ lead: string }>(
        `SELECT news_summary_lead(s) AS lead FROM unnest($1::text[]) WITH ORDINALITY AS t(s, o) ORDER BY o`,
        [
          [
            ...first.map((s) => s + women),
            'Am Samstag steigt schon der 8. Spieltag der Frauen. Danach mehr.',
            'Das Stadion fasst jetzt ca. 30000 Zuschauer im Oberrang. Danach mehr.',
          ],
        ],
      );
      expect(rows.map((r) => r.lead)).toEqual([
        ...first,
        'Am Samstag steigt schon der 8. Spieltag der Frauen.',
        'Das Stadion fasst jetzt ca. 30000 Zuschauer im Oberrang.',
      ]);
    });
  },
);
