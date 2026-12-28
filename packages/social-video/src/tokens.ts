/**
 * The clips are drawn in the social card's light tokens (D-454 point 1; the
 * light ground since T-2216, D-540). `packages/*` may not import from
 * `apps/web`, so the values are written here a second time;
 * `colours.spec.ts` reads `apps/web/src/lib/brand-colours.ts` and fails if
 * one of them differs.
 *
 * `model` is the turquoise only the statistical model's words wear (rule 6).
 */
export const PAPER = {
  canvas: '#f2f3f1',
  text: '#121518',
  'text-muted': '#4c5660',
  border: '#dce0e2',
  accent: '#8a5300',
  model: '#0e7a75',
} as const;

/** The Stadio Mind logo's Day colours (T-2414, D-630); "Mind" and the inner arc are `PAPER.text`. */
export const LOGO_DAY = {
  mark: '#0e7c79',
  'mark-ball': '#ffffff',
  'mark-line': '#121518',
} as const;

/** The card's faces (`apps/web/src/lib/card-fonts.ts`) and the Persian one. */
export const FACES = {
  sans: 'Archivo',
  narrow: 'Archivo Narrow',
  black: 'Archivo Black',
  mono: 'Geist Mono',
  persian: 'Vazirmatn',
} as const;

export const SANS = `${FACES.sans}, sans-serif`;
export const NARROW = `'${FACES.narrow}', ${FACES.sans}, sans-serif`;
export const BLACK = `'${FACES.black}', ${FACES.sans}, sans-serif`;
export const MONO = `'${FACES.mono}', monospace`;
/** Persian text first; Latin letters inside it (the model's version) fall to Archivo. */
export const PERSIAN = `${FACES.persian}, ${FACES.sans}, sans-serif`;

/** Both aspects of D-454 point 10, 15 s at 30 frames a second. */
export const CLIP = { fps: 30, seconds: 15 } as const;
export const ASPECTS = {
  '9x16': { width: 1080, height: 1920 },
  '4x5': { width: 1080, height: 1350 },
} as const;
export type Aspect = keyof typeof ASPECTS;
