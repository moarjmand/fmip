import { ConsoleLink as Link } from '@/app/console/console-link';
import { AgentPortrait } from '../../../../agent-portrait';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { CONSOLE_MESSAGE_MAX } from '@fmip/contracts';
import { postMessage } from '@/lib/console-actions';
import { consoleConversation, consoleSnapshot } from '@/lib/console-api';
import { ChatThread } from '../../../../chat';
import { ConsoleForm } from '../../../../console-form';
import { Card, agentTitle, inputClass } from '../../../../ui';
import { plural } from '@/lib/console-lang';
import { consoleT } from '@/lib/console-t-server';

type Props = {
  params: Promise<{ name: string }>;
  searchParams: Promise<{ before?: string | string[] }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = await consoleT();
  return {
    title: t(
      `گفتگو با ${agentTitle((await params).name, t)}`,
      `Chat with ${agentTitle((await params).name, t)}`,
    ),
  };
}

/**
 * The chat with one agent (T-1722, D-350): the conversation, newest last,
 * and a box to write in. The page draws on the server; the reply comes from
 * the maintainer's computer, so the page says how long it takes.
 */
export default async function ConsoleAgentChatPage({ params, searchParams }: Props) {
  const t = await consoleT();
  const { name } = await params;
  const raw = (await searchParams).before;
  const before = typeof raw === 'string' && raw !== '' ? raw : undefined;
  const [snapshotResult, conversationResult] = await Promise.all([
    consoleSnapshot(),
    consoleConversation(name, before),
  ]);
  const snapshot = snapshotResult.ok ? snapshotResult.data.snapshot : null;
  const agent = snapshot?.agents.find((a) => a.name === name);
  if (snapshot === null || agent === undefined) notFound();
  const conversation = conversationResult.ok ? conversationResult.data : null;
  const first = conversation?.messages[0];

  return (
    <>
      <div className="flex flex-col gap-2">
        <Link href={`/agents/${encodeURIComponent(name)}`} className="text-sm text-accent">
          {t('→', '←')} {agentTitle(name, t)}
        </Link>
        <div className="flex items-center gap-3">
          <AgentPortrait name={name} size={56} />
          <h1 className="text-xl font-bold">
            {t(<>گفتگو با {agentTitle(name, t)}</>, <>Chat with {agentTitle(name, t)}</>)}
          </h1>
        </div>
        <p className="max-w-measure text-sm text-muted">
          {t(
            'پیام‌ها هر وقت نگهدارنده بخواهد پاسخ داده می‌شوند: رایانه‌ی او پیام‌های تازه را برمی‌دارد، عامل را با همین گفتگو اجرا می‌کند و جوابش را اینجا می‌گذارد. عامل سؤال جواب می‌دهد و کار پیشنهاد می‌کند، ولی طبق منشور تیم روی سرور کاری انجام نمی‌دهد؛ پیام شما دستوری فراتر از منشور به او نمی‌دهد.',
            'Messages are answered whenever the maintainer chooses: their computer picks up new messages, runs the agent with this conversation and puts its answer here. The agent answers questions and suggests work, but under the team charter does nothing on the server; your message gives it no instruction beyond the charter.',
          )}
        </p>
      </div>

      <Card
        title={t('گفتگو', 'Chat')}
        action={
          <Link href={`/agents/${encodeURIComponent(name)}/chat`} className="text-sm text-accent">
            {t('تازه کن', 'Refresh')}
          </Link>
        }
      >
        {conversation === null ? (
          <p className="text-sm text-danger" role="alert">
            {t(
              'گفتگو خوانده نشد. کمی بعد دوباره امتحان کنید.',
              'The chat could not be read. Try again shortly.',
            )}
          </p>
        ) : (
          <>
            {conversation.has_older && first !== undefined && (
              <Link
                href={`/agents/${encodeURIComponent(name)}/chat?before=${encodeURIComponent(first.id)}`}
                className="mb-3 inline-block text-sm text-accent"
              >
                {t('پیام‌های قدیمی‌تر', 'Older messages')}
              </Link>
            )}
            <ChatThread messages={conversation.messages} />
            {before !== undefined && (
              <Link
                href={`/agents/${encodeURIComponent(name)}/chat`}
                className="mt-3 inline-block text-sm text-accent"
              >
                {t('تازه‌ترین پیام‌ها', 'Latest messages')}
              </Link>
            )}
          </>
        )}
      </Card>

      <Card title={t('پیام تازه', 'New message')}>
        <ConsoleForm action={postMessage} submit={t('بفرست', 'Send')}>
          <input type="hidden" name="agent" value={agent.name} />
          <textarea
            name="body"
            required
            rows={5}
            maxLength={CONSOLE_MESSAGE_MAX}
            dir="auto"
            aria-label={t('پیام', 'Message')}
            placeholder={t(
              `پیام به ${agentTitle(name, t)} (تا ${t.n(CONSOLE_MESSAGE_MAX)} نویسه)`,
              `Message to ${agentTitle(name, t)} (up to ${plural(CONSOLE_MESSAGE_MAX, 'character')})`,
            )}
            className={`${inputClass} py-2`}
          />
        </ConsoleForm>
      </Card>
    </>
  );
}
