import type { ConversationSummary, GroupMember } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RobotNotice, robotNotice } from './robot-notice';

const who = (...names: string[]) => names.map((username) => ({ username }));

describe('the line before the box where a robot reads (T-2482)', () => {
  it('stands in a conversation with one of the crew, and in a group one of them is in', () => {
    expect(robotNotice(who('ada', 'agent-crew-rabona'), null)).toBe('crewNotice.direct');
    expect(robotNotice([], who('ada', 'agent-crew-rabona'))).toBe('crewNotice.group');
  });

  it('is not there between people, beside a robot that never writes, or one that is gone', () => {
    expect(robotNotice(who('ada', 'bo'), null)).toBeNull();
    expect(robotNotice([], who('ada', 'bo'))).toBeNull();
    expect(robotNotice(who('ada', 'agent-form'), null)).toBeNull();
    expect(robotNotice(who('ada', 'agent-crew-gone-1a2b3c4d'), null)).toBeNull();
  });

  it('names the company, leads to the robots’ page, and goes with the box', () => {
    const draw = (locale: string, left = false): string =>
      renderToStaticMarkup(
        <RobotNotice
          locale={locale}
          conversation={
            { members: who('ada', 'agent-crew-rabona'), left } as unknown as ConversationSummary
          }
          room={null as GroupMember[] | null}
        />,
      );
    for (const locale of ['en', 'fa']) {
      expect(draw(locale)).toContain('Mistral AI');
      expect(draw(locale)).toContain(`href="/${locale}/robots"`);
    }
    expect(draw('en', true)).toBe('');
  });
});
