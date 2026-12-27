import type { ReactNode } from 'react';
import type {
  SocialAnyPostKind,
  SocialConsolePost,
  SocialConsoleVideo,
  SocialPostState,
} from '@fmip/contracts';
import { isWeekPayload, networkLength } from '@fmip/contracts/console';
import { editSocial, settleSocial } from '@/lib/console-actions';
import { ConsoleForm } from './console-form';
import { Badge, inputClass } from './ui';
import { auditReasonWords } from './words';
import { useT } from '#console-t';
import { plural, type ConsoleT, type Words } from '@/lib/console-lang';
import { Own } from './own';

/**
 * What the social page's parts share (T-1836, D-427; a file of its own since
 * T-2214): the words for kinds, states and reasons, and one post's caption,
 * clip, edit and settling. The desk is `social-desk.tsx`, the page `social.tsx`.
 */

export const KIND_WORDS: Record<SocialAnyPostKind, Words> = {
  forecast_pre_match: { fa: 'پیش‌بینی مدل پیش از بازی', en: 'Pre-match model forecast' },
  model_verdict: { fa: 'بررسی مدل پس از بازی', en: 'Post-match model review' },
  result: { fa: 'نتیجه‌ی بازی', en: 'Match result' },
  // The clips (T-1940, D-454): each a kind of its own, with its own level.
  video_matchday_preview: {
    fa: 'ویدیوی پیش‌بینی مدل پیش از بازی',
    en: 'Pre-match model forecast video',
  },
  video_full_time_result: { fa: 'ویدیوی نتیجه‌ی بازی', en: 'Match result video' },
  video_weekly_model_check: { fa: 'ویدیوی بررسی هفتگی مدل', en: 'Weekly model review video' },
};

/** The kinds that carry the statistical model's forecast, and those that must go out before kick-off. */
export const MODEL_KINDS: readonly SocialAnyPostKind[] = [
  'forecast_pre_match',
  'model_verdict',
  'video_matchday_preview',
  'video_weekly_model_check',
];
export const BEFORE_KICK_OFF: readonly SocialAnyPostKind[] = [
  'forecast_pre_match',
  'video_matchday_preview',
];

/** Who wrote a clip's script, in words (D-454 point 9): a directed clip is never automatic. */
export const SCRIPT_ORIGIN_WORDS = {
  template: { fa: 'قالب ثابت', en: 'Fixed template' },
  llm: { fa: 'نوشته‌ی مدل زبانی', en: 'Written by a language model' },
} as const;

/** The clips' formats and scenes, in words; an unknown scene is shown as the script names it. */
export const VIDEO_FORMAT_WORDS: Record<SocialConsoleVideo['format'], Words> = {
  'matchday-preview': { fa: 'پیش‌نمایش بازی', en: 'Match preview' },
  'full-time-result': { fa: 'نتیجه‌ی پایان بازی', en: 'Full-time result' },
  'weekly-model-check': { fa: 'بررسی هفتگی مدل', en: 'Weekly model review' },
};
export const VIDEO_SCENE_WORDS: Record<string, Words> = {
  fixture: { fa: 'معرفی بازی', en: 'Match introduction' },
  probabilities: { fa: 'سه احتمال مدل', en: 'The model’s three probabilities' },
  model: { fa: 'نام و نسخه‌ی مدل', en: 'Model name and version' },
  score: { fa: 'نتیجه', en: 'Result' },
  timeline: { fa: 'گل‌ها به ترتیب دقیقه', en: 'Goals in minute order' },
};

/** A clip's file for a console session (T-1940): never the public address, which opens only on approval. */
export const videoSrc = (base: string, id: string, file: 'video.mp4' | 'poster.png'): string =>
  `${base}/social-video/${id}/${file}`;

export const STATE_WORDS: Record<SocialPostState, Words> = {
  pending_approval: { fa: 'منتظر تأیید', en: 'Waiting for approval' },
  approved: { fa: 'تأییدشده، در نوبت انتشار', en: 'Approved, queued for publishing' },
  publishing: { fa: 'در حال ارسال', en: 'Sending' },
  published: { fa: 'منتشر شد', en: 'Published' },
  refused: { fa: 'ارسال نشد؛ در نوبت بعدی دوباره', en: 'Not sent; again in the next slot' },
  unknown: { fa: 'بی‌پاسخ از شبکه', en: 'No answer from the network' },
  rejected: { fa: 'رد شد', en: 'Rejected' },
  expired: { fa: 'منقضی شد', en: 'Expired' },
  superseded: { fa: 'جایگزین شد', en: 'Superseded' },
};

export const STATE_TONE: Partial<Record<SocialPostState, string>> = {
  pending_approval: 'border-warning text-warning',
  approved: 'border-success text-success',
  published: 'border-success text-success',
  refused: 'border-danger text-danger',
  unknown: 'border-danger text-danger',
};

export const SENSITIVE_WORDS: Record<string, Words> = {
  politics: { fa: 'سیاست', en: 'Politics' },
  accident: { fa: 'حادثه یا بیماری ناگهانی', en: 'Accident or sudden illness' },
  death: { fa: 'درگذشت', en: 'Death' },
  racism: { fa: 'نژادپرستی و تبعیض', en: 'Racism and discrimination' },
  violence: { fa: 'خشونت', en: 'Violence' },
  betting: { fa: 'شرط‌بندی', en: 'Betting' },
  headlines_unreadable: { fa: 'خبرها خوانده نشد', en: 'News could not be read' },
};

export const LEVEL_WORDS = {
  approval: { fa: 'تأیید دستی', en: 'Manual approval' },
  automatic: { fa: 'خودکار', en: 'Automatic' },
} as const;

/** Why a post is rejected: the design's chips; the person's note follows. */
export const REJECT_REASONS = [
  { fa: 'داده‌ی نادرست', en: 'Wrong data' },
  { fa: 'متن یا لحن', en: 'Text or tone' },
  { fa: 'بازی مهم نیست', en: 'Not an important match' },
  { fa: 'تکراری', en: 'Duplicate' },
  { fa: 'دیگر', en: 'Other' },
];

export const DANGER_BUTTON =
  'min-h-touch rounded-control border border-danger px-4 text-sm font-bold text-danger disabled:opacity-60';
export const QUIET_BUTTON =
  'min-h-touch rounded-control border border-strong px-4 text-sm text-fg disabled:opacity-60';

/** The card's picture, from the post's frozen payload (T-1835): the same route Buffer fetches. */
export const cardSrc = (id: string): string => `/social-card/${id}/card.png`;

/** The match as the card names it, in English; a weekly model check names its week (T-1937). */
export const matchName = (post: SocialConsolePost): string =>
  isWeekPayload(post.payload)
    ? `Model check · ${post.payload.week.key}`
    : `${post.payload.home.name} v ${post.payload.away.name}`;

/** The match page's address the X caption carries, if it has one. */
export const linkIn = (body: string): string | null => /https?:\/\/\S+/.exec(body)?.[0] ?? null;

/** The networks' posts of one match and kind, one queue item. */
export interface QueueItem {
  key: string;
  kind: SocialAnyPostKind;
  posts: SocialConsolePost[];
}

export function queueItems(queue: SocialConsolePost[]): QueueItem[] {
  const items = new Map<string, QueueItem>();
  for (const post of queue) {
    const key = `${post.fixture_id ?? post.subject_key ?? post.id}:${post.kind}`;
    const item = items.get(key) ?? { key, kind: post.kind, posts: [] };
    item.posts.push(post);
    items.set(key, item);
  }
  return [...items.values()];
}

/** `n` of `total` as segments, the filled ones in the given colour. */
export function Meter({
  n,
  total,
  tone = 'bg-accent',
  label,
}: {
  n: number;
  total: number;
  tone?: string;
  label: string;
}) {
  return (
    <div role="img" aria-label={label} className="mt-2 flex gap-1">
      {Array.from({ length: total }, (_, i) => (
        <span
          key={i}
          className={`h-1.5 flex-1 rounded-pill ${i < n ? tone : 'bg-canvas'}`}
          style={{ minInlineSize: '0.25rem' }}
        />
      ))}
    </div>
  );
}

export const Ltr = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <bdi dir="ltr" lang="en" className={className === '' ? undefined : className}>
    {children}
  </bdi>
);

/** A system's English stays as data (inside `dir="ltr"`); a person's Persian reads as written. */
export function Reason({ text }: { text: string }) {
  const t = useT();
  const words = auditReasonWords(text, t);
  if (t.own(words) !== undefined) return <Own>{words}</Own>;
  return /[A-Za-z]{2,}/.test(words) ? <Ltr>{words}</Ltr> : <span>{words}</span>;
}

export function PostCaption({ post }: { post: SocialConsolePost }) {
  const t = useT();
  // As the network counts it, which is what the API checks (T-2205).
  const { count, limit } = networkLength(post.body, post.network);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Badge>
          <Ltr>{post.network === 'x' ? 'X' : 'Instagram'}</Ltr>
        </Badge>
        <Badge tone={STATE_TONE[post.state] ?? 'border-default text-muted'}>
          {t(STATE_WORDS[post.state])}
        </Badge>
        <span className="text-caption">
          {t(
            <>
              {t.n(count)} از {t.n(limit)} نویسه
            </>,
            <>
              {t.n(count)} of {plural(limit, 'character')}
            </>,
          )}
        </span>
        {post.edited_from !== null && <Badge>{t('متن ویرایش‌شده', 'Edited text')}</Badge>}
      </div>
      <pre
        dir="ltr"
        lang="en"
        className="overflow-x-auto whitespace-pre-wrap break-words rounded-tile bg-canvas p-3 text-start font-sans text-sm text-fg"
      >
        {post.body}
      </pre>
      {post.approved_by !== null && (
        <p className="text-xs text-muted">
          {t('تأیید:', 'Approved:')}{' '}
          {post.approved_by === 'automation' ? (
            t('خودکار', 'Automatic')
          ) : (
            <Ltr>{post.approved_by}</Ltr>
          )}{' '}
          · {t.when(post.approved_at)}
        </p>
      )}
      {post.last_error !== null && (
        <p className="text-xs text-danger">
          {t('خطای آخر:', 'Last error:')} <Ltr>{post.last_error}</Ltr>
        </p>
      )}
    </div>
  );
}

/** Bytes as a person reads them: kilobytes below a megabyte, megabytes with one decimal above. */
const sizeWords = (bytes: number, t: ConsoleT): string =>
  bytes < 1024 * 1024
    ? t(
        `${t.n(Math.max(1, Math.round(bytes / 1024)))} کیلوبایت`,
        `${t.n(Math.max(1, Math.round(bytes / 1024)))} KB`,
      )
    : t(
        `${t.n(bytes / 1024 / 1024, { maximumFractionDigits: 1 })} مگابایت`,
        `${t.n(bytes / 1024 / 1024, { maximumFractionDigits: 1 })} MB`,
      );

/**
 * A post's clip (T-1940, D-454 point 9): the clip itself with its poster, how
 * long and how large it is, who wrote its script in words, its scenes, and
 * the facts it was built from. The file is this console session's alone.
 */
export function VideoPreview({ video, base }: { video: SocialConsoleVideo; base: string }) {
  const t = useT();
  const [w, h] = video.aspect === '9:16' ? [9, 16] : [4, 5];
  return (
    <div className="flex flex-col gap-2">
      {video.file_deleted ? (
        <p className="rounded-tile bg-canvas p-3 text-xs text-muted">
          {t(
            'فایل این کلیپ سی روز پس از پایان کار پستش پاک شده است؛ تصویر شاخص آن مانده است.',
            'This clip’s file was deleted thirty days after its post was finished with; its thumbnail remains.',
          )}
        </p>
      ) : (
        <video
          controls
          preload="none"
          playsInline
          poster={videoSrc(base, video.id, 'poster.png')}
          src={videoSrc(base, video.id, 'video.mp4')}
          aria-label={t(
            `کلیپ ${t(VIDEO_FORMAT_WORDS[video.format])}`,
            `${t(VIDEO_FORMAT_WORDS[video.format])} clip`,
          )}
          className="block w-full rounded-tile border border-default bg-canvas"
          style={{ aspectRatio: `${w} / ${h}`, maxInlineSize: '216px' }}
        />
      )}
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted">{t('قالب', 'Template')}</dt>
        <dd>{t(VIDEO_FORMAT_WORDS[video.format])}</dd>
        <dt className="text-muted">{t('قاب', 'Frame')}</dt>
        <dd>
          <Ltr>{video.aspect}</Ltr>
        </dd>
        <dt className="text-muted">{t('مدت', 'Length')}</dt>
        <dd>
          {t(
            <>{t.n(Math.round(video.duration_ms / 1000))} ثانیه</>,
            <>{plural(Math.round(video.duration_ms / 1000), 'second')}</>,
          )}
        </dd>
        <dt className="text-muted">{t('حجم', 'Size')}</dt>
        <dd>{sizeWords(video.bytes, t)}</dd>
        <dt className="text-muted">{t('فیلم‌نامه', 'Script')}</dt>
        <dd>
          <Badge tone={video.origin === 'llm' ? 'border-warning text-warning' : undefined}>
            {t(SCRIPT_ORIGIN_WORDS[video.origin])}
          </Badge>
        </dd>
        <dt className="text-muted">{t('صحنه‌ها', 'Scenes')}</dt>
        <dd>
          {video.script.scenes.map((scene, i) => (
            <span key={scene}>
              {i > 0 && t('، ', ', ')}
              {VIDEO_SCENE_WORDS[scene] === undefined ? (
                <Ltr>{scene}</Ltr>
              ) : (
                t(VIDEO_SCENE_WORDS[scene])
              )}
            </span>
          ))}
        </dd>
      </dl>
      {video.origin === 'llm' && (
        <p className="text-xs text-warning">
          {t(
            'فیلم‌نامه‌ی این کلیپ را مدل زبانی نوشته است؛ چنین پستی هرگز خودکار منتشر نمی‌شود و فقط با تأیید شما می‌رود.',
            'A language model wrote this clip’s script; such a post is never published automatically and goes out only with your approval.',
          )}
        </p>
      )}
      <details className="text-xs">
        <summary className="inline-flex min-h-touch cursor-pointer items-center text-muted">
          {t('داده‌هایی که کلیپ از آن ساخته شد', 'The data the clip was made from')}
        </summary>
        <pre
          dir="ltr"
          lang="en"
          className="mt-1 overflow-x-auto rounded-tile bg-canvas p-3 text-start font-sans text-xs text-fg"
        >
          {JSON.stringify(video.facts, null, 2)}
        </pre>
      </details>
    </div>
  );
}

export function EditCaption({ post }: { post: SocialConsolePost }) {
  const t = useT();
  return (
    <details className="text-sm">
      <summary className="inline-flex min-h-touch cursor-pointer items-center gap-1 text-muted">
        {t('ویرایش متن', 'Edit text for')} <Ltr>{post.network === 'x' ? 'X' : 'Instagram'}</Ltr>
      </summary>
      <ConsoleForm
        action={editSocial}
        submit={t('ذخیره‌ی متن تازه', 'Save new text')}
        className="mt-2 flex flex-col gap-2"
      >
        <input type="hidden" name="id" value={post.id} />
        <p className="text-xs text-muted">
          {t(
            'فقط کلمه‌ها عوض می‌شوند؛ خط‌هایی که عدد، نام تیم، نام مدل، نتیجه‌ی بررسی یا پیوند دارند ثابت می‌مانند. پست ویرایش‌شده دوباره منتظر تأیید می‌ماند و رشته‌ی پست‌های پاک صفر می‌شود.',
            'Only the wording changes; lines with a number, team name, model name, review result or link stay as they are. An edited post waits for approval again, and the run of clean posts goes back to zero.',
          )}
        </p>
        <textarea
          name="body"
          dir="ltr"
          lang="en"
          rows={6}
          defaultValue={post.body}
          aria-label={t('متن تازه', 'New text')}
          className={`${inputClass} py-2`}
        />
        <label className="flex flex-col gap-1">
          <span className="text-muted">{t('دلیل ویرایش', 'Reason for the edit')}</span>
          <input name="reason" required maxLength={500} className={inputClass} />
        </label>
      </ConsoleForm>
    </details>
  );
}

/**
 * A post Buffer left unanswered (T-2149): the job looks it up in Buffer and
 * settles it itself; the manual form is folded away as the fallback, open
 * once the job's window has passed with nothing found.
 */
export function UnknownPost({ post, now = new Date() }: { post: SocialConsolePost; now?: Date }) {
  const t = useT();
  const lookup = post.lookup ?? null;
  const searching = lookup !== null && Date.parse(lookup.until) > now.getTime();
  return (
    <div className="flex flex-col gap-2 rounded-tile border border-default p-3 text-sm">
      {searching ? (
        <p>
          {t(
            'شبکه دیر جواب داد. سامانه خودش در',
            'The network answered late. The system itself searches',
          )}{' '}
          <Ltr>Buffer</Ltr>{' '}
          {t(
            <>
              می‌گردد و وقتی پست را پیدا کند، شناسه و نشانی‌اش را ثبت می‌کند؛ کاری لازم نیست.
              <span className="mt-1 block text-xs text-muted">
                آخرین جست‌وجو: {t.when(lookup!.last_at)} · تا {t.when(lookup!.until)} ادامه دارد.
              </span>
            </>,
            <>
              and, when it finds the post, records its id and address; there is nothing to do.{' '}
              <span className="mt-1 block text-xs text-muted">
                {' '}
                Last search: {t.when(lookup!.last_at)} · continues until {t.when(lookup!.until)}
                .{' '}
              </span>
            </>,
          )}
        </p>
      ) : (
        <p className="text-warning">
          {t('جست‌وجوی خودکار در', 'The automatic search in')} <Ltr>Buffer</Ltr>{' '}
          {t(
            'چیزی پیدا نکرد؛ وضعیت را خودتان ثبت کنید.',
            'found nothing; record the status yourself.',
          )}
        </p>
      )}
      <details open={!searching}>
        <summary className="cursor-pointer text-xs text-muted">
          {t('ثبت دستی (فقط اگر لازم شد)', 'Manual entry (only if needed)')}
        </summary>
        <SettleForm post={post} />
      </details>
    </div>
  );
}

function SettleForm({ post }: { post: SocialConsolePost }) {
  const t = useT();
  return (
    <ConsoleForm
      action={settleSocial}
      submit={t('ثبت وضعیت', 'Record status')}
      className="flex flex-col gap-2 text-sm"
    >
      <input type="hidden" name="id" value={post.id} />
      <p className="text-xs text-muted">
        {t(
          'شبکه پاسخی نداد؛ در صفحه‌ی Buffer ببینید منتشر شده یا نه و همین‌جا ثبت کنید. کار زمان‌بندی‌شده این پست را دوباره نمی‌فرستد.',
          'The network gave no answer; see on the Buffer page whether it was published or not, and record it here. The scheduled job does not send this post again.',
        )}
      </p>
      <fieldset className="flex flex-wrap gap-4">
        <legend className="sr-only">{t('وضعیت در Buffer', 'Status in Buffer')}</legend>
        <label className="inline-flex min-h-touch items-center gap-2">
          {t(
            <>
              <input type="radio" name="state" value="published" required /> منتشر شد
            </>,
            <>
              <input type="radio" name="state" value="published" required /> Published
            </>,
          )}
        </label>
        <label className="inline-flex min-h-touch items-center gap-2">
          {t(
            <>
              <input type="radio" name="state" value="refused" /> منتشر نشد
            </>,
            <>
              <input type="radio" name="state" value="refused" /> Not published
            </>,
          )}
        </label>
      </fieldset>
      <label className="flex flex-col gap-1">
        <span className="text-muted">
          {t('شناسه‌ی پست در Buffer (اگر منتشر شد)', 'Post id in Buffer (if published)')}
        </span>
        <input name="reference" dir="ltr" maxLength={200} className={inputClass} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-muted">{t('دلیل', 'Reason')}</span>
        <input name="reason" required maxLength={500} className={inputClass} />
      </label>
    </ConsoleForm>
  );
}
