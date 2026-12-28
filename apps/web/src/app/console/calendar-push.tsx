'use client';

import { useEffect, useState } from 'react';
import { registerReminderDevice, removeReminderDevice, testReminder } from '@/lib/console-actions';
import { useT } from '#console-t';
import { plural, type Words } from '@/lib/console-lang';
import { useWordedNow } from './lang-context';

type Here = 'checking' | 'unsupported' | 'denied' | 'off' | 'on' | 'busy';

/** A VAPID key, base64url, as the bytes `PushManager.subscribe` takes. */
function keyBytes(key: string): Uint8Array<ArrayBuffer> {
  const padded = `${key}${'='.repeat((4 - (key.length % 4)) % 4)}`
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

const WORDS: Record<Here, Words> = {
  checking: { fa: 'در حال بررسی این مرورگر…', en: 'Checking this browser…' },
  unsupported: {
    fa: 'این مرورگر اعلان نمی‌گیرد. در آیفون، کنسول را با «افزودن به صفحهٔ اصلی» نصب کنید و از همان باز کنید.',
    en: 'This browser does not get notifications. On an iPhone, install the console with “Add to Home Screen” and open it from there.',
  },
  denied: {
    fa: 'اجازهٔ اعلان برای این نشانی بسته است؛ از تنظیمات سایت در مرورگر بازش کنید.',
    en: 'Notification permission is blocked for this address; allow it in the browser’s site settings.',
  },
  off: { fa: 'یادآورها روی این مرورگر خاموش است.', en: 'Reminders are off on this browser.' },
  on: { fa: 'یادآورها روی این مرورگر روشن است.', en: 'Reminders are on for this browser.' },
  busy: { fa: '…', en: '…' },
};

/**
 * Reminders on this browser (T-1788, D-391): the console's own service
 * worker, scoped to the console (`reminders-worker` under its base), subscribes
 * with the site's VAPID key and the subscription is kept for this person.
 * The server sends each reminder to every browser switched on.
 */
export function CalendarPush({
  configured,
  publicKey,
  devices,
  workerUrl,
  scope,
}: {
  configured: boolean;
  publicKey: string | null;
  devices: number;
  workerUrl: string;
  scope: string;
}) {
  const t = useT();
  const [here, setHere] = useState<Here>('checking');
  const [message, setMessage] = useState<string | null>(null);
  const worded = useWordedNow(message);
  const [count, setCount] = useState(devices);

  useEffect(() => {
    let live = true;
    (async () => {
      if (
        !('serviceWorker' in navigator) ||
        !('PushManager' in window) ||
        !('Notification' in window)
      ) {
        if (live) setHere('unsupported');
        return;
      }
      if (Notification.permission === 'denied') {
        if (live) setHere('denied');
        return;
      }
      const registration = await navigator.serviceWorker.getRegistration(scope);
      const subscription = await registration?.pushManager.getSubscription();
      if (live) setHere(subscription ? 'on' : 'off');
    })().catch(() => {
      if (live) setHere('unsupported');
    });
    return () => {
      live = false;
    };
  }, [scope]);

  async function switchOn() {
    if (publicKey === null) return;
    setHere('busy');
    setMessage(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setHere(permission === 'denied' ? 'denied' : 'off');
        return;
      }
      const registration = await navigator.serviceWorker.register(workerUrl, { scope });
      await navigator.serviceWorker.ready;
      const subscription =
        (await registration.pushManager.getSubscription()) ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: keyBytes(publicKey),
        }));
      const saved = await registerReminderDevice(subscription.toJSON());
      if (!saved.ok) {
        setMessage(saved.error);
        setHere('off');
        return;
      }
      setCount((n) => n + 1);
      setHere('on');
    } catch {
      setMessage(
        t(
          'روشن کردن یادآور ممکن نشد. دوباره امتحان کنید.',
          'Could not turn reminders on. Try again.',
        ),
      );
      setHere('off');
    }
  }

  async function switchOff() {
    setHere('busy');
    setMessage(null);
    try {
      const registration = await navigator.serviceWorker.getRegistration(scope);
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        await removeReminderDevice(subscription.endpoint);
        await subscription.unsubscribe();
        setCount((n) => Math.max(0, n - 1));
      }
      setHere('off');
    } catch {
      setMessage(t('خاموش کردن ممکن نشد.', 'Could not turn them off.'));
      setHere('on');
    }
  }

  async function test() {
    setMessage('…');
    const result = await testReminder();
    setMessage(
      result === null
        ? t('پیام آزمایشی فرستاده نشد.', 'The test message was not sent.')
        : 'refused' in result
          ? result.refused
          : result.delivered > 0
            ? t(
                `پیام آزمایشی به ${t.n(result.delivered)} مرورگر رسید.`,
                `The test message reached ${plural(result.delivered, 'browser')}.`,
              )
            : t('هیچ مرورگری پیام را نگرفت.', 'No browser received the message.'),
    );
  }

  if (!configured)
    return (
      <p className="text-sm text-muted">
        {t(
          'فرستادن اعلان روی این سرور روشن نیست؛ یادآورها فقط در همین صفحه دیده می‌شوند.',
          'Sending notifications is not turned on for this server; reminders show only on this page.',
        )}
      </p>
    );

  const button =
    'min-h-touch rounded-control px-4 text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-60';
  return (
    <div className="flex flex-col gap-2" data-testid="calendar-push">
      <p className="text-sm text-fg" role="status" aria-live="polite">
        {t(WORDS[here])}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {(here === 'off' || here === 'busy') && (
          <button
            type="button"
            onClick={switchOn}
            disabled={here === 'busy'}
            className={`${button} bg-brand text-on-brand`}
          >
            {t('روشن کردن یادآور روی این مرورگر', 'Turn on reminders on this browser')}
          </button>
        )}
        {here === 'on' && (
          <>
            <button
              type="button"
              onClick={test}
              className={`${button} border border-strong text-fg`}
            >
              {t('فرستادن پیام آزمایشی', 'Send a test message')}
            </button>
            <button type="button" onClick={switchOff} className={`${button} text-muted`}>
              {t('خاموش کردن', 'Turn off')}
            </button>
          </>
        )}
      </div>
      <p className="text-xs text-caption">
        {count > 0
          ? t(
              `یادآورها برای شما به ${t.n(count)} مرورگر فرستاده می‌شود.`,
              `Your reminders are sent to ${plural(count, 'browser')}.`,
            )
          : t(
              'هنوز هیچ مرورگری از شما یادآور نمی‌گیرد.',
              'None of your browsers gets reminders yet.',
            )}
      </p>
      {worded && message !== null && <p className="text-sm text-muted">{message}</p>}
    </div>
  );
}
