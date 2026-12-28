import type { ApiError } from '@fmip/contracts';
import { PASSWORD_WORDS, passwordLocked } from '@/app/console/password-words';
import type { ConsoleT, Words } from './console-lang';

/**
 * Why a change of the site was refused, in the words of the page it was sent
 * from (T-2306): one set for every page whose changes go through the same acts
 * of the API (T-2363).
 */
export const CONFLICT_WORDS: Words = {
  fa: 'در این فاصله عوض شده است. مقدار تازه را ببینید و دوباره تصمیم بگیرید.',
  en: 'It changed in the meantime. See how it stands now and decide again.',
};

export const aboutPassword = (status: number, error: ApiError | null): boolean =>
  status === 429 ? passwordLocked(error?.message) : error?.fields?.password !== undefined;

export function refusal(status: number, error: ApiError | null, t: ConsoleT): string {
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
      'به سقف این ساعت رسیدید؛ ساعت بعد دوباره امتحان کنید. متوقف کردن و بستن سقفی ندارد.',
      'You have reached this hour’s limit; try again next hour. Stopping and closing have none.',
    );
  return t(
    'معلوم نیست ثبت شد یا نه؛ صفحه را دوباره باز کنید و ببینید.',
    'Whether it was recorded is not known; open the page again and see.',
  );
}
