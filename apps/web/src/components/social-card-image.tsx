import type { CSSProperties, ReactElement, ReactNode } from 'react';
import type { SocialCardPayload } from '@fmip/contracts';
import { BrandMark } from '@/components/brand-mark';
import { FAILED_CARD_CACHE, drawCard } from '@/components/draw-card';
import {
  BLACK,
  CAPTION,
  GROUND,
  INK,
  MODEL,
  MONO,
  MUTED,
  NARROW,
  RULE,
  SAFFRON,
  SANS,
} from '@/components/share-card-image';
import { siteUrl } from '@/lib/seo';
import {
  SOCIAL_CARD_CACHE,
  UNPUBLISHED_CARD_CACHE,
  SOCIAL_CARD_SIZE,
  socialCardText,
  type SocialBadge,
  type SocialCardText,
  type SocialForecastText,
  type SocialResultText,
  type SocialShare,
  type SocialSides,
  type SocialVerdictText,
} from '@/lib/social-card';
import { type SocialPaint, isFaint, needsEdge } from '@/lib/social-card-colours';

/**
 * The social cards (T-1835, D-427 point 11), 1080 x 1350, for `next/og`:
 * inline styles and flexbox only, every box with more than one child
 * `display: flex`, no grid and no logical property (the renderer draws
 * none). Night only (D-351), in the bundled faces. No crest, logo or photo:
 * a team is a round lettered badge (`badgeLetters`) in its club's own colour
 * (T-2140; `lib/social-card-colours.ts`), its half of the card washed in that
 * colour and its share of the model's bar painted with it; nothing here
 * takes an image address. Turquoise is the model's words and its leading
 * number, nothing else's (rule 6). The words come from `lib/social-card.ts`.
 */

const PAD = 64;
const WIDTH = SOCIAL_CARD_SIZE.width;

const flex = (style: CSSProperties = {}): CSSProperties => ({ display: 'flex', ...style });

/** The round badge: a disc in the club's colour with its code, ringed in the Night ink. Never a shield. */
function Badge({
  badge,
  paint,
  size,
  ring = 8,
}: {
  badge: SocialBadge;
  paint: SocialPaint;
  size: number;
  ring?: number;
}): ReactElement {
  const count = Array.from(badge.letters).length;
  return (
    <div
      style={flex({
        width: size,
        height: size,
        flexShrink: 0,
        borderRadius: size / 2,
        border: `${ring}px solid ${INK}`,
        background: paint.fill,
        color: paint.text,
        alignItems: 'center',
        justifyContent: 'center',
        fontFamily: BLACK,
        fontWeight: 900,
        fontSize: Math.round(size * (count > 2 ? 0.3 : 0.36)),
        letterSpacing: 1,
      })}
    >
      {badge.letters}
    </div>
  );
}

/** A badge over its team's name, the name held to two lines. */
function Team({
  badge,
  paint,
  size,
  width,
}: {
  badge: SocialBadge;
  paint: SocialPaint;
  size: number;
  width: number;
}) {
  const lineHeight = 1.1;
  return (
    <div style={flex({ width, flexDirection: 'column', alignItems: 'center', gap: 22 })}>
      <Badge badge={badge} paint={paint} size={size} />
      <div
        style={flex({
          width,
          height: Math.ceil(badge.nameSize * lineHeight * 2),
          justifyContent: 'center',
          alignItems: 'flex-start',
          textAlign: 'center',
          fontSize: badge.nameSize,
          fontWeight: 800,
          lineHeight,
        })}
      >
        {badge.name}
      </div>
    </div>
  );
}

/**
 * The two halves behind the teams: each club's colour washed into Night, the
 * away half cut in by a saffron diagonal. Shapes only, drawn as inline SVG.
 */
function Split({
  sides,
  width,
  height,
  top,
  bottom,
  rule = true,
}: {
  sides: SocialSides;
  width: number;
  height: number;
  /** Where the cut meets the top and the bottom edge. */
  top: number;
  bottom: number;
  rule?: boolean;
}): ReactElement {
  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      style={{ position: 'absolute', top: 0, left: 0 }}
    >
      <rect width={width} height={height} fill={sides.wash.home} />
      <polygon
        points={`${top},0 ${width},0 ${width},${height} ${bottom},${height}`}
        fill={sides.wash.away}
      />
      <polygon
        points={`${top - 5},0 ${top + 5},0 ${bottom + 5},${height} ${bottom - 5},${height}`}
        fill={SAFFRON}
      />
      {rule && <rect y={height - 2} width={width} height={2} fill={RULE} />}
    </svg>
  );
}

function Header({ chip, model }: { chip: string; model: boolean }): ReactElement {
  return (
    <div style={flex({ alignItems: 'center', justifyContent: 'space-between' })}>
      <div style={flex({ alignItems: 'center', gap: 20 })}>
        <BrandMark size={64} ground="night" />
        <div style={flex({ fontFamily: BLACK, fontWeight: 900, fontSize: 30, letterSpacing: 1 })}>
          STADIOMIND
        </div>
      </div>
      <div
        style={flex({
          height: 56,
          alignItems: 'center',
          padding: '0 24px',
          borderRadius: 28,
          border: `2px solid ${model ? MODEL : RULE}`,
          background: GROUND,
          color: model ? MODEL : MUTED,
          fontFamily: MONO,
          fontSize: 24,
        })}
      >
        {chip}
      </div>
    </div>
  );
}

function Eyebrow({ text }: { text: string }): ReactElement {
  return (
    <div style={flex({ fontFamily: MONO, fontSize: 28, color: SAFFRON, letterSpacing: 1 })}>
      {text}
    </div>
  );
}

/** The model named with its version (rule 6), when it computed, and the address. */
function ModelFooter({
  model,
  host,
}: {
  model: SocialForecastText['model'];
  host: string;
}): ReactElement {
  return (
    <div
      style={flex({
        flexDirection: 'column',
        gap: 10,
        paddingTop: 26,
        borderTop: `2px solid ${RULE}`,
        fontFamily: MONO,
      })}
    >
      <div style={flex({ fontSize: 26, color: MODEL })}>{`${model.name} · ${model.version}`}</div>
      <div style={flex({ justifyContent: 'space-between', alignItems: 'flex-end' })}>
        <div style={flex({ fontSize: 24, color: CAPTION })}>{model.computed}</div>
        <div style={flex({ fontSize: 28, color: CAPTION })}>{host}</div>
      </div>
    </div>
  );
}

/** The three shares as one bar: each club's share in its colour, the draw in the neutral between. */
function ShareBar({
  shares,
  sides,
  height,
}: {
  shares: SocialShare[];
  sides: SocialSides;
  height: number;
}): ReactElement {
  return (
    <div style={flex({ width: '100%', height, gap: 6 })}>
      {shares.map((share, i) => {
        const fill = sides.bar[share.outcome];
        return (
          <div
            key={share.outcome}
            style={flex({
              flexGrow: share.weight,
              flexBasis: 0,
              minWidth: 24,
              height,
              background: fill,
              ...(needsEdge(fill) ? { border: `4px solid ${MUTED}` } : {}),
              borderRadius:
                i === 0 ? '14px 0 0 14px' : i === shares.length - 1 ? '0 14px 14px 0' : 0,
            })}
          />
        );
      })}
    </div>
  );
}

const ALIGN = ['flex-start', 'center', 'flex-end'] as const;

/** The three numbers under the bar, home at the start, away at the end, each with its swatch and code. */
function ShareNumbers({
  shares,
  sides,
  codes,
  size,
  marks,
}: {
  shares: SocialShare[];
  sides: SocialSides;
  codes: Record<SocialShare['outcome'], string>;
  size: number;
  /** A line under a share: "Happened", "Model's pick". */
  marks?: Partial<Record<SocialShare['outcome'], ReactElement>>;
}): ReactElement {
  return (
    <div style={flex({ width: '100%' })}>
      {shares.map((share, i) => {
        const fill = sides.bar[share.outcome];
        return (
          <div
            key={share.outcome}
            style={flex({
              flexGrow: 1,
              flexBasis: 0,
              flexDirection: 'column',
              alignItems: ALIGN[i],
              gap: 8,
            })}
          >
            <div
              style={flex({ alignItems: 'flex-start', color: share.rank === 1 ? MODEL : MUTED })}
            >
              <div
                style={flex({ fontFamily: NARROW, fontWeight: 700, fontSize: size, lineHeight: 1 })}
              >
                {share.value}
              </div>
              <div
                style={flex({
                  fontFamily: NARROW,
                  fontWeight: 700,
                  fontSize: Math.round(size * 0.42),
                  marginTop: Math.round(size * 0.08),
                })}
              >
                %
              </div>
            </div>
            <div style={flex({ alignItems: 'center', gap: 10 })}>
              <div
                style={flex({
                  width: 22,
                  height: 22,
                  borderRadius: 11,
                  background: fill,
                  border: `3px solid ${needsEdge(fill) ? MUTED : fill}`,
                })}
              />
              <div style={flex({ fontFamily: MONO, fontSize: 26, color: CAPTION })}>
                {codes[share.outcome]}
              </div>
            </div>
            {marks?.[share.outcome] ?? null}
          </div>
        );
      })}
    </div>
  );
}

const codesOf = (text: SocialCardText): Record<SocialShare['outcome'], string> => ({
  home: text.home.letters,
  draw: 'DRAW',
  away: text.away.letters,
});

const SPLIT_FORECAST = 800;

function ForecastCard({ text, host }: { text: SocialForecastText; host: string }): ReactElement {
  return (
    <Page
      under={
        <Split sides={text.sides} width={WIDTH} height={SPLIT_FORECAST} top={640} bottom={440} />
      }
    >
      <div style={flex({ flexDirection: 'column', gap: 34 })}>
        <Header chip={text.chip} model />
        <Eyebrow text={text.eyebrow} />
      </div>
      <div
        style={flex({
          position: 'relative',
          width: '100%',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
        })}
      >
        <Team badge={text.home} paint={text.sides.home} size={300} width={410} />
        <Team badge={text.away} paint={text.sides.away} size={300} width={410} />
        <div
          style={flex({
            position: 'absolute',
            top: 102,
            left: (WIDTH - 2 * PAD) / 2 - 48,
            width: 96,
            height: 96,
            borderRadius: 48,
            background: GROUND,
            border: `4px solid ${SAFFRON}`,
            alignItems: 'center',
            justifyContent: 'center',
            fontFamily: BLACK,
            fontSize: 40,
            color: SAFFRON,
          })}
        >
          V
        </div>
      </div>
      <div style={flex({ width: '100%', justifyContent: 'center' })}>
        <div
          style={flex({
            fontSize: 42,
            fontWeight: 800,
            padding: '12px 34px',
            borderRadius: 44,
            background: GROUND,
            border: `2px solid ${RULE}`,
          })}
        >
          {text.kickOff}
        </div>
      </div>
      <div style={flex({ flexDirection: 'column', gap: 22 })}>
        <div style={flex({ fontFamily: MONO, fontSize: 24, color: CAPTION, letterSpacing: 1 })}>
          WHAT THE MODEL EXPECTS, OVER 90 MINUTES
        </div>
        <ShareBar shares={text.shares} sides={text.sides} height={76} />
        <ShareNumbers shares={text.shares} sides={text.sides} codes={codesOf(text)} size={110} />
      </div>
      <ModelFooter model={text.model} host={host} />
    </Page>
  );
}

/** A filled turquoise disc with a tick, or a ring with a cross: the verdict in a sign as well as words. */
function Stamp({ correct, size }: { correct: boolean; size: number }): ReactElement {
  return correct ? (
    <svg width={size} height={size} viewBox="0 0 100 100">
      <circle cx="50" cy="50" r="50" fill={MODEL} />
      <path
        d="M27 52 L43 68 L74 35"
        fill="none"
        stroke={GROUND}
        strokeWidth="10"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  ) : (
    <svg width={size} height={size} viewBox="0 0 100 100">
      <circle cx="50" cy="50" r="45" fill="none" stroke={MUTED} strokeWidth="8" />
      <path
        d="M34 34 L66 66 M66 34 L34 66"
        fill="none"
        stroke={MUTED}
        strokeWidth="9"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** A small mark under a share: an upward triangle and its word. */
function Mark({ text, colour }: { text: string; colour: string }): ReactElement {
  return (
    <div
      style={flex({ alignItems: 'center', gap: 8, fontSize: 24, fontWeight: 700, color: colour })}
    >
      <svg width={18} height={16} viewBox="0 0 18 16">
        <path d="M9 0 L18 16 L0 16 Z" fill={colour} />
      </svg>
      {text}
    </div>
  );
}

const PANEL = { width: WIDTH - 2 * PAD, height: 320 } as const;

function VerdictCard({ text, host }: { text: SocialVerdictText; host: string }): ReactElement {
  const marks: Partial<Record<SocialShare['outcome'], ReactElement>> = {
    [text.happened]: <Mark text="Happened" colour={INK} />,
  };
  if (text.called !== text.happened)
    marks[text.called] = <Mark text="Model's pick" colour={MODEL} />;
  const side = (badge: SocialBadge, paint: SocialPaint) => (
    <div style={flex({ width: 250, flexDirection: 'column', alignItems: 'center', gap: 14 })}>
      <Badge badge={badge} paint={paint} size={150} ring={6} />
      <div style={flex({ fontSize: 30, fontWeight: 800, textAlign: 'center' })}>{badge.name}</div>
    </div>
  );
  return (
    <Page>
      <div style={flex({ flexDirection: 'column', gap: 30 })}>
        <Header chip={text.chip} model />
        <Eyebrow text={text.eyebrow} />
      </div>
      <div style={flex({ alignItems: 'center', gap: 32 })}>
        <Stamp correct={text.correct} size={112} />
        <div style={flex({ width: 790, fontSize: 80, fontWeight: 800, lineHeight: 1.04 })}>
          {text.verdict}
        </div>
      </div>
      <div
        style={flex({
          position: 'relative',
          width: PANEL.width,
          height: PANEL.height,
          borderRadius: 28,
          overflow: 'hidden',
        })}
      >
        <Split
          sides={text.sides}
          width={PANEL.width}
          height={PANEL.height}
          top={560}
          bottom={392}
          rule={false}
        />
        <div
          style={flex({
            position: 'absolute',
            top: 0,
            left: 0,
            width: PANEL.width,
            height: PANEL.height,
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '0 36px',
          })}
        >
          {side(text.home, text.sides.home)}
          <div style={flex({ flexDirection: 'column', alignItems: 'center', gap: 6 })}>
            <div
              style={flex({
                fontFamily: NARROW,
                fontWeight: 700,
                fontSize: 140,
                lineHeight: 1,
                padding: '4px 18px',
                borderRadius: 18,
                background: GROUND,
              })}
            >
              {text.score}
            </div>
            {text.scoreNote !== null && (
              <div
                style={flex({
                  fontFamily: MONO,
                  fontSize: 22,
                  color: SAFFRON,
                  padding: '2px 12px',
                  borderRadius: 10,
                  background: GROUND,
                })}
              >
                {text.scoreNote}
              </div>
            )}
          </div>
          {side(text.away, text.sides.away)}
        </div>
      </div>
      <div style={flex({ flexDirection: 'column', gap: 16 })}>
        <div style={flex({ fontFamily: MONO, fontSize: 24, color: CAPTION, letterSpacing: 1 })}>
          FORECAST FROZEN BEFORE KICK-OFF
        </div>
        {text.shares !== null ? (
          <div style={flex({ flexDirection: 'column', gap: 18 })}>
            <ShareBar shares={text.shares} sides={text.sides} height={44} />
            <ShareNumbers
              shares={text.shares}
              sides={text.sides}
              codes={codesOf(text)}
              size={88}
              marks={marks}
            />
          </div>
        ) : (
          <div style={flex({ alignItems: 'flex-end', gap: 20, color: MODEL })}>
            <div style={flex({ fontFamily: NARROW, fontWeight: 700, fontSize: 96, lineHeight: 1 })}>
              {`${text.pick.value}%`}
            </div>
            <div style={flex({ fontSize: 40, fontWeight: 700, paddingBottom: 8 })}>
              {text.pick.label}
            </div>
          </div>
        )}
        <div style={flex({ flexDirection: 'column', gap: 6, fontSize: 32, fontWeight: 700 })}>
          <div style={flex({ color: MODEL })}>{text.pickLine}</div>
          <div style={flex({})}>{text.outcomeLine}</div>
        </div>
        <div style={flex({ fontSize: 26, color: MUTED })}>
          One match says little: the model&apos;s full record is on the site.
        </div>
      </div>
      <ModelFooter model={text.model} host={host} />
    </Page>
  );
}

function Scorers({
  scorers,
  sides,
}: {
  scorers: NonNullable<SocialResultText['scorers']>;
  sides: SocialSides;
}) {
  const rows = Math.max(scorers.home.length, scorers.away.length);
  const size = rows <= 3 ? 34 : rows <= 5 ? 28 : 24;
  const column = (list: SocialResultText['scorers'] & object, side: 'home' | 'away') => (
    <div
      style={flex({
        width: 440,
        flexDirection: 'column',
        alignItems: side === 'home' ? 'flex-start' : 'flex-end',
        gap: rows <= 5 ? 10 : 6,
        paddingTop: 16,
        borderTop: `6px solid ${isFaint(sides.bar[side]) ? MUTED : sides.bar[side]}`,
      })}
    >
      {list[side].map((goal, i) => (
        <div key={i} style={flex({ alignItems: 'baseline', gap: 14 })}>
          <div style={flex({ fontSize: size, fontWeight: 700 })}>{goal.player}</div>
          <div style={flex({ fontFamily: MONO, fontSize: size - 4, color: CAPTION })}>
            {goal.minute}
          </div>
        </div>
      ))}
    </div>
  );
  return (
    <div style={flex({ width: '100%', justifyContent: 'space-between' })}>
      {column(scorers, 'home')}
      {column(scorers, 'away')}
    </div>
  );
}

const SPLIT_RESULT = 850;

function ResultCard({ text, host }: { text: SocialResultText; host: string }): ReactElement {
  const rows =
    text.scorers === null ? 0 : Math.max(text.scorers.home.length, text.scorers.away.length);
  // Many scorers need the room: the badges and the score step down.
  const badge = rows > 4 ? 200 : 250;
  const score = rows > 4 ? 190 : 230;
  return (
    <Page
      under={
        <Split sides={text.sides} width={WIDTH} height={SPLIT_RESULT} top={640} bottom={440} />
      }
    >
      <div style={flex({ flexDirection: 'column', gap: 34 })}>
        <Header chip={text.chip} model={false} />
        <Eyebrow text={text.eyebrow} />
      </div>
      <div style={flex({ flexDirection: 'column', alignItems: 'center', gap: 16 })}>
        <div
          style={flex({ width: '100%', justifyContent: 'space-between', alignItems: 'flex-start' })}
        >
          <Team badge={text.home} paint={text.sides.home} size={badge} width={410} />
          <Team badge={text.away} paint={text.sides.away} size={badge} width={410} />
        </div>
        <div
          style={flex({
            fontFamily: NARROW,
            fontWeight: 700,
            fontSize: score,
            lineHeight: 1,
            padding: '6px 36px',
            borderRadius: 28,
            background: GROUND,
            border: `4px solid ${SAFFRON}`,
          })}
        >
          {text.score}
        </div>
        <div
          style={flex({
            fontFamily: MONO,
            fontSize: 30,
            letterSpacing: 2,
            padding: '4px 18px',
            borderRadius: 12,
            background: GROUND,
          })}
        >
          {text.status}
        </div>
      </div>
      {text.scorers !== null && <Scorers scorers={text.scorers} sides={text.sides} />}
      <div
        style={flex({
          justifyContent: 'space-between',
          alignItems: 'flex-end',
          paddingTop: 26,
          borderTop: `2px solid ${RULE}`,
        })}
      >
        <div style={flex({ fontSize: 36, fontWeight: 700 })}>{text.date}</div>
        <div style={flex({ fontFamily: MONO, fontSize: 28, color: CAPTION })}>{host}</div>
      </div>
    </Page>
  );
}

/**
 * The card's ground: its parts spread from top to bottom, over an optional
 * drawing laid under them (the split halves). Each kind returns one of these
 * itself (the renderer lays a fragment's children out as a row).
 */
function Page({ children, under }: { children: ReactNode; under?: ReactElement }): ReactElement {
  return (
    <div
      style={flex({
        position: 'relative',
        width: '100%',
        height: '100%',
        background: GROUND,
        color: INK,
        fontFamily: SANS,
      })}
    >
      {under ?? null}
      <div
        style={flex({
          position: 'absolute',
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: PAD,
        })}
      >
        {children}
      </div>
    </div>
  );
}

/** One social card, 1080 x 1350, from its words. */
export function SocialCardImage({
  text,
  host,
}: {
  text: SocialCardText;
  host: string;
}): ReactElement {
  if (text.kind === 'forecast_pre_match') return <ForecastCard text={text} host={host} />;
  if (text.kind === 'model_verdict') return <VerdictCard text={text} host={host} />;
  return <ResultCard text={text} host={host} />;
}

/**
 * A post's card as a PNG answer: kept for good once the post is published,
 * stored nowhere before (it may yet be rejected, and its card then answers
 * 404). A renderer failure is answered 503 with no picture (`drawCard` would
 * answer the plain card), as is a payload the words cannot be made from or
 * that contradicts itself: a post must never go out with a picture other
 * than its own.
 */
export async function drawSocialCard(
  payload: SocialCardPayload,
  published: boolean,
): Promise<Response> {
  let text: SocialCardText;
  try {
    text = socialCardText(payload);
  } catch {
    return noSocialCard(503);
  }
  const response = await drawCard(<SocialCardImage text={text} host={new URL(siteUrl()).host} />, {
    size: SOCIAL_CARD_SIZE,
    cacheControl: published ? SOCIAL_CARD_CACHE : UNPUBLISHED_CARD_CACHE,
  });
  if (response.headers.get('cache-control') === FAILED_CARD_CACHE) return noSocialCard(503);
  return response;
}

/** No picture: 404 for a post with no card, 503 for one that could not be drawn now. */
export function noSocialCard(status: 404 | 503): Response {
  return new Response(null, {
    status,
    headers: { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' },
  });
}
