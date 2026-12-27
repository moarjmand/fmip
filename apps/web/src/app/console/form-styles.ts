/** The buttons and fields of the console's forms that open under a row (T-2289, T-2306). */
const BUTTON =
  'inline-flex min-h-touch shrink-0 items-center justify-center rounded-control px-4 text-sm font-bold disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';
export const PRIMARY = `${BUTTON} bg-brand text-on-brand`;
export const DANGER = `${BUTTON} border border-danger bg-canvas text-danger`;
export const SECONDARY = `${BUTTON} border border-strong bg-canvas text-fg`;
export const FIELD =
  'w-full rounded-control border border-strong bg-canvas px-3 text-sm text-fg focus:outline-2 focus:outline-focus';
export const LINK =
  'inline-flex min-h-touch items-center text-sm text-accent underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';
