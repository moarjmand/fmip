import type { Metadata } from 'next';
import { notFoundMetadata } from '@/lib/seo';
import { LocaleNotFoundBody } from './not-found-body';

/**
 * The head of a page that does not exist (T-2195, qa-2026-12-04-07): Next
 * builds a 404's metadata from the layouts and this file only, never from the
 * page that called `notFound()`, so the page's own `generateMetadata` never
 * reached the head and the layout's title and `index, follow` stayed. A server
 * file, because a client file cannot export metadata.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  return notFoundMetadata((await params).locale);
}

export default function LocaleNotFound() {
  return <LocaleNotFoundBody />;
}
