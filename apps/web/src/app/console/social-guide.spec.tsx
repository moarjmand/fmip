import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { SOCIAL_VIEW } from './social.fixture';
import { SocialTab } from './social';
import { GUIDE_SLOTS, SocialGuide } from './social-guide';

vi.mock('@/lib/console-actions', () => {
  const action = async () => ({ error: null, done: null });
  return {
    approveSocial: action,
    rejectSocial: action,
    editSocial: action,
    settleSocial: action,
    setSocialSwitch: action,
    setSocialGeneration: action,
    setSocialDailyLimits: action,
    chooseSocialMatch: action,
    setSocialLevel: action,
    setSocialKey: action,
    clearSocialKey: action,
  };
});

describe("the social tab's guide (T-2138)", () => {
  it('is folded by default and names every part of the page', () => {
    const html = renderToStaticMarkup(<SocialGuide />);
    expect(html).toMatch(/^<section[^>]*><details>/);
    expect(html).not.toContain('<details open');
    for (const words of [
      'صف تأیید',
      'رد با دلیل',
      'ویرایش متن',
      'بی‌پاسخ از شبکه',
      'سطح خودکارسازی هر نوع',
      'کلید Buffer',
      'وضعیت ارسال',
      'تاریخچه‌ی انتشار',
      'توقف همه‌ی ارسال‌ها',
      'قانون دو نفر',
      'پست‌های ویدیویی',
      'نوشته‌ی مدل زبانی',
    ]) {
      expect(html).toContain(words);
    }
  });

  it('lists the five London slots of the contracts, in order', () => {
    expect(GUIDE_SLOTS.map(([london]) => london)).toEqual([
      '۰۸:۳۰',
      '۱۲:۰۰',
      '۱۶:۳۰',
      '۱۹:۰۰',
      '۲۱:۴۵',
    ]);
  });

  it('sits under the work of the tab, a link to it at the top (T-2214)', () => {
    const html = renderToStaticMarkup(<SocialTab view={SOCIAL_VIEW} />);
    expect(html.indexOf('راهنمای کامل این صفحه')).toBeGreaterThan(-1);
    expect(html.indexOf('href="#social-guide"')).toBeLessThan(html.indexOf('ارسال خودکار:'));
    expect(html.indexOf('راهنمای کامل این صفحه')).toBeGreaterThan(html.indexOf('publish-desk'));
  });

  it('uses logical properties only', () => {
    const html = renderToStaticMarkup(<SocialGuide />);
    expect(html).not.toMatch(/\b(?:ml|mr|pl|pr|left|right)-\d/);
  });
});
