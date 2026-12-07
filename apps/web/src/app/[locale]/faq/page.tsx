import { permanentRedirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

/**
 * `/faq` (T-2034, qa-2026-12-06-02): the questions live on Help and FAQ, so
 * a guessed or shared address lands there (308) rather than on "not found".
 */
export default async function FaqRedirect({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  permanentRedirect(`/${locale}/help`);
}
