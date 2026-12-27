'use client';

import { type ReactNode, useState, useTransition } from 'react';
import type { Competitor, CompetitorPage } from '@fmip/contracts';
import {
  COMPETITOR_COMPARISON_CONCLUSION_MAX,
  COMPETITOR_COMPARISON_TITLE_MAX,
  COMPETITOR_FIELDS,
  COMPETITOR_LABEL_MAX,
  COMPETITOR_NAME_MAX,
  COMPETITOR_REASON_MAX,
  COMPETITOR_SUMMARY_MAX,
  COMPETITOR_TERMS_MAX,
  COMPETITOR_TOPICS,
  COMPETITOR_URL_MAX,
} from '@fmip/contracts/console';
import { useT } from '#console-t';
import type { ConsoleFormState } from '@/lib/console-actions';
import {
  addCompetitorPage,
  editCompetitorPage,
  removeCompetitorPicture,
  requestFromNote,
  saveCompetitor,
  saveComparison,
} from '@/lib/console-competitor-actions';
import { FIELD_WORDS, TOPIC_WORDS } from './competitor-words';
import { ConsoleForm } from './console-form';

/** What a person fills in on the page of competitors (T-2376 to T-2378, D-620). */

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';
const FIELD =
  'min-h-touch w-full rounded-control border border-strong bg-canvas px-3 text-sm text-fg focus:outline-2 focus:outline-focus';
export const SECOND = `min-h-touch rounded-control border border-strong bg-surface px-3 text-sm text-fg hover:bg-surface-raised disabled:opacity-60 ${FOCUS}`;

function Labelled({ words, children }: { words: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-sm">
      <span className="text-xs text-muted">{words}</span>
      {children}
    </label>
  );
}

/**
 * One press that changes something and says how it went. With `sure`, the
 * first press only asks: what cannot be undone is never one press away.
 */
export function ActButton({
  act,
  children,
  sure,
  className = SECOND,
}: {
  act: () => Promise<ConsoleFormState>;
  children: string;
  sure?: string;
  className?: string;
}) {
  const t = useT();
  const [asked, setAsked] = useState(false);
  const [state, setState] = useState<ConsoleFormState>({ error: null, done: null });
  const [pending, start] = useTransition();
  const run = (): void => {
    setAsked(false);
    start(async () => setState(await act()));
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {asked && sure !== undefined ? (
        <>
          <span className="text-sm text-fg">{sure}</span>
          <button type="button" onClick={run} className={`${SECOND} border-danger text-danger`}>
            {t('بله', 'Yes')}
          </button>
          <button type="button" onClick={() => setAsked(false)} className={SECOND}>
            {t('نه', 'No')}
          </button>
        </>
      ) : (
        <button
          type="button"
          disabled={pending}
          onClick={sure === undefined ? run : () => setAsked(true)}
          className={className}
        >
          {pending ? '…' : children}
        </button>
      )}
      <span role="status" className="text-sm">
        {state.error !== null && <span className="text-danger">{state.error}</span>}
        {state.done !== null && <span className="text-success">{state.done}</span>}
      </span>
    </span>
  );
}

export function CompetitorForm({ one }: { one?: Competitor }) {
  const t = useT();
  return (
    <ConsoleForm
      action={saveCompetitor}
      submit={one === undefined ? t('افزودن رقیب', 'Add the competitor') : t('ذخیره', 'Save')}
    >
      {one !== undefined && <input type="hidden" name="id" value={one.id} />}
      <div className="grid gap-3 md:grid-cols-3">
        <Labelled words={t('نام به لاتین', 'Name')}>
          <input
            name="name"
            required
            maxLength={COMPETITOR_NAME_MAX}
            defaultValue={one?.name}
            dir="ltr"
            className={FIELD}
          />
        </Labelled>
        <Labelled words={t('نام به فارسی', 'Name in Persian')}>
          <input
            name="name_fa"
            maxLength={COMPETITOR_NAME_MAX}
            defaultValue={one?.name_fa ?? ''}
            dir="rtl"
            className={FIELD}
          />
        </Labelled>
        <Labelled words={t('گروه', 'Group')}>
          <select name="field" defaultValue={one?.field ?? 'persian'} className={FIELD}>
            {COMPETITOR_FIELDS.map((field) => (
              <option key={field} value={field}>
                {t(FIELD_WORDS[field])}
              </option>
            ))}
          </select>
        </Labelled>
      </div>
      <Labelled
        words={t(
          'در یک جمله: چه چیزی از او یاد می‌گیریم؟',
          'In a sentence: what do we learn from it?',
        )}
      >
        <input
          name="summary"
          maxLength={COMPETITOR_SUMMARY_MAX}
          defaultValue={one?.summary ?? ''}
          dir="auto"
          className={FIELD}
        />
      </Labelled>
      <label className="inline-flex min-h-touch items-center gap-2 self-start text-sm text-fg">
        <input type="checkbox" name="main" defaultChecked={one?.main ?? false} />
        {t('از رقیب‌های اصلی است و اول دیده شود', 'A main rival, shown among the first')}
      </label>
    </ConsoleForm>
  );
}

function TopicField({ value }: { value?: string }) {
  const t = useT();
  return (
    <Labelled words={t('موضوع', 'Subject')}>
      <select name="topic" defaultValue={value ?? 'home'} className={FIELD}>
        {COMPETITOR_TOPICS.map((topic) => (
          <option key={topic} value={topic}>
            {t(TOPIC_WORDS[topic])}
          </option>
        ))}
      </select>
    </Labelled>
  );
}

/** A new page or account. Which network it is follows from its address. */
export function PageForm({ competitorId }: { competitorId: string }) {
  const t = useT();
  return (
    <ConsoleForm action={addCompetitorPage} submit={t('افزودن صفحه', 'Add the page')}>
      <input type="hidden" name="competitor_id" value={competitorId} />
      <div className="grid gap-3 md:grid-cols-[2fr_1fr_1fr]">
        <Labelled words={t('نشانی صفحه یا حساب', 'Address of the page or account')}>
          <input
            name="url"
            type="url"
            required
            maxLength={COMPETITOR_URL_MAX}
            placeholder="https://"
            dir="ltr"
            className={FIELD}
          />
        </Labelled>
        <TopicField />
        <Labelled words={t('نام دلخواه', 'A name of its own')}>
          <input name="label" maxLength={COMPETITOR_LABEL_MAX} dir="auto" className={FIELD} />
        </Labelled>
      </div>
    </ConsoleForm>
  );
}

export function PageEditForm({ page }: { page: CompetitorPage }) {
  const t = useT();
  return (
    <ConsoleForm action={editCompetitorPage} submit={t('ذخیره', 'Save')}>
      <input type="hidden" name="id" value={page.id} />
      <div className="grid gap-3 md:grid-cols-[2fr_1fr_1fr]">
        <Labelled words={t('نشانی', 'Address')}>
          <input
            name="url"
            type="url"
            required
            maxLength={COMPETITOR_URL_MAX}
            defaultValue={page.url}
            dir="ltr"
            className={FIELD}
          />
        </Labelled>
        <TopicField value={page.topic} />
        <Labelled words={t('نام دلخواه', 'A name of its own')}>
          <input
            name="label"
            maxLength={COMPETITOR_LABEL_MAX}
            defaultValue={page.label ?? ''}
            dir="auto"
            className={FIELD}
          />
        </Labelled>
      </div>
      <label className="inline-flex min-h-touch items-center gap-2 self-start text-sm text-fg">
        <input type="checkbox" name="pictures" defaultChecked={page.mode === 'by_hand'} />
        {t(
          'از این صفحه عکس نگه می‌داریم (بدون تیک: فقط لینک)',
          'We keep pictures of this page (unticked: the link alone)',
        )}
      </label>
      <Labelled
        words={t(
          'شرط‌های خود سایت درباره‌ی عکس گرفتن',
          'What the site’s own terms say about pictures',
        )}
      >
        <input
          name="terms_note"
          maxLength={COMPETITOR_TERMS_MAX}
          defaultValue={page.terms_note ?? ''}
          dir="auto"
          className={FIELD}
        />
      </Labelled>
      <label className="inline-flex min-h-touch items-center gap-2 self-start text-sm text-fg">
        <input type="checkbox" name="terms_read" />
        {t('امروز شرط‌ها را خواندم', 'I read the terms today')}
      </label>
    </ConsoleForm>
  );
}

export function RemovePictureForm({ pictureId }: { pictureId: string }) {
  const t = useT();
  return (
    <ConsoleForm
      action={removeCompetitorPicture}
      submit={t('برداشتن همیشگی عکس', 'Take the picture away for good')}
      submitClassName={`${SECOND} border-danger text-danger`}
    >
      <input type="hidden" name="id" value={pictureId} />
      <p className="text-sm text-muted">
        {t(
          'فایل عکس پاک می‌شود و برنمی‌گردد؛ روز، توضیح و یادداشت‌هایش می‌ماند.',
          'Its file is deleted and does not come back; its day, note and remarks stay.',
        )}
      </p>
      <Labelled words={t('دلیل', 'Reason')}>
        <input
          name="reason"
          required
          maxLength={COMPETITOR_REASON_MAX}
          dir="auto"
          className={FIELD}
        />
      </Labelled>
    </ConsoleForm>
  );
}

/** Keeps what stands side by side, with what it taught; with `id`, a kept one is changed. */
export function ComparisonForm({
  id,
  pictures,
  title,
  conclusion,
}: {
  id?: string;
  pictures: readonly string[];
  title?: string;
  conclusion?: string | null;
}) {
  const t = useT();
  return (
    <ConsoleForm
      action={saveComparison}
      submit={id === undefined ? t('ذخیره‌ی مقایسه', 'Save the comparison') : t('ذخیره', 'Save')}
    >
      {id !== undefined && <input type="hidden" name="id" value={id} />}
      <input type="hidden" name="pictures" value={pictures.join(',')} />
      <Labelled words={t('عنوان', 'Title')}>
        <input
          name="title"
          required
          maxLength={COMPETITOR_COMPARISON_TITLE_MAX}
          defaultValue={title}
          dir="auto"
          className={FIELD}
        />
      </Labelled>
      <Labelled
        words={t(
          'نتیجه: چه کاری از آن برای ما درمی‌آید؟',
          'Conclusion: what should we do about it?',
        )}
      >
        <textarea
          name="conclusion"
          rows={3}
          maxLength={COMPETITOR_COMPARISON_CONCLUSION_MAX}
          defaultValue={conclusion ?? ''}
          dir="auto"
          className={`${FIELD} py-2`}
        />
      </Labelled>
    </ConsoleForm>
  );
}

/** An idea becomes a teammate request, with where it was seen. */
export function RequestFromNote({
  noteId,
  body,
  seen,
}: {
  noteId: string;
  body: string;
  /** Whose page, which and when: the request's second line. */
  seen: string;
}) {
  const t = useT();
  return (
    <ActButton act={() => requestFromNote(noteId, body, `${body}\n\n${seen}`)}>
      {t('درخواستش کن', 'Make it a request')}
    </ActButton>
  );
}
