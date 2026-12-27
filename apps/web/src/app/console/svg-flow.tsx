import type { ReactNode, SVGProps } from 'react';
import { useT } from '#console-t';

/**
 * A drawing that runs with its page (T-2320, D-584). The console's schematics
 * are laid out once, from the right, as Persian reads. In English the whole
 * drawing is mirrored and each text turned back, so boxes, steps and arrows
 * run left to right and no geometry is written twice.
 */
export function Flow({ width, children }: { width: number; children: ReactNode }) {
  const t = useT();
  return t.dir === 'rtl' ? children : <g transform={`matrix(-1 0 0 1 ${width} 0)`}>{children}</g>;
}

const FLIP = { start: 'end', middle: 'middle', end: 'start' } as const;

/**
 * A text inside `Flow`: `x` is where it starts for a reader of the page. A
 * path, an id or a number (`latin`) runs left to right in both languages and
 * still stands at that start.
 */
export function FlowText({
  x,
  align = 'start',
  latin = false,
  ...rest
}: Omit<SVGProps<SVGTextElement>, 'x' | 'direction' | 'textAnchor' | 'transform' | 'ref'> & {
  x: number;
  align?: keyof typeof FLIP;
  latin?: boolean;
}) {
  const t = useT();
  return t.dir === 'rtl' ? (
    <text
      x={x}
      direction={latin ? 'ltr' : 'rtl'}
      textAnchor={latin ? FLIP[align] : align}
      {...rest}
    />
  ) : (
    <text x={-x} transform="scale(-1 1)" direction="ltr" textAnchor={align} {...rest} />
  );
}

/**
 * For a chart, which runs left to right in both languages: a label that
 * stands to the left or the right of its point, whichever way its words run.
 */
export function beside(
  dir: 'rtl' | 'ltr',
  side: 'left' | 'right',
): { direction: 'rtl' | 'ltr'; textAnchor: 'start' | 'end' } {
  return { direction: dir, textAnchor: (dir === 'rtl') === (side === 'left') ? 'start' : 'end' };
}
