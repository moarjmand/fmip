import { readFileSync } from 'node:fs';
import { EN } from '@/i18n/messages';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The separation guard, on the surfaces (T-133, CLAUDE.md rule 6).
 *
 * `packages/contracts/src/three-products.spec.ts` guards the shapes. This
 * guards the place the three actually meet a reader: a match centre that shows
 * the model's forecast, the founder's analysis and the community consensus, all
 * three on one page. (The consensus arrived in T-134/T-135; until then this
 * file guarded two products and waited for the third.)
 *
 * The failure it is written against is not malice, it is convenience. Somebody
 * wants one `PredictionPanel` that takes "a prediction" and a `source` prop, and
 * the day it lands the reader can no longer tell which of the three they are
 * looking at. These tests fail on the first step towards that, while it is still
 * one commit to undo.
 */

const COMPONENTS = __dirname;

function source(file: string): string {
  return readFileSync(join(COMPONENTS, file), 'utf8');
}

describe('the three products stay three on the page', () => {
  it('renders each with a component that can only render that one', () => {
    // `FounderAnalysisPanel` takes a founder analysis. It has no branch for a
    // forecast, no `source` prop, and no way to be handed one.
    const founder = source('founder-analysis.tsx');
    expect(founder).not.toMatch(/ForecastVersion|ModelProbabilities|ForecastVersionsResponse/);
    expect(founder).not.toMatch(/source\s*[:?]/);

    const forecast = source('forecast-panel.tsx');
    expect(forecast).not.toMatch(/FounderAnalysis/);

    // The community panel is the one with a live temptation: blueprint 4.2 asks
    // it to compare with the model, so it has a reason to reach for a forecast
    // type. It must not — the comparison takes plain numbers the page pulled
    // out, so the panel can render a difference and cannot render a forecast.
    const community = source('community-consensus.tsx');
    expect(community).not.toMatch(/ForecastVersion|ModelProbabilities|FounderAnalysis/);
    expect(community).not.toMatch(/source\s*[:?]/);
  });

  it('never lets one panel take whichever product it is given', () => {
    for (const file of ['founder-analysis.tsx', 'forecast-panel.tsx', 'community-consensus.tsx']) {
      const text = source(file);
      // A union of the three as a prop is the compact way to build the thing
      // rule 6 forbids.
      expect(text).not.toMatch(/'model'\s*\|\s*'founder'/);
      expect(text).not.toMatch(/'founder'\s*\|\s*'community'/);
      expect(text).not.toMatch(/kind:\s*'forecast'\s*\|/);
    }
  });

  it('hands the founder’s and the community’s panels the ninety minutes’ score (T-2415, D-647)', () => {
    const page = source('../app/[locale]/match/[id]/page.tsx');
    for (const panel of ['FounderAnalysisPanel', 'CommunityForecastPanel']) {
      const props = new RegExp(`<${panel}\\b[\\s\\S]*?\\n\\s*/>`).exec(page)?.[0] ?? '';
      expect(props, panel).toContain('result={ninety?.final ?? null}');
      expect(props, panel).toContain('pastNinety={pastNinety}');
    }
  });

  it('labels the founder panel as one person’s view, so a reader cannot mistake it', () => {
    // Attribution is not decoration here. The blueprint asks that each entry be
    // signed personally, and the signature is also what separates it from the
    // model on a page that shows both.
    const founder = source('founder-analysis.tsx');
    // The sentence lives in the catalogue (T-1307); the panel names its key.
    expect(founder).toContain('message="analysis.founder.notOthers"');
    const en = JSON.parse(
      readFileSync(join(COMPONENTS, '..', 'i18n', 'catalogues', 'en.json'), 'utf8'),
    ) as Record<string, string>;
    expect(en['analysis.founder.notOthers']).toContain(
      'Not the statistical model, and not the community',
    );
    expect(founder).toMatch(/data-testid="founder-signature"/);
  });

  it('keeps the match centre rendering them as separate sections', () => {
    const page = readFileSync(
      join(COMPONENTS, '..', 'app', '[locale]', 'match', '[id]', 'page.tsx'),
      'utf8',
    );
    // Both present, each with its own component. If one ever renders the other's
    // data, this is where it would show up first.
    expect(page).toContain('<FounderAnalysisPanel');
    expect(page).toContain('<ForecastPanel');
    expect(page).toContain('<CommunityForecastPanel');
    expect(page).not.toMatch(/<PredictionPanel/);
    // The Summary's opening card (T-1497) is the model's alone: the founder
    // and the community follow it as their own voices, from their own files.
    expect(page).toContain('<ForecastReality');
    const card = readFileSync(
      join(COMPONENTS, '..', 'app', '[locale]', 'match', '[id]', 'forecast-reality.tsx'),
      'utf8',
    );
    const code = card.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[\r\n])\s*\/\/.*/g, '$1');
    expect(code).not.toMatch(/founder|community|consensus/i);
  });

  it('keeps the homepage’s "three forecasts" three lanes from three files (T-1382)', () => {
    // The front page shows the three side by side for the day's biggest match,
    // which is the second place a single "prediction" box would be tempting.
    const front = source('home-front.tsx');
    expect(front).toContain('<ModelVoice');
    expect(front).toContain('<FounderAnalysisBrief');
    expect(front).toContain('<CommunityPicksBrief');
    expect(front).toContain('<ThreeProductsNote');
    expect(front).not.toMatch(/'model'\s*\|\s*'founder'|'founder'\s*\|\s*'community'/);
    // Each brief lives with its own product's components, so the guards above cover it.
    expect(source('founder-analysis.tsx')).toContain('export function FounderAnalysisBrief');
    expect(source('community-consensus.tsx')).toContain('export function CommunityPicksBrief');
  });

  it('keeps the matches page’s three products in their own places (T-1496, T-1519)', () => {
    // The old Predictions page put all three under one heading (blueprint
    // 2.1), the page rule 6 was written for. Since D-268 and D-269 they meet
    // on the matches page instead: the model's percentages in each row, the
    // reader's pick and the community's split in the preview, the founder's
    // analysis in its own section. Each still from its own component and
    // endpoint, and nothing that takes whichever product it is handed.
    const dir = join(COMPONENTS, '..', 'app', '[locale]', 'scores');
    const page = readFileSync(join(dir, 'page.tsx'), 'utf8');
    const preview = readFileSync(join(dir, 'match-preview.tsx'), 'utf8');
    const analysis = readFileSync(join(dir, 'matches-analysis.tsx'), 'utf8');
    for (const text of [page, preview, analysis]) {
      expect(text).not.toMatch(/<PredictionList|<ProductList|<PredictionRow/);
      expect(text).not.toMatch(/source:\s*'(model|founder|community)'/);
    }

    // The model's figures and the community's split from their own batches.
    expect(page).toContain('fetchForecastSummaries');
    expect(page).toContain('fetchConsensusList');
    expect(page).toContain('fetchFounderFeed');

    // The preview: the model's bar in its own block, the pick the community's
    // own control with its split, side by side and never one figure.
    expect(preview).toContain('<ForecastBar');
    expect(preview).toContain('<PickControl');
    expect(preview).toContain('<ModelBox');
    expect(preview).toContain('<CommunitySplit');
    expect(source('forecast-bar.tsx')).not.toMatch(/CommunitySplit|Consensus|PickControl/);

    // The founder's analysis in the founder's voice, and nothing else in it.
    expect(analysis).toContain('<FounderVoice');
    expect(analysis).toContain('<FounderAnalysisFeed');
    expect(analysis).not.toMatch(/Forecast(Bar|Summary)|Consensus|CommunitySplit|PickControl/);
    expect(page).toContain('<MatchesAnalysis');
  });

  it('keeps the scores card two lines from two components (T-940)', () => {
    // The card is the smallest place the model and the community meet, which
    // makes one "prediction" line with a source label the tempting design.
    const forecast = source('score-card-forecast.tsx');
    const community = source('score-card-community.tsx');
    expect(forecast).not.toMatch(/CardCommunity|Consensus|FounderAnalysis/);
    expect(community).not.toMatch(
      /CardForecast|ForecastSummary|ModelProbabilities|FounderAnalysis/,
    );
    for (const text of [forecast, community]) {
      expect(text).not.toMatch(/source\s*[:?]/);
      expect(text).not.toMatch(/'model'\s*\|\s*'community'/);
    }
    // Each line names whose it is: the words are the catalogue's (T-1303),
    // so the file names the keys and the English says it.
    expect(forecast).toContain("m['scores.card.model.label']");
    expect(EN['scores.card.model.label']).toBe('Model forecast:');
    expect(forecast).toContain("m['scores.card.model.version']");
    expect(EN['scores.card.model.version']).toContain('the statistical model');
    expect(community).toContain("m['scores.card.community.label']");
    expect(EN['scores.card.community.label']).toBe('Community predictions:');
    expect(community).toContain("p['scores.card.community.sample']");
    expect(EN['scores.card.community.sample'].other).toContain('not the model');

    const card = source('score-card.tsx');
    expect(card).toContain('<CardForecastSummary');
    expect(card).toContain('<CardCommunityTotals');
    expect(card).not.toMatch(/<PredictionLine|<ProductLine/);

    // Three maps the page fills from three endpoints, never one of both.
    const lib = readFileSync(join(COMPONENTS, '..', 'lib', 'score-card-products.ts'), 'utf8');
    expect(lib).not.toMatch(/function (average|blend|merge|combine)/);
    expect(lib).toMatch(/forecast: Record<string, CardForecast>/);
    expect(lib).toMatch(/community: Record<string, CardCommunity>/);
  });

  it('shows the model alone on a match story and names the other two, never as one figure (T-941, T-1741)', () => {
    // The story's predictions card (D-362) draws the model's bar. That makes
    // it the next place a founder's call or the community's split would be
    // "one more row", so the card cannot be handed either: it takes a state
    // for each (is there one or not) and nothing they said or counted.
    const card = source('story-predictions.tsx');
    const code = card.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[\r\n])\s*\/\/.*/g, '$1');
    expect(code).toContain('<ModelBox');
    expect(code).toContain('<ForecastBar');
    expect(code).toContain("export type StoryFounder = 'published' | 'none' | 'unreachable';");
    expect(code).toContain(
      "export type StoryCommunity = 'published' | 'below_floor' | 'unreachable';",
    );
    expect(code).not.toMatch(
      /FounderAnalysis|FounderOutcome|CommunityConsensus|ConsensusResponse|CardCommunity|CommunitySplit/,
    );
    expect(code).not.toMatch(/bg-community|text-community|bg-founder|text-founder/);
    expect(code).not.toMatch(/'model'\s*\|\s*'founder'|'founder'\s*\|\s*'community'/);
    // Each of the two is a sentence of its own, to its own section of the match page.
    expect(code).toContain('#analysis');
    expect(code).toContain('#community');
    expect(code).toContain('testId="story-model"');
    // The old links file holds no product any more.
    expect(source('story-links.tsx')).not.toMatch(
      /ForecastVersion|ForecastSummary|CommunityConsensus|FounderAnalysis/,
    );
    // The page asks each product's own endpoint and hands the card states.
    const story = readFileSync(
      join(COMPONENTS, '..', 'app', '[locale]', 'news', 'story', '[id]', 'page.tsx'),
      'utf8',
    );
    expect(story).toContain('fetchForecastSummaries([fixtureId])');
    expect(story).toContain('fetchFounderAnalysis(fixtureId)');
    expect(story).toContain('fetchConsensus(fixtureId)');
    expect(story).toMatch(/founder: !reads\.founder\.ok\s+\? 'unreachable'/);
    expect(story).toMatch(/community: !reads\.consensus\.ok\s+\? 'unreachable'/);
  });

  it('gives the three their own voices and bars, none of which can be handed another product (T-1388, T-1509)', () => {
    // The voices: three components, no prop that chooses a product. A `Voice`
    // taking `kind: 'model' | 'founder' | 'community'`, as the Design System's
    // reference is written, is the shortcut.
    const lanes = source('voices.tsx');
    for (const name of ['ModelVoice', 'FounderVoice', 'CommunityVoice']) {
      expect(lanes).toContain(`export function ${name}(`);
    }
    expect(lanes).not.toMatch(/'model'\s*\|\s*'founder'|'founder'\s*\|\s*'community'/);
    // Code only: the file's prose argues about products and lanes at length.
    const code = lanes.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[\r\n])\s*\/\/.*/g, '$1');
    expect(code).not.toMatch(/\b(source|product|lane|kind)\s*[:?]/);
    // Each panel stands in its own voice.
    expect(source('forecast-panel.tsx')).toContain('<ModelVoice');
    expect(source('founder-analysis.tsx')).toContain('<FounderVoice');
    const page = readFileSync(
      join(COMPONENTS, '..', 'app', '[locale]', 'match', '[id]', 'page.tsx'),
      'utf8',
    );
    expect(page).toContain('<CommunityVoice');
    expect(page).toContain('<ThreeProductsNote');
    // The model's bar draws the model only, in the model's colour; the
    // community's spread has its own bar in its own file and colour.
    const bar = source('forecast-bar.tsx');
    expect(bar).not.toMatch(/CardCommunity|Consensus|FounderAnalysis|bg-community|bg-founder/);
    const community = source('community-consensus.tsx');
    expect(community).not.toMatch(/forecast-bar|ForecastBar|bg-model/);
    // The pick control (T-1738, D-359): saffron on the chosen outcome and
    // nowhere else, and nothing of the model's in it -- no turquoise, no
    // forecast, no consensus. The model's box is its own file, handed in as a
    // slot, and holds nothing of the pick's or the community's.
    const control = source('pick-control.tsx');
    expect(control).toContain('bg-brand');
    expect(control).not.toMatch(
      /(text|bg|border)-model|(text|bg|border)-founder|Forecast|Consensus|CommunitySplit|probabilit/,
    );
    const box = source('model-box.tsx');
    expect(box).toContain('border-model');
    expect(box).not.toMatch(/bg-brand|PickControl|PickForm|Consensus|CommunitySplit|bg-community/);
    // The match page's pick card and phone bar (T-1739, D-360): the control
    // and the words around it, under the model's card and repeating nothing
    // of it -- no model colour, no forecast, no percentage, not even the
    // model's box; the community's split arrives as a slot from the page.
    const matchPick = readFileSync(
      join(COMPONENTS, '..', 'app', '[locale]', 'match', '[id]', 'match-pick.tsx'),
      'utf8',
    );
    expect(matchPick).toContain('<PickControl');
    expect(matchPick).not.toMatch(
      /(text|bg|border)-model|(text|bg|border)-(founder|community)|Forecast|ModelBox|Consensus|CommunitySplit|probabilit/,
    );
    // And the pick is on the page once: the old section is not imported.
    expect(page).not.toMatch(/PredictionSection|components\/prediction-form/);
    expect(page.split('<MatchPickCard').length - 1).toBe(1);
  });

  it('draws the forecast once and gives the others their own rows, never one row for all (T-1744, D-365)', () => {
    // The match page stopped saying each product two or three times. What
    // makes that tempting to do wrong is the compact row: three empty
    // products look like three rows of one list, and one `<ProductRow
    // product="founder">` is the single panel this file exists to refuse.
    const code = (text: string) =>
      text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[\r\n])\s*\/\/.*/g, '$1');
    const dir = join(COMPONENTS, '..', 'app', '[locale]', 'match', '[id]');
    const page = readFileSync(join(dir, 'page.tsx'), 'utf8');
    const card = code(readFileSync(join(dir, 'forecast-reality.tsx'), 'utf8'));

    // The row is a shell: it draws the name its owner hands it, has no prop
    // that names or chooses a product, no product's colour, and no figure.
    const row = code(source('product-row.tsx'));
    expect(row).toContain('export function ProductRow(');
    expect(row).not.toMatch(/\b(source|product|lane|kind)\s*[:?]/);
    expect(row).not.toMatch(/'model'|'founder'|'community'/);
    expect(row).not.toMatch(/(text|bg|border)-(model|founder|community)/);
    expect(row).not.toMatch(/Forecast|Consensus|FounderAnalysis|probabilit|percent|Translated/i);

    // The page never draws a row itself: each product's own component
    // decides, in its own file, under its own name.
    expect(page).not.toMatch(/<ProductRow|components\/product-row/);
    expect(source('founder-analysis.tsx')).toMatch(/<FounderVoice[\s\S]{0,400}?\brow=\{/);
    expect(source('community-consensus.tsx')).toContain('export function CommunityPicksRow(');
    expect(source('community-consensus.tsx')).toMatch(/<CommunityVoice[\s\S]{0,700}?\brow=\{/);
    expect(source('community-analysis-panel.tsx')).toContain('<ProductRow');
    expect(page).toContain('<CommunityPicksRow');

    // The model has no row and no turquoise goes into one: its voice takes
    // no `row`, and neither of its files reaches for the shell.
    const voices = source('voices.tsx');
    const modelVoice = voices.slice(
      voices.indexOf('export function ModelVoice('),
      voices.indexOf('export function FounderVoice('),
    );
    expect(modelVoice).toContain('data-voice="model"');
    expect(modelVoice).not.toMatch(/ProductRow|\brow\b/);
    expect(card).not.toMatch(/ProductRow|product-row/);
    expect(source('forecast-panel.tsx')).not.toMatch(/ProductRow|product-row/);
    // Nor do the rows carry a model number: no row's file formats the
    // model's shares for its row.
    const picksRow = source('community-consensus.tsx');
    expect(
      picksRow.slice(
        picksRow.indexOf('export function CommunityPicksRow('),
        picksRow.indexOf('export function CommunityForecastPanel('),
      ),
    ).not.toMatch(/formatPercent|sharesToPercentages|model/);

    // The forecast is drawn once, in the Summary's card: the lower section
    // says why and holds no bar, no shares and no list of the versions' figures.
    const panel = source('forecast-panel.tsx');
    const lower = panel.slice(
      panel.indexOf('export function ForecastPanel('),
      panel.indexOf('function Evaluation('),
    );
    expect(lower).toContain('forecast.how.pointer');
    expect(lower).not.toMatch(/ForecastBar|OutcomeBar|percentages\(|most_likely_scorelines/);
    expect(panel).not.toContain('export function ModelVerdict');
    expect(card).toContain("'forecast.verdict.result'");

    // The three-lane card that repeated all three is gone, and each
    // product's component is on the page exactly once.
    expect(page).not.toMatch(/VerdictCard|ModelVerdict|FounderVerdict|CommunityVerdict/);
    for (const component of [
      '<ForecastReality',
      '<ForecastDetails',
      '<ForecastPanel',
      '<FounderAnalysisPanel',
      '<CommunityForecastPanel',
      '<CommunityPicksRow',
      '<CommunityAnalysisPanel',
      '<ThreeProductsNote',
    ]) {
      expect(page.split(component).length - 1, component).toBe(1);
    }
  });

  it('never averages the three into one number', () => {
    // Blueprint 4.2 asks the community forecast to be shown "and comparison
    // with the model". Comparison is a difference; the failure is an average,
    // which would invent a figure nobody computed and hide the disagreement
    // that makes showing both worth doing.
    const shared = readFileSync(join(COMPONENTS, '..', 'lib', 'triple.ts'), 'utf8');
    for (const text of [shared, source('community-consensus.tsx')]) {
      expect(text).not.toMatch(/function (average|blend|merge|combine)/);
    }
    // And the wording a reader sees says so, because a rule kept only in tests
    // is a rule the reader has to take on trust.
    expect(source('community-consensus.tsx')).toContain('matchCentre.community.gapNote');
    expect(EN['matchCentre.community.gapNote']).toContain('does not average them');
  });
});
