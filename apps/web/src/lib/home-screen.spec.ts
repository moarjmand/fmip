import { describe, expect, it } from 'vitest';
import { type DeviceFacts, needsHomeScreen } from './home-screen';

const SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const ask = (userAgent: string, more: Partial<DeviceFacts> = {}) =>
  needsHomeScreen({ userAgent, maxTouchPoints: 5, inTelegram: false, standalone: false, ...more });

describe('who is shown how to add the site to the home screen (T-2422)', () => {
  it('an iPhone in a full browser, from iOS 16.4 on', () => {
    expect(ask(SAFARI)).toBe(true);
    expect(ask(SAFARI.replace('18_6', '16_4').replace('26.0', '16.4'))).toBe(true);
    for (const browser of [
      'CriOS/143.0.7499.38',
      'FxiOS/146.0',
      'EdgiOS/143.0.3650.75',
      'OPT/6.4.1',
    ])
      expect(ask(SAFARI.replace('Version/26.0', browser))).toBe(true);
  });

  it('an iPad, which says it is a Mac', () => {
    const pad =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15';
    expect(ask(pad)).toBe(true);
    // A Mac has the same words and no touch screen.
    expect(ask(pad, { maxTouchPoints: 0 })).toBe(false);
  });

  it('not an older iPhone, where the home screen gives no push either', () => {
    expect(ask(SAFARI.replace('18_6', '16_3').replace('26.0', '16.3'))).toBe(false);
    expect(ask(SAFARI.replace('18_6', '15_8').replace('26.0', '15.6'))).toBe(false);
  });

  it('not one that is on the home screen already', () => {
    expect(ask(SAFARI, { standalone: true })).toBe(false);
  });

  it("not another app's own browser, which has no such button", () => {
    expect(ask(SAFARI.replace(' Version/26.0', '').replace(' Safari/604.1', ''))).toBe(false);
    for (const app of ['Instagram 400.0.0', '[FBAN/FBIOS;FBAV/540.0]', 'Line/15.20.0', 'GSA/398.0'])
      expect(ask(`${SAFARI} ${app}`)).toBe(false);
    // Telegram's has Safari's name to the letter.
    expect(ask(SAFARI, { inTelegram: true })).toBe(false);
  });

  it('not an Android phone or a Windows computer', () => {
    expect(
      ask(
        'Mozilla/5.0 (Linux; Android 16; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
      ),
    ).toBe(false);
    expect(
      ask(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
      ),
    ).toBe(false);
  });
});
