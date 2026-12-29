import type { ConsoleCrewMember, ConsoleCrewRemoval, ConsoleCrewResponse } from '@fmip/contracts';
import { useT } from '#console-t';
import { ConsoleLink as Link } from '@/app/console/console-link';
import { changeCrewRemoval } from '@/lib/console-crew-removal-actions';
import { type ConsoleT, plural } from '@/lib/console-lang';
import { CrewRemovalForm } from './crew-removal-form';
import {
  CREW_REMOVAL_NOTE,
  CREW_REMOVAL_PATH,
  CREW_REMOVAL_TITLE,
  HELD_WORDS,
  REMOVAL_SCOPES,
  REMOVAL_SECTION,
  REMOVED_WORDS,
  giveUpOffer,
  removedOf,
} from './crew-removal-words';
import { crewName } from './crew-words';
import { LINK } from './form-styles';
import { ReadOnly, SHOWN, STOPPED, WORKS } from './robots-page';
import { SiteChange, SiteForms, SiteReadAt, SiteSaid, SiteStale } from './site-change';
import { Mark } from './site-mark';
import { Badge, Card } from './ui';

/**
 * Taking away what the crew did (T-2466, D-658 point 9): the one that runs, or
 * the last and a new one. Only one runs at a time, and it goes on by itself, so
 * the page has nothing to press while it does but giving up the rest.
 */
export function CrewRemovalPage({ data }: { data: ConsoleCrewResponse }) {
  const t = useT();
  const { members, removal, acting } = data;
  const running = removal?.state === 'running';
  const robots = members
    .filter((one) => one.username !== null)
    .map((one) => ({ name: one.name, label: crewName(one, t) }));
  return (
    <SiteForms send={changeCrewRemoval}>
      <SiteStale at={data.generated_at} />
      <ReadOnly acting={acting} />
      <SiteSaid section={REMOVAL_SECTION} />
      {removal !== null && (
        <Removal removal={removal} members={members} may={running && acting === 'ready'} />
      )}
      {!running && acting === 'ready' && robots.length > 0 && <CrewRemovalForm robots={robots} />}
      {!running && robots.length === 0 && (
        <Card>
          <p className="text-sm text-muted">
            {t(
              'هیچ ربات گروهی روی سایت نیست؛ چیزی برای برچیدن نمانده است.',
              'No robot of the crew is on the site; nothing is left to remove.',
            )}
          </p>
        </Card>
      )}
      <SiteReadAt
        words={t(
          `خوانده‌شده در ${t.when(data.generated_at)}.`,
          `Read on ${t.when(data.generated_at)}.`,
        )}
      />
    </SiteForms>
  );
}

const STATES = {
  running: { fa: 'در حال برچیدن', en: 'Removing' },
  done: { fa: 'برچیده شد', en: 'Removed' },
  given_up: { fa: 'رها شد', en: 'Given up' },
} as const;
const TONES = { running: SHOWN, done: WORKS, given_up: STOPPED } as const;

const goneIn = (removal: ConsoleCrewRemoval): number =>
  Object.values(removal.gone).reduce((sum, count) => sum + count, 0);

/**
 * How far it is. What waited for a report was not in the number typed back and
 * goes all the same, so more may have gone than was asked: never "661 of 640".
 */
function progressWords(removal: ConsoleCrewRemoval, t: ConsoleT): string {
  const gone = goneIn(removal);
  return gone > removal.total
    ? t.n(gone)
    : t(`${t.n(gone)} از ${t.n(removal.total)}`, `${t.n(gone)} of ${t.n(removal.total)}`);
}

/** "All 20" or their names: who was asked for, and not how many were found. */
function whoseWords(
  { names }: ConsoleCrewRemoval,
  members: readonly ConsoleCrewMember[],
  t: ConsoleT,
): string {
  if (names.length >= members.length)
    return t(`همه‌ی ${t.n(names.length)} ربات`, `all ${plural(names.length, 'robot')}`);
  const of = new Map(members.map((one) => [one.name, crewName(one, t)]));
  return names.map((name) => of.get(name) ?? name).join(t.comma);
}

function Removal({
  removal,
  members,
  may,
}: {
  removal: ConsoleCrewRemoval;
  members: readonly ConsoleCrewMember[];
  may: boolean;
}) {
  const t = useT();
  const { state, held, total } = removal;
  const running = state === 'running';
  const gone = goneIn(removal);
  const share = total === 0 ? 0 : Math.min(1, gone / total);
  return (
    <Card title={running ? t(STATES.running) : t('آخرین برچیدن', 'The last removal')}>
      <div className="flex flex-col gap-3 text-sm">
        {!running && (
          <span>
            <Badge tone={TONES[state]}>{t(STATES[state])}</Badge>
          </span>
        )}
        <p className="text-fg">
          {t(REMOVAL_SCOPES[removal.scope].name)}
          {t.comma}
          {whoseWords(removal, members, t)}
        </p>
        <p className="text-xs text-muted">
          <Mark mark={removal.asked} lead={t('خواسته شد', 'Asked for')} />
          {removal.finished_at !== null &&
            t(`؛ پایان: ${t.when(removal.finished_at)}`, `; ended: ${t.when(removal.finished_at)}`)}
        </p>
        <div className="flex flex-col gap-1">
          <p className="flex items-baseline justify-between gap-4">
            <span className="text-muted">{t('پیشرفت', 'Progress')}</span>
            <b className="tabular-nums text-fg">{progressWords(removal, t)}</b>
          </p>
          <div aria-hidden className="h-2 overflow-hidden rounded-pill bg-surface-raised">
            <div
              className="h-full rounded-pill bg-brand"
              style={{ inlineSize: `${share * 100}%` }}
            />
          </div>
        </div>
        {running && (
          <>
            {held !== null && (
              <p className="font-bold text-warning">{t.or(HELD_WORDS[held], held)}</p>
            )}
            <p className="max-w-measure text-muted">
              {t(
                'خودش پیش می‌رود؛ می‌توانید این صفحه را ببندید. هر ده دقیقه یک بار هم دوباره سراغش می‌رود.',
                'It goes on by itself; you may close this page. It is also taken up again every ten minutes.',
              )}
            </p>
          </>
        )}
        {gone > 0 && (
          <details>
            <summary className={`${LINK} cursor-pointer`}>
              {t('آن‌چه رفته است', 'What has gone')}
            </summary>
            <dl className="flex flex-col">
              {removedOf(removal.gone).map(([key, count]) => (
                <div
                  key={key}
                  className="flex items-baseline justify-between gap-4 border-t border-default py-1.5"
                >
                  <dt className="text-fg">{t.or(REMOVED_WORDS[key], key)}</dt>
                  <dd className="tabular-nums text-fg">{t.n(count)}</dd>
                </div>
              ))}
            </dl>
          </details>
        )}
        {may && (
          <div className="flex flex-wrap gap-2">
            <SiteChange offer={giveUpOffer(t)} />
          </div>
        )}
      </div>
    </Card>
  );
}

/** At the head of the crew's page while one runs: why all of them stand still. */
export function RemovalUnderWay({ removal }: { removal: ConsoleCrewRemoval }) {
  const t = useT();
  const { held } = removal;
  return (
    <section
      aria-label={t(CREW_REMOVAL_TITLE)}
      className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-card border-2 border-warning bg-surface p-4 text-sm"
    >
      <p className="min-w-0 flex-1 basis-60 text-fg">
        <b>{t(STATES.running)}</b> ({progressWords(removal, t)})
        {held !== null && (
          <span className="block text-warning">{t.or(HELD_WORDS[held], held)}</span>
        )}
      </p>
      <Link href={CREW_REMOVAL_PATH} className={LINK}>
        {t('دیدن وضعش', 'See how it stands')}
      </Link>
    </section>
  );
}

/** At the foot of the crew's page: that all of it can be taken away, and where. */
export function RemovalOffered() {
  const t = useT();
  return (
    <Card title={t(CREW_REMOVAL_TITLE)}>
      <p className="max-w-measure text-sm text-fg">
        {t(
          'هر چه ربات‌ها کرده‌اند را می‌شود از سایت برداشت، با حساب‌هایشان یا بی آن. اول پیش‌نمایش است و بعد تأیید.',
          'Everything the robots did can be taken off the site, with their accounts or without. The preview comes first, and then the confirmation.',
        )}{' '}
        {t(CREW_REMOVAL_NOTE)}
      </p>
      <Link href={CREW_REMOVAL_PATH} className={LINK}>
        {t('رفتن به برچیدن', 'Go to the removal')}
      </Link>
    </Card>
  );
}
