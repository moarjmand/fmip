import type { Metadata } from 'next';
import Link from '@/components/ui/link';
import { notFound, redirect } from 'next/navigation';
import { ConversationHeader, MessageRow } from '@/components/conversation';
import {
  Composer,
  ConversationExits,
  PinMessage,
  Reactions,
  ModerateMessage,
  RemoveMessage,
} from '@/components/conversation-controls';
import { LiveConversation } from '@/components/live-conversation';
import { ReportMember } from '@/components/report-member';
import { RobotNotice } from '@/components/robot-notice';
import { isDeletedMember } from '@fmip/contracts';
import { GroupComparison } from '@/components/group-comparison';
import {
  fetchConversation,
  fetchConversationSearch,
  fetchGroup,
  fetchGroupComparison,
  fetchIncidentSwitches,
  fetchMe,
} from '@/lib/api';
import { markReadAction } from '@/lib/conversation-actions';
import { pageMetadata } from '@/lib/seo';
import { loginHref } from '@/lib/return-to';
import { sessionCookieHeader } from '@/lib/session';
import { Translated } from '@/components/translated';
import { DEFAULT_LOCALE, type Locale, isLocale } from '@/i18n/locales';
import { attribute, t } from '@/i18n/messages';
import { Button, Notice, TextField } from '@/components/ui';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const resolved: Locale = isLocale(locale) ? locale : DEFAULT_LOCALE;
  return pageMetadata({
    locale,
    path: '/messages',
    title: `${t(resolved, 'messagesPage.conversation')} · Stadiomind`,
  });
}

function first(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
}

/**
 * One conversation (blueprint 8.3, T-224).
 *
 * **Correct without a socket, and still correct with one.** Everything here
 * happens over ordinary requests. `LiveConversation` (T-237) opens the socket
 * and, when something happens, asks this page to render itself again — it
 * renders no message of its own, so there is never a second way a message can
 * look. With no JavaScript, a closed socket, or a deployment that has no Redis,
 * this page is exactly what it was, and the line under the composer says which
 * of the two is true rather than looking live while it is not.
 *
 * Reading the page is what moves the read position. That means "read" here
 * means "opened", and the product does not claim more than that: a script
 * watching the viewport would let it claim that somebody read a particular
 * message, which is a thing no page actually knows.
 */
export default async function ConversationPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale, id }, query] = await Promise.all([params, searchParams]);
  const cookie = await sessionCookieHeader();
  const me = await fetchMe(cookie);
  if (me === null) redirect(loginHref(locale, `/${locale}/messages/${id}`));

  const before = first(query.before);
  const term = first(query.q).trim();
  const result = await fetchConversation(
    id,
    before === '' ? '' : `before=${encodeURIComponent(before)}`,
    cookie,
  );

  if (!result.ok) {
    // 404 covers "no such conversation" and "you are not in it", which is the
    // API's answer and not something this page second-guesses.
    if (result.status === 404) notFound();
    return (
      <main className="mx-auto flex max-w-3xl flex-col gap-4 p-8">
        <h1 className="text-2xl font-semibold">
          <Translated locale={locale} message="messagesPage.conversation" />
        </h1>
        <Notice tone="danger" data-testid="conversation-unreachable">
          <Translated locale={locale} message="messagesPage.conversationUnreachable" />
        </Notice>
      </main>
    );
  }

  const page = result.data;
  // An administrator paused the chat (T-2016, D-488): say so before Submit.
  // Unreachable is not paused; the API still refuses a post if it is.
  const switches = await fetchIncidentSwitches();
  const chatPaused = switches.ok && switches.data.chat_paused;
  const found = term === '' ? null : await fetchConversationSearch(id, term, cookie);

  // Opening it is what marks it read, up to what this page actually showed.
  if (before === '' && term === '' && page.latest_seq > 0) {
    await markReadAction(id, page.latest_seq);
  }

  const shown = found !== null && found.ok ? found.data.messages : page.messages;

  // A thread is about a match, so what the group called it is the one thing
  // worth putting beside the conversation (T-246). Asked only for a thread:
  // there is no fixture to compare in any other kind.
  const thread = page.conversation;
  const comparison =
    thread.kind === 'group_thread' && thread.fixture !== null && thread.group !== null
      ? await fetchGroupComparison(thread.group.slug, thread.fixture.id, cookie)
      : null;

  // Who runs the group, asked of the group itself (T-1024, D-134): its owner
  // and moderators may remove others' messages with a reason, and a
  // moderator never the owner's. The API decides; this only offers the form.
  const groupRead =
    page.conversation.group === null
      ? null
      : await fetchGroup(page.conversation.group.slug, cookie);
  const standing = groupRead !== null && groupRead.ok ? groupRead.data.group.standing : null;
  // A closed group's moderators remove nothing new either: the closure is the
  // platform's, and its content is the administrators' to remove (T-1025).
  const runs =
    (standing === 'owner' || standing === 'moderator') && page.conversation.group?.closed !== true;
  const ownerName =
    groupRead !== null && groupRead.ok
      ? (groupRead.data.group.members?.find((m) => m.role === 'owner')?.username ?? null)
      : null;
  const mayModerate = (author: string): boolean =>
    runs && author !== me.username && !(standing === 'moderator' && author === ownerName);

  // What members write is marked with the group's language (T-1022, D-133);
  // a group with none, and a direct conversation, leave the page's own.
  const lang = page.conversation.group?.language ?? undefined;
  const here: Locale = isLocale(locale) ? locale : DEFAULT_LOCALE;
  const search = attribute(here, 'messagesPage.search.label');

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 p-8">
      <ConversationHeader conversation={page.conversation} me={me.username} locale={locale} />

      <Link href={`/${locale}/messages`} className="text-sm underline">
        <Translated locale={locale} message="messagesPage.all" />
      </Link>

      {comparison !== null &&
        (comparison.ok ? (
          <GroupComparison
            comparison={comparison.data.comparison}
            locale={locale}
            groupName={thread.group?.name ?? t(here, 'messagesPage.thisGroup')}
          />
        ) : (
          <Notice tone="danger" data-testid="group-comparison-unreachable">
            <Translated locale={locale} message="messagesPage.comparisonUnreachable" />
          </Notice>
        ))}

      <form action={`/${locale}/messages/${id}`} className="flex items-center gap-2">
        <TextField
          label={<Translated locale={locale} message="messagesPage.search.label" />}
          hideLabel
          id="conversation-search"
          name="q"
          type="search"
          size="sm"
          defaultValue={term}
          placeholder={search.text}
          lang={search.lang}
          data-testid="conversation-search"
        />
        <Button type="submit" variant="ghost" size="sm">
          <Translated locale={locale} message="messagesPage.search.submit" />
        </Button>
        {term !== '' && (
          <Link href={`/${locale}/messages/${id}`} className="text-sm underline">
            <Translated locale={locale} message="messagesPage.search.clear" />
          </Link>
        )}
      </form>

      {term !== '' && (
        <p className="text-sm text-muted" data-testid="conversation-search-note">
          {found !== null && found.ok ? (
            <>
              <Translated
                locale={locale}
                message="conversation.matchCount"
                count={found.data.messages.length}
                params={{ term }}
              />
              {found.data.more && <Translated locale={locale} message="messagesPage.search.more" />}
              .
            </>
          ) : (
            <Translated locale={locale} message="messagesPage.search.unreachable" />
          )}
        </p>
      )}

      {page.pinned.length > 0 && (
        // Always here, whatever page is being read: a pin nobody can find once
        // the conversation has scrolled past it is not a pin (T-225).
        <section className="flex flex-col gap-2" data-testid="conversation-pinned">
          <h2 className="text-lg font-semibold">
            <Translated locale={locale} message="messagesPage.pinned" />
          </h2>
          <ul className="flex flex-col gap-3">
            {page.pinned.map((message) => (
              <MessageRow
                key={message.id}
                message={message}
                locale={locale}
                timeZone={me.timezone}
                isMine={message.author === me.username}
                lang={lang}
              />
            ))}
          </ul>
        </section>
      )}

      {term === '' && page.has_earlier && (
        <Link
          href={`/${locale}/messages/${id}?before=${page.messages[0]?.seq ?? 1}`}
          className="text-sm underline"
          data-testid="conversation-earlier"
        >
          <Translated locale={locale} message="messagesPage.earlier" />
        </Link>
      )}

      {shown.length === 0 ? (
        <p className="text-sm text-muted" data-testid="conversation-empty">
          <Translated
            locale={locale}
            message={term === '' ? 'messagesPage.empty' : 'messagesPage.search.none'}
          />
        </p>
      ) : (
        <ul className="flex flex-col gap-4" data-testid="conversation-messages">
          {shown.map((message) => (
            <div key={message.id} className="flex flex-col gap-1">
              <MessageRow
                message={message}
                locale={locale}
                timeZone={me.timezone}
                isMine={message.author === me.username}
                lang={lang}
              />
              {message.removed === null && (
                <div className="flex flex-wrap items-center gap-3">
                  <Reactions
                    locale={locale}
                    conversationId={id}
                    messageId={message.id}
                    reactions={message.reactions}
                  />
                  <PinMessage
                    locale={locale}
                    conversationId={id}
                    messageId={message.id}
                    pinned={message.pinned}
                  />
                  {message.author === me.username && (
                    <RemoveMessage locale={locale} conversationId={id} messageId={message.id} />
                  )}
                  {mayModerate(message.author) && (
                    <ModerateMessage locale={locale} conversationId={id} messageId={message.id} />
                  )}
                  {/* Somebody else's words (T-1973): their author is reported. A
                      deleted member has nobody to report. */}
                  {message.author !== me.username && !isDeletedMember(message.author) && (
                    <ReportMember locale={locale} username={message.author} fromMessage />
                  )}
                </div>
              )}
            </div>
          ))}
        </ul>
      )}

      {term === '' && !page.conversation.left && (
        <LiveConversation
          conversationId={id}
          latestSeq={page.latest_seq}
          labels={{
            live: <Translated locale={locale} message="messagesPage.live.live" />,
            connecting: <Translated locale={locale} message="messagesPage.live.connecting" />,
            offline: <Translated locale={locale} message="messagesPage.live.offline" />,
          }}
        />
      )}

      {!page.conversation.left && page.conversation.group?.closed !== true && !chatPaused && (
        <RobotNotice
          locale={locale}
          page={page}
          room={groupRead !== null && groupRead.ok ? groupRead.data.group.members : null}
        />
      )}

      <Composer
        locale={locale}
        conversationId={id}
        disabled={
          page.conversation.left ? (
            <Translated locale={locale} message="messagesPage.composer.left" />
          ) : page.conversation.group?.closed === true ? (
            <Translated locale={locale} message="messagesPage.composer.closed" />
          ) : chatPaused ? (
            <span data-testid="composer-paused">
              <Translated locale={locale} message="shared.postingPaused" />
            </span>
          ) : undefined
        }
      />

      <ConversationExits
        locale={locale}
        conversationId={id}
        muted={page.conversation.muted}
        left={page.conversation.left}
      />
    </main>
  );
}
