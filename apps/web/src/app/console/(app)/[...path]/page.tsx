import { notFound } from 'next/navigation';

/**
 * Any console path no page answers (T-2206): the console's own Persian "not
 * here" inside its menu (`(app)/not-found.tsx`), where Next answered with its
 * English page and no way back.
 */
export default function ConsoleUnknownPath(): never {
  notFound();
}
