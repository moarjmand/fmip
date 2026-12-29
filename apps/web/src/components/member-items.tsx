'use client';

import { MemberWords } from '@/components/member-words';
import { useActionState } from 'react';
import Link from '@/components/ui/link';
import {
  MEMBER_ITEMS_SHOWN,
  type MemberItem,
  type QueuedReport,
  type RemovableItemKind,
  isCrewMember,
  isRobotMember,
} from '@fmip/contracts';
import { removeItemAction } from '@/lib/moderation-actions';
import { adminTime } from '@/lib/admin-time';
import { Button, Checkbox, FormStatus, Select, TextArea, TextField } from '@/components/ui';

/**
 * What a member wrote that others read and is still shown, each one a
 * moderator can take down by a decision (T-2078, biz-2026-12-10-01): their
 * group messages and match-panel posts, newest first. Direct messages are
 * private and never listed; one is taken down only from a report its
 * recipient filed (D-512), in the "From a report" form below the list, which
 * is offered only while the member has a report and names the report it
 * answers.
 *
 * The removal is the API's: a `content_removed` decision naming the item,
 * the moderator's tombstone its readers see ("removed by a moderator"), and
 * the audit row with the words as they were (rule 10). The member reads the
 * reason on their account and may appeal it; an overturned appeal puts the
 * item back (D-512).
 */

const KIND_LABELS: Record<RemovableItemKind, string> = {
  message: 'Message',
  panel_post: 'Panel post',
};

function ReasonField() {
  return (
    <TextArea
      label="Why it is being taken down (the member reads this)"
      name="reason"
      rows={2}
      required
      placeholder="Say why. This is recorded with your name."
      hint="Shown to the member on their account; your name is not. Do not name or hint at who reported them."
    />
  );
}

/** A dangerous step asks for a second, deliberate act before it is sent. */
function ConfirmField() {
  return (
    <Checkbox
      name="confirm"
      value="yes"
      required
      label="I have read it, and it should come down"
      labelClassName="min-h-touch"
    />
  );
}

function RemoveListed({
  locale,
  username,
  item,
}: {
  locale: string;
  username: string;
  item: MemberItem;
}) {
  const [state, formAction, pending] = useActionState(
    removeItemAction.bind(null, locale, username),
    null,
  );
  return (
    <form action={formAction} className="flex flex-col gap-1">
      <input type="hidden" name="item_kind" value={item.kind} />
      <input type="hidden" name="item_id" value={item.id} />
      <ReasonField />
      <ConfirmField />
      <Button
        type="submit"
        variant="danger"
        pending={pending}
        pendingLabel="Taking it down…"
        data-testid={`moderation-remove-${item.id}`}
        className="self-start"
      >
        {item.kind === 'panel_post' ? 'Take this post down' : 'Take this message down'}
      </Button>
      {state !== null && <FormStatus ok={state.ok}>{state.message}</FormStatus>}
    </form>
  );
}

function RemoveFromReport({
  locale,
  username,
  reports,
}: {
  locale: string;
  username: string;
  reports: QueuedReport[];
}) {
  const [state, formAction, pending] = useActionState(
    removeItemAction.bind(null, locale, username),
    null,
  );
  return (
    <form action={formAction} className="flex flex-col gap-2" data-testid="moderation-remove-by-id">
      <p className="text-muted" data-testid="moderation-remove-private-note">
        A direct message is private: it can be taken down only from a report its recipient filed
        about this member. Its words are then kept in the audit log, which administrators can read.
      </p>
      <Select label="The report it answers" name="report_id" size="sm">
        {reports.map((report) => (
          <option key={report.id} value={report.id}>
            {`@${report.reporter} · ${report.reason} · ${report.created_at.slice(0, 10)}`}
          </option>
        ))}
      </Select>
      <div className="flex flex-wrap items-end gap-3 text-sm">
        <Select label="Kind" name="item_kind" size="sm">
          {(['message', 'panel_post'] as const).map((kind) => (
            <option key={kind} value={kind}>
              {KIND_LABELS[kind]}
            </option>
          ))}
        </Select>
        <TextField
          label="Its id, or a text that holds it"
          name="item_id"
          required
          size="sm"
          controlClassName="w-80 max-w-full"
        />
      </div>
      <ReasonField />
      <ConfirmField />
      <Button
        type="submit"
        variant="danger"
        pending={pending}
        pendingLabel="Taking it down…"
        className="self-start"
      >
        Take it down
      </Button>
      {state !== null && <FormStatus ok={state.ok}>{state.message}</FormStatus>}
    </form>
  );
}

function Place({ locale, item }: { locale: string; item: MemberItem }) {
  if (item.place.kind === 'group') {
    return (
      <Link href={`/${locale}/groups/${encodeURIComponent(item.place.slug)}`} className="underline">
        <bdi>{item.place.name}</bdi>
      </Link>
    );
  }
  return (
    <Link href={`/${locale}/match/${item.place.fixture_id}`} className="underline">
      a match&apos;s panel
    </Link>
  );
}

export function MemberItems({
  locale,
  username,
  items,
  reports,
}: {
  locale: string;
  username: string;
  items: MemberItem[];
  /** The reports about them; the removal by id is offered only from one (D-512). */
  reports: QueuedReport[];
}) {
  // The twelve write no message and no post: nothing to take down (D-650). The crew does (D-658).
  const name = username.toLowerCase();
  if (isRobotMember(name) && !isCrewMember(name)) return null;
  // A report a decision has already answered opens nothing more (T-2099).
  const open = reports.filter((report) => report.decision_id === null);
  return (
    <section className="flex flex-col gap-3" data-testid="moderation-history-items">
      <h2 className="text-lg font-semibold">What they wrote that is shown</h2>
      <p className="text-sm text-muted">
        Their group messages and match-panel posts still shown, newest first (at most{' '}
        {MEMBER_ITEMS_SHOWN}). Taking one down records a “content removed” decision; its readers
        then see that a moderator removed it, and the member may appeal. An overturned appeal puts
        it back.
      </p>
      {items.length === 0 ? (
        <p className="text-sm text-muted" data-testid="moderation-history-items-none">
          Nothing of theirs is shown in a group or a match panel.
        </p>
      ) : (
        <ul className="flex flex-col gap-4 text-sm">
          {items.map((item) => (
            <li key={item.id} className="flex flex-col gap-1" data-testid="moderation-item">
              <span className="text-muted">
                <span className="font-medium text-fg">{KIND_LABELS[item.kind]}</span> in{' '}
                <Place locale={locale} item={item} />,{' '}
                <time dateTime={item.created_at}>{adminTime(item.created_at)}</time>
              </span>
              <MemberWords text={item.body} className="whitespace-pre-wrap" />
              <RemoveListed locale={locale} username={username} item={item} />
            </li>
          ))}
        </ul>
      )}
      {open.length === 0 ? (
        <p className="text-sm text-muted" data-testid="moderation-remove-no-report">
          A direct message, or an item not listed here, is taken down only from a report about them;
          there is none.
        </p>
      ) : (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">
            From a report: a direct message or another item it cited
          </summary>
          <div className="mt-2">
            <RemoveFromReport locale={locale} username={username} reports={open} />
          </div>
        </details>
      )}
    </section>
  );
}
