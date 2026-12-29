import type { ConsoleSnapshotResponse } from '@fmip/contracts';
import { useT } from '#console-t';
import { ConsoleLink as Link } from '@/app/console/console-link';
import { plural } from '@/lib/console-lang';
import { AgentPortrait } from './agent-portrait';
import { LINK } from './form-styles';
import { Markdown } from './markdown';
import { Card, agentTitle } from './ui';

/** The agent that speaks for the robots, and the two parts of its report that are asked for (T-2468). */
export const CREW_WATCH = 'crew-watch';
/** As its skill has it write them; `crew-voice.spec.tsx` holds the two together. */
export const VOICE_PARTS = ['به چه مشکلی خوردند', 'چه پیشنهادی دارند'] as const;

/** A part of the report under its heading; null when it has none, or an empty one. */
export function partOf(report: string, heading: string): string | null {
  const lines = report.split(/\r?\n/);
  const at = lines.findIndex((line) => /^#{2,3}\s/.test(line) && line.includes(heading));
  if (at === -1) return null;
  const end = lines.findIndex((line, i) => i > at && /^#{1,3}\s/.test(line));
  return (
    lines
      .slice(at + 1, end === -1 ? undefined : end)
      .join('\n')
      .trim() || null
  );
}

/** What the robots ran into and what they suggest, in their agent's words, from its last report. */
export function CrewVoice({
  snapshot,
}: {
  /** Null: it could not be read. */
  snapshot: ConsoleSnapshotResponse['snapshot'];
}) {
  const t = useT();
  const report = snapshot?.reports.find((one) => one.agent === CREW_WATCH);
  const waiting = (snapshot?.findings ?? []).filter(
    (one) => one.agent === CREW_WATCH && one.status === 'open',
  ).length;
  const said =
    report === undefined
      ? []
      : VOICE_PARTS.flatMap((heading) => {
          const text = partOf(report.text, heading);
          return text === null ? [] : [{ heading, text }];
        });
  return (
    <Card>
      <div className="flex items-center gap-3">
        <AgentPortrait name={CREW_WATCH} size={56} />
        <div>
          <h2 className="text-base font-bold text-fg">
            {t('ربات‌ها چه می‌گویند', 'What the robots say')}
          </h2>
          <p className="text-xs text-caption">
            {agentTitle(CREW_WATCH, t)}
            {report !== undefined &&
              t(
                `؛ گزارش ${t.when(report.date, false)}`,
                `; report of ${t.when(report.date, false)}`,
              )}
          </p>
        </div>
      </div>
      {snapshot === null ? (
        <p role="alert" className="mt-3 text-sm text-danger">
          {t(
            'گزارش‌ها اکنون خوانده نمی‌شوند؛ کمی بعد صفحه را دوباره باز کنید.',
            'Reports cannot be read right now; open the page again shortly.',
          )}
        </p>
      ) : report === undefined ? (
        <p className="mt-3 max-w-measure text-sm text-muted">
          {t(
            'هنوز گزارشی ننوشته است. وقتی ربات‌ها روشن باشند، هر روز می‌نویسد به چه مشکلی خوردند و چه پیشنهادی دارند.',
            'It has written no report yet. While the robots are on, it writes each day what they ran into and what they suggest.',
          )}
        </p>
      ) : (
        <>
          {said.length === 0 ? (
            <p className="mt-3 text-sm text-muted">
              {t(
                'در این گزارش مشکل یا پیشنهادی نیامده است.',
                'This report names no problem and no suggestion.',
              )}
            </p>
          ) : (
            <div className="mt-4 grid gap-5 lg:grid-cols-2">
              {said.map(({ heading, text }) => (
                <section key={heading}>
                  <h3 className="mb-2 text-sm font-bold text-fg">
                    {heading === VOICE_PARTS[0]
                      ? t(VOICE_PARTS[0], 'What they ran into')
                      : t(VOICE_PARTS[1], 'What they suggest')}
                  </h3>
                  <Markdown text={text} />
                </section>
              ))}
            </div>
          )}
          <p className="mt-3 flex flex-wrap gap-x-5">
            <Link
              href={`/reports?path=${encodeURIComponent(report.path)}&date=${encodeURIComponent(report.date)}`}
              className={LINK}
            >
              {t('گزارش کامل', 'The whole report')}
            </Link>
            <Link href={`/agents/${CREW_WATCH}`} className={LINK}>
              {waiting === 0
                ? t('صفحه‌ی این عامل', 'This agent’s page')
                : t(`${t.n(waiting)} یافته‌ی باز`, plural(waiting, 'open finding'))}
            </Link>
          </p>
        </>
      )}
    </Card>
  );
}
