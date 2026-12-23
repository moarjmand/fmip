import { redirect } from 'next/navigation';
import { consoleMe } from '@/lib/console-api';
import { consoleUrl } from '@/lib/console-base';
import { deskHref, deskOfPerson } from '../../desks';

/** «تصمیم‌ها» until T-2230 (D-542): now the desk of whoever opens it. A browser keeps the `#id`. */
export default async function ConsoleDecisionsPage() {
  const me = await consoleMe();
  redirect(await consoleUrl(deskHref(deskOfPerson(me.ok ? me.data : null))));
}
