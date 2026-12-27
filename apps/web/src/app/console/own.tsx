import type { ReactNode } from 'react';
import { useT } from '#console-t';

/**
 * What a person or an agent wrote, inside a line of the console's own
 * (T-2299, D-584): on the English console a Persian text keeps its own
 * direction, where the line around it would put its words in another order.
 * On the Persian console it is the text alone. `text` is what decides, where
 * the children are more than the text itself. A paragraph of its own says it
 * with `dir={t.own(text)}` instead.
 */
export function Own({
  text,
  children,
}: { text?: undefined; children: string } | { text: string; children: ReactNode }) {
  const t = useT();
  const dir = t.own(text ?? (children as string));
  return dir === undefined ? children : <bdi dir={dir}>{children}</bdi>;
}
