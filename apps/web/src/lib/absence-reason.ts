import type { AbsenceReasonCode } from '@fmip/contracts';
import type { t } from '@/i18n/messages';

type MessageKey = Parameters<typeof t>[1];

/** An absence's broad kind, when its reason is not one we can name. */
const ABSENCE_KIND_KEY = {
  injury: 'player.availability.kind.injury',
  suspension: 'player.availability.kind.suspension',
  illness: 'player.availability.kind.illness',
  other: 'player.availability.kind.other',
} as const satisfies Record<'injury' | 'suspension' | 'illness' | 'other', MessageKey>;

/**
 * The reason a player's absence line says (T-2046), as the match centre's
 * Availability module does (T-1601, T-1626): ours from `reason_code`, else
 * the broad kind, else nothing, and the line says the status alone. Never
 * the feed's own English words, on any page. Used by the key players line
 * and the player page.
 */
export function absenceReasonKey(a: {
  kind: keyof typeof ABSENCE_KIND_KEY | null;
  reason_code?: AbsenceReasonCode | null;
}): MessageKey | null {
  if (a.reason_code !== undefined && a.reason_code !== null)
    return `matchCentre.absenceReason.${a.reason_code}`;
  return a.kind === null ? null : ABSENCE_KIND_KEY[a.kind];
}
