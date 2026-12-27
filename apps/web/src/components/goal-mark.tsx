import type { MatchIncident } from '@fmip/contracts';
import { cx } from '@/components/ui/cx';

/** The kinds a goal mark draws. */
export type GoalKind = Extract<
  MatchIncident['kind'],
  'goal' | 'penalty_goal' | 'own_goal' | 'penalty_missed'
>;

const PANEL = 'M12 7.2 16.6 10.5 14.8 15.9H9.2L7.4 10.5Z';

/**
 * A goal, drawn one way wherever a match shows one (T-2295, D-581): a ball
 * for a goal and a scored penalty, the ball in broken line for an own goal,
 * a crossed ring for a missed penalty. In the ink of its place, told apart by
 * shape and never by hue. Decoration: the words beside it say the kind.
 */
export function GoalMark({ kind, className }: { kind: GoalKind; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.4}
      className={cx('shrink-0', className ?? 'size-4')}
      data-goal-mark={kind}
    >
      <circle
        cx="12"
        cy="12"
        r="10"
        fill="var(--color-surface)"
        strokeDasharray={kind === 'own_goal' ? '4.2 2.9' : undefined}
      />
      {kind === 'penalty_missed' ? (
        <path d="m8 8 8 8M16 8l-8 8" />
      ) : kind === 'own_goal' ? (
        <path d={PANEL} strokeWidth={2} />
      ) : (
        <>
          <path d={PANEL} fill="currentColor" stroke="none" />
          <path
            d="M12 7.2V2.4M16.6 10.5l4.6-1.5M14.8 15.9l2.9 3.9M9.2 15.9l-2.9 3.9M7.4 10.5 2.8 9"
            strokeWidth={2}
          />
        </>
      )}
    </svg>
  );
}
