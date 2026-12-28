import {
  COMPETITOR_COMPARE_MAX,
  COMPETITOR_COMPARE_MIN,
  COMPETITOR_COMPARISON_CONCLUSION_MAX,
  COMPETITOR_COMPARISON_TITLE_MAX,
  COMPETITOR_DEVICES,
  COMPETITOR_FIELDS,
  COMPETITOR_LABEL_MAX,
  COMPETITOR_NAME_MAX,
  COMPETITOR_NOTE_KINDS,
  COMPETITOR_NOTE_MAX,
  COMPETITOR_PAGE_MODES,
  COMPETITOR_PICTURE_NOTE_MAX,
  COMPETITOR_PICTURE_NOTE_MIN,
  COMPETITOR_REASON_MAX,
  COMPETITOR_SEEN_MAX,
  COMPETITOR_SUMMARY_MAX,
  COMPETITOR_TERMS_MAX,
  COMPETITOR_TOPICS,
  COMPETITOR_URL_MAX,
} from '@fmip/contracts/console';
import type {
  CompetitorDevice,
  CompetitorField,
  CompetitorNoteKind,
  CompetitorPageKind,
  CompetitorPageMode,
  CompetitorTopic,
} from '@fmip/contracts';
import { shown } from '../../console-acting/console-reasons';

/**
 * What a console person may send to the competitors page (T-2372, D-620): each
 * check answers the clean value or, by field, the sentence that refuses it.
 */

export type Checked<T> = { ok: true; value: T } | { ok: false; fields: Record<string, string> };

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Whose pages an address belongs to, read from its host: nobody chooses it,
 * so an account cannot be entered as a page and be kept for a page's time.
 */
const HOSTS: readonly (readonly [string, CompetitorPageKind])[] = [
  ['instagram.com', 'instagram'],
  ['instagr.am', 'instagram'],
  ['x.com', 'x'],
  ['twitter.com', 'x'],
  ['t.co', 'x'],
  ['t.me', 'telegram'],
  ['telegram.me', 'telegram'],
  ['youtube.com', 'youtube'],
  ['youtu.be', 'youtube'],
  ['tiktok.com', 'tiktok'],
  ['facebook.com', 'facebook'],
  ['fb.com', 'facebook'],
  ['fb.me', 'facebook'],
  ['threads.net', 'threads'],
  ['threads.com', 'threads'],
  ['aparat.com', 'aparat'],
  ['apps.apple.com', 'app'],
  ['play.google.com', 'app'],
  ['cafebazaar.ir', 'app'],
  ['myket.ir', 'app'],
];

export function kindOf(host: string): CompetitorPageKind {
  const known = HOSTS.find(([name]) => host === name || host.endsWith(`.${name}`));
  return known === undefined ? 'site' : known[1];
}

/** A public name with a lettered top-level domain: no address in numbers, no single word. */
const HOST = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;
/** Names that lead into a network of one's own. */
const PRIVATE = /\.(?:local|localhost|internal|intranet|lan|home|corp|test|invalid|example|arpa)$/;

/** An address a person opens in a new tab. Nothing on the server ever opens it. */
export function checkUrl(value: unknown): { url: string; kind: CompetitorPageKind } | null {
  if (typeof value !== 'string' || value.trim().length > COMPETITOR_URL_MAX) return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '')
    return null;
  if (!HOST.test(url.hostname) || PRIVATE.test(url.hostname)) return null;
  if (url.href.length > COMPETITOR_URL_MAX || /\s/.test(url.href)) return null;
  return { url: url.href, kind: kindOf(url.hostname) };
}

/** One text on one or more lines, without what cannot be stored or only hides. */
const clean = (value: string): string =>
  value
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    // Half of a pair (an emoji cut in two) is no character, and Postgres refuses it.
    .replace(/\p{Surrogate}/gu, '')
    .trim();

/** Collects the refusals of a body, field by field. */
class Fields {
  readonly refused: Record<string, string> = {};
  constructor(readonly body: Record<string, unknown>) {}

  has(name: string): boolean {
    return this.body[name] !== undefined;
  }
  refuse(name: string, why: string): void {
    this.refused[name] = why;
  }
  /** A text of `min` to `max` characters; where `min` is 0, an empty one is none. */
  text(name: string, max: number, min = 1): string | null {
    const value = this.body[name];
    if (
      value === undefined ||
      value === null ||
      (typeof value === 'string' && clean(value) === '')
    ) {
      if (min > 0) this.refuse(name, 'This is needed.');
      return null;
    }
    if (typeof value !== 'string') {
      this.refuse(name, 'This is text.');
      return null;
    }
    const text = clean(value);
    const length = [...text].length;
    // A line of fillers or of signs alone fills a needed text and says nothing (T-2412).
    if (min > 0 && shown(text) === 0) this.refuse(name, 'This is needed.');
    else if (length > max) this.refuse(name, `At most ${max} characters.`);
    else if (length < min) this.refuse(name, `At least ${min} characters.`);
    return text;
  }
  choice<T extends string>(name: string, known: readonly T[]): T {
    const value = this.body[name];
    if (typeof value === 'string' && (known as readonly string[]).includes(value))
      return value as T;
    this.refuse(name, 'Choose one of the list.');
    return known[0]!;
  }
  flag(name: string): boolean {
    const value = this.body[name];
    if (typeof value === 'boolean') return value;
    this.refuse(name, 'Yes or no.');
    return false;
  }
  done<T>(value: T): Checked<T> {
    return Object.keys(this.refused).length === 0
      ? { ok: true, value }
      : { ok: false, fields: this.refused };
  }
}

const fieldsOf = (body: unknown): Fields =>
  new Fields(typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {});

/** Only what was sent: a field left out is a field left as it is. */
type Changes<T> = { [K in keyof T]?: T[K] };

export interface CompetitorInput {
  name: string;
  name_fa: string | null;
  field: CompetitorField;
  summary: string | null;
  main: boolean;
}

export function checkCompetitor(body: unknown): Checked<CompetitorInput> {
  const f = fieldsOf(body);
  return f.done({
    name: f.text('name', COMPETITOR_NAME_MAX) ?? '',
    name_fa: f.text('name_fa', COMPETITOR_NAME_MAX, 0),
    field: f.choice('field', COMPETITOR_FIELDS),
    summary: f.text('summary', COMPETITOR_SUMMARY_MAX, 0),
    main: f.has('main') ? f.flag('main') : false,
  });
}

export function checkCompetitorChanges(
  body: unknown,
): Checked<Changes<CompetitorInput & { archived: boolean }>> {
  const f = fieldsOf(body);
  const value: Changes<CompetitorInput & { archived: boolean }> = {};
  if (f.has('name')) value.name = f.text('name', COMPETITOR_NAME_MAX) ?? '';
  if (f.has('name_fa')) value.name_fa = f.text('name_fa', COMPETITOR_NAME_MAX, 0);
  if (f.has('field')) value.field = f.choice('field', COMPETITOR_FIELDS);
  if (f.has('summary')) value.summary = f.text('summary', COMPETITOR_SUMMARY_MAX, 0);
  if (f.has('main')) value.main = f.flag('main');
  if (f.has('archived')) value.archived = f.flag('archived');
  if (Object.keys(value).length === 0) f.refuse('body', 'Nothing to change.');
  return f.done(value);
}

const NO_ADDRESS = 'A whole https address of a public page.';

export interface PageInput {
  kind: CompetitorPageKind;
  topic: CompetitorTopic;
  label: string | null;
  url: string;
  mode: CompetitorPageMode;
}

export function checkPage(body: unknown): Checked<PageInput> {
  const f = fieldsOf(body);
  const address = checkUrl(f.body['url']);
  if (address === null) f.refuse('url', NO_ADDRESS);
  return f.done({
    kind: address?.kind ?? 'site',
    topic: f.choice('topic', COMPETITOR_TOPICS),
    label: f.text('label', COMPETITOR_LABEL_MAX, 0),
    url: address?.url ?? '',
    // X's terms also restrict copying by hand: a link until somebody decides otherwise.
    mode: f.has('mode')
      ? f.choice('mode', COMPETITOR_PAGE_MODES)
      : address?.kind === 'x'
        ? 'link_only'
        : 'by_hand',
  });
}

export type PageChanges = Changes<PageInput & { terms_note: string | null; archived: boolean }> & {
  /** The person has read the site's terms today. */
  terms_read?: boolean;
};

export function checkPageChanges(body: unknown): Checked<PageChanges> {
  const f = fieldsOf(body);
  const value: PageChanges = {};
  if (f.has('url')) {
    const address = checkUrl(f.body['url']);
    if (address === null) f.refuse('url', NO_ADDRESS);
    else {
      value.url = address.url;
      value.kind = address.kind;
    }
  }
  if (f.has('topic')) value.topic = f.choice('topic', COMPETITOR_TOPICS);
  if (f.has('label')) value.label = f.text('label', COMPETITOR_LABEL_MAX, 0);
  if (f.has('mode')) value.mode = f.choice('mode', COMPETITOR_PAGE_MODES);
  if (f.has('terms_note')) value.terms_note = f.text('terms_note', COMPETITOR_TERMS_MAX, 0);
  if (f.has('terms_read')) value.terms_read = f.flag('terms_read');
  if (f.has('archived')) value.archived = f.flag('archived');
  if (Object.keys(value).length === 0) f.refuse('body', 'Nothing to change.');
  return f.done(value);
}

export function checkAsked(body: unknown): Checked<boolean> {
  const f = fieldsOf(body);
  return f.done(f.flag('asked'));
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/** `YYYY-MM-DD` as a day that exists, or null. */
export function dayOf(value: unknown): string | null {
  if (typeof value !== 'string' || !DAY.test(value)) return null;
  const at = Date.parse(`${value}T00:00:00Z`);
  return Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== value ? null : value;
}

export const addDays = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

export interface PictureInput {
  device: CompetitorDevice;
  seen_on: string;
  note: string;
}

/**
 * What comes with a picture. The day it was seen is the person's own, so the
 * latest one is where the day is furthest on (UTC+14); a picture whose time
 * is already over is refused rather than stored and deleted.
 */
export function checkPicture(query: unknown, keepDays: number, now: Date): Checked<PictureInput> {
  const f = fieldsOf(query);
  const device = f.choice('device', COMPETITOR_DEVICES);
  const note = f.text('note', COMPETITOR_PICTURE_NOTE_MAX, COMPETITOR_PICTURE_NOTE_MIN) ?? '';
  const seen = dayOf(f.body['seen_on']);
  if (seen === null) f.refuse('seen_on', 'The day you saw it.');
  else if (seen > new Date(now.getTime() + 14 * 3_600_000).toISOString().slice(0, 10))
    f.refuse('seen_on', 'That day has not come.');
  else if (addDays(seen, keepDays) <= now.toISOString().slice(0, 10))
    f.refuse('seen_on', `Pictures of this page are kept ${keepDays} days: this one is older.`);
  return f.done({ device, seen_on: seen ?? '', note });
}

export function checkReason(body: unknown): Checked<string> {
  const f = fieldsOf(body);
  return f.done(f.text('reason', COMPETITOR_REASON_MAX) ?? '');
}

export interface NoteInput {
  kind: CompetitorNoteKind;
  body: string;
  area: { x: number; y: number; w: number; h: number } | null;
}

/** The smallest part anybody can see: a thousandth of a side. */
const LEAST = 0.001;
/** Four decimals are a tenth of a pixel on the largest picture; the column holds no more in truth. */
const fourth = (value: number): number => Math.round(value * 10_000) / 10_000;
const share = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;

export function checkNote(body: unknown): Checked<NoteInput> {
  const f = fieldsOf(body);
  const kind = f.choice('kind', COMPETITOR_NOTE_KINDS);
  const text = f.text('body', COMPETITOR_NOTE_MAX) ?? '';
  const raw = f.body['area'];
  let area: NoteInput['area'] = null;
  if (raw !== undefined && raw !== null) {
    const { x, y, w, h } = raw as Record<string, unknown>;
    // A part drawn to the very edge may add up to a hair past it: it ends there.
    if (share(x) && share(y) && share(w) && share(h) && x + w <= 1.001 && y + h <= 1.001) {
      const [left, top] = [fourth(x), fourth(y)];
      area = {
        x: left,
        y: top,
        w: fourth(Math.min(w, 1 - left)),
        h: fourth(Math.min(h, 1 - top)),
      };
    }
    if (area === null || area.w < LEAST || area.h < LEAST)
      f.refuse('area', 'A part inside the picture.');
  }
  return f.done({ kind, body: text, area });
}

/** Where an idea was seen, in the reader's own words: the last line of the request it becomes. */
export function checkSeen(body: unknown): Checked<string> {
  const f = fieldsOf(body);
  return f.done(f.text('seen', COMPETITOR_SEEN_MAX) ?? '');
}

export interface ComparisonInput {
  title: string;
  conclusion: string | null;
  pictures: string[];
}

export function checkComparison(body: unknown): Checked<ComparisonInput> {
  const f = fieldsOf(body);
  const raw = f.body['pictures'];
  const ids = Array.isArray(raw)
    ? raw.filter((id): id is string => typeof id === 'string' && UUID.test(id))
    : [];
  if (
    !Array.isArray(raw) ||
    ids.length !== raw.length ||
    new Set(ids).size !== ids.length ||
    ids.length < COMPETITOR_COMPARE_MIN ||
    ids.length > COMPETITOR_COMPARE_MAX
  )
    f.refuse(
      'pictures',
      `${COMPETITOR_COMPARE_MIN} to ${COMPETITOR_COMPARE_MAX} different pictures.`,
    );
  return f.done({
    title: f.text('title', COMPETITOR_COMPARISON_TITLE_MAX) ?? '',
    conclusion: f.text('conclusion', COMPETITOR_COMPARISON_CONCLUSION_MAX, 0),
    pictures: ids,
  });
}

export function checkComparisonChanges(
  body: unknown,
): Checked<Changes<Omit<ComparisonInput, 'pictures'>>> {
  const f = fieldsOf(body);
  const value: Changes<Omit<ComparisonInput, 'pictures'>> = {};
  if (f.has('title')) value.title = f.text('title', COMPETITOR_COMPARISON_TITLE_MAX) ?? '';
  if (f.has('conclusion'))
    value.conclusion = f.text('conclusion', COMPETITOR_COMPARISON_CONCLUSION_MAX, 0);
  if (Object.keys(value).length === 0) f.refuse('body', 'Nothing to change.');
  return f.done(value);
}

/** The ids of a list in the query: the valid ones, each once, `max` at most. */
export function idsOf(value: unknown, max: number): string[] {
  if (typeof value !== 'string') return [];
  return [...new Set(value.split(',').filter((id) => UUID.test(id)))].slice(0, max);
}
