import { type ConsoleMessage, type ConsoleMessageStatus } from '@fmip/contracts';
import { Badge, agentTitle } from './ui';
import { useT } from '#console-t';
import type { Words } from '@/lib/console-lang';
import { written } from './markdown';

/**
 * The chat with an agent (T-1722, D-350), drawn on the server: no model
 * answers here. A message waits until the maintainer's computer takes it,
 * runs the agent and posts the reply, so each person's message says where it
 * is, and a failed one says why.
 */

export const MESSAGE_STATUS_WORDS: Record<ConsoleMessageStatus, Words> = {
  // On demand since 2026-11-04 (T-1733): no fixed delay is promised.
  queued: {
    fa: 'در صف — هر وقت نگهدارنده پاسخ‌ها را اجرا کند جواب می‌آید',
    en: 'Queued — the answer comes when the maintainer runs the replies',
  },
  answering: {
    fa: 'رایانه آن را برداشته؛ عامل در حال نوشتن جواب است',
    en: 'The computer has picked it up; the agent is writing its answer',
  },
  answered: { fa: 'جواب داده شد', en: 'Answered' },
  failed: { fa: 'جوابی نیامد', en: 'No answer came' },
};

const STATUS_TONE: Record<ConsoleMessageStatus, string> = {
  queued: 'border-default text-muted',
  answering: 'border-accent text-accent',
  answered: 'border-success text-success',
  failed: 'border-danger text-danger',
};

function MessageBubble({ message }: { message: ConsoleMessage }) {
  const t = useT();
  const fromAgent = message.author_kind === 'agent';
  return (
    <li
      className={`flex flex-col gap-1 ${fromAgent ? 'items-end' : 'items-start'}`}
      data-author={message.author_kind}
    >
      <div
        className={`max-w-full rounded-card border p-3 md:max-w-measure ${
          fromAgent ? 'border-brand bg-canvas' : 'border-default bg-surface'
        }`}
      >
        <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-caption">
          <span className="font-bold text-fg" dir="auto">
            {fromAgent ? agentTitle(message.author, t) : message.author}
          </span>
          <span>{t.when(message.created_at)}</span>
        </div>
        <p className="whitespace-pre-wrap break-words text-sm text-fg" {...written(message.body)}>
          {message.body}
        </p>
      </div>
      {message.status !== null && message.status !== 'answered' && (
        <div className="flex flex-col gap-1">
          <Badge tone={STATUS_TONE[message.status]}>
            {t(MESSAGE_STATUS_WORDS[message.status])}
          </Badge>
          {message.status === 'failed' && message.failure !== null && (
            <span className="text-xs text-danger" dir="auto">
              {message.failure}
            </span>
          )}
        </div>
      )}
    </li>
  );
}

/** The conversation, oldest first, the newest at the end. */
export function ChatThread({ messages }: { messages: ConsoleMessage[] }) {
  const t = useT();
  if (messages.length === 0) {
    return (
      <p className="text-sm text-muted">
        {t(
          'هنوز پیامی نیامده. سؤال بپرسید یا کاری پیشنهاد کنید؛ عامل جواب می‌دهد، ولی روی سرور کاری انجام نمی‌دهد.',
          'No messages yet. Ask a question or suggest some work; the agent answers, but does nothing on the server.',
        )}
      </p>
    );
  }
  return (
    <ol className="flex flex-col gap-3" aria-label={t('گفتگو', 'Chat')}>
      {messages.map((message) => (
        <MessageBubble key={message.id} message={message} />
      ))}
    </ol>
  );
}
