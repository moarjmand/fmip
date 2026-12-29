import type { ReactNode } from 'react';
import { useT } from '#console-t';

/**
 * The Markdown the agents write their briefs and reports in, drawn as what it
 * means (T-2212). Only the parts they use: headings, lists, tables, quotes,
 * code, bold and links. It builds React elements and never HTML, so nothing in
 * a report can run or load; a link is one only to an `http(s)` address, and
 * anything not understood stands as the text it is.
 */

const INLINE =
  /(?<!`)(`{1,3})(?!`)([^`]+)\1(?!`)|\*\*([^*\s](?:[^*]|\*(?!\*))*)\*\*|(?<!\w)__([^_\s][^_]*)__(?!\w)|\[([^[\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>()«»"'`]*[^\s<>()«»"'`.,;:!?،؛؟])/g;

const PERSIAN = /[\u0600-\u06ff]/;
/** Code, a quotation and an address: in a sentence, but no words of its own. */
const NOT_WORDS = /`[^`]*`|«[^»]*»|(?<!\w)(['"])(?!\s)[^'"]*\1(?!\w)|https?:\/\/\S+/g;

/**
 * Which way a line of a report runs. `dir="auto"` goes by the first letter, so a
 * Persian point that opens with an identifier would run left to right among the
 * others, and a cell of Persian numbers would leave its column's side.
 */
const lineDirection = (text: string): 'rtl' | 'auto' => (PERSIAN.test(text) ? 'rtl' : 'auto');

/**
 * Which way a title or a text of its own runs: as most of its words do (T-2322).
 * By its first letter a Persian title that opens with an identifier would run
 * left to right, and an English one that opens with a quoted Persian word right
 * to left. So what is no word of the sentence is not counted: code, addresses,
 * numbers, names in capitals, and what is quoted. A sentence whose first word
 * is Persian is Persian.
 */
export function direction(text: string): 'rtl' | 'ltr' | 'auto' {
  if (!PERSIAN.test(text)) return 'auto';
  let [persian, latin] = [0, 0];
  for (const word of text.replace(NOT_WORDS, ' ').split(/\s+/)) {
    if (/(?=\p{L})\p{Script=Arabic}/u.test(word)) {
      if (persian + latin === 0) return 'rtl';
      persian += 1;
    } else if (/^\W*[A-Za-z]?[a-z]+(?:['’][a-z]+)?\W*$/.test(word)) latin += 1;
  }
  return persian * 2 >= latin ? 'rtl' : 'ltr';
}

/**
 * The direction of what a person or an agent wrote, on an element of its own
 * (T-2322). The mark keeps it at the side the English console's own lines start
 * at (`console.css`), whichever way its words run.
 */
export const written = (text: string) => ({ dir: direction(text), 'data-written': '' });

/** A line's bold, code and links. */
export function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const match of text.matchAll(INLINE)) {
    if (match.index > at) out.push(text.slice(at, match.index));
    at = match.index + match[0].length;
    const [whole, , code, bold, under, label, href, bare] = match;
    const key = match.index;
    if (code !== undefined)
      out.push(
        <code key={key} dir="ltr" className="rounded-sm bg-canvas px-1 text-[0.9em] break-words">
          {code}
        </code>,
      );
    else if (bold !== undefined || under !== undefined)
      out.push(
        <strong key={key} className="font-bold text-fg">
          {inline((bold ?? under)!)}
        </strong>,
      );
    else if (href !== undefined || bare !== undefined)
      out.push(
        <a
          key={key}
          href={href ?? bare}
          target="_blank"
          rel="noopener noreferrer"
          className="break-words text-accent underline underline-offset-4"
        >
          {label ?? <bdi dir="ltr">{bare}</bdi>}
        </a>,
      );
    else out.push(whole);
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}

interface Item {
  text: string;
  /** `[x]`, `[ ]`, or no box. */
  box: boolean | null;
  children: Item[];
  /** The number it was written with, kept: a report refers to its points by it. `null` for a bullet. */
  number: number | null;
  /** A fenced block under the item, as it stands. */
  code: string[];
}

type Block =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'text' | 'quote'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'rule' }
  | { kind: 'list'; items: Item[] }
  | { kind: 'table'; head: string[]; rows: string[][] };

const BULLET = /^(\s*)(?:([-*+•])|([0-9۰-۹]{1,3})[.)])\s+(.*)$/;
const HEADING = /^(#{1,6})\s+(\S.*)$/;
const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
/** A fence opens a block; one closed on its own line is code within the text. */
const FENCE = /^\s*```(?!.*```)/;
const DIVIDER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

/** A table row's cells; an escaped pipe, or one inside code, does not divide. */
function cells(line: string): string[] {
  const parts = line
    .trim()
    .replace(/^\||(?<!\\)\|$/g, '')
    .match(/(?:`[^`]*`|\\\||[^|])*(?:\||$)/g);
  return (parts ?? [])
    .slice(0, parts !== null && parts.at(-1) === '' ? -1 : undefined)
    .map((cell) => cell.replace(/\|$/, '').replaceAll('\\|', '|').trim());
}

/** A list's number, in either digits. */
const numberOf = (digits: string): number =>
  Number(digits.replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0)));

/** The text's blocks, in order; every line of it lands in exactly one. */
export function blocks(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const out: Block[] = [];
  const starts = (line: string, next: string | undefined) =>
    line.trim() === '' ||
    HEADING.test(line) ||
    RULE.test(line) ||
    FENCE.test(line) ||
    BULLET.test(line) ||
    /^\s*>/.test(line) ||
    (line.includes('|') && next !== undefined && DIVIDER.test(next) && next.includes('-'));
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const heading = HEADING.exec(line);
    if (line.trim() === '') {
      i += 1;
    } else if (heading !== null) {
      out.push({ kind: 'heading', level: heading[1]!.length, text: heading[2]!.trimEnd() });
      i += 1;
    } else if (FENCE.test(line)) {
      const body: string[] = [];
      for (i += 1; i < lines.length && !FENCE.test(lines[i]!); i += 1) body.push(lines[i]!);
      i += 1;
      out.push({ kind: 'code', text: body.join('\n') });
    } else if (RULE.test(line)) {
      out.push({ kind: 'rule' });
      i += 1;
    } else if (line.includes('|') && lines[i + 1] !== undefined && DIVIDER.test(lines[i + 1]!)) {
      const head = cells(line);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i]!.includes('|') && lines[i]!.trim() !== ''; i += 1)
        rows.push(cells(lines[i]!));
      out.push({ kind: 'table', head, rows });
    } else if (/^\s*>/.test(line)) {
      const body: string[] = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]!); i += 1)
        body.push(lines[i]!.replace(/^\s*>\s?/, ''));
      out.push({ kind: 'quote', text: body.join('\n') });
    } else if (BULLET.test(line)) {
      const items: Item[] = [];
      const open: { indent: number; item: Item }[] = [];
      for (; i < lines.length; i += 1) {
        const here = lines[i]!;
        const bullet = BULLET.exec(here);
        if (bullet !== null) {
          const indent = bullet[1]!.length;
          const box = /^\[([ xX])\]\s+(.*)$/.exec(bullet[4]!);
          const item: Item = {
            text: box === null ? bullet[4]! : box[2]!,
            box: box === null ? null : box[1] !== ' ',
            children: [],
            number: bullet[3] === undefined ? null : numberOf(bullet[3]),
            code: [],
          };
          while (open.length > 0 && open.at(-1)!.indent >= indent) open.pop();
          (open.at(-1)?.item.children ?? items).push(item);
          open.push({ indent, item });
        } else if (/^\s/.test(here) && FENCE.test(here) && open.length > 0) {
          const body: string[] = [];
          for (i += 1; i < lines.length && !FENCE.test(lines[i]!); i += 1) body.push(lines[i]!);
          open.at(-1)!.item.code.push(body.join('\n'));
        } else if (here.trim() !== '' && /^\s/.test(here) && open.length > 0) {
          // A wrapped line belongs to the item above it.
          open.at(-1)!.item.text += ` ${here.trim()}`;
        } else if (here.trim() === '' && BULLET.test(lines[i + 1] ?? '')) {
          continue;
        } else break;
      }
      out.push({ kind: 'list', items });
    } else {
      const body = [line];
      for (i += 1; i < lines.length && !starts(lines[i]!, lines[i + 1]); i += 1)
        body.push(lines[i]!);
      out.push({ kind: 'text', text: body.join('\n') });
    }
  }
  return out;
}

function Code({ text }: { text: string }) {
  return (
    <pre
      dir="ltr"
      tabIndex={0}
      className="overflow-x-auto rounded-tile bg-canvas p-3 text-start text-xs leading-6 text-fg"
    >
      {text}
    </pre>
  );
}

function List({ items }: { items: Item[] }) {
  const t = useT();
  const Tag = items[0] !== undefined && items[0].number !== null ? 'ol' : 'ul';
  return (
    <Tag
      className={`flex flex-col gap-1.5 ps-5 ${Tag === 'ol' ? 'list-decimal [&:lang(fa)]:[list-style-type:persian]' : 'list-disc'}`}
    >
      {items.map((item, i) => (
        <li
          key={i}
          dir={lineDirection(item.text)}
          value={Tag === 'ol' ? (item.number ?? undefined) : undefined}
          className="marker:text-caption"
        >
          {item.box !== null && (
            <span className="text-fg">
              <span aria-hidden="true">{item.box ? '☑ ' : '☐ '}</span>
              <span className="sr-only">
                {item.box ? t('انجام شده: ', 'Done: ') : t('انجام نشده: ', 'Not done: ')}
              </span>
            </span>
          )}
          {inline(item.text)}
          {item.code.map((code, c) => (
            <Code key={c} text={code} />
          ))}
          {item.children.length > 0 && (
            <div className="mt-1.5">
              <List items={item.children} />
            </div>
          )}
        </li>
      ))}
    </Tag>
  );
}

/** A brief, a report or a result. Headings start at `h3`: the page and its card have `h1` and `h2`. */
export function Markdown({ text }: { text: string }) {
  const t = useT();
  // On the English console a Persian text is Persian as a whole: its list marks and columns too.
  const own = t.lang === 'en' && direction(text) === 'rtl' ? 'rtl' : undefined;
  return (
    <div
      dir={own}
      className="flex max-w-measure flex-col gap-3 text-sm leading-7 break-words text-muted"
    >
      {blocks(text).map((block, i) => {
        switch (block.kind) {
          case 'heading': {
            const Tag = block.level <= 2 ? 'h3' : block.level === 3 ? 'h4' : 'h5';
            return (
              <Tag
                key={i}
                dir={lineDirection(block.text)}
                className={`font-bold text-fg ${block.level <= 2 ? 'mt-3 text-base first:mt-0' : 'mt-1 text-sm'}`}
              >
                {inline(block.text)}
              </Tag>
            );
          }
          case 'list':
            return <List key={i} items={block.items} />;
          case 'rule':
            return <hr key={i} className="border-default" />;
          case 'code':
            return <Code key={i} text={block.text} />;
          case 'quote':
            return (
              <blockquote
                key={i}
                dir={lineDirection(block.text)}
                className="border-s-2 border-strong ps-3 whitespace-pre-line"
              >
                {inline(block.text)}
              </blockquote>
            );
          case 'table':
            return (
              <div
                key={i}
                tabIndex={0}
                role="group"
                aria-label={t('جدول', 'Table')}
                className="overflow-x-auto"
              >
                <table className="min-w-full text-start text-xs leading-6">
                  <thead>
                    <tr>
                      {block.head.map((cell, c) => (
                        <th
                          key={c}
                          dir={lineDirection(cell)}
                          className="p-2 text-start font-bold text-fg"
                        >
                          {inline(cell)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, r) => (
                      <tr key={r} className="border-t border-default align-top">
                        {row.map((cell, c) => (
                          <td key={c} dir={lineDirection(cell)} className="p-2">
                            {inline(cell)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          default:
            return (
              <p key={i} dir={lineDirection(block.text)} className="whitespace-pre-line">
                {inline(block.text)}
              </p>
            );
        }
      })}
    </div>
  );
}
