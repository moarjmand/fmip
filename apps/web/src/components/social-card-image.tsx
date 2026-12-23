import type { CSSProperties, ReactElement, ReactNode } from 'react';
import type { SocialCardPayload } from '@fmip/contracts';
import { BrandMark } from '@/components/brand-mark';
import { FAILED_CARD_CACHE, drawCard } from '@/components/draw-card';
import { BLACK, NARROW, SANS } from '@/components/share-card-image';
import { BRAND_COLOURS } from '@/lib/brand-colours';
import { siteUrl } from '@/lib/seo';
import {
  SOCIAL_CARD_CACHE,
  UNPUBLISHED_CARD_CACHE,
  SOCIAL_CARD_SIZE,
  socialCardText,
  socialNameSize,
  type SocialCardText,
  type SocialForecastText,
  type SocialModelLine,
  type SocialResultText,
  type SocialScorer,
  type SocialShare,
  type SocialSides,
  type SocialVerdictText,
} from '@/lib/social-card';
import { type Story, pointsOf, storyOf } from '@/lib/social-story';

/**
 * The social cards, 1080 x 1350, for `next/og` (T-1835, D-427 point 11;
 * «قصه‌ی بازی» since T-2215, D-540): inline styles and flexbox only, every
 * box with more than one child `display: flex`, no grid and no logical
 * property (the renderer draws none), and no word inside an `<svg>` (it draws
 * none there either). On the light ground, in the bundled faces. A result is
 * the score as it grew, a step a goal at its minute; a forecast and its check
 * are a hundred squares shared between the three outcomes. No crest, logo or
 * photo: a club is its name in its own colour (`lib/social-card-colours.ts`),
 * and nothing here takes an image address. Turquoise is the model's words and
 * nothing else's (rule 6). The words come from `lib/social-card.ts`, the
 * geometry from `lib/social-story.ts`.
 */

const PAD = 60;
const INNER = SOCIAL_CARD_SIZE.width - 2 * PAD;
const GROUND = BRAND_COLOURS.canvas;
const INK = BRAND_COLOURS.text;
const MUTED = BRAND_COLOURS['text-muted'];
const RULE = BRAND_COLOURS.border;
const MODEL = BRAND_COLOURS.model;

const flex = (style: CSSProperties = {}): CSSProperties => ({ display: 'flex', ...style });
const column = (style: CSSProperties = {}): CSSProperties =>
  flex({ flexDirection: 'column', ...style });

/** The product's name, and what the card is; the rule under it is the model's colour on its cards. */
function Header({ chip, model }: { chip: string; model: boolean }): ReactElement {
  return (
    <div
      style={flex({
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingBottom: 26,
        borderBottom: `8px solid ${model ? MODEL : INK}`,
      })}
    >
      <div style={flex({ alignItems: 'center', gap: 16 })}>
        <BrandMark size={52} ground="day" />
        <div style={flex({ fontFamily: BLACK, fontWeight: 900, fontSize: 32, letterSpacing: 1 })}>
          STADIOMIND
        </div>
      </div>
      <div style={flex({ fontSize: 32, fontWeight: 700, color: model ? MODEL : INK })}>{chip}</div>
    </div>
  );
}

/** Where the match belongs: the competition, its round, and whatever else is said of it. */
function Where({ parts }: { parts: (string | null)[] }): ReactElement {
  return (
    <div style={flex({ fontSize: 30, fontWeight: 700, color: MUTED })}>
      {parts.filter((part) => part !== null).join(' · ')}
    </div>
  );
}

/** The foot: what the card stands on, at the start, and the address at the end. */
function Foot({
  children,
  host,
  model = false,
}: {
  children: ReactNode;
  host: string;
  model?: boolean;
}): ReactElement {
  return (
    <div
      style={flex({
        justifyContent: 'space-between',
        alignItems: 'flex-end',
        paddingTop: 22,
        borderTop: `2px solid ${RULE}`,
        fontSize: 27,
        color: model ? MODEL : MUTED,
      })}
    >
      {children}
      <div style={flex({ color: MUTED })}>{host}</div>
    </div>
  );
}

/** The model named with its version (rule 6), and when it computed. */
function ModelFoot({ model, host }: { model: SocialModelLine; host: string }): ReactElement {
  return (
    <Foot host={host} model>
      <div style={column({ gap: 4 })}>
        <div style={flex({ fontWeight: 700 })}>{`${model.name} · ${model.version}`}</div>
        <div style={flex({ color: MUTED })}>{model.computed}</div>
      </div>
    </Foot>
  );
}

const CELL = 48;
const SQUARE = 41;

/** The hundred squares, twenty to a row, filled a column at a time: home, the draw, away. */
function Hundred({ shares, sides }: { shares: SocialShare[]; sides: SocialSides }): ReactElement {
  const fills = shares.flatMap((share) =>
    Array.from({ length: share.squares }, () => sides[share.outcome]),
  );
  return (
    <svg
      width={INNER}
      height={5 * CELL - (CELL - SQUARE)}
      viewBox={`0 0 ${INNER} ${5 * CELL - (CELL - SQUARE)}`}
    >
      {fills.map((fill, i) => (
        <rect
          key={i}
          x={Math.floor(i / 5) * CELL + (CELL - SQUARE) / 2}
          y={(i % 5) * CELL}
          width={SQUARE}
          height={SQUARE}
          rx={7}
          fill={fill}
        />
      ))}
    </svg>
  );
}

const ALIGN = ['flex-start', 'center', 'flex-end'] as const;

/** The three exact figures under the squares, each named; the model's pick in its colour. */
function Figures({
  shares,
  sides,
  marks = {},
}: {
  shares: SocialShare[];
  sides: SocialSides;
  marks?: Partial<Record<SocialShare['outcome'], { text: string; model: boolean }[]>>;
}): ReactElement {
  return (
    <div style={flex({ width: '100%', gap: 20 })}>
      {shares.map((share, i) => (
        <div
          key={share.outcome}
          style={column({ flexGrow: 1, flexBasis: 0, alignItems: ALIGN[i], gap: 6 })}
        >
          <div
            style={flex({
              alignItems: 'flex-end',
              color: share.outcome === 'draw' ? MUTED : sides[share.outcome],
              fontFamily: NARROW,
              fontWeight: 700,
              lineHeight: 1,
            })}
          >
            <div style={flex({ fontSize: 84 })}>{share.value}</div>
            <div style={flex({ fontSize: 42, paddingBottom: 7 })}>%</div>
          </div>
          <div
            style={flex({
              fontSize: share.label.length > 14 ? 25 : 30,
              fontWeight: 700,
              textAlign: i === 0 ? 'left' : i === 1 ? 'center' : 'right',
            })}
          >
            {share.label}
          </div>
          {(marks[share.outcome] ?? []).map((mark) => (
            <div
              key={mark.text}
              style={flex({ fontSize: 27, fontWeight: 700, color: mark.model ? MODEL : INK })}
            >
              {mark.text}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function ForecastCard({ text, host }: { text: SocialForecastText; host: string }): ReactElement {
  const longest = text.home.length > text.away.length ? text.home : text.away;
  const size = socialNameSize(longest, INNER, 104);
  return (
    <Page>
      <Header chip={text.chip} model />
      <div style={column({ gap: 18 })}>
        <Where parts={[text.competition, text.round]} />
        <div
          style={column({ fontFamily: BLACK, fontWeight: 900, fontSize: size, lineHeight: 1.1 })}
        >
          <div style={flex({ color: text.sides.home })}>{text.home}</div>
          <div style={flex({ color: text.sides.away })}>{text.away}</div>
        </div>
        <div style={flex({ fontSize: 40, fontWeight: 700 })}>{text.kickOff}</div>
      </div>
      <div style={column({ gap: 26 })}>
        <div style={flex({ fontSize: 30, color: MUTED })}>
          If this match were played 100 times, over 90 minutes:
        </div>
        <Hundred shares={text.shares} sides={text.sides} />
        <Figures shares={text.shares} sides={text.sides} />
      </div>
      <ModelFoot model={text.model} host={host} />
    </Page>
  );
}

function VerdictCard({ text, host }: { text: SocialVerdictText; host: string }): ReactElement {
  const marks: Partial<Record<SocialShare['outcome'], { text: string; model: boolean }[]>> = {};
  marks[text.called] = [{ text: 'Model’s pick', model: true }];
  marks[text.happened] = [...(marks[text.happened] ?? []), { text: 'Happened', model: false }];
  const match = [text.home, text.score, text.away];
  return (
    <Page>
      <Header chip={text.chip} model />
      <div style={column({ gap: 26 })}>
        <div style={flex({ fontFamily: BLACK, fontWeight: 900, fontSize: 92, lineHeight: 1.08 })}>
          {text.verdict}
        </div>
        <div style={column({ gap: 8 })}>
          <div
            style={flex({
              gap: 14,
              // One line whatever the names: about 0.58 em a letter.
              fontSize: Math.min(46, Math.floor((INNER - 28) / (match.join('').length * 0.58))),
              fontWeight: 700,
            })}
          >
            {match.map((part) => (
              <div key={part} style={flex({})}>
                {part}
              </div>
            ))}
          </div>
          <Where parts={[text.competition, text.round, text.scoreNote]} />
        </div>
      </div>
      {text.shares !== null ? (
        <div style={column({ gap: 26 })}>
          <div style={flex({ fontSize: 30, color: MUTED })}>
            If this match were played 100 times, the forecast before kick-off:
          </div>
          <Hundred shares={text.shares} sides={text.sides} />
          <Figures shares={text.shares} sides={text.sides} marks={marks} />
        </div>
      ) : (
        <div style={column({ gap: 10 })}>
          <div style={flex({ fontSize: 30, color: MUTED })}>The forecast before kick-off:</div>
          <div
            style={flex({
              fontFamily: NARROW,
              fontWeight: 700,
              fontSize: 200,
              lineHeight: 1,
              color: MODEL,
            })}
          >
            {`${text.pick.value}%`}
          </div>
          <div style={flex({ fontSize: 44, fontWeight: 700 })}>{text.pick.label}</div>
          <div style={flex({ fontSize: 34, color: MUTED })}>{text.outcomeLine}</div>
        </div>
      )}
      <div style={column({ gap: 22 })}>
        <div style={flex({ fontSize: 27, color: MUTED })}>
          One match says little: the model&apos;s full record is on the site.
        </div>
        <ModelFoot model={text.model} host={host} />
      </div>
    </Page>
  );
}

/** A side's name and its goals on one line, in its colour. */
function Side({
  name,
  goals,
  colour,
  size,
  figure,
}: {
  name: string;
  goals: number;
  colour: string;
  size: number;
  figure: number;
}): ReactElement {
  return (
    <div
      style={flex({
        alignItems: 'center',
        justifyContent: 'space-between',
        color: colour,
        fontFamily: BLACK,
        fontWeight: 900,
        lineHeight: 1,
      })}
    >
      <div style={flex({ fontSize: size })}>{name}</div>
      <div style={flex({ fontSize: figure })}>{String(goals)}</div>
    </div>
  );
}

/** Room round the steps for the dots, the first goal's minute and the axis's words. */
const SIDE = 22;
const TOP = 58;
const AXIS = 50;
/** A minute's box from its dot: 120 wide, over it, before or after it, or under it past the riser. */
const MINUTE = {
  over: [-60, -54, 'center'],
  before: [-138, -40, 'flex-end'],
  after: [18, -40, 'flex-start'],
  under: [18, 18, 'flex-start'],
} as const;

/** The score as it grew: each side's line, a dot and its minute at each goal. */
function Steps({
  story,
  sides,
  height,
}: {
  story: Story;
  sides: SocialSides;
  height: number;
}): ReactElement {
  const bottom = TOP + height;
  const words = (x: number, y: number, width: number, style: CSSProperties, text: string) => (
    <div
      key={`${text}-${x}-${y}`}
      style={flex({
        position: 'absolute',
        left: x,
        top: y,
        width,
        justifyContent: 'center',
        lineHeight: 1,
        ...style,
      })}
    >
      {text}
    </div>
  );
  return (
    <div style={flex({ position: 'relative', width: INNER, height: bottom + AXIS })}>
      <svg
        width={INNER}
        height={bottom + AXIS}
        viewBox={`${-SIDE} ${-TOP} ${INNER} ${bottom + AXIS}`}
        style={{ position: 'absolute', left: 0, top: 0 }}
      >
        {story.ticks.map((tick) => (
          <line
            key={tick.minute}
            x1={tick.x}
            x2={tick.x}
            y1={-10}
            y2={height + 12}
            stroke={tick.half ? MUTED : RULE}
            strokeWidth={2}
          />
        ))}
        {(['home', 'away'] as const).map((side) => (
          <polyline
            key={side}
            points={pointsOf(story[side])}
            fill="none"
            stroke={sides[side]}
            strokeWidth={10}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}
        {story.dots.map((dot, i) => (
          <circle
            key={i}
            cx={dot.x}
            cy={dot.y}
            r={14}
            fill={sides[dot.side]}
            stroke={GROUND}
            strokeWidth={5}
          />
        ))}
      </svg>
      {story.ticks.map((tick) =>
        words(
          SIDE + tick.x - 50,
          bottom + 24,
          100,
          { fontSize: 26, color: MUTED },
          `${tick.minute}′`,
        ),
      )}
      {story.dots.map((dot) => {
        const [dx, dy, justifyContent] = MINUTE[dot.place];
        return words(
          SIDE + dot.x + dx,
          TOP + dot.y + dy,
          120,
          { fontSize: 28, fontWeight: 800, color: sides[dot.side], justifyContent },
          dot.label,
        );
      })}
    </div>
  );
}

/** Who scored, under the steps, each side in its colour. */
function Scorers({
  scorers,
  sides,
  size,
}: {
  scorers: NonNullable<SocialResultText['scorers']>;
  sides: SocialSides;
  size: number;
}): ReactElement {
  const list = (goals: SocialScorer[], side: 'home' | 'away') => (
    <div
      style={column({
        width: INNER / 2 - 16,
        alignItems: side === 'home' ? 'flex-start' : 'flex-end',
        gap: 6,
        color: sides[side],
        fontSize: size,
        fontWeight: 700,
        lineHeight: 1.2,
      })}
    >
      {goals.map((goal, i) => (
        <div key={i} style={flex({ gap: 10 })}>
          <div style={flex({})}>{goal.player}</div>
          {goal.minute.split(' ').map((part) => (
            <div key={part} style={flex({})}>
              {part}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
  return (
    <div style={flex({ width: '100%', justifyContent: 'space-between' })}>
      {list(scorers.home, 'home')}
      {list(scorers.away, 'away')}
    </div>
  );
}

function ResultCard({ text, host }: { text: SocialResultText; host: string }): ReactElement {
  const told = text.story !== null && text.scorers !== null;
  const longest = text.home.length > text.away.length ? text.home : text.away;
  // With no goal list the score stands alone, and larger.
  const size = socialNameSize(longest, told ? 790 : 700, told ? 78 : 104);
  const figure = told ? 132 : 230;
  const rows =
    text.scorers === null ? 0 : Math.max(text.scorers.home.length, text.scorers.away.length);
  const scorerSize = rows <= 3 ? 32 : rows <= 5 ? 28 : 25;
  const scorersHeight = rows * (scorerSize * 1.2 + 6);
  const height = Math.round(Math.max(240, Math.min(450, 555 - scorersHeight)));
  return (
    <Page>
      <Header chip={text.chip} model={false} />
      <div style={column({ gap: told ? 10 : 34 })}>
        <Where parts={[text.competition, text.round]} />
        <div style={column({ gap: told ? 2 : 20 })}>
          <Side
            name={text.home}
            goals={text.score.home}
            colour={text.sides.home}
            size={size}
            figure={figure}
          />
          <Side
            name={text.away}
            goals={text.score.away}
            colour={text.sides.away}
            size={size}
            figure={figure}
          />
        </div>
        {text.status !== null && (
          <div style={flex({ fontSize: told ? 32 : 44, fontWeight: 700 })}>{text.status}</div>
        )}
      </div>
      {text.story !== null && text.scorers !== null && (
        <Steps
          story={storyOf(text.story.goals, {
            width: INNER - 2 * SIDE,
            height,
            extraTime: text.story.extraTime,
          })}
          sides={text.sides}
          height={height}
        />
      )}
      {text.scorers !== null && rows > 0 && (
        <Scorers scorers={text.scorers} sides={text.sides} size={scorerSize} />
      )}
      <Foot host={host}>
        <div style={flex({})}>{text.date}</div>
      </Foot>
    </Page>
  );
}

/** The card's ground, its parts spread from top to bottom. */
function Page({ children }: { children: ReactNode }): ReactElement {
  return (
    <div
      style={column({
        width: '100%',
        height: '100%',
        justifyContent: 'space-between',
        padding: PAD,
        background: GROUND,
        color: INK,
        fontFamily: SANS,
      })}
    >
      {children}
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
