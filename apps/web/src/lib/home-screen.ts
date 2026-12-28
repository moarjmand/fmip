/**
 * Whether this reader would get alerts if the site were on their home screen
 * (T-2422, D-652). An iPhone or iPad gives push only to a site opened from a
 * home screen icon, from iOS 16.4 on; in a browser tab `PushManager` is
 * simply not there, which reads the same as a browser that never will have it.
 *
 * True only where the way there exists: a full browser on such a device. The
 * browser inside another app (Instagram, Telegram, Facebook) has no "Add to
 * Home Screen", so it is told nothing rather than sent to look for it.
 * Telegram's gives Safari's own name; what gives it away is the object it puts
 * in every page it opens.
 */
export interface DeviceFacts {
  userAgent: string;
  /** `navigator.maxTouchPoints`: an iPad says it is a Mac, and only this tells them apart. */
  maxTouchPoints: number;
  /** `window.TelegramWebviewProxy` is there: the page is open inside Telegram. */
  inTelegram: boolean;
  /** Opened from the home screen icon already. */
  standalone: boolean;
}

/** Safari itself, and the browsers on iOS whose share sheet can add to the home screen. */
const FULL_BROWSER = /\b(?:Version|CriOS|FxiOS|EdgiOS|OPT|DuckDuckGo)\/\d/;
const INSIDE_AN_APP =
  /FBAN|FBAV|Instagram|Telegram|Line\/|Twitter|GSA\/|Snapchat|TikTok|musical_ly/i;

export function needsHomeScreen(facts: DeviceFacts): boolean {
  const { userAgent } = facts;
  if (facts.standalone || facts.inTelegram) return false;
  const phoneOrTablet = /\b(?:iPhone|iPad|iPod)\b/.test(userAgent);
  const tabletAsMac = /\bMacintosh\b/.test(userAgent) && facts.maxTouchPoints > 1;
  if (!phoneOrTablet && !tabletAsMac) return false;
  if (INSIDE_AN_APP.test(userAgent) || !FULL_BROWSER.test(userAgent)) return false;
  // Older than 16.4 there is no push on the home screen either. An iPad that
  // says it is a Mac gives no system version, only Safari's, which is the same
  // number. (Chrome there writes a fixed old one, and is left with "not supported".)
  const version = /\bOS (\d+)_(\d+)/.exec(userAgent) ?? /\bVersion\/(\d+)\.(\d+)/.exec(userAgent);
  if (version === null) return false;
  const [major, minor] = [Number(version[1]), Number(version[2])];
  return major > 16 || (major === 16 && minor >= 4);
}

/** The same question of the browser this runs in. */
export function homeScreenWouldHelp(): boolean {
  if (typeof window === 'undefined') return false;
  return needsHomeScreen({
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    inTelegram: 'TelegramWebviewProxy' in window,
    standalone:
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true,
  });
}
