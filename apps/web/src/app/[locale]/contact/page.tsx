import { permanentRedirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

/**
 * `/contact` (T-2034, qa-2026-12-06-02): Help and FAQ's contact section,
 * which says an address will be announced until `SITE_CONTACT_EMAIL` is set
 * and is then the footer's "Send feedback" link (T-1965). A permanent
 * redirect (308) to `#contact`, never a page of its own that says nothing.
 */
export default async function ContactRedirect({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  permanentRedirect(`/${locale}/help#contact`);
}
