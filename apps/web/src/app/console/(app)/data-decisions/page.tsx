import { redirect } from 'next/navigation';
import { consoleUrl } from '@/lib/console-base';
import { deskHref, deskQueryOf } from '../../desks';

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** «تصمیم‌های داده» until T-2230 (D-542): the site's data is Mohammad's desk. */
export default async function ConsoleDataDecisionsPage({ searchParams }: Props) {
  redirect(await consoleUrl(deskHref('mohammad', deskQueryOf(await searchParams))));
}
