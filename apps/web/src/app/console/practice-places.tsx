'use client';

import type { ReactNode } from 'react';
import type { PracticeSetting, PracticeVerdict } from '@fmip/contracts';
import { PRACTICE_REASON_MAX } from '@fmip/contracts/console';
import Link from '@/components/ui/link';
import { useT } from '#console-t';
import { stopPractice } from '@/lib/console-practice-actions';
import { ConsoleForm } from './console-form';
import { DANGER, FIELD, LINK } from './form-styles';
import { Own } from './own';
import { PracticeVerdictBlock } from './practice-verdict';
import { PRACTICE_PATH, PRACTICE_PLACES_ID, dialsWords, matchesWords } from './practice-words';
import { Card } from './ui';

/**
 * The five places of settings that coming matches judge (T-2509, D-662). Until
 * a verdict it is only how many matches are counted, missed and ahead: how a
 * setting is doing is not known here, and the page says that it is not. What
 * was judged (T-2510) stands below them, and what was stopped is folded.
 */

const SUMMARY =
  'list-item min-h-touch cursor-pointer py-3 text-sm text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';

function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted">{term}</dt>
      <dd className="text-sm text-fg">{children}</dd>
    </div>
  );
}

/** Its name, its place while it has one, and the run it is. */
function Head({
  setting,
  base,
  place,
}: {
  setting: PracticeSetting;
  base: string;
  place: boolean;
}) {
  const t = useT();
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h3 className="text-sm font-bold text-fg">
          <Own>{setting.name}</Own>
        </h3>
        <div className="flex items-center gap-3 text-xs text-muted">
          {place && t(`جای ${t.n(setting.place)}`, `Place ${t.n(setting.place)}`)}
          <Link href={`${base}${PRACTICE_PATH}/runs/${setting.run.id}`} className={LINK}>
            {t(`اجرای ${t.n(setting.run.number)}`, `Run ${t.n(setting.run.number)}`)}
          </Link>
        </div>
      </div>
      <p className="text-sm text-fg">{dialsWords(setting.run.dials, t)}</p>
    </div>
  );
}

function Why({ setting }: { setting: PracticeSetting }) {
  const t = useT();
  return (
    <p className="text-xs text-muted">
      {t('قفل‌شده به دست ', 'Frozen by ')}
      <bdi dir="ltr">{setting.frozen_by}</bdi>
      {t('، ', ', ')}
      {t.when(setting.frozen_at)}
      {t(': ', ': ')}
      <Own>{setting.reason}</Own>
    </p>
  );
}

function Place({ setting, base }: { setting: PracticeSetting; base: string }) {
  const t = useT();
  const { counted, matches_needed: needed, expected_on: day, coverage } = setting;
  return (
    <li className="flex flex-col gap-2 border-t border-default py-3 first:border-t-0">
      <Head setting={setting} base={base} place />
      <div
        role="progressbar"
        aria-label={t('بازی‌های شمرده‌شده', 'Matches counted')}
        aria-valuemin={0}
        aria-valuemax={needed}
        aria-valuenow={Math.min(counted, needed)}
        className="h-2 overflow-hidden rounded-pill border border-default bg-canvas"
      >
        <div
          className="h-full bg-brand"
          style={{ inlineSize: `${String(Math.min(100, (100 * counted) / needed))}%` }}
        />
      </div>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Fact term={t('شمرده‌شده', 'Counted')}>
          {t(
            `${t.n(counted)} از ${t.n(needed)} بازی`,
            `${t.n(counted)} of ${matchesWords(needed, t)}`,
          )}
        </Fact>
        <Fact term={t('از دست رفته', 'Missed')}>
          {setting.missed === 0 ? t('هیچ', 'None') : matchesWords(setting.missed, t)}
        </Fact>
        <Fact term={t('آخرین پیش‌بینی', 'Last forecast')}>
          {setting.last_updated_at === null
            ? t('هنوز هیچ', 'None yet')
            : t.when(setting.last_updated_at)}
        </Fact>
        <Fact term={t('روز داوری', 'Day of the verdict')}>
          {day === null
            ? t(
                'هنوز معلوم نیست؛ بازی‌های برنامه‌ریزی‌شده کافی نیست',
                'Not known yet: too few matches are scheduled',
              )
            : t(`حدود ${t.when(day, false)}`, `About ${t.when(day, false)}`)}
        </Fact>
      </dl>
      {coverage === 'delayed' && (
        <p role="status" className="text-sm text-warning">
          {t(
            'دیر شده: دست‌کم یک بازیِ شش ساعت آینده هنوز پیش‌بینی ندارد. اگر پیش از شروعش نرسد، آن بازی از دست می‌رود.',
            'Late: at least one match of the next six hours has no forecast yet. If none comes before it begins, that match is missed.',
          )}
        </p>
      )}
      <Why setting={setting} />
      <details>
        <summary className={SUMMARY}>{t('متوقف کردن…', 'Stop it…')}</summary>
        <ConsoleForm
          action={stopPractice}
          submit={t('متوقف کن', 'Stop')}
          className="flex max-w-measure flex-col gap-3"
          submitClassName={DANGER}
        >
          <input type="hidden" name="setting" value={setting.id} />
          <p className="max-w-measure text-sm text-fg">
            {t(
              'جایش خالی می‌شود، ولی دیگر داوری نمی‌شود و از سر گرفته هم نمی‌شود. آنچه شمرده شده می‌ماند.',
              'Its place becomes free, but it gets no verdict and cannot go on again. What was counted is kept.',
            )}
          </p>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-xs text-muted">{t('دلیل', 'Why')}</span>
            <textarea
              name="reason"
              required
              rows={2}
              maxLength={PRACTICE_REASON_MAX}
              dir="auto"
              className={`${FIELD} py-2`}
            />
          </label>
        </ConsoleForm>
      </details>
    </li>
  );
}

/** What matches to come said of a setting: kept in view, for it is what the page is for. */
function Judged({
  setting,
  verdict,
  base,
}: {
  setting: PracticeSetting;
  verdict: PracticeVerdict;
  base: string;
}) {
  return (
    <li className="flex flex-col gap-3 border-t border-default py-3 first:border-t-0">
      <Head setting={setting} base={base} place={false} />
      <PracticeVerdictBlock verdict={verdict} />
      <Why setting={setting} />
    </li>
  );
}

function Stopped({ setting, base }: { setting: PracticeSetting; base: string }) {
  const t = useT();
  return (
    <li className="flex flex-col gap-1 border-t border-default py-3 first:border-t-0">
      <Head setting={setting} base={base} place={false} />
      <Why setting={setting} />
      <p className="text-xs text-muted">
        {setting.ended_by === null ? (
          t('تمام شد', 'Ended')
        ) : (
          <>
            {t('متوقف‌شده به دست ', 'Stopped by ')}
            <bdi dir="ltr">{setting.ended_by}</bdi>
          </>
        )}
        {t('، ', ', ')}
        {t.when(setting.ended_at)}
        {t(
          `، پس از ${t.n(setting.counted)} از ${t.n(setting.matches_needed)} بازی`,
          `, after ${t.n(setting.counted)} of ${matchesWords(setting.matches_needed, t)}`,
        )}
        {setting.ended_why !== null && (
          <>
            {t(': ', ': ')}
            <Own>{setting.ended_why}</Own>
          </>
        )}
      </p>
    </li>
  );
}

export function PracticePlaces({
  base,
  places,
  ended,
}: {
  /** The console's own base, since its pages are mapped under it. */
  base: string;
  places: (PracticeSetting | null)[];
  ended: PracticeSetting[];
}) {
  const t = useT();
  const running = places.filter((one) => one !== null);
  const free = places.length - running.length;
  const judged = ended.flatMap((setting) =>
    setting.verdict === null ? [] : [{ setting, verdict: setting.verdict }],
  );
  const stopped = ended.filter((one) => one.verdict === null);
  return (
    <div id={PRACTICE_PLACES_ID} className="scroll-mt-20">
      <Card title={t('قفل‌شده برای بازی‌های آینده', 'Frozen for matches to come')}>
        <p className="max-w-measure text-sm text-muted">
          {t(
            'هر تنظیم قفل‌شده پیش از شروع هر بازی پیش‌بینی‌اش را ثبت می‌کند و یک بار، بعد از همه‌ی بازی‌هایش، داوری می‌شود. تا آن روز گفته نمی‌شود خوب پیش می‌رود یا بد، تا کسی وسط راه نظرش را عوض نکند.',
            'A frozen setting records its forecast before each match begins, and is judged once, after all its matches. Until then nothing says whether it is doing well or badly, so that nobody changes their mind halfway.',
          )}
        </p>
        {running.length > 0 && (
          <ul className="mt-2">
            {running.map((setting) => (
              <Place key={setting.id} setting={setting} base={base} />
            ))}
          </ul>
        )}
        <p className="mt-2 text-sm text-fg">
          {free === 0
            ? t(
                `هر ${t.n(places.length)} جا پر است. برای قفل کردن تنظیمی دیگر، اول یکی را متوقف کنید.`,
                `All ${t.n(places.length)} places are taken. Stop one before freezing another.`,
              )
            : t(
                `${free === places.length ? `هر ${t.n(free)} جا خالی است` : `${t.n(free)} جای دیگر خالی است`}. برای قفل کردن، صفحه‌ی یکی از اجراهای پایین را باز کنید.`,
                `${free === places.length ? `All ${t.n(free)} places are free` : `${t.n(free)} of ${t.n(places.length)} places free`}. To freeze a setting, open one of the runs below.`,
              )}
        </p>
        {stopped.length > 0 && (
          <details className="mt-2 border-t border-default">
            <summary className={SUMMARY}>
              {t(`متوقف‌شده‌ها (${t.n(stopped.length)})`, `Stopped (${t.n(stopped.length)})`)}
            </summary>
            <ul>
              {stopped.map((setting) => (
                <Stopped key={setting.id} setting={setting} base={base} />
              ))}
            </ul>
          </details>
        )}
      </Card>
      {judged.length > 0 && (
        <div className="mt-4">
          <Card title={t('داوری با بازی‌های آینده', 'Judged by matches to come')}>
            <ul>
              {judged.map((one) => (
                <Judged key={one.setting.id} {...one} base={base} />
              ))}
            </ul>
          </Card>
        </div>
      )}
    </div>
  );
}
