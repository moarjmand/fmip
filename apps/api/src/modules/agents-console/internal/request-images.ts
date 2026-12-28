/**
 * Pictures on the teammate requests (T-1731, D-357): the caption and the
 * ceiling. What an upload may be and how it is stored is `pictures/upload.ts`
 * (shared since T-2370).
 */

import { CONSOLE_REQUEST_IMAGE_CAPTION_MAX } from '@fmip/contracts/console';
import type { Checked } from '../../../pictures/upload';
import { cleanText } from './console-rules';

/** The `rate_limit` row of a console person's uploads. */
export const IMAGE_CEILING = 'console_request_image';
export const IMAGE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A caption: trimmed, at most 300 characters; `''` or none is no caption. */
export function checkCaption(value: unknown): Checked<string | null> {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== 'string') return { ok: false, reason: 'A caption is text.' };
  const text = cleanText(value).replace(/\n+/g, ' ').trim();
  if ([...text].length > CONSOLE_REQUEST_IMAGE_CAPTION_MAX)
    return {
      ok: false,
      reason: `A caption is at most ${CONSOLE_REQUEST_IMAGE_CAPTION_MAX} characters.`,
    };
  return { ok: true, value: text === '' ? null : text };
}
