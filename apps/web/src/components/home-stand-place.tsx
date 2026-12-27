'use client';

import { usePathname } from 'next/navigation';
import { type ReactNode, useEffect, useRef } from 'react';

/** The home page: `/en`, and nothing under it. */
const HOME = /^\/[^/]+\/?$/;

/**
 * Where the stand is drawn (T-2400, D-630): on the home page alone. It is over
 * the header, which the layout draws and does not draw again when the reader
 * moves on, so the address is read here, as the header's nav does. The server
 * draws it in place: the page never moves for it.
 *
 * Once the stand has scrolled away the header is marked `data-stuck`, and
 * brand.css gives it the logo. Without a script the header stays as it is
 * under the stand.
 */
export function HomeStandPlace({ children }: { children: ReactNode }) {
  const home = HOME.test(usePathname());
  const stand = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const header = document.querySelector('.site-header');
    if (!home || stand.current === null || header === null) return;
    const watcher = new IntersectionObserver((entries) => {
      header.toggleAttribute('data-stuck', entries.at(-1)?.isIntersecting === false);
    });
    watcher.observe(stand.current);
    return () => {
      watcher.disconnect();
      header.removeAttribute('data-stuck');
    };
  }, [home]);

  return home ? (
    <div ref={stand} className="home-stand" data-testid="home-stand">
      {children}
    </div>
  ) : null;
}
