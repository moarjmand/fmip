import { useT } from '#console-t';
import { ConsoleLink as Link } from '@/app/console/console-link';
import { CREW_PATH, CREW_TITLE, PREDICTORS_TITLE } from './crew-words';
import { ROBOTS_PATH } from './robot-words';

/** The site's two kinds of robot (T-2465): the twelve that predict, and the crew that uses the site. */
export function RobotsTabs({ current }: { current: 'predictors' | 'crew' }) {
  const t = useT();
  const tabs = [
    ['predictors', ROBOTS_PATH, PREDICTORS_TITLE],
    ['crew', CREW_PATH, CREW_TITLE],
  ] as const;
  return (
    <nav aria-label={t('دو نوع ربات سایت', 'The site’s two kinds of robot')}>
      <ul className="flex flex-wrap gap-1.5">
        {tabs.map(([key, href, words]) => (
          <li key={key}>
            <Link
              href={href}
              aria-current={current === key ? 'page' : undefined}
              className={`inline-flex min-h-touch items-center whitespace-nowrap rounded-pill border px-4 text-sm font-bold ${
                current === key
                  ? 'border-fg bg-fg text-canvas'
                  : 'border-default text-muted hover:border-strong hover:text-fg'
              }`}
            >
              {t(words)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
