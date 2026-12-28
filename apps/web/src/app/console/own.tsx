import type { ReactNode } from 'react';
import { useT } from '#console-t';

/**
 * What a person or an agent wrote, inside a line of the console's own
 * (T-2299, D-584): on the English console a Persian text keeps its own
 * direction, where the line around it would put its words in another order.
 * Any other text keeps the direction of the page, and is still set apart
 * (T-2407): a mark inside a name that turns text round ends with the name.
 * `text` is what decides, where the children are more than the text itself. A
 * paragraph of its own says it with `dir={t.own(text)}` instead.
 */
export function Own({
  text,
  children,
}: { text?: undefined; children: string } | { text: string; children: ReactNode }) {
  const t = useT();
  // Never without one: a bare `bdi` takes its direction from its first word,
  // and a Persian line that opens with "AFC" would turn round.
  const dir = t.own(text ?? (children as string)) ?? t.dir;
  return <bdi dir={dir}>{children}</bdi>;
}
