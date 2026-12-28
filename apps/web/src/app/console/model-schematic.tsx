import type { ConsoleModelInputState, ConsoleModelVersion } from '@fmip/contracts';
import type { ReactNode } from 'react';
import {
  MODEL_MATRIX,
  MODEL_NAME,
  MODEL_VERSIONS,
  PIPELINE_INPUTS,
  PIPELINE_OUTPUTS,
  PIPELINE_OUTSIDE,
  PIPELINE_STEPS,
  VERSION_ORDER,
  type VersionNumber,
  isNewIn,
  matrixCell,
  hasElement,
  versionNumber,
} from './model-notes';
import { textWidth, wrap } from './schematic';
import { useT } from '#console-t';
import { Flow, FlowText } from './svg-flow';
import { plural, type ConsoleT, type Words } from '@/lib/console-lang';

/**
 * The forecast model as a drawing (T-1752, D-371), server-rendered SVG as
 * the agent schematic (D-352): what goes in, with what the store holds of it
 * now; the steps of one forecast; what comes out; and, apart in a dashed
 * band, the data every version leaves out. A pill per version on each part
 * says which version uses it, and a leading "+" marks the first of them to:
 * "what 0.6.0 uses that 0.1.0 did not" is read off the picture. Two
 * drawings of the same data: columns from 1024 px, stacked below it, so no
 * text is drawn under 10 px. The make-up matrix below is its full text form.
 */

// --- Words -------------------------------------------------------------------

export const INPUT_STATE_WORDS = {
  available: { fa: 'در دسترس', en: 'available' },
  limited: { fa: 'ناکامل', en: 'incomplete' },
  not_supplied: { fa: 'موجود نیست', en: 'not available' },
  delayed: { fa: 'با تأخیر', en: 'delayed' },
} as const;

/** One input's count and freshness, in words, from what the API counted. */
export function inputWords(state: ConsoleModelInputState | undefined, t: ConsoleT): string {
  if (state === undefined) return t('شمرده نشد', 'Not counted');
  const newest =
    state.newest_at === null
      ? ''
      : t(
          `؛ تازه‌ترین ${t.when(state.newest_at, false)}`,
          `; newest ${t.when(state.newest_at, false)}`,
        );
  const word = t(INPUT_STATE_WORDS[state.coverage]);
  switch (state.key) {
    case 'results':
      return t(
        `${t.n(state.count)} مسابقه در پنجره‌ی ۱۱۰۰ روزه، ${t.n(state.groups ?? 0)} لیگ${
          (state.late_groups ?? 0) > 0
            ? `؛ در ${t.n(state.late_groups ?? 0)} لیگ${
                state.late_of == null ? '' : ` از ${t.n(state.late_of)} لیگ این نسخه`
              } نتیجه‌ی بازی‌های اخیر هنوز نیامده`
            : ''
        }${newest} — ${word}`,
        `${plural(state.count, 'match', 'matches')} in the 1,100-day window, ${plural(state.groups ?? 0, 'league')}${(state.late_groups ?? 0) > 0 ? `; recent results still missing in ${state.late_of == null ? plural(state.late_groups ?? 0, 'league') : `${t.n(state.late_groups ?? 0)} of this version’s ${plural(state.late_of, 'league')}`}` : ''}${newest} — ${word}`,
      );
    case 'cross_league':
      return t(
        `${t.n(state.count)} مسابقه در پنجره${newest}${
          (state.left_out ?? []).length > 0
            ? `؛ ${t.n(state.left_out.length)} رقابت عمداً در این شمار نیست (D-304)`
            : ''
        } — ${word}`,
        `${plural(state.count, 'match', 'matches')} in the window${newest}${(state.left_out ?? []).length > 0 ? `; ${plural(state.left_out.length, 'competition')} deliberately not counted here (D-304)` : ''} — ${word}`,
      );
    case 'own_elo':
      return t(
        `${t.n(state.count)} باشگاه${newest} — ${word}`,
        `${plural(state.count, 'club')}${newest} — ${word}`,
      );
    case 'expected_goals':
      return t(
        `برای ${t.n(state.count)} از ${t.n(state.of ?? 0)} مسابقه‌ی تمام‌شده‌ی ۹۰ روز اخیر — ${word}`,
        `For ${t.n(state.count)} of ${plural(state.of ?? 0, 'match', 'matches')} finished in the last 90 days — ${word}`,
      );
    case 'lineups':
      return t(
        `هر دو ترکیب برای ${t.n(state.count)} از ${t.n(state.of ?? 0)} مسابقه‌ی ۳۰ روز اخیر — ${word}`,
        `Both line-ups for ${t.n(state.count)} of ${plural(state.of ?? 0, 'match', 'matches')} in the last 30 days — ${word}`,
      );
    case 'absences':
      return t(
        `برای ${t.n(state.count)} مسابقه${newest} — ${word}`,
        `For ${plural(state.count, 'match', 'matches')}${newest} — ${word}`,
      );
  }
}

// --- Geometry --------------------------------------------------------------------

const LABEL = 12.5;
const DETAIL = 10.5;
const LH = 17;
const DLH = 14;
const PAD = 8;
const GAP = 8;
const HEAD = 26;
const PILL_W = 34;
const PILL_H = 16;
const PILL_GAP = 4;

type Pill = 'used' | 'new' | 'not' | 'silent';

interface Item {
  label: string;
  details: string[];
  pills: { version: string; state: Pill }[];
  tone: 'input' | 'step' | 'output' | 'outside';
  href?: string;
}

interface Box extends Item {
  lines: string[];
  detailLines: string[];
  w: number;
  h: number;
}

function measure(item: Item, w: number): Box {
  const lines = wrap(item.label, w - 2 * PAD, LABEL);
  const detailLines = item.details.flatMap((d) => wrap(d, w - 2 * PAD, DETAIL));
  const pillRow = item.pills.length > 0 ? PILL_H + 6 : 0;
  return {
    ...item,
    lines,
    detailLines,
    w,
    h: 2 * PAD + lines.length * LH + detailLines.length * DLH + pillRow,
  };
}

const TONE: Record<Item['tone'], string> = {
  input: 'fill-surface-raised stroke-caption',
  step: 'fill-surface stroke-model',
  output: 'fill-surface-raised stroke-success',
  outside: 'fill-canvas stroke-muted',
};

const PILL_WORDS: Record<Pill, Words> = {
  used: { fa: 'به‌کار می‌رود', en: 'used' },
  new: { fa: 'از این نسخه به‌کار می‌رود', en: 'used from this version on' },
  not: { fa: 'به‌کار نمی‌رود', en: 'not used' },
  silent: {
    fa: 'به مدل می‌رسد یا نام برده شده، ولی اثری ندارد',
    en: 'reaches the model or is named, but has no effect',
  },
};

function PillRow({ pills, right, y }: { pills: Box['pills']; right: number; y: number }) {
  const t = useT();
  return (
    <g data-part="pills">
      {pills.map((pill, i) => {
        const x = right - PAD - (i + 1) * PILL_W - i * PILL_GAP;
        const filled = pill.state === 'used' || pill.state === 'new';
        return (
          <g key={pill.version}>
            <title>{`${pill.version}: ${t(PILL_WORDS[pill.state])}`}</title>
            <rect
              x={x}
              y={y}
              width={PILL_W}
              height={PILL_H}
              rx={PILL_H / 2}
              className={filled ? 'fill-model' : 'fill-surface stroke-caption'}
              strokeWidth={1}
              strokeDasharray={pill.state === 'silent' ? '3 2' : undefined}
            />
            <FlowText
              x={x + PILL_W / 2}
              y={y + 11.5}
              align="middle"
              latin
              fontSize={10.5}
              fontWeight={700}
              className={filled ? 'fill-surface' : 'fill-caption'}
            >
              {`${pill.state === 'new' ? '+' : ''}${versionNumber(pill.version).slice(0, 3)}`}
            </FlowText>
          </g>
        );
      })}
    </g>
  );
}

function BoxView({ box, right, top }: { box: Box; right: number; top: number }) {
  const x = right - box.w;
  const body = (
    <g>
      <rect
        x={x}
        y={top}
        width={box.w}
        height={box.h}
        rx={6}
        className={TONE[box.tone]}
        strokeWidth={box.tone === 'step' ? 1.5 : 1.25}
        strokeDasharray={box.tone === 'outside' ? '4 3' : undefined}
      />
      {box.lines.map((line, i) => (
        <FlowText
          key={`l${i}`}
          x={right - PAD}
          y={top + PAD + 12.5 + i * LH}
          fontSize={LABEL}
          fontWeight={700}
          className="fill-fg"
        >
          {line}
        </FlowText>
      ))}
      {box.detailLines.map((line, i) => (
        <FlowText
          key={`d${i}`}
          x={right - PAD}
          y={top + PAD + 11 + box.lines.length * LH + i * DLH}
          fontSize={DETAIL}
          className="fill-muted"
        >
          {line}
        </FlowText>
      ))}
      {box.pills.length > 0 && (
        <PillRow
          pills={box.pills}
          right={right}
          y={top + PAD + 4 + box.lines.length * LH + box.detailLines.length * DLH}
        />
      )}
    </g>
  );
  return box.href === undefined ? body : <a href={box.href}>{body}</a>;
}

function stack(heights: number[], top: number, gap: number): number[] {
  const tops: number[] = [];
  let y = top;
  for (const h of heights) {
    tops.push(y);
    y += h + gap;
  }
  return tops;
}

function Title({ text, right, y }: { text: string; right: number; y: number }) {
  return (
    <FlowText x={right} y={y} fontSize={13} fontWeight={700} className="fill-muted">
      {text}
    </FlowText>
  );
}

function Column({
  title,
  boxes,
  right,
  top,
  section,
}: {
  title: string;
  boxes: Box[];
  right: number;
  top: number;
  section: string;
}) {
  const tops = stack(
    boxes.map((b) => b.h),
    top + HEAD,
    GAP,
  );
  return (
    <g data-section={section}>
      <Title text={title} right={right} y={top + 15} />
      {boxes.map((box, i) => (
        <BoxView key={i} box={box} right={right} top={tops[i] as number} />
      ))}
    </g>
  );
}

const columnHeight = (boxes: Box[]) =>
  HEAD + boxes.reduce((sum, b) => sum + b.h, 0) + GAP * Math.max(0, boxes.length - 1);

function Arrow({
  id,
  x1,
  y1,
  x2,
  y2,
}: {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}) {
  return (
    <line
      x1={x1}
      y1={y1}
      x2={x2}
      y2={y2}
      className="stroke-caption"
      strokeWidth={1.5}
      markerEnd={`url(#${id}-arrow)`}
    />
  );
}

// --- The parts, from the notes and the API ---------------------------------------

/** The versions the pills name: those with stored forecasts, oldest first, that the notes know. */
export function pillVersions(versions: readonly ConsoleModelVersion[]): string[] {
  const known = new Set(versions.map((v) => v.model_version));
  return VERSION_ORDER.filter((n) => known.has(`${MODEL_NAME}@${n}`)).map(
    (n) => `${MODEL_NAME}@${n}`,
  );
}

function pillsOf(
  span: { from: VersionNumber; until?: VersionNumber; silent?: VersionNumber[] },
  shown: readonly string[],
): Item['pills'] {
  const numbers = shown.map(versionNumber);
  return shown.map((version, i) => {
    const use = hasElement(span, numbers[i] as string);
    return {
      version,
      state:
        use === 'not'
          ? 'not'
          : use === 'silent'
            ? 'silent'
            : isNewIn(span, numbers[i] as string, numbers)
              ? 'new'
              : 'used',
    };
  });
}

function parts(inputs: readonly ConsoleModelInputState[], shown: readonly string[], t: ConsoleT) {
  const byKey = new Map(inputs.map((i) => [i.key, i]));
  const inputItems: Item[] = PIPELINE_INPUTS.map((input) => ({
    label: t(input.title),
    details: [
      t(input.source),
      input.input === null ? t.or(input.plain, '') : inputWords(byKey.get(input.input), t),
    ].filter((d) => d !== ''),
    pills: pillsOf(input, shown),
    tone: 'input',
  }));
  const stepItems: Item[] = PIPELINE_STEPS.map((step, i) => ({
    label: `${t.n(i + 1)}. ${t(step.title)}`,
    details: [t(step.detail)],
    pills: pillsOf(step, shown),
    tone: 'step',
  }));
  const outputItems: Item[] = PIPELINE_OUTPUTS.map((output) => ({
    label: t(output.title),
    details: [t(output.detail)],
    pills: [],
    tone: 'output',
  }));
  const outsideItems: Item[] = [
    ...PIPELINE_OUTSIDE.map((item) => ({
      label: t(item.title),
      details: [t(item.detail), inputWords(byKey.get(item.input), t)],
      pills: shown.map((version) => ({
        version,
        state: item.silent === true ? ('silent' as const) : ('not' as const),
      })),
      tone: 'outside' as const,
      href: '?part=ledger',
    })),
    {
      label: t('و هر عامل دیگری که آزموده شد', 'And every other factor tested'),
      details: [
        t(
          'استراحت، مربی، انگیزه، سابقه‌ی رودررو، … → دفتر آزمایش‌ها',
          'Rest, coach, motivation, head-to-head, … → test ledger',
        ),
      ],
      pills: [],
      tone: 'outside' as const,
      href: '?part=ledger',
    },
  ];
  return { inputItems, stepItems, outputItems, outsideItems };
}

const LEGEND: { kind: 'used' | 'new' | 'not' | 'silent' | 'outside' | 'arrow'; label: Words }[] = [
  { kind: 'used', label: { fa: 'این نسخه به‌کارش می‌برد', en: 'This version uses it' } },
  {
    kind: 'new',
    label: { fa: 'نخستین نسخه‌ی ذخیره‌شده که به‌کارش برد', en: 'First stored version to use it' },
  },
  { kind: 'not', label: { fa: 'به‌کار نمی‌برد', en: 'Does not use it' } },
  {
    kind: 'silent',
    label: {
      fa: 'می‌رسد یا نام برده شده، ولی اثری ندارد',
      en: 'Arrives or is named, but has no effect',
    },
  },
  { kind: 'outside', label: { fa: 'بیرون از مدل', en: 'Outside the model' } },
  { kind: 'arrow', label: { fa: 'جهت کار', en: 'Flow' } },
];

/** The legend's entries placed from the inline start, wrapping; and its height. */
function legendLayout(w: number, t: ConsoleT) {
  const rows: { entry: (typeof LEGEND)[number]; dx: number; dy: number }[] = [];
  let dx = 0;
  let dy = 0;
  for (const entry of LEGEND) {
    const ew = PILL_W + 6 + textWidth(t(entry.label), 11.5) + 18;
    if (dx > 0 && dx + ew > w) {
      dx = 0;
      dy += 22;
    }
    rows.push({ entry, dx, dy });
    dx += ew;
  }
  return { rows, height: HEAD + dy + 22 };
}

function Legend({ id, w, right, top }: { id: string; w: number; right: number; top: number }) {
  const t = useT();
  const { rows } = legendLayout(w, t);
  return (
    <g data-section="legend">
      <Title text={t('راهنما', 'Key')} right={right} y={top + 15} />
      {rows.map(({ entry, dx: x0, dy: y0 }) => {
        const x = right - x0;
        const y = top + HEAD + y0;
        return (
          <g key={entry.kind}>
            {entry.kind === 'arrow' ? (
              <Arrow id={id} x1={x} y1={y + 8} x2={x - PILL_W} y2={y + 8} />
            ) : entry.kind === 'outside' ? (
              <rect
                x={x - PILL_W}
                y={y}
                width={PILL_W}
                height={PILL_H}
                rx={4}
                className="fill-canvas stroke-muted"
                strokeWidth={1.25}
                strokeDasharray="4 3"
              />
            ) : (
              <>
                <rect
                  x={x - PILL_W}
                  y={y}
                  width={PILL_W}
                  height={PILL_H}
                  rx={PILL_H / 2}
                  className={
                    entry.kind === 'used' || entry.kind === 'new'
                      ? 'fill-model'
                      : 'fill-surface stroke-caption'
                  }
                  strokeWidth={1}
                  strokeDasharray={entry.kind === 'silent' ? '3 2' : undefined}
                />
                <FlowText
                  x={x - PILL_W / 2}
                  y={y + 11.5}
                  align="middle"
                  latin
                  fontSize={10.5}
                  fontWeight={700}
                  className={
                    entry.kind === 'used' || entry.kind === 'new' ? 'fill-surface' : 'fill-caption'
                  }
                >
                  {entry.kind === 'new' ? '+0.6' : '0.6'}
                </FlowText>
              </>
            )}
            <FlowText x={x - PILL_W - 6} y={y + 12} fontSize={11.5} className="fill-muted">
              {t(entry.label)}
            </FlowText>
          </g>
        );
      })}
    </g>
  );
}

const M = 16;

function Drawing({
  inputs,
  shown,
  layout,
}: {
  inputs: readonly ConsoleModelInputState[];
  shown: readonly string[];
  layout: 'wide' | 'narrow';
}) {
  const t = useT();
  const id = `model-schematic-${layout}`;
  const wide = layout === 'wide';
  const W = wide ? 1048 : 300;
  const inner = W - 2 * M;
  const right = W - M;
  const { inputItems, stepItems, outputItems, outsideItems } = parts(inputs, shown, t);
  const nodes: ReactNode[] = [];
  let y = M;
  if (wide) {
    const widths = [310, 400, 230];
    const gap = (inner - widths.reduce((a, b) => a + b, 0)) / 2;
    const rights = [right, right - widths[0]! - gap, right - widths[0]! - widths[1]! - 2 * gap];
    const ins = inputItems.map((i) => measure(i, widths[0]!));
    const steps = stepItems.map((i) => measure(i, widths[1]!));
    const outs = outputItems.map((i) => measure(i, widths[2]!));
    const heights = [columnHeight(ins), columnHeight(steps), columnHeight(outs)];
    nodes.push(
      <Column
        key="i"
        title={t('داده‌ی ورودی: آنچه انبار الان دارد', 'Input data: what the store has now')}
        boxes={ins}
        right={rights[0]!}
        top={y}
        section="inputs"
      />,
      <Column
        key="s"
        title={t(`خط‌لوله‌ی یک پیش‌بینی: ${MODEL_NAME}`, `One forecast’s pipeline: ${MODEL_NAME}`)}
        boxes={steps}
        right={rights[1]!}
        top={y}
        section="steps"
      />,
      <Column
        key="o"
        title={t('خروجی', 'Output')}
        boxes={outs}
        right={rights[2]!}
        top={y}
        section="outputs"
      />,
    );
    for (let i = 0; i < 2; i += 1) {
      const ay = y + HEAD + Math.min(heights[i]!, heights[i + 1]!, 140) / 2;
      nodes.push(
        <Arrow
          key={`a${i}`}
          id={id}
          x1={rights[i]! - widths[i]! - 4}
          y1={ay}
          x2={rights[i + 1]! + 4}
          y2={ay}
        />,
      );
    }
    y += Math.max(...heights) + 28;
    // The dashed band: the four boxes side by side.
    const bw = (inner - 2 * PAD - 3 * GAP) / 4;
    const outs2 = outsideItems.map((i) => measure(i, bw));
    const bh = HEAD + Math.max(...outs2.map((b) => b.h)) + PAD;
    nodes.push(
      <g key="band" data-section="outside">
        <rect
          x={M}
          y={y}
          width={inner}
          height={bh}
          rx={10}
          className="fill-none stroke-muted"
          strokeWidth={1}
          strokeDasharray="6 4"
        />
        <Title
          text={t(
            'بیرون از محاسبه: در هیچ نسخه‌ای اثری ندارد',
            'Outside the calculation: no effect in any version',
          )}
          right={right - PAD}
          y={y + 17}
        />
        {outs2.map((box, i) => (
          <BoxView key={i} box={box} right={right - PAD - i * (bw + GAP)} top={y + HEAD} />
        ))}
      </g>,
    );
    y += bh + 20;
  } else {
    const down = (key: string) => {
      nodes.push(<Arrow key={key} id={id} x1={W / 2} y1={y + 2} x2={W / 2} y2={y + 24} />);
      y += 30;
    };
    const ins = inputItems.map((i) => measure(i, inner));
    nodes.push(
      <Column
        key="i"
        title={t('داده‌ی ورودی: آنچه انبار الان دارد', 'Input data: what the store has now')}
        boxes={ins}
        right={right}
        top={y}
        section="inputs"
      />,
    );
    y += columnHeight(ins);
    down('d0');
    const steps = stepItems.map((i) => measure(i, inner));
    nodes.push(
      <Column
        key="s"
        title={t(`خط‌لوله‌ی یک پیش‌بینی: ${MODEL_NAME}`, `One forecast’s pipeline: ${MODEL_NAME}`)}
        boxes={steps}
        right={right}
        top={y}
        section="steps"
      />,
    );
    y += columnHeight(steps);
    down('d1');
    const outs = outputItems.map((i) => measure(i, inner));
    nodes.push(
      <Column
        key="o"
        title={t('خروجی', 'Output')}
        boxes={outs}
        right={right}
        top={y}
        section="outputs"
      />,
    );
    y += columnHeight(outs) + 24;
    const outs2 = outsideItems.map((i) => measure(i, inner - 2 * PAD));
    const bh = HEAD + outs2.reduce((s, b) => s + b.h, 0) + GAP * (outs2.length - 1) + PAD;
    const tops = stack(
      outs2.map((b) => b.h),
      y + HEAD,
      GAP,
    );
    nodes.push(
      <g key="band" data-section="outside">
        <rect
          x={M}
          y={y}
          width={inner}
          height={bh}
          rx={10}
          className="fill-none stroke-muted"
          strokeWidth={1}
          strokeDasharray="6 4"
        />
        <Title
          text={t('بیرون از محاسبه‌ی هر نسخه', 'Outside every version’s calculation')}
          right={right - PAD}
          y={y + 17}
        />
        {outs2.map((box, i) => (
          <BoxView key={i} box={box} right={right - PAD} top={tops[i] as number} />
        ))}
      </g>,
    );
    y += bh + 20;
  }
  nodes.push(<Legend key="g" id={id} w={inner} right={right} top={y} />);
  y += legendLayout(inner, t).height + M;
  return (
    <svg
      viewBox={`0 0 ${W} ${Math.ceil(y)}`}
      role="img"
      aria-labelledby={`${id}-title ${id}-desc`}
      direction={t.dir}
      className="block h-auto w-full"
      data-layout={layout}
    >
      <title id={`${id}-title`}>
        {t('مدل پیش‌بینی از چه ساخته شده است', 'What the forecast model is made of')}
      </title>
      <desc id={`${id}-desc`}>
        {t(
          `${t.n(inputItems.length)} ورودی، ${t.n(stepItems.length)} گام و ${t.n(outputItems.length)} خروجی؛ ${t.n(PIPELINE_OUTSIDE.length)} داده بیرون از محاسبه، بی‌اثر در هر نسخه. هر گل‌میخ یک نسخه است: ${shown.map(versionNumber).join('، ')}.`,
          `${plural(inputItems.length, 'input')}, ${plural(stepItems.length, 'step')} and ${plural(outputItems.length, 'output')}; ${plural(PIPELINE_OUTSIDE.length, 'kind')} of data outside the calculation, with no effect in any version. Each pill is a version: ${shown.map(versionNumber).join(', ')}.`,
        )}
      </desc>
      <defs>
        <marker
          id={`${id}-arrow`}
          viewBox="0 0 10 10"
          refX={9}
          refY={5}
          markerWidth={7}
          markerHeight={7}
          orient="auto"
        >
          <path d="M0 0 L10 5 L0 10 z" className="fill-caption" />
        </marker>
      </defs>
      <Flow width={W}>{nodes}</Flow>
    </svg>
  );
}

/** The pipeline: columns from 1024 px, stacked below (Tailwind's `lg`). */
export function ModelSchematic({
  inputs,
  versions,
}: {
  inputs: readonly ConsoleModelInputState[];
  versions: readonly ConsoleModelVersion[];
}) {
  const shown = pillVersions(versions);
  return (
    <div data-testid="model-schematic">
      <div className="hidden lg:block">
        <Drawing inputs={inputs} shown={shown} layout="wide" />
      </div>
      <div className="mx-auto max-w-[30rem] lg:hidden">
        <Drawing inputs={inputs} shown={shown} layout="narrow" />
      </div>
    </div>
  );
}

// --- The make-up matrix: the schematic's full text form ---------------------------

const MARK: Record<'used' | 'not' | 'silent', string> = { used: '●', not: '○', silent: '◐' };

/** Every version as a column, oldest at the inline start; a changed cell says so in a word. */
export function MakeupMatrix({ place }: { place: (number: VersionNumber) => string }) {
  const t = useT();
  return (
    <div className="overflow-x-auto" data-testid="makeup-matrix">
      <table className="w-full min-w-[40rem] text-sm">
        <caption className="sr-only">
          {t(
            'ترکیب هر نسخه: هر ستون یک نسخه، هر ردیف یک جزء',
            'The make-up of each version: each column a version, each row a part',
          )}
        </caption>
        <thead className="text-xs text-caption">
          <tr>
            <th className="sticky inset-inline-start-0 bg-surface p-2 text-start font-normal">
              {t('جزء', 'Part')}
            </th>
            {VERSION_ORDER.map((number) => {
              const note = MODEL_VERSIONS[number];
              return (
                <th
                  key={number}
                  className={`p-2 text-start font-normal align-top ${
                    note.fate === 'never_shipped'
                      ? 'border-t-2 border-dotted border-strong'
                      : note.fate === 'shadow_unstored'
                        ? 'border-t-2 border-dashed border-strong'
                        : 'border-t-2 border-model'
                  }`}
                >
                  <span className="block font-bold text-fg" dir="ltr">
                    {number}
                  </span>
                  <span className="block">{place(number)}</span>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {MODEL_MATRIX.map((row) => (
            <tr
              key={row.technical}
              className={`border-t border-default ${row.outside ? 'text-muted' : ''}`}
              data-outside={row.outside ? 'true' : undefined}
            >
              <th
                scope="row"
                className="sticky inset-inline-start-0 bg-surface p-2 text-start font-normal"
              >
                <span className="block text-fg">{t(row.title)}</span>
                <span className="block text-xs text-caption" dir="ltr">
                  {row.technical}
                </span>
                {row.outside && (
                  <span className="block text-xs text-caption">
                    {t('بیرون از همه‌ی نسخه‌ها', 'Outside every version')}
                  </span>
                )}
              </th>
              {VERSION_ORDER.map((number) => {
                const cell = matrixCell(row, number, t);
                return (
                  <td
                    key={number}
                    className={`p-2 align-top ${cell.changed ? 'border-s-2 border-model' : ''}`}
                  >
                    {cell.words ?? (
                      <span
                        aria-label={
                          cell.use === 'used'
                            ? t('دارد', 'Has it')
                            : cell.use === 'silent'
                              ? t(
                                  'به مدل می‌رسد، ولی اثری ندارد',
                                  'Reaches the model, but has no effect',
                                )
                              : t('ندارد', 'Does not have it')
                        }
                      >
                        {MARK[cell.use]}
                      </span>
                    )}
                    {cell.changed && (
                      <span className="ms-1 text-xs text-model">{t('تازه', 'new')}</span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** What each version changed from the one it was made from, in one line each. */
export function VersionDeltas({ place }: { place: (number: VersionNumber) => string }) {
  const t = useT();
  return (
    <ol className="flex flex-col gap-1.5 text-sm leading-7" data-testid="version-deltas">
      {VERSION_ORDER.map((number) => {
        const note = MODEL_VERSIONS[number];
        return (
          <li key={number}>
            <span className="font-bold text-fg" dir="ltr">
              {number}
            </span>{' '}
            <span className="text-xs text-caption">
              {place(number)} · {note.decision}
            </span>
            <span className="text-fg">: {t(note.delta)}</span>
          </li>
        );
      })}
    </ol>
  );
}

// --- How versions are compared --------------------------------------------------

const METHOD_STEPS: { label: Words; detail: Words }[] = [
  {
    label: { fa: '۱. همان مسابقه‌ها', en: '1. The same matches' },
    detail: {
      fa: 'فقط مسابقه‌هایی که هر دو نسخه پیش از سوت آغاز پیش‌بینی کرده‌اند',
      en: 'Only matches that both versions forecast before kick-off',
    },
  },
  {
    label: {
      fa: '۲. آخرین پیش‌بینی هر طرف پیش از شروع',
      en: '2. Each side’s last forecast before kick-off',
    },
    detail: {
      fa: 'هر مسابقه یک بار؛ پیش‌بینیِ پس از شروع ذخیره می‌شود و هرگز شمرده نمی‌شود (D-209)',
      en: 'Each match once; a forecast after kick-off is stored and never counted (D-209)',
    },
  },
  {
    label: { fa: '۳. چهار معیار', en: '3. Four metrics' },
    detail: {
      fa: 'درصد درست، log loss، Brier و RPS روی همان مسابقه‌ها',
      en: 'Percent correct, log loss, Brier and RPS on the same matches',
    },
  },
  {
    label: { fa: '۴. اختلاف جفتی', en: '4. Paired difference' },
    detail: {
      fa: 'میانگین اختلاف log loss هر مسابقه و بازه‌ی ۹۵٪ آن؛ منفی یعنی نسخه‌ی موضوع بهتر',
      en: 'Mean log loss difference per match, with its 95% interval; negative means the version in question is better',
    },
  },
  {
    label: { fa: '۵. حکم، طبق قاعده', en: '5. Verdict, by the rule' },
    detail: {
      fa: 'فقط وقتی شمار کامل است و فقط یک بار، در پایش هفتگی؛ ارتقا با نگهدارنده (D-082)',
      en: 'Only at the full count and only once, in the weekly watch; promotion is up to the maintainer (D-082)',
    },
  },
];

function MethodDrawing({ layout }: { layout: 'wide' | 'narrow' }) {
  const t = useT();
  const id = `method-${layout}`;
  const wide = layout === 'wide';
  const W = wide ? 1048 : 300;
  const inner = W - 2 * M;
  const right = W - M;
  const boxW = wide ? (inner - 4 * 34) / 5 : inner;
  const boxes = METHOD_STEPS.map((step) =>
    measure({ label: t(step.label), details: [t(step.detail)], pills: [], tone: 'step' }, boxW),
  );
  const h = Math.max(...boxes.map((b) => b.h));
  const nodes: ReactNode[] = [];
  let height: number;
  if (wide) {
    boxes.forEach((box, i) => {
      const r = right - i * (boxW + 34);
      nodes.push(<BoxView key={i} box={{ ...box, h }} right={r} top={M} />);
      if (i < boxes.length - 1) {
        nodes.push(
          <Arrow
            key={`a${i}`}
            id={id}
            x1={r - boxW - 4}
            y1={M + h / 2}
            x2={r - boxW - 30}
            y2={M + h / 2}
          />,
        );
      }
    });
    height = M + h + M;
  } else {
    let y = M;
    boxes.forEach((box, i) => {
      nodes.push(<BoxView key={i} box={box} right={right} top={y} />);
      y += box.h;
      if (i < boxes.length - 1) {
        nodes.push(<Arrow key={`a${i}`} id={id} x1={W / 2} y1={y + 2} x2={W / 2} y2={y + 22} />);
        y += 28;
      }
    });
    height = y + M;
  }
  return (
    <svg
      viewBox={`0 0 ${W} ${Math.ceil(height)}`}
      role="img"
      aria-labelledby={`${id}-title`}
      direction={t.dir}
      className="block h-auto w-full"
      data-layout={layout}
    >
      <title id={`${id}-title`}>
        {t(
          'دو نسخه چطور با هم سنجیده می‌شوند: پنج گام',
          'How two versions are scored against each other: five steps',
        )}
      </title>
      <defs>
        <marker
          id={`${id}-arrow`}
          viewBox="0 0 10 10"
          refX={9}
          refY={5}
          markerWidth={7}
          markerHeight={7}
          orient="auto"
        >
          <path d="M0 0 L10 5 L0 10 z" className="fill-caption" />
        </marker>
      </defs>
      <Flow width={W}>{nodes}</Flow>
    </svg>
  );
}

export function MethodSchematic() {
  const t = useT();
  return (
    <div data-testid="method-schematic">
      <div className="hidden lg:block">
        <MethodDrawing layout="wide" />
      </div>
      <div className="mx-auto max-w-[30rem] lg:hidden">
        <MethodDrawing layout="narrow" />
      </div>
      <ol className="sr-only">
        {METHOD_STEPS.map((step) => (
          <li key={step.label.en}>
            {t(step.label)}: {t(step.detail)}
          </li>
        ))}
      </ol>
    </div>
  );
}
