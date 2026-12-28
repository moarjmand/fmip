/**
 * The light colour tokens as plain values, for the renderers that cannot
 * read a CSS variable (T-602, D-090): `next/og` drawing the share cards, the
 * web manifest, the `theme-color` meta and the inline mark that `next/og`
 * also draws. Each key is a token's name in `app/tokens.css` without its
 * `--token-` prefix, and `app/tokens.spec.ts` fails if a value here differs
 * from the light value there.
 *
 * This object and `tokens.css` are the only places in `src` a colour is
 * written; `app/raw-colours.spec.ts` refuses one anywhere else. A page never
 * imports it for styling -- classes carry the tokens and follow the theme,
 * which these values do not.
 */
export const BRAND_COLOURS = {
  canvas: '#f2f3f1',
  text: '#121518',
  'text-muted': '#4c5660',
  border: '#dce0e2',
  accent: '#8a5300',
  model: '#0e7a75',
  'on-accent': '#ffffff',
} as const;

/**
 * The Night (dark) tokens the share cards are drawn in (T-1723, D-351, which
 * turns T-602's light card dark, as the Design System's cards are). Each key
 * is a token's name in `app/tokens.css`, and `app/tokens.spec.ts` fails if a
 * value here differs from the dark value there. `model` is the turquoise only
 * the statistical model's words wear (rule 6); `logo-tile` is the white a
 * crest stands on in every theme (D-280).
 */
export const NIGHT_COLOURS = {
  canvas: '#0f1215',
  surface: '#171b1f',
  text: '#eef0f1',
  'text-muted': '#a3acb5',
  caption: '#828c96',
  border: '#2a3037',
  accent: '#eba53c',
  model: '#3cc4be',
  'logo-tile': '#ffffff',
} as const;

/**
 * The Stadio Mind logo's colours (T-2401, D-630) for a picture: each key is a
 * token's name in `app/tokens.css`, the Day set and the Night set, and
 * `app/tokens.spec.ts` fails if one differs. "Mind" and the inner arc take
 * the ground's `text`.
 */
export const LOGO_COLOURS = {
  day: {
    mark: '#0e7c79',
    'mark-ball': '#ffffff',
    'mark-line': '#121518',
    'mark-panel': '#cff1ee',
  },
  night: {
    mark: '#43bdb9',
    'mark-ball': '#f4fafb',
    'mark-line': '#0f1215',
    'mark-panel': '#cff1ee',
  },
} as const;

/**
 * The ink under the favicon and the app icons (`public/icons/mark.svg`), the
 * Night canvas; also the browser's tint and the manifest's splash on a dark
 * device.
 */
export const ICON_TILE = '#0f1215';
