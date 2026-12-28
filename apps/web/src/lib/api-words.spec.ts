import { describe, expect, it } from 'vitest';
import { apiFieldWords, apiWords } from './api-words';

describe('the identity API refusals in the reader’s language (T-2107)', () => {
  it('leaves an English page exactly as the API wrote it', () => {
    expect(apiWords('en', 'at least 10 characters')).toBe('at least 10 characters');
    expect(apiWords('en', 'The request is not valid.')).toBe('The request is not valid.');
  });

  it('says a refusal in Persian, with Persian digits', () => {
    expect(apiWords('fa', 'The request is not valid.')).toBe(
      'چند مورد از فرم درست نیست؛ موارد مشخص‌شده را ببینید.',
    );
    expect(apiWords('fa', 'at least 10 characters')).toBe('دست‌کم ۱۰ نویسه');
    expect(apiWords('fa', 'Too many attempts. Try again in 1 minute.')).toBe(
      'تلاش‌ها بیش از حد بود. ۱ دقیقهٔ دیگر دوباره امتحان کنید.',
    );
    expect(apiWords('fa', 'Too many attempts. Try again in 42 minutes.')).toContain('۴۲');
  });

  it('says that a name is kept as the API words it (T-2364)', () => {
    expect(apiWords('fa', 'names that begin with this word are kept; choose another')).toBe(
      'نام‌هایی که با این کلمه شروع می‌شوند رزرو شده‌اند؛ نام دیگری بنویسید',
    );
  });

  it('translates every field of a refusal and keeps the field names', () => {
    expect(
      apiFieldWords('fa', {
        username: '3 to 20 characters: lower-case letters, digits, underscore',
        email: 'already taken',
        password: 'must not contain your username or e-mail',
        accept_rules: 'the platform rules must be accepted',
      }),
    ).toEqual({
      username: '۳ تا ۲۰ نویسه: حروف کوچک لاتین، رقم و زیرخط',
      email: 'قبلاً گرفته شده است',
      password: 'نباید نام کاربری یا ایمیل شما در آن باشد',
      accept_rules: 'باید قوانین پلتفرم را بپذیرید',
    });
  });

  it('shows a sentence it does not know, or one not translated yet, as the API wrote it', () => {
    expect(apiWords('fa', 'A sentence the API wrote later.')).toBe(
      'A sentence the API wrote later.',
    );
    // German has no translation of these keys yet: the API's words stand.
    expect(apiWords('de', 'at least 10 characters')).toBe('at least 10 characters');
    expect(apiWords('xx', 'required')).toBe('required');
  });
});
