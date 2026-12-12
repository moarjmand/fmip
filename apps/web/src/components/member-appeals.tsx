import { MemberWords } from '@/components/member-words';
import { adminTime } from '@/lib/admin-time';
import { APPEAL_RESPONSE_DAYS, type QueuedAppeal, isDeletedMember } from '@fmip/contracts';
import { AppealAnswerForm } from '@/components/appeal-answer-form';
import { MemberHandle, MemberName } from '@/components/member-name';
import Link from '@/components/ui/link';

/**
 * Members' appeals of sanctions and decisions (T-1973, D-464): in the queue
 * for every member (unanswered first, the longest waiting first), and on one
 * member's history page for theirs (newest first). What was appealed, the
 * decision's reason, the appeal's words, when and how many days ago.
 *
 * T-2060 (D-499): each is answered once, upheld or overturned with a reason
 * (`AppealAnswerForm`); an answered one shows the answer and who gave it, and
 * one unanswered past `APPEAL_RESPONSE_DAYS` is flagged, since the rules
 * promise an answer within that time. The appeal itself stays as written.
 *
 * A server component, so a member is named by the rule (`member-name.tsx`):
 * a deleted account is "a deleted member", with no handle and no link.
 */
export function MemberAppeals({
  locale,
  appeals,
  showMember = false,
}: {
  locale: string;
  appeals: QueuedAppeal[];
  /** In the queue, each appeal names its member and links to their history. */
  showMember?: boolean;
}) {
  if (appeals.length === 0) {
    return (
      <p className="text-sm text-muted" data-testid="moderation-appeals-empty">
        No appeal has been written.
      </p>
    );
  }
  return (
    <ul className="flex flex-col gap-3" data-testid="moderation-appeals">
      {appeals.map((appeal) => (
        <li
          key={appeal.id}
          className="flex flex-col gap-1 rounded border border-default p-3 text-sm"
          data-testid="moderation-appeal"
        >
          <p className="flex flex-wrap items-baseline gap-x-2">
            {showMember &&
              (isDeletedMember(appeal.username) ? (
                <MemberName locale={locale} member={{ username: appeal.username }} />
              ) : (
                <Link
                  href={`/${locale}/admin/moderation/${encodeURIComponent(appeal.username)}`}
                  className="font-medium underline"
                >
                  <MemberHandle username={appeal.username} />
                </Link>
              ))}
            <span className="font-medium">
              {appeal.sanction_id === null
                ? appeal.outcome
                : `${appeal.scope ?? 'restriction'} (${appeal.active === true ? 'in force' : 'not in force'})`}
            </span>
            <span className="text-muted">
              appealed <time dateTime={appeal.created_at}>{adminTime(appeal.created_at)}</time> (
              {ageInDays(appeal.created_at)} days ago)
            </span>
            {appeal.overdue && (
              <span className="font-medium text-danger" data-testid="moderation-appeal-overdue">
                Unanswered for over {APPEAL_RESPONSE_DAYS} days
              </span>
            )}
          </p>
          {/* Written words keep their own direction: moderators and members write Persian. */}
          <p className="text-muted">Decision&apos;s reason:</p>
          <MemberWords text={appeal.decision_reason} className="whitespace-pre-wrap text-muted" />
          <MemberWords
            text={appeal.body}
            className="whitespace-pre-wrap"
            data-testid="moderation-appeal-body"
          />
          {appeal.answer === null ? (
            <AppealAnswerForm locale={locale} appeal={appeal} />
          ) : (
            <div
              className="flex flex-col gap-1 border-t border-default pt-2"
              data-testid="moderation-appeal-answer"
            >
              <p className="font-medium">
                {appeal.answer.outcome === 'upheld' ? 'Upheld' : 'Overturned'} by{' '}
                <MemberHandle username={appeal.answer.moderator} />{' '}
                <time dateTime={appeal.answer.answered_at}>
                  {adminTime(appeal.answer.answered_at)}
                </time>
              </p>
              {appeal.answer.own_decision && (
                // Allowed, and flagged (the maintainer's choice, D-499).
                <p
                  className="font-medium text-warning"
                  data-testid="moderation-appeal-own-decision"
                >
                  Answered the appeal of their own decision
                </p>
              )}
              <MemberWords text={appeal.answer.reason} className="whitespace-pre-wrap" />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Whole days since an ISO time, by the server's clock at render; never below zero. */
function ageInDays(iso: string): number {
  return Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 86_400_000));
}
