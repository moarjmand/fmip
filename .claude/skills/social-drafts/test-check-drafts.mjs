// Runs check-drafts.mjs on the skill's golden cases (T-2135): `node --test .claude/skills/social-drafts/test-check-drafts.mjs`.
// Run it after any change to check-drafts.mjs or to the rules in SKILL.md it mirrors.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { draftsIn, problems, xLength } from './check-drafts.mjs';

const LINK = 'https://traveltohormuz.ir/fa/match/3f1c0000-0000-0000-0000-000000000000';
const EN_LINK = 'https://traveltohormuz.ir/en/match/3f1c0000-0000-0000-0000-000000000000';
const check = (network, language, text) => problems({ network, language, text });

test('a good Persian Telegram draft of the model passes', () => {
  const text = [
    '⚽ آرسنال – چلسی · لیگ برتر، هفتهٔ ۱۶',
    'پیش‌بینی مدل آماری (dixon-coles-elo@0.6.0):',
    'برد آرسنال ۶۱٫۲٪ · مساوی ۲۲٫۵٪ · برد چلسی ۱۶٫۳٪',
    '',
    `صفحهٔ بازی: ${LINK}`,
    '#لیگ_برتر',
  ].join('\n');
  assert.deepEqual(check('telegram', 'fa', text), []);
});

test('"we predict" and an unlabelled figure fail; the model needs its version', () => {
  assert.ok(check('x', 'en', `We predict an Arsenal win, 61%\n${EN_LINK}`).length >= 2);
  const noVersion = check('x', 'en', `The statistical model: Arsenal win 61%\n${EN_LINK}`);
  assert.ok(noVersion.some((p) => p.includes('version')));
});

test('the founder beside the model: two lines pass, one line fails (rule 6)', () => {
  const sideBySide = [
    'The statistical model (dixon-coles-elo@0.6.0): Arsenal win 61%',
    "The founder's analysis: a draw.",
    EN_LINK,
  ].join('\n');
  assert.deepEqual(check('telegram', 'en', sideBySide), []);
  const blended = `The statistical model (dixon-coles-elo@0.6.0) and The founder's analysis agree: Arsenal 61%\n${EN_LINK}`;
  assert.ok(check('telegram', 'en', blended).some((p) => p.startsWith('two products')));
  assert.ok(
    check('telegram', 'en', `Our founder thinks it is a draw\n${EN_LINK}`).some((p) => p.includes('label')),
  );
});

test('a community of fewer than 5 is never a percentage', () => {
  const bad = `پیش‌بینی جامعه (کمتر از ۵ نفر): ۶۰٪ برد آرسنال\n${LINK}`;
  assert.ok(check('telegram', 'fa', bad).some((p) => p.includes('fewer than 5')));
  const good = `پیش‌بینی جامعه: ۲۴۰ نفر، ۵۸٪ برد آرسنال\n${LINK}`;
  assert.deepEqual(check('telegram', 'fa', good), []);
});

test('betting words, a tip and certainty fail; "ثبت" and "at stake" do not', () => {
  assert.ok(check('x', 'en', `Best odds tonight\n${EN_LINK}`).some((p) => p.startsWith('betting')));
  assert.ok(check('telegram', 'fa', `ضریب برد آرسنال بالاست\n${LINK}`).some((p) => p.startsWith('betting')));
  assert.ok(check('telegram', 'fa', `برد قطعی آرسنال\n${LINK}`).some((p) => p.startsWith('certainty')));
  assert.deepEqual(check('telegram', 'fa', `رکورد تازه ثبت شد\n${LINK}`), []);
  assert.deepEqual(check('x', 'en', `The title is at stake tonight\n${EN_LINK}`), []);
});

test('links: one to the site on Telegram and X, none on Instagram', () => {
  assert.ok(check('x', 'en', 'Arsenal v Chelsea tonight').some((p) => p.startsWith('links')));
  assert.ok(
    check('x', 'en', 'Arsenal v Chelsea https://example.com/x').some((p) => p.includes("not the site's")),
  );
  assert.ok(check('instagram', 'en', `Arsenal v Chelsea\n${EN_LINK}`).some((p) => p.includes('Instagram')));
  assert.deepEqual(check('instagram', 'en', 'Arsenal v Chelsea tonight\n#PremierLeague'), []);
});

test('lengths and hashtags by network: Persian weighs 1 on X as Latin does, by twitter-text ranges', () => {
  assert.equal(xLength(`ab ${EN_LINK}`), 3 + 23);
  assert.equal(xLength('آرسنال'), 6);
  assert.equal(xLength('中'), 2);
  const long = `${'آ'.repeat(260)}\n${LINK}`;
  assert.ok(check('x', 'fa', long).some((p) => p.startsWith('too long')));
  assert.ok(check('x', 'en', `#a #b #c\n${EN_LINK}`).some((p) => p.startsWith('hashtags')));
  assert.deepEqual(check('x', 'en', `#PremierLeague #ARSCHE\n${EN_LINK}`), []);
});

test('a Persian draft writes its figures in Persian digits; a version stays Latin', () => {
  const latin = `پیش‌بینی مدل آماری (dixon-coles-elo@0.6.0): برد آرسنال 61%\n${LINK}`;
  assert.ok(check('telegram', 'fa', latin).some((p) => p.includes('Persian digits')));
});

test('draft blocks are read by their info string; a malformed one is named', () => {
  const md = [
    '# گزارش',
    '```telegram fa',
    'متن',
    '```',
    '```x',
    'no language',
    '```',
    '```sql',
    'SELECT 1',
    '```',
  ].join('\n');
  const { drafts, unknown } = draftsIn(md);
  assert.equal(drafts.length, 1);
  assert.deepEqual(drafts[0], { network: 'telegram', language: 'fa', text: 'متن', line: 2 });
  assert.equal(unknown.length, 1);
});

test('the command: exit 0 on a clean report, 1 on a bad one or an empty one, 0 with --quiet-ok', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'check-drafts-'));
  try {
    const run = (content, ...flags) => {
      const file = join(dir, 'r.md');
      writeFileSync(file, content);
      return spawnSync(process.execPath, [join(here, 'check-drafts.mjs'), file, ...flags], {
        encoding: 'utf8',
      });
    };
    assert.equal(run('```x en\nArsenal v Chelsea tonight\n' + EN_LINK + '\n```\n').status, 0);
    assert.equal(run('```x en\nBest odds\n' + EN_LINK + '\n```\n').status, 1);
    assert.equal(run('امروز پیش‌نویسی لازم نبود').status, 1);
    assert.equal(run('امروز پیش‌نویسی لازم نبود', '--quiet-ok').status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
