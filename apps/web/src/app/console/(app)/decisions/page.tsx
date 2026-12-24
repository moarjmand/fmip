import { redirect } from 'next/navigation';
import { consoleMe } from '@/lib/console-api';
import { consoleUrl } from '@/lib/console-base';
import { deskHref, deskOfPerson, deskQueryOf } from '../../desks';

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** «تصمیم‌ها» until T-2230 (D-542): now the desk of whoever opens it, with the search it was asked for. */
export default async function ConsoleDecisionsPage({ searchParams }: Props) {
  const [me, query] = await Promise.all([consoleMe(), searchParams.then(deskQueryOf)]);
  redirect(await consoleUrl(deskHref(deskOfPerson(me.ok ? me.data : null), query)));
}
