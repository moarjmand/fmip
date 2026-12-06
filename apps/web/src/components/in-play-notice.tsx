import type { MatchCentre } from '@fmip/contracts';
import { DEFAULT_LOCALE, isLocale } from '@/i18n/locales';
import { message } from '@/i18n/messages';
import { MessageText } from '@/components/message-text';
import { type InPlayNoteKey, awaitingInPlayNote, suspendedNote } from '@/lib/scores';

const KEYS: readonly InPlayNoteKey[] = [
  'scores.card.suspendedAt',
  'scores.card.suspendedScore',
  'scores.card.suspendedMinute',
  'scores.card.resumesAt',
  'scores.card.awaitingInPlay',
  'scores.card.awaitingInPlayNever',
];

/**
 * The match band's lines for a match stopped or held in play without an
 * answer (T-2022, D-490), drawn on the server so the words stay off the
 * client: `awaiting`, "Awaiting update · last checked {time}" from the
 * provider's last answer about the match (never the row's last change);
 * `suspended`, "Suspended at 25′ (0–0)." and a new time only where the
 * fixture list has moved the kick-off. Each is absent when it does not apply.
 */
export function inPlayHero(
  locale: string,
  fixture: MatchCentre['fixture'],
  timeZone: string,
  now: number,
): { awaiting?: React.ReactNode; suspended?: React.ReactNode } {
  const resolved = isLocale(locale) ? locale : DEFAULT_LOCALE;
  const words = Object.fromEntries(KEYS.map((key) => [key, message(resolved, key)])) as Record<
    InPlayNoteKey,
    ReturnType<typeof message>
  >;
  const awaiting = awaitingInPlayNote(fixture, locale, timeZone, now, words);
  const stopped = suspendedNote(fixture, locale, timeZone, now, words);
  return {
    ...(awaiting === null
      ? {}
      : {
          awaiting: (
            <p
              role="status"
              className="text-center text-sm font-medium text-warning"
              data-testid="awaiting-in-play"
            >
              <MessageText message={awaiting} />
            </p>
          ),
        }),
    ...(stopped === null
      ? {}
      : {
          suspended: (
            <p className="text-center text-sm font-medium text-muted" data-testid="suspended-note">
              {stopped.map((note, i) => (
                <span key={i}>
                  {i > 0 && ' '}
                  <MessageText message={note} />
                </span>
              ))}
            </p>
          ),
        }),
  };
}
