import type { ReactElement } from 'react';
import { BRAND_COLOURS, LOGO_COLOURS, NIGHT_COLOURS } from '@/lib/brand-colours';

/**
 * The Stadio Mind logo (T-2400, D-630): two arcs, a stadium's roof, over the
 * name, with a football for its last o. The drawing is the maintainer's; the
 * letters, the arcs and the ball are paths, so it needs no font and no request.
 *
 * Its colours are the theme's (the text's own, and the four `--token-mark`
 * ones), so one drawing serves Day, Night and more contrast and no script
 * chooses between two; where the reader's colours are forced, "Mind" takes
 * the forced one. The ball is drawn in full in the home page's stand
 * and with fewer, thicker lines at the sizes of the header and the footer,
 * where the fine ones would run together.
 *
 * Decorative: the product's name, "Stadiomind", stands beside it as text for
 * a screen reader, so nothing reads the logo's two words as another name.
 *
 * `BrandLogoPicture` is the same drawing for `next/og` (T-2401), which reads
 * no CSS variable: the share cards and the social pictures.
 */

const ROOF = 'M862 470A1007.57 1007.57 0 0 1 2448 470L2448 470A942.41 942.41 0 0 0 1024 470Z';
const ROOF_INNER = 'M1220 344A891.91 891.91 0 0 1 2378 470L2236 470A869.29 869.29 0 0 0 1220 344Z';

/** The letters, on their own grid; the d and the i are in both words. */
const S =
  'M90.2 4.7L88 15.7C81 15.1 76 14.9 70.5 14.9C66 14.9 64.3 16.3 63.7 19.2C63.2 21.6 63.9 22.5 66.5 23L78.5 24.9C84.7 26 86.4 29.5 85.8 35.5C85.4 40 84.5 44.4 82.8 48.2C79.8 55 74.5 57.7 65 57.7C57 57.7 48.5 57.2 41.8 56.1L44.1 45.4C50.5 46 57.5 46.3 62.5 46.1C66.8 46 68.3 44.9 69 41.6C69.6 38.6 69 37.7 65.8 37.1L53.5 35.3C47.6 34.2 46 31 46.7 25.5C47.2 20.5 47.8 17 49.3 13.5C52.3 6.5 57.2 3.6 66 3.4C74.5 3.2 82.5 3.6 90.2 4.7Z';
const T =
  'M102.5 6.2H117.1L114.7 17.6H123.2L120.9 28.2H112.5L109.6 41.8C108.8 45.9 109.8 47.6 113 47.7L117.2 47.8L115.2 57.3H107C96.6 57.3 92.5 54 94.2 46L98 28.2H91.1L93.4 17.6H100.1Z';
const A =
  'M510.8 17.6H524.6L516.1 57.3H502.2L502.9 52.4C500 55.8 496 57.7 490.2 57.7C483.5 57.7 480.4 54.5 480.5 48.3C480.6 43.5 481.8 35.6 483.6 30C486.2 21.2 490.5 17.2 498 17.2C503.2 17.2 506.8 18.8 509.2 22ZM502.6 28.5C499.8 28.5 498.4 29.6 497.5 32.6L495.7 40C494.7 44.5 495.4 46.4 498.6 46.4C502 46.4 503.8 45.4 504.7 42L506.4 35.2C507.5 30.4 506.6 28.5 502.6 28.5Z';
const D =
  'M514-0.5H528.4L516.1 57.3H502.2L502.9 52.4C500 55.8 496 57.7 490.2 57.7C483.5 57.7 480.4 54.5 480.5 48.3C480.6 43.5 481.8 35.6 483.6 30C486.2 21.2 490.5 17.2 498 17.2C503.2 17.2 506.8 18.8 509.2 22ZM502.6 28.5C499.8 28.5 498.4 29.6 497.5 32.6L495.7 40C494.7 44.5 495.4 46.4 498.6 46.4C502 46.4 503.8 45.4 504.7 42L506.4 35.2C507.5 30.4 506.6 28.5 502.6 28.5Z';
const I = 'M418.7 17.6H433.1L424.6 57.3H410.2ZM422.4-0.5H436.8L434.5 10.4H420.1Z';
const M =
  'M351.8 3.8H373L375.9 31.7L390.5 3.8H412.5L401.1 57.3H386.3L393 24.8H392.3L375.2 57.3H365L362.5 24.8H361.8L354.9 57.3H340.4Z';
const N =
  'M441.7 17.6H455.4L454.9 21.7C458 18.8 462.5 17.1 468 17.1C475 17.1 478 21.6 476.4 30L470.6 57.3H456.2L461.5 32.3C462 29.7 461 28.5 458.6 28.5C455.6 28.5 453.8 29.6 453.1 32.6L447.6 57.3H433.2Z';

const BALL_PANEL = 'M-0.38-30.48L35.24-5.71L22.67 35.05L-22.86 35.05L-35.62-7.24Z';
const BALL_LINES = {
  full: 'M-0.38-30.48C-0.95-47.24 0.95-59.62 9.14-68.57L-8-68.57M-35.62-7.24C-47.05-11.05-56.57-12.95-66.1-14.48C-68.38-24.38-68.76-33.9-63.24-42.48C-56.57-50.1-45.14-50.1-37.52-56.76M-8-68.57C-21.33-61.52-18.48-47.24-25.14-37.33C-28.95-31.05-36.57-28.76-48-29.71M-50.48-54.48C-55.62-61.52-53.71-69.14-48-73.52C-41.33-79.24-33.71-80.76-25.14-80C-16.57-78.86-12.38-73.52-8-68.57M-27.05-88.19C-35.62-81.14-44.19-78.67-51.81-73.52C-62.29-66.29-68.38-56.76-68.76-44.95L-63.24-42.48M-68.76-45.71L-84.76-35.81M9.14-68.57C15.81-78.1 24.38-83.43 34.86-82.1C48.19-78.67 58.67-69.14 64.95-60.95C69.14-54.48 70.1-50.1 71.05-46.86L82.86-36.57M32-88.57L37.14-81.52M9.14-68.57C20.57-70.1 31.05-69.14 39.81-63.24M32.95-52C39.62-43.43 48.19-42.67 56.76-40.76C65.71-38.48 69.14-30.1 67.24-17.52M67.62-56.38L66.86-37.33M17.33-51.05C20.57-33.9 31.05-24.38 46.29-20.57C63.43-16.76 73.9-7.24 79.05 8M35.24-5.71C40.57-8.76 45.33-9.14 52.95-8.76M79.05 8C75.81 21.33 74.86 34.67 65.33 46.48C56.76 56.57 46.29 58.48 34.48 54.67C29.14 48.95 25.71 43.24 22.67 35.05M61.14 6.86C48.19 9.9 41.52 19.43 41.33 33.52M74.48 22.1C63.43 22.1 56.76 26.29 51.62 35.05M79.05 8L86.29 8L92-4.95M86.29 8L87.05 16.76M53.9 57.14C65.33 52.76 74.86 47.05 83.62 38.48M62.48 53.71L48.57 67.05M-37.14 61.71C-31.81 72.76-25.14 75.81-16.57 75.81C-8 75.81-2.29 73.9 2.1 71.24M-14.67 54.1C-0.38 48.95 7.24 60.95 18.67 62.29C26.29 62.48 32 59.81 34.48 54.67M32.19 59.81C28.19 72.76 19.62 76.57 7.24 76.57M-35.62 88.38L-20 83.81C-8.95 88.38 4.38 88.38 15.81 83.81L32.95 88.38M-66.1-14.48C-75.24-9.14-79.43-0.57-79.43 8C-77.9 20.38-69.9 26.1-58.1 30.1M-65.71-11.05C-63.24 8-41.33 16.57-41.33 40.76M-74.67 32.76C-71.81 48-60.38 57.52-43.24 57.52C-32.76 53.71-30.29 42.67-22.86 35.05M-79.43 8L-88.95 6.48L-92.76-5.33M-88.95 6.48L-88.57 14.1M-85.52 35.05C-79.43 42.29-74.67 46.1-67.62 50.86L-56.19 65.52',
  small:
    'M-0.38-30.48C-0.95-47.24 0.95-59.62 9.14-70.1M9.14-70.1C0.57-72.38-3.24-72.38-8.95-70.1M-35.62-7.24C-47.05-11.05-56.57-12.95-67.62-14.48C-71.81-39.62-62.29-79.62-33.71-82.48C-22.29-83.43-13.71-77.71-8.95-70.1C-22.29-61.52-16.57-47.24-25.14-36.76C-28.95-32-35.62-29.71-45.14-30.1M9.14-70.1C15.81-80.57 27.24-85.33 38.67-81.52C59.62-72.95 72.95-47.24 70.1-19.62M18.67-50.1C22.48-33.9 32.95-23.43 48.19-19.62C63.43-16.38 74.86-7.24 79.62 8M35.24-5.71C40.57-8.76 44.38-9.14 50.1-8.76M79.62 8C79.62 28.95 70.1 56.57 46.29 57.9C32 57.52 26.29 48 22.67 35.05M61.52 8C50.1 10.86 42.86 19.43 42.86 34.67M-43.24 59.81C-35.62 80.38-14.67 84.19 0 84.19C15.81 84.19 32.95 78.48 37.14 57.14M-18.48 54.67C-3.24 48 8.19 64.19 24.38 60.38M-67.62-14.48C-87.05 0.38-81.33 55.62-45.14 59.05C-31.81 56.57-30.29 44.19-22.86 35.05M-64.19-4.38C-58.48 9.9-42.29 18.48-42.29 38.48',
} as const;

/** The drawing's box; the arcs start at its top edge. */
const VIEW_BOX = '-10 76 3350 924';
const RATIO = 3350 / 924;

type Detail = keyof typeof BALL_LINES;

interface LogoColours {
  mark: string;
  text: string;
  ball: string;
  line: string;
  panel: string;
}

/** The theme's own colours, for a page. */
const THEME: LogoColours = {
  mark: 'var(--token-mark)',
  text: 'currentColor',
  ball: 'var(--token-mark-ball)',
  line: 'var(--token-mark-line)',
  panel: 'var(--token-mark-panel)',
};

/** The drawing itself, a function and not a component: `next/og` draws plain elements only. */
function drawing(detail: Detail, colours: LogoColours, id?: string): ReactElement {
  const full = detail === 'full';
  return (
    <g {...(id === undefined ? {} : { id })}>
      <path d={ROOF} fill={colours.mark} />
      <path d={ROOF_INNER} fill={colours.text} />
      <g transform="translate(-305.4 569.6) scale(7.215)" fill={colours.mark} fillRule="evenodd">
        <path d={S} />
        <path d={T} />
        <path d={A} transform="translate(-357.4 0)" />
        <path d={D} transform="translate(-312.1 0)" />
        <path d={I} transform="translate(-197.1 0)" />
      </g>
      <g transform="translate(-481 569.6) scale(7.215)" fill={colours.text} fillRule="evenodd">
        <path d={M} />
        <path d={I} />
        <path d={N} />
        <path d={D} />
      </g>
      <g
        transform="translate(1647 779) scale(2.1)"
        stroke={colours.line}
        strokeWidth={full ? 5.2 : 8}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle
          r={full ? 97 : 96.5}
          fill={colours.ball}
          stroke={colours.mark}
          strokeWidth={full ? 6 : 7}
        />
        <path d={BALL_PANEL} fill={full ? colours.panel : colours.mark} />
        <path d={BALL_LINES[detail]} fill="none" />
      </g>
    </g>
  );
}

/** The header's drawing, by the name the footer calls it again. */
const SMALL_ID = 'stadio-mind';

export function BrandLogo({
  detail,
  className,
}: {
  /** How much of the ball is drawn: `full` from about 70px tall. */
  detail: Detail;
  className?: string;
}): ReactElement {
  return (
    <svg
      viewBox={VIEW_BOX}
      className={className}
      data-logo={detail}
      aria-hidden="true"
      focusable="false"
    >
      {detail === 'full' ? drawing(detail, THEME) : drawing(detail, THEME, SMALL_ID)}
    </svg>
  );
}

/**
 * The header's logo once more, for the footer: the page holds its paths
 * already (3 kB of them), so this one only points at them. It takes its
 * colours where it stands.
 */
export function BrandLogoAgain({ className }: { className?: string }): ReactElement {
  return (
    <svg
      viewBox={VIEW_BOX}
      className={className}
      data-logo="again"
      aria-hidden="true"
      focusable="false"
    >
      <use href={`#${SMALL_ID}`} />
    </svg>
  );
}

/**
 * The logo in fixed colours, for a picture `next/og` draws: the Day set on
 * paper (the social pictures), the Night set on ink (the share cards). A card
 * is seen at a third of its size in a chat, so the ball's fine lines are kept
 * for a logo of 100px and more.
 */
export function BrandLogoPicture({
  height,
  ground,
}: {
  height: number;
  ground: keyof typeof LOGO_COLOURS;
}): ReactElement {
  const logo = LOGO_COLOURS[ground];
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={VIEW_BOX}
      width={Math.round(height * RATIO)}
      height={height}
      aria-hidden="true"
    >
      {drawing(height < 100 ? 'small' : 'full', {
        mark: logo.mark,
        text: (ground === 'day' ? BRAND_COLOURS : NIGHT_COLOURS).text,
        ball: logo['mark-ball'],
        line: logo['mark-line'],
        panel: logo['mark-panel'],
      })}
    </svg>
  );
}
