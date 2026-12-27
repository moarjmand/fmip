'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type {
  ApiError,
  ConsoleSiteChangedResponse,
  ConsoleSiteMatchesResponse,
  ConsoleSiteOrderSavedResponse,
  ConsoleSiteStoriesResponse,
} from '@fmip/contracts';
import { featureOffer, hideOffer, matchLines, storyLines } from '@/app/console/site-offers';
import { PASSWORD_WORDS, passwordLocked } from '@/app/console/password-words';
import type { SiteAct, SiteChangeState, SiteFound } from '@/app/console/site-offers';
import { ORDER_CHANGED, storedReason } from '@/app/console/site-words';
import { consoleCall } from './console-api';
import { consoleUrl } from './console-base';
import type { ConsoleT, Words } from './console-lang';
import { consoleT } from './console-t-server';

/**
 * The forms of the console's page «مدیریت سایت» (T-2306, D-590), as server
 * actions. The API decides whether this person may, counts it, checks that
 * what is taken back is still what the page showed, and writes both audits;
 * the page is read again after every answer that says something changed.
 */

const field = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
};

const SOON: Words = {
  fa: 'ثبت شد. تا حدود ۵ ثانیه‌ی دیگر اعمال می‌شود.',
  en: 'Recorded. It takes effect in about 5 seconds.',
};

interface Change {
  /** The API's route. */
  path: (target: string) => string;
  /** Whether it takes one back, and so says which. */
  back: boolean;
  /** Whether it is made with the console password typed again. */
  password?: boolean;
  /** What is said once it is made. */
  done: Words;
}
const CHANGES: Record<SiteAct, Change> = {
  pause: { path: (name) => `switches/${name}/pause`, back: false, done: SOON },
  resume: { path: (name) => `switches/${name}/resume`, back: true, done: SOON },
  close: {
    path: () => 'signups/close',
    back: false,
    done: {
      fa: 'ثبت‌نام بسته شد. از همین حالا حساب تازه‌ای ساخته نمی‌شود.',
      en: 'Sign-ups are closed. From now on no new account is made.',
    },
  },
  open: {
    path: () => 'signups/open',
    back: true,
    password: true,
    done: {
      fa: 'ثبت‌نام باز شد. از همین حالا هر کسی می‌تواند حساب بسازد.',
      en: 'Sign-ups are open. From now on anybody can make an account.',
    },
  },
  hide: {
    path: (id) => `stories/${id}/hide`,
    back: false,
    done: {
      fa: 'خبر پنهان شد. تا شش دقیقه‌ی دیگر از همه‌ی فهرست‌ها هم می‌رود.',
      en: 'The story is hidden. Within six minutes it is gone from every list too.',
    },
  },
  show: {
    path: (id) => `stories/${id}/show`,
    back: true,
    done: {
      fa: 'خبر دوباره دیده می‌شود. تا شش دقیقه‌ی دیگر به همه‌ی فهرست‌ها برمی‌گردد.',
      en: 'The story is shown again. Within six minutes it is back in every list.',
    },
  },
  feature: {
    path: (id) => `matches/${id}/feature`,
    back: false,
    done: {
      fa: 'ثبت شد. تا یک دقیقه‌ی دیگر صفحه‌ی اول آن را می‌داند.',
      en: 'Recorded. Within a minute the home page knows it.',
    },
  },
  clear: {
    path: (id) => `matches/${id}/clear`,
    back: true,
    done: {
      fa: 'برداشته شد. تا یک دقیقه‌ی دیگر از صفحه‌ی اول می‌رود.',
      en: 'Taken off. Within a minute it is gone from the home page.',
    },
  },
  hold: {
    path: (locale) => `languages/${locale}/hold`,
    back: false,
    done: {
      fa: 'ثبت شد. از درخواست بعدی این زبان عرضه نمی‌شود.',
      en: 'Recorded. From the next request this language is not offered.',
    },
  },
  release: {
    path: (locale) => `languages/${locale}/release`,
    back: true,
    done: {
      fa: 'ثبت شد. از درخواست بعدی این زبان دوباره عرضه می‌شود.',
      en: 'Recorded. From the next request this language is offered again.',
    },
  },
};

export async function changeSite(_: SiteChangeState, form: FormData): Promise<SiteChangeState> {
  const t = await consoleT();
  const act = field(form, 'do') as SiteAct;
  const section = field(form, 'section');
  const change = Object.hasOwn(CHANGES, act) ? CHANGES[act] : undefined;
  const refused = (error: string, conflict = false): SiteChangeState => ({
    error,
    done: null,
    section,
    conflict,
  });
  if (change === undefined)
    return refused(t('کنسول این کار را نمی‌شناسد.', 'The console does not know this action.'));
  const result = await consoleCall<ConsoleSiteChangedResponse>(
    `site/${change.path(encodeURIComponent(field(form, 'target')))}`,
    {
      method: 'POST',
      body: {
        reason: storedReason(field(form, 'reason')),
        ...(change.back ? { seen: field(form, 'seen') } : {}),
        ...(change.password === true ? { password: field(form, 'password') } : {}),
        ...(act === 'feature'
          ? { note: field(form, 'note'), hours: Number(field(form, 'hours')) }
          : {}),
      },
    },
  );
  if (result.status === 401) redirect(await consoleUrl('/login'));
  if (!result.ok && result.status !== 409)
    return {
      ...refused(refusal(result.status, result.error, t)),
      password: aboutPassword(result.status, result.error),
    };
  revalidatePath('/console', 'layout');
  if (!result.ok) return refused(t(CONFLICT_WORDS), true);
  return { error: null, done: t(change.done), section, conflict: false };
}

const CONFLICT_WORDS: Words = {
  fa: 'در این فاصله عوض شده است. مقدار تازه را ببینید و دوباره تصمیم بگیرید.',
  en: 'It changed in the meantime. See how it stands now and decide again.',
};

const aboutPassword = (status: number, error: ApiError | null): boolean =>
  status === 429 ? passwordLocked(error?.message) : error?.fields?.password !== undefined;

function refusal(status: number, error: ApiError | null, t: ConsoleT): string {
  if (aboutPassword(status, error))
    return t(status === 429 ? PASSWORD_WORDS.locked : PASSWORD_WORDS.wrong);
  if (status === 400) {
    if (error?.fields?.note !== undefined)
      return t(
        'یادداشت یک خط است، از ۳ تا ۱۶۰ نویسه، بی پیوند، نشانی و شماره‌ی تلفن.',
        'The note is one line, 3 to 160 characters, with no link, address or phone number.',
      );
    if (error?.fields?.reason !== undefined)
      return t(
        'دلیل را در ۳ تا ۳۰۰ نویسه بنویسید، بی‌آن‌که ایمیل کسی در آن باشد.',
        'Write the reason in 3 to 300 characters, with no one’s e-mail address in it.',
      );
    return t(
      'این فرم کامل نیست؛ صفحه را دوباره باز کنید.',
      'This form is not complete; open the page again.',
    );
  }
  if (status === 403)
    return t(
      'اجازه‌ی این کار را ندارید، یا پیوند حساب مدیر شما عوض شده است؛ صفحه را دوباره باز کنید.',
      'You are not allowed to do this, or the link to your administrator account has changed; open the page again.',
    );
  if (status === 404)
    return t(
      'دیگر چنین چیزی در سایت نیست؛ صفحه را دوباره باز کنید.',
      'It is no longer on the site; open the page again.',
    );
  if (status === 429)
    return t(
      'این کار در این ساعت به سقف رسید؛ ساعت بعد دوباره امتحان کنید.',
      'This action reached its limit for this hour; try again next hour.',
    );
  return t(
    'معلوم نیست ثبت شد یا نه؛ صفحه را دوباره باز کنید و ببینید.',
    'Whether it was recorded is not known; open the page again and see.',
  );
}

/**
 * The competitions' order, saved whole (T-2307): the list and the one the page
 * showed. When that one was changed meanwhile nothing is saved, and the page
 * keeps the draft beside the new list.
 */
export async function saveSiteOrder(_: SiteChangeState, form: FormData): Promise<SiteChangeState> {
  const t = await consoleT();
  const refused = (error: string, conflict = false): SiteChangeState => ({
    error,
    done: null,
    section: 'order',
    conflict,
  });
  const order = idsOf(field(form, 'order'));
  const seen = idsOf(field(form, 'seen'));
  if (order === null || seen === null) return refused(refusal(400, null, t));
  const result = await consoleCall<ConsoleSiteOrderSavedResponse>(
    `site/order${field(form, 'for') === 'en' ? '?for=en' : ''}`,
    { method: 'PUT', body: { reason: field(form, 'reason'), order, seen } },
  );
  if (result.status === 401) redirect(await consoleUrl('/login'));
  if (!result.ok && result.status !== 409) return refused(refusal(result.status, result.error, t));
  revalidatePath('/console', 'layout');
  if (!result.ok) return refused(t(ORDER_CHANGED), true);
  return {
    error: null,
    done: t(
      'ترتیب ذخیره شد. تا یک دقیقه‌ی دیگر خواننده‌ها آن را می‌بینند.',
      'The order is saved. Readers see it within a minute.',
    ),
    section: 'order',
    conflict: false,
  };
}

function idsOf(text: string): string[] | null {
  try {
    const list: unknown = JSON.parse(text);
    return Array.isArray(list) && list.every((id) => typeof id === 'string') ? list : null;
  } catch {
    return null;
  }
}

const NOT_FOUND_BY = {
  match: {
    fa: 'نام یک تیم را بنویسید، دست‌کم دو حرف.',
    en: 'Write the name of a team, two letters at least.',
  },
  story: {
    fa: 'پیوند صفحه‌ی خبر در همین سایت را بچسبانید، یا چند کلمه از تیترش را بنویسید.',
    en: 'Paste the link of a story’s page on this site, or write a few words of its headline.',
  },
} as const satisfies Record<string, Words>;

/**
 * What of the typed text goes into the search's address, which logs keep: a
 * link without its query, its hash and any password in it, and nothing at all
 * for a link of some other page or an e-mail address. A shared story comes as
 * its headline and the link, and a link may come without its https. Whether the
 * link is of this site is the API's to say.
 */
function searchable(typed: string): string | null {
  const link = typed
    .split(/\s+/)
    .find(
      (word) =>
        word.includes('://') ||
        (word.includes('?') && word.includes('=')) ||
        (word.includes('.') && word.includes('/')),
    );
  if (link === undefined) return /[@＠﹫]/.test(typed) ? null : typed;
  const at = link.search(/https?:\/\//i);
  const url = URL.parse(at === -1 ? `https://${link}` : link.slice(at));
  return url !== null && url.pathname.includes('/news/story/') ? url.origin + url.pathname : null;
}

/** A story by its link or its words, or a match by a team, each with the change it may be given. */
export async function findForSite(_: SiteFound, form: FormData): Promise<SiteFound> {
  const t = await consoleT();
  const kind = field(form, 'kind') === 'match' ? 'match' : 'story';
  const typed = field(form, 'q').trim();
  const asked = searchable(typed);
  const nothing = (error: string): SiteFound => ({ typed, error, found: null });
  if (typed.length < 2) return nothing(t('دست‌کم دو حرف بنویسید.', 'Write two letters at least.'));
  if (asked === null) return nothing(t(NOT_FOUND_BY[kind]));
  const answer = <T>(path: string) =>
    consoleCall<T>(`site/${path}?q=${encodeURIComponent(asked)}&locale=${t.lang}`);
  const result =
    kind === 'match'
      ? await answer<ConsoleSiteMatchesResponse>('matches')
      : await answer<ConsoleSiteStoriesResponse>('stories');
  if (result.status === 401) redirect(await consoleUrl('/login'));
  if (!result.ok)
    return nothing(
      result.status !== 400
        ? t(
            'جست‌وجو اکنون پاسخ نمی‌دهد؛ کمی بعد دوباره امتحان کنید.',
            'The search does not answer now; try again shortly.',
          )
        : t(NOT_FOUND_BY[kind]),
    );
  return {
    typed,
    error: null,
    found:
      'matches' in result.data
        ? result.data.matches.map((match) => ({
            ...matchLines(match, t),
            offer: featureOffer(match, t),
          }))
        : result.data.stories.map((story) => ({
            ...storyLines(story, t),
            offer: story.hidden === null ? hideOffer(story, t) : null,
          })),
  };
}
