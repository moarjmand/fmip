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
import { Badge, fa, inputClass, when } from './ui';
import { auditReasonWords } from './words';

/**
 * What the social page's parts share (T-1836, D-427; a file of its own since
 * T-2214): the words for kinds, states and reasons, and one post's caption,
 * clip, edit and settling. The desk is `social-desk.tsx`, the page `social.tsx`.
 */

export const KIND_WORDS: Record<SocialAnyPostKind, string> = {
  forecast_pre_match: 'پیش‌بینی مدل پیش از بازی',
  model_verdict: 'بررسی مدل پس از بازی',
  result: 'نتیجه‌ی بازی',
  // The clips (T-1940, D-454): each a kind of its own, with its own level.
  video_matchday_preview: 'ویدیوی پیش‌بینی مدل پیش از بازی',
  video_full_time_result: 'ویدیوی نتیجه‌ی بازی',
  video_weekly_model_check: 'ویدیوی بررسی هفتگی مدل',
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
  template: 'قالب ثابت',
  llm: 'نوشته‌ی مدل زبانی',
} as const;

/** The clips' formats and scenes, in words; an unknown scene is shown as the script names it. */
export const VIDEO_FORMAT_WORDS: Record<SocialConsoleVideo['format'], string> = {
  'matchday-preview': 'پیش‌نمایش بازی',
  'full-time-result': 'نتیجه‌ی پایان بازی',
  'weekly-model-check': 'بررسی هفتگی مدل',
};
export const VIDEO_SCENE_WORDS: Record<string, string> = {
  fixture: 'معرفی بازی',
  probabilities: 'سه احتمال مدل',
  model: 'نام و نسخه‌ی مدل',
  score: 'نتیجه',
  timeline: 'گل‌ها به ترتیب دقیقه',
};

/** A clip's file for a console session (T-1940): never the public address, which opens only on approval. */
export const videoSrc = (base: string, id: string, file: 'video.mp4' | 'poster.png'): string =>
  `${base}/social-video/${id}/${file}`;

export const STATE_WORDS: Record<SocialPostState, string> = {
  pending_approval: 'منتظر تأیید',
  approved: 'تأییدشده، در نوبت انتشار',
  publishing: 'در حال ارسال',
  published: 'منتشر شد',
  refused: 'ارسال نشد؛ در نوبت بعدی دوباره',
  unknown: 'بی‌پاسخ از شبکه',
  rejected: 'رد شد',
  expired: 'منقضی شد',
  superseded: 'جایگزین شد',
};

export const STATE_TONE: Partial<Record<SocialPostState, string>> = {
  pending_approval: 'border-warning text-warning',
  approved: 'border-success text-success',
  published: 'border-success text-success',
  refused: 'border-danger text-danger',
  unknown: 'border-danger text-danger',
};

export const SENSITIVE_WORDS: Record<string, string> = {
  politics: 'سیاست',
  accident: 'حادثه یا بیماری ناگهانی',
  death: 'درگذشت',
  racism: 'نژادپرستی و تبعیض',
  violence: 'خشونت',
  betting: 'شرط‌بندی',
  headlines_unreadable: 'خبرها خوانده نشد',
};

export const LEVEL_WORDS = { approval: 'تأیید دستی', automatic: 'خودکار' } as const;

/** Why a post is rejected: the design's chips; the person's note follows. */
export const REJECT_REASONS = ['داده‌ی نادرست', 'متن یا لحن', 'بازی مهم نیست', 'تکراری', 'دیگر'];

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
  const words = auditReasonWords(text);
  return /[A-Za-z]{2,}/.test(words) ? <Ltr>{words}</Ltr> : <span>{words}</span>;
}

export function PostCaption({ post }: { post: SocialConsolePost }) {
  // As the network counts it, which is what the API checks (T-2205).
  const { count, limit } = networkLength(post.body, post.network);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Badge>
          <Ltr>{post.network === 'x' ? 'X' : 'Instagram'}</Ltr>
        </Badge>
        <Badge tone={STATE_TONE[post.state] ?? 'border-default text-muted'}>
          {STATE_WORDS[post.state]}
        </Badge>
        <span className="text-caption">
          {fa(count)} از {fa(limit)} نویسه
        </span>
        {post.edited_from !== null && <Badge>متن ویرایش‌شده</Badge>}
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
          تأیید: {post.approved_by === 'automation' ? 'خودکار' : <Ltr>{post.approved_by}</Ltr>} ·{' '}
          {when(post.approved_at)}
        </p>
      )}
      {post.last_error !== null && (
        <p className="text-xs text-danger">
          خطای آخر: <Ltr>{post.last_error}</Ltr>
        </p>
      )}
    </div>
  );
}

/** Bytes as a person reads them: kilobytes below a megabyte, megabytes with one decimal above. */
const sizeWords = (bytes: number): string =>
  bytes < 1024 * 1024
    ? `${fa(Math.max(1, Math.round(bytes / 1024)))} کیلوبایت`
    : `${new Intl.NumberFormat('fa-IR', { maximumFractionDigits: 1 }).format(bytes / 1024 / 1024)} مگابایت`;

/**
 * A post's clip (T-1940, D-454 point 9): the clip itself with its poster, how
 * long and how large it is, who wrote its script in words, its scenes, and
 * the facts it was built from. The file is this console session's alone.
 */
export function VideoPreview({ video, base }: { video: SocialConsoleVideo; base: string }) {
  const [w, h] = video.aspect === '9:16' ? [9, 16] : [4, 5];
  return (
    <div className="flex flex-col gap-2">
      {video.file_deleted ? (
        <p className="rounded-tile bg-canvas p-3 text-xs text-muted">
          فایل این کلیپ سی روز پس از پایان کار پستش پاک شده است؛ تصویر شاخص آن مانده است.
        </p>
      ) : (
        <video
          controls
          preload="none"
          playsInline
          poster={videoSrc(base, video.id, 'poster.png')}
          src={videoSrc(base, video.id, 'video.mp4')}
          aria-label={`کلیپ ${VIDEO_FORMAT_WORDS[video.format]}`}
          className="block w-full rounded-tile border border-default bg-canvas"
          style={{ aspectRatio: `${w} / ${h}`, maxInlineSize: '216px' }}
        />
      )}
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted">قالب</dt>
        <dd>{VIDEO_FORMAT_WORDS[video.format]}</dd>
        <dt className="text-muted">قاب</dt>
        <dd>
          <Ltr>{video.aspect}</Ltr>
        </dd>
        <dt className="text-muted">مدت</dt>
        <dd>{fa(Math.round(video.duration_ms / 1000))} ثانیه</dd>
        <dt className="text-muted">حجم</dt>
        <dd>{sizeWords(video.bytes)}</dd>
        <dt className="text-muted">فیلم‌نامه</dt>
        <dd>
          <Badge tone={video.origin === 'llm' ? 'border-warning text-warning' : undefined}>
            {SCRIPT_ORIGIN_WORDS[video.origin]}
          </Badge>
        </dd>
        <dt className="text-muted">صحنه‌ها</dt>
        <dd>
          {video.script.scenes.map((scene, i) => (
            <span key={scene}>
              {i > 0 && '، '}
              {VIDEO_SCENE_WORDS[scene] ?? <Ltr>{scene}</Ltr>}
            </span>
          ))}
        </dd>
      </dl>
      {video.origin === 'llm' && (
        <p className="text-xs text-warning">
          فیلم‌نامه‌ی این کلیپ را مدل زبانی نوشته است؛ چنین پستی هرگز خودکار منتشر نمی‌شود و فقط با
          تأیید شما می‌رود.
        </p>
      )}
      <details className="text-xs">
        <summary className="inline-flex min-h-touch cursor-pointer items-center text-muted">
          داده‌هایی که کلیپ از آن ساخته شد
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
  return (
    <details className="text-sm">
      <summary className="inline-flex min-h-touch cursor-pointer items-center gap-1 text-muted">
        ویرایش متن <Ltr>{post.network === 'x' ? 'X' : 'Instagram'}</Ltr>
      </summary>
      <ConsoleForm
        action={editSocial}
        submit="ذخیره‌ی متن تازه"
        className="mt-2 flex flex-col gap-2"
      >
        <input type="hidden" name="id" value={post.id} />
        <p className="text-xs text-muted">
          فقط کلمه‌ها عوض می‌شوند؛ خط‌هایی که عدد، نام تیم، نام مدل، نتیجه‌ی بررسی یا پیوند دارند
          ثابت می‌مانند. پست ویرایش‌شده دوباره منتظر تأیید می‌ماند و رشته‌ی پست‌های پاک صفر می‌شود.
        </p>
        <textarea
          name="body"
          dir="ltr"
          lang="en"
          rows={6}
          defaultValue={post.body}
          aria-label="متن تازه"
          className={`${inputClass} py-2`}
        />
        <label className="flex flex-col gap-1">
          <span className="text-muted">دلیل ویرایش</span>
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
  const lookup = post.lookup ?? null;
  const searching = lookup !== null && Date.parse(lookup.until) > now.getTime();
  return (
    <div className="flex flex-col gap-2 rounded-tile border border-default p-3 text-sm">
      {searching ? (
        <p>
          شبکه دیر جواب داد. سامانه خودش در <Ltr>Buffer</Ltr> می‌گردد و وقتی پست را پیدا کند، شناسه
          و نشانی‌اش را ثبت می‌کند؛ کاری لازم نیست.
          <span className="mt-1 block text-xs text-muted">
            آخرین جست‌وجو: {when(lookup!.last_at)} · تا {when(lookup!.until)} ادامه دارد.
          </span>
        </p>
      ) : (
        <p className="text-warning">
          جست‌وجوی خودکار در <Ltr>Buffer</Ltr> چیزی پیدا نکرد؛ وضعیت را خودتان ثبت کنید.
        </p>
      )}
      <details open={!searching}>
        <summary className="cursor-pointer text-xs text-muted">ثبت دستی (فقط اگر لازم شد)</summary>
        <SettleForm post={post} />
      </details>
    </div>
  );
}

function SettleForm({ post }: { post: SocialConsolePost }) {
  return (
    <ConsoleForm action={settleSocial} submit="ثبت وضعیت" className="flex flex-col gap-2 text-sm">
      <input type="hidden" name="id" value={post.id} />
      <p className="text-xs text-muted">
        شبکه پاسخی نداد؛ در صفحه‌ی Buffer ببینید منتشر شده یا نه و همین‌جا ثبت کنید. کار
        زمان‌بندی‌شده این پست را دوباره نمی‌فرستد.
      </p>
      <fieldset className="flex flex-wrap gap-4">
        <legend className="sr-only">وضعیت در Buffer</legend>
        <label className="inline-flex min-h-touch items-center gap-2">
          <input type="radio" name="state" value="published" required /> منتشر شد
        </label>
        <label className="inline-flex min-h-touch items-center gap-2">
          <input type="radio" name="state" value="refused" /> منتشر نشد
        </label>
      </fieldset>
      <label className="flex flex-col gap-1">
        <span className="text-muted">شناسه‌ی پست در Buffer (اگر منتشر شد)</span>
        <input name="reference" dir="ltr" maxLength={200} className={inputClass} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-muted">دلیل</span>
        <input name="reason" required maxLength={500} className={inputClass} />
      </label>
    </ConsoleForm>
  );
}
