import type { ReactNode } from 'react';
import type { ConsoleSiteMark } from '@fmip/contracts';
import { useT } from '#console-t';
import { reasonWords } from './site-words';

/** When, who and why; `lead` says what of, where the line above does not. */
export function Mark({
  mark,
  lead,
  children,
}: {
  mark: ConsoleSiteMark;
  lead?: string;
  children?: ReactNode;
}) {
  const t = useT();
  return (
    <>
      {lead !== undefined && `${lead}: `}
      {t.when(mark.at)}
      {t.comma}
      <bdi dir="ltr">{mark.by}</bdi>
      {children}
      {t('؛ دلیل: «', '; reason: “')}
      <bdi className="break-words">{reasonWords(mark.reason, t)}</bdi>
      {t('»', '”')}
    </>
  );
}
