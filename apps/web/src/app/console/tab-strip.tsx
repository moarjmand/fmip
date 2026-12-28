'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/** A row of tabs that is wider than a phone: it opens with the current one in sight. */
export function TabStrip({ className, children }: { className: string; children: ReactNode }) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const strip = list.current;
    const tab = strip?.querySelector<HTMLElement>('[aria-current]');
    if (strip == null || tab == null) return;
    const [box, one] = [strip.getBoundingClientRect(), tab.getBoundingClientRect()];
    // Scrolled by the distance between the two middles, so it holds in both directions.
    strip.scrollLeft += one.x + one.width / 2 - (box.x + box.width / 2);
  }, []);
  return (
    <ul ref={list} className={className}>
      {children}
    </ul>
  );
}
