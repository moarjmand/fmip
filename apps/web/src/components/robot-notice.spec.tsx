import type { ConversationPage } from '@fmip/contracts';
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

  const draw = (locale: string, group: boolean, authors: string[] = []): string =>
    renderToStaticMarkup(
      <RobotNotice
        locale={locale}
        page={
          {
            conversation: group
              ? { members: [], group: { slug: 'friday' } }
              : { members: who('ada', 'agent-crew-rabona'), group: null },
            messages: authors.map((author) => ({ author })),
            pinned: [],
          } as unknown as ConversationPage
        }
        room={null}
      />,
    );

  it('names the company and leads to the robots’ page', () => {
    for (const locale of ['en', 'fa']) {
      expect(draw(locale, false)).toContain('Mistral AI');
      expect(draw(locale, false)).toContain(`href="/${locale}/robots"`);
    }
  });

  it('goes by who wrote there when a group’s members could not be read', () => {
    expect(draw('en', true, ['ada', 'agent-crew-rabona'])).toContain('A robot is in this group.');
    expect(draw('en', true, ['ada', 'bo'])).toBe('');
  });
});
