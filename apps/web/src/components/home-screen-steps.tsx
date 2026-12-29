import { MessageText } from '@/components/message-text';
import type { Message } from '@/i18n/messages';
import type { HOME_SCREEN_KEYS } from '@/lib/notification-messages';

/**
 * How an iPhone or iPad gets alerts (T-2422, D-652): the site goes on the home
 * screen, and alerts are turned on from there. Three steps, in the words of
 * the phone's own menus. Drawn where `homeScreenWouldHelp` says so: beside a
 * follow (`PushOffer`) and in Settings, Notifications (`PushToggle`).
 */
export function HomeScreenSteps({
  messages,
}: {
  messages: Record<(typeof HOME_SCREEN_KEYS)[number], Message>;
}) {
  return (
    <div className="flex flex-col gap-2 text-sm" data-testid="home-screen-steps">
      <p className="text-muted">
        <MessageText message={messages['homeScreen.why']} />
      </p>
      <ol className="flex list-decimal flex-col gap-1 ps-5 [&:lang(fa)]:[list-style-type:persian]">
        <li>
          <MessageText message={messages['homeScreen.share']} />
        </li>
        <li>
          <MessageText message={messages['homeScreen.add']} />
        </li>
        <li>
          <MessageText message={messages['homeScreen.open']} />
        </li>
      </ol>
    </div>
  );
}
