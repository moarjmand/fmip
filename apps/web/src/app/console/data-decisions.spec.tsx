import type { ConsoleCommand, ConsoleDecision } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DATA_DECISIONS } from './data-decisions.fixture';
import {
  DataDecisionsTab,
  type DataFilter,
  dataCounts,
  dataFilterHref,
  dataFilterOf,
  entityHref,
  isDataDecision,
  paragraphs,
  pendingAnswer,
} from './data-decisions';

vi.mock('@/lib/console-actions', () => ({
  queueCommand: async () => ({ error: null, done: null }),
}));

const NOW = new Date('2026-12-13T15:00:00Z');
const SITE = 'https://traveltohormuz.ir';

const DECIDED: ConsoleDecision = {
  id: 'd-2026-12-09-01',
  title: 'Merge the two Kiko Bondoso pages?',
  status: 'decided',
  summary: 'Two ids for one player.',
  options: [
    { key: 'merge', label: 'Merge them' },
    { key: 'keep', label: 'Keep both' },
  ],
  answer: 'Merge them',
  decided_by: 'mohammad',
  decided_at: '2026-12-11T09:00:00Z',
  category: 'data',
  subject: 'player',
  recommended: 'merge',
  raised: '2026-12-09',
  from: 'data-auditor',
  evidence: [],
  entities: [],
  note: 'checked on the club site',
};

const PRODUCT: ConsoleDecision = {
  id: 'd-2026-12-13-01',
  title: 'A product question',
  status: 'open',
  summary: '',
  options: [{ key: 'a', label: 'A' }],
  answer: null,
  decided_by: null,
  decided_at: null,
  category: 'product',
};

const byId = (id: string): ConsoleDecision => DATA_DECISIONS.find((d) => d.id === id)!;
const CLAUSURA = byId('d-2026-12-13-02');
const LINEUPS = byId('d-2026-12-13-03');

const command = (target: string, status: ConsoleCommand['status']): ConsoleCommand => ({
  id: `c-${target}`,
  kind: 'decision.answer',
  target,
  payload: { answer: 'repair', note: 'go' },
  status,
  requested_by: 'Mohammad',
  requested_at: '2026-12-13T14:00:00Z',
  finished_at: null,
  outcome: null,
});

const page = (
  filter: DataFilter = { show: 'open', subject: 'all' },
  commands: ConsoleCommand[] = [],
  decisions: ConsoleDecision[] = [...DATA_DECISIONS, DECIDED, PRODUCT],
) =>
  renderToStaticMarkup(
    <DataDecisionsTab
      decisions={decisions}
      commands={commands}
      filter={filter}
      site={SITE}
      now={NOW}
      base="/agents"
    />,
  );

const forms = (html: string) => [...html.matchAll(/<form[\s\S]*?<\/form>/g)].map((m) => m[0]);

describe('the «منتظر تصمیم مدیر» tab (T-2137)', () => {
  it('lists only the data questions, each as a card with its title, kind, raised day and raiser', () => {
    const html = page();
    expect(DATA_DECISIONS.every(isDataDecision)).toBe(true);
    expect(isDataDecision(PRODUCT)).toBe(false);
    expect(html).toContain('منتظر تصمیم مدیر');
    for (const decision of DATA_DECISIONS) {
      expect(html).toContain(`data-decision="${decision.id}"`);
      // The tab says who it is for; the title carries no addressee prefix.
      expect(decision.title.startsWith('برای هم‌تیمی')).toBe(false);
    }
    expect(html).not.toContain('A product question');
    expect(html).toContain('جلسه‌ی مهندسی');
    // The section headings carry their count in parentheses, never beside a
    // middle dot, which next to Persian digits reads as a stray «۰».
    expect(html).toMatch(/<h2 id="data-open-title"[^>]*>پرسش‌های باز \(۳\)<\/h2>/);
    expect(page({ show: 'decided', subject: 'all' })).toContain('تاریخچه‌ی تصمیم‌ها (۱)');
    // The decided one is not in the open view.
    expect(html).not.toContain('data-decided=');
  });

  it('marks the recommended option «پیشنهادی» and shows every option with its detail', () => {
    const html = page();
    const clausura = forms(html).find((f) => f.includes('data-form="d-2026-12-13-02"'))!;
    expect(clausura).toMatch(
      /data-option="lock-sides"[\s\S]*?data-recommended="true"[^>]*>پیشنهادی/,
    );
    const swap = clausura.slice(clausura.indexOf('data-option="swap-exclude"'));
    expect(swap.slice(0, swap.indexOf('</label>'))).not.toContain('data-recommended');
    expect(clausura).toContain(CLAUSURA.options[1]!.detail!);
    expect(html.match(/data-recommended="true"/g)).toHaveLength(3);
  });

  it("posts the console's one answer command: decision.answer on the question's id, a choice, a note and a required reason", () => {
    for (const form of forms(page())) {
      const id = /data-form="([^"]+)"/.exec(form)![1]!;
      expect(form).toContain('name="kind" value="decision.answer"');
      expect(form).toContain(`name="target" value="${id}"`);
      expect(form).toMatch(/<input type="radio" required=""[^>]*name="answer" value="[^"]+"/);
      expect(form).toContain('name="note"');
      expect(form).toMatch(/<input[^>]*required=""[^>]*name="reason"/);
      // A confirmation comes before anything is sent: the first button only opens it.
      expect(form).toContain('<button type="button"');
      expect(form).not.toContain('type="submit"');
    }
  });

  it('links each entity to its page on the site in a new tab, and gives the sources', () => {
    const html = page();
    const match = CLAUSURA.entities![0]!;
    expect(entityHref(SITE, match)).toBe(`${SITE}/fa/match/${match.id}`);
    expect(html).toContain(
      `href="${SITE}/fa/match/${match.id}" target="_blank" rel="noopener noreferrer"`,
    );
    expect(html).toContain(`${SITE}/fa/player/507df5a5-c511-494d-bff9-de3a0943453f`);
    expect(html).toContain('href="https://www.ligaprofesional.ar"');
    expect(html).toContain('E:/FMIP/ops/reports/data-auditor/2026-12-13-dup-persons-ask.md');
    expect(html).toContain('در زبانه‌ی تازه باز می‌شود');
  });

  it('filters by status and by kind, with links under the console base', () => {
    expect(dataFilterOf({})).toEqual({ show: 'open', subject: 'all' });
    expect(dataFilterOf({ show: 'decided', kind: 'player' })).toEqual({
      show: 'decided',
      subject: 'player',
    });
    expect(dataFilterOf({ show: 'nonsense', kind: 'stadium' })).toEqual({
      show: 'open',
      subject: 'all',
    });
    expect(dataFilterHref({ show: 'open', subject: 'all' })).toBe('/data-decisions');
    expect(dataFilterHref({ show: 'all', subject: 'match' })).toBe(
      '/data-decisions?show=all&kind=match',
    );

    const matches = page({ show: 'open', subject: 'match' });
    expect(matches).toContain('data-decision="d-2026-12-13-02"');
    expect(matches).not.toContain('data-decision="d-2026-12-13-03"');
    expect(matches).toContain('href="/agents/data-decisions?kind=player"');

    const teams = page({ show: 'open', subject: 'team' });
    expect(teams).toContain('پرسش بازی با موضوع «تیم» نمانده.');

    const decided = page({ show: 'decided', subject: 'all' });
    expect(decided).not.toContain('data-decision="d-2026-12-13-02"');
    expect(decided).toContain('data-decided="d-2026-12-09-01"');
    expect(decided).toContain('mohammad');
    expect(decided).toContain('یادداشت: checked on the club site');
    expect(decided).toContain('Merge them');
  });

  it('counts open, answered and waiting, decided this week and decided in all', () => {
    const waiting = [command('d-2026-12-13-03', 'queued'), command('d-2026-12-13-04', 'done')];
    expect(dataCounts([...DATA_DECISIONS, DECIDED], waiting, NOW)).toEqual({
      open: 2,
      waiting: 1,
      week: 1,
      decided: 1,
    });
    expect(dataCounts([DECIDED], [], new Date('2026-12-30T00:00:00Z')).week).toBe(0);
  });

  it('shows an answer waiting for the computer in place of the form', () => {
    const commands = [command('d-2026-12-13-03', 'taken')];
    expect(pendingAnswer(LINEUPS, commands)?.id).toBe('c-d-2026-12-13-03');
    expect(pendingAnswer(LINEUPS, [command('d-2026-12-13-03', 'failed')])).toBeNull();
    const html = page(undefined, commands);
    expect(forms(html).some((f) => f.includes('data-form="d-2026-12-13-03"'))).toBe(false);
    expect(html).toContain('پاسخ ثبت شد · منتظر رایانه');
    expect(html).toContain(LINEUPS.options[0]!.label);
    expect(html).toContain('یادداشت: go');
  });

  it('cuts a long context into readable paragraphs after a sentence', () => {
    const long = `${'الف '.repeat(60)}. ${'ب '.repeat(60)}. ${'ج '.repeat(60)}.`;
    const parts = paragraphs(long);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.length <= 320)).toBe(true);
    expect(paragraphs('one\n\ntwo')).toEqual(['one', 'two']);
    expect(paragraphs('')).toEqual([]);
  });

  it('says so when there is nothing open', () => {
    expect(page(undefined, [], [DECIDED])).toContain('پرسش بازی درباره‌ی داده نمانده.');
  });
});
