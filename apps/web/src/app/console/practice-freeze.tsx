'use client';

import { Fragment } from 'react';
import type { PracticeResponse, PracticeRun } from '@fmip/contracts';
import {
  PRACTICE_MATCHES_NEEDED,
  PRACTICE_NAME_MAX,
  PRACTICE_PLACES,
  PRACTICE_REASON_MAX,
} from '@fmip/contracts/console';
import Link from '@/components/ui/link';
import { useT } from '#console-t';
import { freezePractice } from '@/lib/console-practice-actions';
import { ConsoleForm } from './console-form';
import { FIELD, LINK } from './form-styles';
import { Own } from './own';
import { PRACTICE_PATH, PRACTICE_PLACES_ID } from './practice-words';
import { Card } from './ui';

/**
 * What a verdict after a thousand matches sees, at the level of the first five
 * (families.md section 6, measured on the past): from how many points it is
 * seen four times in five, and how often a gain like the machine's is.
 */
const SEEN = { surely: 16, machine: 7, often: 15 };

/** A run kept for matches to come to judge (T-2509, D-662), or why it cannot be. */
export function PracticeFreeze({
  run,
  page,
  base,
}: {
  run: PracticeRun;
  page: PracticeResponse;
  base: string;
}) {
  const t = useT();
  const running = page.places.filter((one) => one !== null);
  const here = running.find((one) => one.run.id === run.id);
  const places = (
    <Link href={`${base}${PRACTICE_PATH}#${PRACTICE_PLACES_ID}`} className={LINK}>
      {t('دیدن پنج جا', 'See the five places')}
    </Link>
  );
  const title = t('قفل کردن برای بازی‌های آینده', 'Freeze it for matches to come');
  const why =
    here !== undefined ? (
      <>
        {t(`این تنظیم در جای ${t.n(here.place)} قفل است: `, `Frozen in place ${t.n(here.place)}: `)}
        <Own>{here.name}</Own>
      </>
    ) : run.edition !== page.edition?.number ? (
      t(
        'این اجرا روی داده‌ی قدیمی‌تر است. با همین درجه‌ها یک بار روی داده‌ی تازه اجرا کنید و آن را قفل کنید.',
        'This run is of older data. Run the same dials once on the newest, and freeze that.',
      )
    ) : run.competitions !== null || run.periods !== null ? (
      t(
        'فقط اجرا روی همه‌ی لیگ‌ها و نیمه‌سال‌ها قفل می‌شود، چون بازی‌های همه‌ی آن‌ها داورش هستند.',
        'Only a run on every league and half-year can be frozen: matches of all of them will judge it.',
      )
    ) : running.length >= PRACTICE_PLACES ? (
      <>
        {t('هر پنج جا پر است: ', 'The five places are taken: ')}
        {running.map((one, at) => (
          <Fragment key={one.id}>
            {at > 0 && t.comma}
            <Own>{one.name}</Own>
          </Fragment>
        ))}
        {t('. اول یکی را متوقف کنید.', '. Stop one first.')}
      </>
    ) : null;
  if (why !== null)
    return (
      <Card title={title}>
        <p className="max-w-measure text-sm text-fg">{why}</p>
        {places}
      </Card>
    );
  const first = page.next_level >= 0.01;
  const often = t.n(SEEN.often);
  return (
    <Card title={title}>
      <div className="flex max-w-measure flex-col gap-2 text-sm text-fg">
        <p>
          {t(
            `از این پس برای هر بازی این لیگ‌ها، پیش از شروعش، یک پیش‌بینی با همین درجه‌ها ثبت می‌شود و بعد از ${t.n(PRACTICE_MATCHES_NEEDED)} بازی (حدود هفت هفته) یک بار داوری می‌شود. درجه‌ها دیگر عوض نمی‌شوند.`,
            `From now on a forecast by these dials is recorded for every match of these leagues before it begins, and after ${t.n(PRACTICE_MATCHES_NEEDED)} of them (about seven weeks) it is judged once. The dials cannot change any more.`,
          )}
        </p>
        <p className="font-bold">
          {t(
            `${t.n(PRACTICE_MATCHES_NEEDED)} بازی فقط فرق بزرگ را درست نشان می‌دهد، حدود ${first ? '' : 'بیشتر از '}${t.n(SEEN.surely)} امتیاز${first ? ' به بالا' : ''}. بهتری‌ای به اندازه‌ی تنظیم ماشین (حدود ${t.n(SEEN.machine)} امتیاز) را از هر ۱۰۰ بار ${first ? 'حدود' : 'کمتر از'} ${often} بار می‌بیند. پس «فرقی دیده نشد» محتمل‌ترین جواب است، حتی برای یک تنظیم خوب.`,
            `${t.n(PRACTICE_MATCHES_NEEDED)} matches show only a large difference reliably, from ${first ? 'about' : 'more than'} ${t.n(SEEN.surely)} points. A gain like the machine’s (about ${t.n(SEEN.machine)} points) is seen ${first ? 'about' : 'fewer than'} ${often} times in 100. So “no difference seen” is the likeliest answer, even for a good setting.`,
          )}
        </p>
        <p className="text-muted">
          {first
            ? t(
                'پنج تنظیم اول با یک سخت‌گیری داوری می‌شوند و از ششمی به بعد هرکدام سخت‌تر. پس متوقف کردن یکی برای امتحان دیگری بی‌هزینه نیست.',
                'The first five settings are judged alike, and each after them more strictly. So stopping one to try another is not free.',
              )
            : t(
                'پنج تنظیم اول قفل شده‌اند؛ این یکی سخت‌تر از آن‌ها داوری می‌شود، و بعدی از این هم سخت‌تر.',
                'The first five settings are frozen: this one is judged more strictly than they are, and the next more strictly still.',
              )}
        </p>
      </div>
      <div className="mt-3 max-w-measure">
        <ConsoleForm action={freezePractice} submit={t('قفل کن', 'Freeze')}>
          <input type="hidden" name="run" value={run.id} />
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-xs text-muted">{t('نام', 'Name')}</span>
            <input
              type="text"
              name="name"
              required
              maxLength={PRACTICE_NAME_MAX}
              autoComplete="off"
              dir="auto"
              className={`${FIELD} min-h-touch`}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-xs text-muted">{t('چرا این تنظیم؟', 'Why this setting?')}</span>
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
      </div>
      {places}
    </Card>
  );
}
