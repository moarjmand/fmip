import { Inject, Injectable } from '@nestjs/common';
import type {
  Competitor,
  CompetitorComparison,
  CompetitorDevice,
  CompetitorNote,
  CompetitorNoteKind,
  CompetitorPage,
  CompetitorPageResponse,
  CompetitorPicture,
  CompetitorPictureOf,
  CompetitorsResponse,
} from '@fmip/contracts';
import { COMPETITOR_FRESH_DAYS, COMPETITOR_STORAGE_MAX_BYTES } from '@fmip/contracts/console';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import { addDays } from './competitor-rules';

type Db = Pool | PoolClient;

/** The rows by a key, each group in the order they came. */
function grouped<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group === undefined) groups.set(key(row), [row]);
    else group.push(row);
  }
  return groups;
}

/** A day of the database as `YYYY-MM-DD`: `date` columns are read as text, never through a clock. */
const DAY = (column: string): string => `to_char(${column}, 'YYYY-MM-DD')`;

const PICTURE = `
  p.id, p.page_id, p.device, ${DAY('p.seen_on')} AS seen_on, p.note, by_.display_name AS added_by,
  p.added_at, ${DAY('p.expires_on')} AS expires_on, p.removed_at, out_.display_name AS removed_by,
  p.removed_why, p.width, p.height, p.thumb_width, p.thumb_height`;
const PICTURE_FROM = `
  competitor_picture p
  JOIN console_user by_ ON by_.id = p.added_by
  LEFT JOIN console_user out_ ON out_.id = p.removed_by`;

interface PictureRow {
  id: string;
  page_id: string;
  device: CompetitorDevice;
  seen_on: string;
  note: string;
  added_by: string;
  added_at: Date;
  expires_on: string;
  removed_at: Date | null;
  removed_by: string | null;
  removed_why: string | null;
  width: number;
  height: number;
  thumb_width: number;
  thumb_height: number;
}

interface NoteRow {
  id: string;
  picture_id: string;
  kind: CompetitorNoteKind;
  body: string;
  area_x: number | null;
  area_y: number | null;
  area_w: number | null;
  area_h: number | null;
  request_id: string | null;
  written_by: string;
  written_at: Date;
}

const toNote = (row: NoteRow): CompetitorNote => ({
  id: row.id,
  picture_id: row.picture_id,
  kind: row.kind,
  body: row.body,
  area:
    row.area_x === null ? null : { x: row.area_x, y: row.area_y!, w: row.area_w!, h: row.area_h! },
  request_id: row.request_id,
  written_by: row.written_by,
  written_at: row.written_at.toISOString(),
});

const isFresh = (seenOn: string, today: string): boolean =>
  seenOn >= addDays(today, -COMPETITOR_FRESH_DAYS);

/** A picture past its day is gone from the page from that day, whenever its files go. */
const toPicture = (row: PictureRow, today: string, notes: CompetitorNote[]): CompetitorPicture => ({
  id: row.id,
  page_id: row.page_id,
  device: row.device,
  seen_on: row.seen_on,
  fresh: isFresh(row.seen_on, today),
  note: row.note,
  added_by: row.added_by,
  added_at: row.added_at.toISOString(),
  expires_on: row.expires_on,
  state:
    row.removed_at !== null
      ? row.removed_by === null
        ? 'expired'
        : 'removed'
      : row.expires_on <= today
        ? 'expired'
        : 'kept',
  removed_on: row.removed_at?.toISOString().slice(0, 10) ?? null,
  removed_by: row.removed_by,
  removed_why: row.removed_by === null ? null : row.removed_why,
  width: row.width,
  height: row.height,
  thumb_width: row.thumb_width,
  thumb_height: row.thumb_height,
  notes,
});

interface PageRow {
  id: string;
  competitor_id: string;
  kind: CompetitorPage['kind'];
  topic: CompetitorPage['topic'];
  label: string | null;
  url: string;
  mode: CompetitorPage['mode'];
  terms_note: string | null;
  terms_read_on: string | null;
  terms_read_by: string | null;
  asked_at: Date | null;
  asked_by: string | null;
  archived_at: Date | null;
  rival_away: boolean;
}

/** A page with its pictures: whether it is covered, and whether a new picture is wanted. */
export function toPage(row: PageRow, pictures: CompetitorPicture[], today: string): CompetitorPage {
  const kept = pictures.filter((picture) => picture.state === 'kept');
  const newest = (device: CompetitorDevice): CompetitorPicture | null =>
    kept.find((picture) => picture.device === device) ?? null;
  const latest = { phone: newest('phone'), desktop: newest('desktop') };
  const last = kept[0]?.seen_on ?? null;
  const old = last !== null && !isFresh(last, today);
  // A page that had pictures and has none left wants one all the more: it does
  // not leave the list on the day its last picture goes.
  const wanted = old || (last === null && pictures.length > 0);
  return {
    id: row.id,
    competitor_id: row.competitor_id,
    kind: row.kind,
    topic: row.topic,
    label: row.label,
    url: row.url,
    mode: row.mode,
    terms_note: row.terms_note,
    terms_read_on: row.terms_read_on,
    terms_read_by: row.terms_read_by,
    coverage:
      row.mode === 'link_only'
        ? 'limited'
        : last === null
          ? 'not_supplied'
          : old
            ? 'delayed'
            : 'available',
    latest,
    kept: kept.length,
    gone: pictures.length - kept.length,
    // Nothing is asked for that could not be added: a link, or what was put away.
    due:
      row.archived_at !== null || row.rival_away || row.mode === 'link_only'
        ? null
        : row.asked_at !== null
          ? { why: 'asked', asked_by: row.asked_by, asked_at: row.asked_at.toISOString() }
          : wanted
            ? { why: 'old', asked_by: null, asked_at: null }
            : null,
    archived: row.archived_at !== null,
  };
}

interface CompetitorRow extends Omit<Competitor, 'pages' | 'archived'> {
  archived_at: Date | null;
}

const toCompetitor = ({ archived_at, ...row }: CompetitorRow): Omit<Competitor, 'pages'> => ({
  ...row,
  archived: archived_at !== null,
});

const COMPETITOR =
  'c.id, c.name, c.name_fa, c.field, c.summary, c.summary_en, c.is_us, c.main, c.archived_at';
const PAGE = `
  g.id, g.competitor_id, g.kind, g.topic, g.label, g.url, g.mode, g.terms_note,
  ${DAY('g.terms_read_on')} AS terms_read_on, read_.display_name AS terms_read_by,
  g.asked_at, ask_.display_name AS asked_by, g.archived_at,
  owner.archived_at IS NOT NULL AS rival_away`;
const PAGE_FROM = `
  competitor_page g
  JOIN competitor owner ON owner.id = g.competitor_id
  LEFT JOIN console_user read_ ON read_.id = g.terms_read_by
  LEFT JOIN console_user ask_ ON ask_.id = g.asked_by`;

/** The order the topics are read in: the ones a visit starts with first. */
const TOPIC_ORDER = `array_position(ARRAY['home','today','match','competition','team','player',
  'news','predictions','store','account','other'], g.topic)`;

/** What the competitors page reads (T-2372, D-620). */
@Injectable()
export class CompetitorReads {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async all(now: Date): Promise<CompetitorsResponse> {
    const today = now.toISOString().slice(0, 10);
    const [competitors, pages, pictures, totals] = await Promise.all([
      this.pool.query<CompetitorRow>(
        `SELECT ${COMPETITOR} FROM competitor c
          ORDER BY c.archived_at IS NOT NULL, NOT c.is_us, NOT c.main, c.position, lower(c.name), c.id`,
      ),
      this.pool.query<PageRow>(
        `SELECT ${PAGE} FROM ${PAGE_FROM}
          ORDER BY g.archived_at IS NOT NULL, ${TOPIC_ORDER}, g.kind, g.created_at, g.url`,
      ),
      this.pictures(this.pool, 'TRUE', [], today),
      this.pool.query<{ bytes: string; pictures: number; comparisons: number; notes: number }>(
        `SELECT coalesce(sum(byte_size + thumb_byte_size), 0)::text AS bytes,
                count(*)::int AS pictures,
                (SELECT count(*)::int FROM competitor_comparison) AS comparisons,
                (SELECT count(*)::int FROM competitor_note) AS notes
           FROM competitor_picture WHERE removed_at IS NULL`,
      ),
    ]);
    const byPage = grouped(pictures, (picture) => picture.page_id);
    const byCompetitor = grouped(
      pages.rows.map((row) => toPage(row, byPage.get(row.id) ?? [], today)),
      (page) => page.competitor_id,
    );
    const total = totals.rows[0]!;
    return {
      generated_at: now.toISOString(),
      competitors: competitors.rows.map((row) => ({
        ...toCompetitor(row),
        pages: byCompetitor.get(row.id) ?? [],
      })),
      storage: {
        bytes: Number(total.bytes),
        limit: COMPETITOR_STORAGE_MAX_BYTES,
        pictures: total.pictures,
      },
      comparisons: total.comparisons,
      notes: total.notes,
    };
  }

  async page(id: string, now: Date): Promise<CompetitorPageResponse | null> {
    const today = now.toISOString().slice(0, 10);
    const { rows } = await this.pool.query<PageRow>(
      `SELECT ${PAGE} FROM ${PAGE_FROM} WHERE g.id = $1`,
      [id],
    );
    const row = rows[0];
    if (row === undefined) return null;
    const [owner, pictures] = await Promise.all([
      this.pool.query<CompetitorRow>(`SELECT ${COMPETITOR} FROM competitor c WHERE c.id = $1`, [
        row.competitor_id,
      ]),
      this.pictures(this.pool, 'p.page_id = $1', [id], today),
    ]);
    return {
      generated_at: now.toISOString(),
      competitor: toCompetitor(owner.rows[0]!),
      page: toPage(row, pictures, today),
      pictures,
    };
  }

  /** The pictures asked for, in that order, each with whose page it is. */
  async byIds(ids: readonly string[], now: Date): Promise<CompetitorPictureOf[]> {
    if (ids.length === 0) return [];
    const found = await this.pictures(
      this.pool,
      'p.id = ANY($1::uuid[])',
      [ids],
      now.toISOString().slice(0, 10),
    );
    const owners = await this.owners(found.map((picture) => picture.page_id));
    const byId = new Map(found.map((picture) => [picture.id, picture]));
    return ids.flatMap((id) => {
      const picture = byId.get(id);
      return picture === undefined ? [] : [{ ...picture, ...owners.get(picture.page_id)! }];
    });
  }

  async comparisons(now: Date): Promise<CompetitorComparison[]> {
    const { rows } = await this.pool.query<{
      id: string;
      title: string;
      conclusion: string | null;
      created_by: string;
      created_at: Date;
      updated_at: Date;
      pictures: string[];
    }>(
      `SELECT k.id, k.title, k.conclusion, u.display_name AS created_by, k.created_at, k.updated_at,
              ARRAY(SELECT x.picture_id FROM competitor_comparison_picture x
                     WHERE x.comparison_id = k.id ORDER BY x.position) AS pictures
         FROM competitor_comparison k JOIN console_user u ON u.id = k.created_by
        ORDER BY k.updated_at DESC, k.id LIMIT 200`,
    );
    const pictures = await this.byIds([...new Set(rows.flatMap((row) => row.pictures))], now);
    const byId = new Map(pictures.map((picture) => [picture.id, picture]));
    return rows.map((row) => ({
      ...row,
      created_at: row.created_at.toISOString(),
      updated_at: row.updated_at.toISOString(),
      pictures: row.pictures.flatMap((id) => byId.get(id) ?? []),
    }));
  }

  /** The notes with the picture each is on, the newest first. */
  async notes(now: Date): Promise<(CompetitorNote & { picture: CompetitorPictureOf })[]> {
    const { rows } = await this.pool.query<NoteRow>(
      `SELECT n.*, u.display_name AS written_by
         FROM competitor_note n JOIN console_user u ON u.id = n.written_by
        ORDER BY n.written_at DESC, n.id LIMIT 300`,
    );
    const pictures = await this.byIds([...new Set(rows.map((row) => row.picture_id))], now);
    const byId = new Map(pictures.map((picture) => [picture.id, picture]));
    return rows.map((row) => ({ ...toNote(row), picture: byId.get(row.picture_id)! }));
  }

  /** Whose files to send, while they are there. */
  async stored(id: string, now: Date): Promise<{ page_id: string; seen_on: string } | null> {
    const { rows } = await this.pool.query<{ page_id: string; seen_on: string }>(
      `SELECT page_id, ${DAY('seen_on')} AS seen_on FROM competitor_picture
        WHERE id = $1 AND removed_at IS NULL AND expires_on > $2::date`,
      [id, now.toISOString().slice(0, 10)],
    );
    return rows[0] ?? null;
  }

  private async owners(
    pageIds: readonly string[],
  ): Promise<Map<string, Pick<CompetitorPictureOf, 'competitor' | 'page'>>> {
    const { rows } = await this.pool.query<
      CompetitorPictureOf['page'] & {
        c_id: string;
        name: string;
        name_fa: string | null;
        is_us: boolean;
      }
    >(
      `SELECT g.id, g.kind, g.topic, g.label, g.url, g.mode, c.id AS c_id, c.name, c.name_fa, c.is_us
         FROM competitor_page g JOIN competitor c ON c.id = g.competitor_id
        WHERE g.id = ANY($1::uuid[])`,
      [[...new Set(pageIds)]],
    );
    return new Map(
      rows.map(({ c_id, name, name_fa, is_us, ...page }) => [
        page.id,
        { competitor: { id: c_id, name, name_fa, is_us }, page },
      ]),
    );
  }

  /** Pictures with their notes, the newest seen first. */
  private async pictures(
    db: Db,
    where: string,
    values: readonly unknown[],
    today: string,
  ): Promise<CompetitorPicture[]> {
    const { rows } = await db.query<PictureRow>(
      `SELECT ${PICTURE} FROM ${PICTURE_FROM} WHERE ${where}
        ORDER BY p.seen_on DESC, p.added_at DESC, p.id`,
      [...values],
    );
    if (rows.length === 0) return [];
    const notes = await db.query<NoteRow>(
      `SELECT n.*, u.display_name AS written_by
         FROM competitor_note n JOIN console_user u ON u.id = n.written_by
        WHERE n.picture_id = ANY($1::uuid[]) ORDER BY n.written_at, n.id`,
      [rows.map((row) => row.id)],
    );
    const byPicture = grouped(notes.rows.map(toNote), (note) => note.picture_id);
    return rows.map((row) => toPicture(row, today, byPicture.get(row.id) ?? []));
  }
}
