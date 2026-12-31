import { Translated } from '@/components/translated';

/**
 * The robots beside a count of people (T-2472, D-658 point 3): ", 3 robots".
 * Never one sum, and nothing at all where there is none.
 */
export function RobotsBeside({
  locale,
  count,
  message = 'counts.robots',
}: {
  locale: string;
  count: number | null;
  message?: 'counts.robots' | 'counts.robotVotes';
}) {
  if (count === null || count === 0) return null;
  return (
    <span data-testid="robots-beside">
      <Translated locale={locale} message="counts.comma" />
      <Translated locale={locale} message={message} count={count} />
    </span>
  );
}
