'use client';

import { useState } from 'react';
import { useT } from '#console-t';
import { AddPicture } from './competitor-add';
import { type AddGroup, addTarget, FOCUS } from './competitor-words';

/**
 * A picture added from any part of the page (T-2376, D-620): which page it is
 * of, then the same form as on that page. What the page is worth is how many
 * pictures it holds, so the way in is never more than one press away.
 */
export function QuickAdd({
  base,
  today,
  groups,
}: {
  base: string;
  /** Tehran's day, from the server. */
  today: string;
  groups: readonly AddGroup[];
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [id, setId] = useState('');
  // A picture on its way: closed or turned to another page, nobody would hear
  // how it ended, and it would be sent again.
  const [busy, setBusy] = useState(false);
  const target = addTarget(groups, id);
  if (groups.length === 0) return null;
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls="quick-add"
        disabled={busy}
        onClick={() => setOpen(!open)}
        className={`inline-flex min-h-touch items-center gap-1.5 rounded-control border px-4 text-sm font-bold disabled:opacity-60 ${FOCUS} ${
          open
            ? 'border-strong bg-surface text-fg hover:bg-surface-raised'
            : 'border-transparent bg-brand text-on-brand'
        }`}
      >
        <span aria-hidden="true">{open ? '×' : '＋'}</span>
        {open ? t('بستن', 'Close') : t('افزودن عکس', 'Add a picture')}
      </button>
      <section
        id="quick-add"
        hidden={!open}
        aria-label={t('افزودن عکس', 'Add a picture')}
        className="basis-full rounded-card border border-default bg-surface p-4 md:p-5"
      >
        {open && (
          <div className="flex flex-col gap-5">
            <label className="flex max-w-measure flex-col gap-1 text-xs text-muted">
              {t('عکس از کدام صفحه است؟', 'Which page is it of?')}
              <select
                value={id}
                disabled={busy}
                onChange={(event) => setId(event.currentTarget.value)}
                className="min-h-touch w-full rounded-control border border-strong bg-canvas px-3 text-sm text-fg disabled:opacity-60 focus:outline-2 focus:outline-focus"
              >
                <option value="">{t('انتخاب کنید', 'Choose')}</option>
                {groups.map((group) => (
                  <optgroup key={group.words} label={group.words}>
                    {group.pages.map((page) => (
                      <option key={page.id} value={page.id}>
                        {page.words}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
            {target !== undefined && (
              <AddPicture
                base={base}
                pageId={target.id}
                url={target.url}
                today={today}
                keepDays={target.keepDays}
                account={target.account}
                showing={null}
                onBusy={setBusy}
              />
            )}
          </div>
        )}
      </section>
    </>
  );
}
