import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { consoleT } from '@/lib/console-t-server';
import { ConsoleLangProvider } from './lang-context';
// The site's own font and stylesheet (T-601, D-089): the console looks like
// Stadiomind, without the site's header, rail or footer.
import '@fontsource-variable/vazirmatn';
import '../globals.css';
import './console.css';

/**
 * The agents console's root (D-340): its own `<html>`, apart from the site's
 * `[locale]` layout. For the maintainer and the teammate, in Persian, right to
 * left, or in English, left to right (T-2299, D-584): the browser's cookie says
 * which. Never indexed, never framed.
 */
export async function generateMetadata(): Promise<Metadata> {
  const name = (await consoleT())('کنسول عامل‌ها', 'Agents console');
  return {
    title: { default: `${name} · Stadiomind`, template: `%s · ${name}` },
    robots: { index: false, follow: false, nocache: true },
    referrer: 'same-origin',
  };
}

export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default async function ConsoleRootLayout({ children }: { children: ReactNode }) {
  const t = await consoleT();
  return (
    <html lang={t.lang} dir={t.dir}>
      <body className="console-root min-h-dvh bg-canvas text-fg">
        <ConsoleLangProvider lang={t.lang}>{children}</ConsoleLangProvider>
      </body>
    </html>
  );
}
