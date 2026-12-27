'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { agedClock } from './heartbeat-clock';
import { duration } from './server-words';
import { useT } from '#console-t';

const EVERY_MS = 60_000;
/**
 * The page renews itself for this long after a person last touched it. A
 * renewal is a visit to the server, which keeps the session alive; without an
 * end, a console left open would never sign out (D-455).
 */
export const RENEW_FOR_MS = 30 * 60_000;

/** «به‌روز شد … پیش», the button, and the renewal each minute while the tab is seen. */
export function ServerRefresh({ renderedAt }: { renderedAt: number }) {
  const t = useT();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [now, setNow] = useState(renderedAt);
  const [resting, setResting] = useState(false);
  const touched = useRef(0);

  useEffect(() => {
    const arrived = Date.now();
    if (touched.current === 0) touched.current = arrived;
    const touch = () => {
      touched.current = Date.now();
      setResting(false);
    };
    const tick = window.setInterval(
      () => setNow(agedClock(renderedAt, arrived, Date.now())),
      10_000,
    );
    const renew = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - touched.current > RENEW_FOR_MS) setResting(true);
      else start(() => router.refresh());
    }, EVERY_MS);
    window.addEventListener('pointerdown', touch);
    window.addEventListener('keydown', touch);
    return () => {
      window.clearInterval(tick);
      window.clearInterval(renew);
      window.removeEventListener('pointerdown', touch);
      window.removeEventListener('keydown', touch);
    };
  }, [renderedAt, router]);

  const age = Math.max(0, Math.round((Math.max(now, renderedAt) - renderedAt) / 1000));
  return (
    <div className="flex items-center gap-3 text-xs text-muted">
      <span data-testid="server-age">
        {age < 10
          ? t('همین حالا خوانده شد', 'Read just now')
          : t(`${duration(age, t)} پیش خوانده شد`, `Read ${duration(age, t)} ago`)}
        {resting && t(' · به‌روزرسانی خودکار ایستاد', ' · automatic refresh stopped')}
      </span>
      <button
        type="button"
        disabled={pending}
        onClick={() => start(() => router.refresh())}
        className="min-h-9 rounded-control border border-strong px-3 text-sm text-fg disabled:opacity-60"
      >
        {pending ? t('در حال خواندن…', 'Reading…') : t('به‌روز کن', 'Refresh')}
      </button>
    </div>
  );
}
