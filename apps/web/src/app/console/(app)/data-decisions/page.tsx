import { redirect } from 'next/navigation';
import { consoleUrl } from '@/lib/console-base';
import { deskHref } from '../../desks';

/** «تصمیم‌های داده» until T-2230 (D-542): the site's data is Mohammad's desk. */
export default async function ConsoleDataDecisionsPage() {
  redirect(await consoleUrl(deskHref('mohammad')));
}
