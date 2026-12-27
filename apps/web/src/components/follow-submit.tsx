import type { ReactNode } from 'react';
import { Translated } from '@/components/translated';
import { Button, type ButtonSize } from '@/components/ui';
import { Icon } from '@/components/ui/icons';

/**
 * The follow button, one shape wherever a member follows something (T-2296,
 * D-582): a bell and "Follow"; once followed, in the same place and size, a
 * check and "Following", which stops it when pressed again. The state is a
 * word and an icon, never a colour, and what a second press does is part of
 * the button's name. The form around it, its action and its hidden fields
 * stay the caller's, so it works without a script.
 */
export function FollowSubmit({
  locale,
  followed,
  name,
  primary = false,
  size = 'md',
  className,
  testId,
  children,
}: {
  locale: string;
  followed: boolean;
  /** What is followed, for a screen reader, where more than one button stands on the page. */
  name?: string;
  /** The one thing its view is for; a followed one is never that. */
  primary?: boolean;
  size?: Extract<ButtonSize, 'sm' | 'md'>;
  className?: string;
  testId?: string;
  /** The words before it is followed, when "Follow" alone does not say enough. */
  children?: ReactNode;
}) {
  return (
    <Button
      type="submit"
      variant={primary && !followed ? 'primary' : 'secondary'}
      size={size}
      className={className}
      data-testid={testId}
      data-followed={followed}
    >
      <span className="inline-flex items-center gap-1.5">
        <Icon name={followed ? 'check' : 'bell'} size={size === 'md' ? 18 : 16} />
        <span>
          {followed ? (
            <Translated locale={locale} message="story.follow.following" />
          ) : (
            (children ?? <Translated locale={locale} message="competitionPage.follow.start" />)
          )}
        </span>
      </span>
      {followed && (
        <span className="sr-only">
          {' · '}
          <Translated locale={locale} message="competitionPage.follow.stop" />
        </span>
      )}
      {name !== undefined && <span className="sr-only"> {name}</span>}
    </Button>
  );
}
