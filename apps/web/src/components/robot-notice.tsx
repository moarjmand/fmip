import { type ConversationPage, type GroupMember, isCrewMember } from '@fmip/contracts';
import { Translated } from '@/components/translated';
import Link from '@/components/ui/link';
import type { MessageKey } from '@/i18n/messages';
import { isGone } from '@/lib/member-name';

/** The sentence a conversation needs before its box, or null where no robot that writes is in it. */
export function robotNotice(
  members: readonly { username: string }[],
  room: readonly { username: string }[] | null,
): MessageKey | null {
  const robot = ({ username }: { username: string }): boolean =>
    isCrewMember(username) && !isGone(username);
  if (members.some(robot)) return 'crewNotice.direct';
  return room?.some(robot) === true ? 'crewNotice.group' : null;
}

/**
 * Before the box in a conversation with one of the robots that use the site as
 * members do (T-2482, D-658): what is written there may go to the company whose
 * language model answers. Said where it is written, not only on the robots'
 * page, which few open first.
 */
export function RobotNotice({
  locale,
  page,
  room,
}: {
  locale: string;
  page: ConversationPage;
  /** The group's members, or null where there is no group or they could not be read. */
  room: readonly GroupMember[] | null;
}) {
  // Members nobody could read: whoever wrote what is on the page was there.
  const there =
    room ??
    (page.conversation.group === null
      ? null
      : [...page.messages, ...page.pinned].map(({ author }) => ({ username: author })));
  const message = robotNotice(page.conversation.members, there);
  if (message === null) return null;
  return (
    <p className="text-sm text-muted" data-testid="robot-notice">
      <Translated locale={locale} message={message} />{' '}
      <Link href={`/${locale}/robots`} className="underline">
        <Translated locale={locale} message="crewNotice.more" />
      </Link>
    </p>
  );
}
