import type { ConsoleCommand, ConsoleDecision } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DATA_DECISIONS } from './decision-view.fixture';
import { DecidedDecision, OpenDecision, entityHref, paragraphs } from './decision-view';
import { pendingAnswer } from './desks';

vi.mock('@/lib/console-actions', () => ({
  queueCommand: async () => ({ error: null, done: null }),
  moveDeskItem: async () => ({ error: null, done: null }),
}));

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

const page = (commands: ConsoleCommand[] = []) =>
  renderToStaticMarkup(
    <ul>
      {DATA_DECISIONS.map((decision) => (
        <OpenDecision
          key={decision.id}
          decision={decision}
          pending={pendingAnswer(decision, commands)}
          site={SITE}
        />
      ))}
    </ul>,
  );

const forms = (html: string) => [...html.matchAll(/<form[\s\S]*?<\/form>/g)].map((m) => m[0]);

describe('a question on a decision desk (T-2137, T-2230)', () => {
  it('is a card with its title, topic, kind, raised day and raiser', () => {
    const html = page();
    for (const decision of DATA_DECISIONS) {
      expect(html).toContain(`data-decision="${decision.id}"`);
      // The page says who it is for; the title carries no addressee prefix.
      expect(decision.title.startsWith('برای هم‌تیمی')).toBe(false);
    }
    expect(html).toContain('بازی‌ها و بازیکنان');
    expect(html).toContain('جلسه‌ی مهندسی');
  });

  it('says who sent it over, from where and with which note, and nothing once it is back', () => {
    const moved = {
      from: 'mostafa' as const,
      to: 'mohammad' as const,
      by: 'mostafa',
      at: '2026-12-24T08:00:00Z',
      note: 'تو این باشگاه را می‌شناسی',
    };
    const draw = (decision: ConsoleDecision) =>
      renderToStaticMarkup(<OpenDecision decision={decision} pending={null} site={SITE} />);
    const sent = draw({ ...CLAUSURA, topic: 'web', desk: 'mohammad', moved });
    expect(sent).toContain('مصطفی این را از صفحه‌ی خودش فرستاد');
    expect(sent).toContain('تو این باشگاه را می‌شناسی');
    const back = { ...moved, from: 'mohammad' as const, to: 'mostafa' as const, note: null };
    expect(draw({ ...CLAUSURA, topic: 'web', desk: 'mostafa', moved: back })).not.toContain(
      'data-moved',
    );
  });

  it('is told in the history by who decided, what and with which note', () => {
    const html = renderToStaticMarkup(<DecidedDecision decision={DECIDED} site={SITE} />);
    expect(html).toContain('data-decided="d-2026-12-09-01"');
    expect(html).toContain('محمد');
    expect(html).toContain('یادداشت: checked on the club site');
    expect(html).toContain('Merge them');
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
    expect(entityHref(SITE, match, 'fa')).toBe(`${SITE}/fa/match/${match.id}`);
    expect(entityHref(SITE, match, 'en')).toBe(`${SITE}/en/match/${match.id}`);
    expect(html).toContain(
      `href="${SITE}/fa/match/${match.id}" target="_blank" rel="noopener noreferrer"`,
    );
    expect(html).toContain(`${SITE}/fa/player/507df5a5-c511-494d-bff9-de3a0943453f`);
    expect(html).toContain('href="https://www.ligaprofesional.ar"');
    expect(html).toContain('E:/FMIP/ops/reports/data-auditor/2026-12-13-dup-persons-ask.md');
    expect(html).toContain('در زبانه‌ی تازه باز می‌شود');
  });

  it('shows an answer waiting for the computer in place of the form', () => {
    const commands = [command('d-2026-12-13-03', 'taken')];
    expect(pendingAnswer(LINEUPS, commands)?.id).toBe('c-d-2026-12-13-03');
    expect(pendingAnswer(LINEUPS, [command('d-2026-12-13-03', 'failed')])).toBeNull();
    const html = page(commands);
    expect(forms(html).some((f) => f.includes('data-form="d-2026-12-13-03"'))).toBe(false);
    expect(html).toContain('پاسخ ثبت شد · منتظر رایانه');
    expect(html).toContain(LINEUPS.options[0]!.label);
    expect(html).toContain('یادداشت: go');
  });

  it('draws the code an agent writes as code, in a title too', () => {
    const html = renderToStaticMarkup(
      <OpenDecision
        decision={{ ...CLAUSURA, title: 'فایل `.env` بماند؟', summary: 'با `fmip` وارد شود.' }}
        pending={null}
        site={SITE}
      />,
    );
    expect(html).toMatch(/فایل <code dir="ltr"[^>]*>\.env<\/code> بماند؟/);
    expect(html).toMatch(/با <code dir="ltr"[^>]*>fmip<\/code> وارد شود\./);
  });

  it('cuts a long context into readable paragraphs after a sentence', () => {
    const long = `${'الف '.repeat(60)}. ${'ب '.repeat(60)}. ${'ج '.repeat(60)}.`;
    const parts = paragraphs(long);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.length <= 320)).toBe(true);
    expect(paragraphs('one\n\ntwo')).toEqual(['one', 'two']);
    expect(paragraphs('')).toEqual([]);
  });
});
