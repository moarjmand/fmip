#!/usr/bin/env node
// The social drafts' quality gate (T-2126, D-427 addition 2026-12-13):
//
//     node .claude/skills/social-drafts/check-drafts.mjs <report.md>
//
// Reads the social-media agent's daily report and checks every draft block in it, a fenced block
// whose info string is `<network> <language>` (`telegram fa`, `telegram en`, `x en`, `x fa`,
// `instagram en`, `instagram fa`). Prints one line per draft, `PASS` or `FAIL` with each reason, and
// exits 1 when any draft fails or the report holds none (a quiet day's report says so in words and
// is checked with `--quiet-ok`). It reads one file and writes nothing; it never posts or sends.
//
// What it checks, from the skill's rules (SKILL.md "The labels", "The house style"):
//   - length: Telegram 1,024 characters (a photo caption's limit), X 280 by X's own weighting
//     (a link 23, Latin 1, any other script 2), Instagram 2,196 as Buffer counts it (a line break 2);
//   - hashtags: at most 2 on X, 3 on Telegram, 8 on Instagram;
//   - links: Telegram and X exactly one link, to the site (traveltohormuz.ir); Instagram none;
//   - no betting words, no tips, no "we predict", no certainty ("sure thing", "guaranteed", «قطعی»);
//   - a percentage needs a named product: the statistical model with its version
//     (`name@x.y.z`), the community with how many members, or it fails as an unlabelled figure;
//   - the founder is named only as «تحلیل بنیان‌گذار» / "The founder's analysis";
//   - never two products' labels in one line (rule 6: side by side, never blended);
//   - a community count under 5 is never a percentage;
//   - a Persian draft has no Latin-digit percentage outside an isolated Latin run (Persian digits).
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const LIMITS = { telegram: 1024, x: 280, instagram: 2196 };
export const MAX_TAGS = { telegram: 3, x: 2, instagram: 8 };
const NETWORKS = new Set(Object.keys(LIMITS));
const LANGUAGES = new Set(['fa', 'en']);
const SITE = /^https:\/\/traveltohormuz\.ir\//;
const LINK = /https?:\/\/[^\s)]+/g;

const BETTING =
  /\b(bet|bets|betting|odds|bookmakers?|accumulator|acca|tips?|tipster|banker|value pick|free bet)\b|شرط\s*بندی|شرط‌بندی|ضریب|بت‌زن|سایت\s*بت/iu;
const CERTAINTY = /\b(sure thing|guaranteed|lock of the day|can't lose|certain win|we predict|our prediction|our ai|our pick)\b|قطعی|تضمینی|پیش‌بینی ما|پیش بینی ما/iu;
const MODEL_LABEL = /statistical model|Stadiomind model|پیش‌بینی مدل آماری|مدل آماری/iu;
const MODEL_VERSION = /[a-z][\w-]*@\d+\.\d+\.\d+/i;
const FOUNDER_ANY = /\bfounder\b|بنیان‌گذار|بنیانگذار/iu;
const FOUNDER_LABEL = /The founder's analysis|تحلیل بنیان‌گذار/iu;
const COMMUNITY_LABEL = /The community's picks|community|پیش‌بینی جامعه|جامعه/iu;
const COMMUNITY_COUNT = /(\d[\d,٬]*|[۰-۹][۰-۹٬]*)\s*(members|people|نفر|عضو)|کمتر از ۵ نفر|fewer than 5/iu;
const UNDER_FIVE = /کمتر از ۵ نفر|fewer than 5/iu;
const PERCENT = /(\d+(\.\d+)?|[۰-۹]+([٫.][۰-۹]+)?)\s*[%٪]/u;
const LATIN_PERCENT = /\d+(\.\d+)?\s*[%٪]/;

/** X's weighted length: a link 23, most Latin and punctuation 1, anything else 2 (as the API's rules). */
export function xLength(text) {
  const links = text.match(LINK) ?? [];
  let length = links.length * 23;
  for (const char of text.replace(LINK, '')) {
    const cp = char.codePointAt(0);
    const light =
      cp <= 4351 ||
      (cp >= 8192 && cp <= 8205) ||
      (cp >= 8208 && cp <= 8223) ||
      (cp >= 8242 && cp <= 8247);
    length += light ? 1 : 2;
  }
  return length;
}

/** Buffer's Instagram count: UTF-16 units, a line break 2. */
export const instagramLength = (text) => {
  const t = text.replace(/\r\n/g, '\n');
  return t.length + (t.match(/\n/g)?.length ?? 0);
};

const lengthOf = (network, text) =>
  network === 'x' ? xLength(text) : network === 'instagram' ? instagramLength(text) : [...text].length;

/** Every draft block of a report: `{ network, language, text, line }`, and the blocks it could not read. */
export function draftsIn(markdown) {
  const drafts = [];
  const unknown = [];
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const open = /^```\s*(\S+)?\s*(\S+)?\s*$/.exec(lines[i]);
    if (open === null) continue;
    const start = i;
    let end = i + 1;
    while (end < lines.length && !/^```\s*$/.test(lines[end])) end += 1;
    const [network, language] = [open[1]?.toLowerCase(), open[2]?.toLowerCase()];
    const text = lines.slice(start + 1, end).join('\n');
    if (NETWORKS.has(network) && LANGUAGES.has(language)) {
      drafts.push({ network, language, text, line: start + 1 });
    } else if (network !== undefined && (NETWORKS.has(network) || LANGUAGES.has(language))) {
      unknown.push({ info: lines[start], line: start + 1 });
    }
    i = end;
  }
  return { drafts, unknown };
}

/** The reasons one draft fails; empty when it passes. */
export function problems({ network, language, text }) {
  const out = [];
  if (text.trim() === '') return ['empty'];
  const length = lengthOf(network, text);
  if (length > LIMITS[network]) out.push(`too long: ${length} > ${LIMITS[network]}`);

  const tags = text.match(/(^|\s)#[\p{L}\p{N}_]+/gu) ?? [];
  if (tags.length > MAX_TAGS[network]) out.push(`hashtags: ${tags.length} > ${MAX_TAGS[network]}`);

  const links = text.match(LINK) ?? [];
  if (network === 'instagram') {
    if (links.length > 0) out.push('a link on Instagram (it does not open): use the share card');
  } else if (links.length !== 1) {
    out.push(`links: ${links.length}, want exactly one to the site`);
  } else if (!SITE.test(links[0])) {
    out.push(`the link is not the site's: ${links[0]}`);
  }

  if (BETTING.test(text)) out.push('betting words or a tip');
  if (CERTAINTY.test(text)) out.push('certainty or "we predict": name the product instead');

  const body = text.split('\n');
  for (const line of body) {
    const products = [MODEL_LABEL.test(line), FOUNDER_LABEL.test(line), /پیش‌بینی جامعه|The community's picks/iu.test(line)];
    if (products.filter(Boolean).length > 1) out.push(`two products in one line: "${line.trim()}"`);
  }

  if (PERCENT.test(text)) {
    const modelOk = MODEL_LABEL.test(text) && MODEL_VERSION.test(text);
    const communityOk = COMMUNITY_LABEL.test(text) && COMMUNITY_COUNT.test(text);
    if (!modelOk && !communityOk) {
      out.push('a percentage with no named product: the model with its version, or the community with its count');
    }
    if (MODEL_LABEL.test(text) && !MODEL_VERSION.test(text)) out.push("the model's version is missing");
  }
  for (const line of body) {
    if (UNDER_FIVE.test(line) && PERCENT.test(line)) {
      out.push('a community of fewer than 5 written as a percentage');
    }
  }
  if (FOUNDER_ANY.test(text) && !FOUNDER_LABEL.test(text)) {
    out.push("the founder named without his label («تحلیل بنیان‌گذار» / \"The founder's analysis\")");
  }
  if (language === 'fa') {
    // Latin digits only inside an isolated Latin run (a version, a link): the figures a reader reads are Persian.
    const bare = text.replace(LINK, '').replace(/[a-z][\w-]*@\d+\.\d+\.\d+/gi, '').replace(/⁦[^⁩]*⁩/g, '');
    if (LATIN_PERCENT.test(bare)) out.push('a Persian draft with Latin-digit percentages: write them in Persian digits');
  }
  return out;
}

function main(argv) {
  const quietOk = argv.includes('--quiet-ok');
  const file = argv.find((a) => !a.startsWith('--'));
  if (file === undefined) {
    console.error('usage: node check-drafts.mjs <report.md> [--quiet-ok]');
    return 2;
  }
  let markdown;
  try {
    markdown = readFileSync(file, 'utf8');
  } catch (error) {
    console.error(`CHECK-ERROR cannot read ${file}: ${error.message}`);
    return 2;
  }
  const { drafts, unknown } = draftsIn(markdown);
  let failed = 0;
  for (const u of unknown) {
    console.log(`FAIL line ${u.line}: a draft block's info string must be "<network> <language>": ${u.info}`);
  }
  for (const d of drafts) {
    const p = problems(d);
    if (p.length === 0) console.log(`PASS line ${d.line}: ${d.network} ${d.language}`);
    else {
      failed += 1;
      console.log(`FAIL line ${d.line}: ${d.network} ${d.language}: ${p.join('; ')}`);
    }
  }
  if (drafts.length === 0 && unknown.length === 0) {
    console.log(quietOk ? 'QUIET no draft in the report' : 'FAIL no draft in the report (a quiet day: --quiet-ok)');
    return quietOk ? 0 : 1;
  }
  const bad = failed + unknown.length;
  console.log(`${bad === 0 ? 'OK' : 'NOT OK'} ${drafts.length - failed}/${drafts.length + unknown.length} drafts pass`);
  return bad === 0 ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
