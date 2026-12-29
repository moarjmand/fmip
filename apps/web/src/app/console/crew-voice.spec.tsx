import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ConsoleFinding, ConsoleSnapshotResponse } from '@fmip/contracts';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ConsoleLang } from '@/lib/console-lang';
import { ConsoleLangProvider } from './lang-context';

/** What the robots say, on their own page (T-2468, D-658). */

vi.mock('@/app/console/console-link', () => ({
  ConsoleLink: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const { CREW_WATCH, CrewVoice, VOICE_PARTS, partOf } = await import('./crew-voice');

type Snapshot = NonNullable<ConsoleSnapshotResponse['snapshot']>;
const REPORT = `# گزارش ربات‌ها

## حال ربات‌ها
بیست ربات کار کردند.

## به چه مشکلی خوردند
1. **پیوستن به گروه** بی‌توضیح رد می‌شود (crw-2026-12-30-01).

## چه پیشنهادی دارند
- دلیل رد شدن کنار دکمه نوشته شود.

## چه چیزی سنجیده نشد
هیچ.
`;
const snapshot = (text: string | null = REPORT, open = 0): Snapshot =>
  ({
    findings: [
      ...Array.from({ length: open }, () => ({ agent: CREW_WATCH, status: 'open' })),
      { agent: CREW_WATCH, status: 'resolved' },
      { agent: 'qa-engineer', status: 'open' },
    ] as ConsoleFinding[],
    reports: [
      {
        agent: 'qa-engineer',
        path: 'ops/reports/qa.md',
        date: '2026-12-31',
        title: 'x',
        text: 'y',
      },
      ...(text === null
        ? []
        : [
            { agent: CREW_WATCH, path: 'ops/reports/a.md', date: '2026-12-30', title: 'x', text },
            {
              agent: CREW_WATCH,
              path: 'ops/reports/b.md',
              date: '2026-12-29',
              title: 'x',
              text: 'old',
            },
          ]),
    ],
  }) as unknown as Snapshot;
const draw = (of: Snapshot | null, lang: ConsoleLang = 'fa') =>
  renderToStaticMarkup(
    <ConsoleLangProvider lang={lang}>
      <CrewVoice snapshot={of} />
    </ConsoleLangProvider>,
  );
const text = (html: string) =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

describe('what the robots say (T-2468)', () => {
  it('finds the parts by the headings the agent’s own skill gives', () => {
    const skill = readFileSync(
      join(import.meta.dirname, '../../../../../.claude/skills/crew-watch/SKILL.md'),
      'utf8',
    );
    for (const heading of VOICE_PARTS) expect(skill).toContain(`«${heading}»`);
  });

  it('shows the problems and the suggestions of the last report, and nothing else of it', () => {
    const html = draw(snapshot(REPORT, 2));
    for (const words of [
      'ربات‌ها چه می‌گویند',
      'سخنگوی ربات‌ها؛ گزارش',
      'به چه مشکلی خوردند',
      'پیوستن به گروه بی‌توضیح رد می‌شود',
      'چه پیشنهادی دارند',
      'دلیل رد شدن کنار دکمه نوشته شود.',
      '۲ یافته‌ی باز',
    ])
      expect(text(html), words).toContain(words);
    expect(text(html)).not.toContain('بیست ربات کار کردند');
    expect(html).toContain('href="/reports?path=ops%2Freports%2Fa.md&amp;date=2026-12-30"');
    expect(html).toContain('href="/agents/crew-watch"');
    expect(text(draw(snapshot(), 'en'))).toContain('What they ran into');
  });

  it('says that there is no report, that one names nothing, and that none could be read', () => {
    expect(text(draw(snapshot(null)))).toContain('هنوز گزارشی ننوشته است');
    const nothing = text(draw(snapshot('# گزارش\n\n## چه پیشنهادی دارند\n\n## دیگر\nx')));
    expect(nothing).toContain('در این گزارش مشکل یا پیشنهادی نیامده است.');
    expect(nothing).toContain('گزارش کامل');
    expect(text(draw(null))).toContain('گزارش‌ها اکنون خوانده نمی‌شوند');
  });

  it('takes a part up to the next heading, whichever way the lines end', () => {
    expect(partOf('## الف\r\nیک\r\n### ب\r\nدو', 'الف')).toBe('یک');
    expect(partOf('## الف\n### ب\nدو', 'الف')).toBeNull();
    expect(partOf('الف در متن', 'الف')).toBeNull();
  });
});
