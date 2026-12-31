import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { isRobotMember } from '@fmip/contracts';
import { LOCALES } from '@/i18n/locales';
import { EN, t } from '@/i18n/messages';
import { memberHandle, memberName, memberProfileHref } from '@/lib/member-name';
import { MemberName } from './member-name';
import { withHandles, writtenDirection } from './member-words';

/** One of the site's robots is told from a person wherever it is named (T-2365, D-610). */
const ROBOTS = JSON.parse(
  readFileSync(join(__dirname, '../../../../packages/db/scripts/data/robots.json'), 'utf8'),
) as { name: string; display_name: string; display_name_fa: string }[];
const CREW = JSON.parse(
  readFileSync(join(__dirname, '../../../../packages/db/scripts/data/crew.json'), 'utf8'),
) as { name: string; display_name: string; display_name_fa: string }[];
/** Every robot by its username, with the two names it was made with. */
const ALL = [
  ...ROBOTS.map((robot) => ({ ...robot, username: `agent-${robot.name}` })),
  ...CREW.map((robot) => ({ ...robot, username: `agent-crew-${robot.name}` })),
];
const FORM = { username: 'agent-form', display_name: 'Agent Form' };

const html = (locale: string, member: { username: string; display_name?: string }, link = false) =>
  renderToStaticMarkup(<MemberName locale={locale} member={member} link={link} className="c" />);

describe('a robot is known by its username', () => {
  it('and no person is', () => {
    expect(ROBOTS).toHaveLength(12);
    expect(CREW).toHaveLength(20);
    for (const { username } of ALL) expect(isRobotMember(username), username).toBe(true);
    for (const name of [
      'agent',
      'agent_form',
      'agent7',
      'ada',
      'deleted_0123456789ab',
      'agent-',
      '',
    ])
      expect(isRobotMember(name), name).toBe(false);
  });
});

describe('its name', () => {
  it('is the one it was made with, in English and in Persian, and a name in every language', () => {
    for (const robot of ALL) {
      const member = { username: robot.username };
      expect(memberName('en', member)).toBe(robot.display_name);
      expect(memberName('fa', member)).toBe(robot.display_name_fa);
      for (const locale of LOCALES) expect(memberName(locale, member), locale).not.toMatch(/^@|^$/);
    }
  });

  it('says what it is by itself, for a title or a line where no label fits', () => {
    for (const { display_name, display_name_fa } of ALL) {
      expect(display_name).toMatch(/^Agent /);
      expect(display_name_fa).toMatch(/^ربات /);
    }
  });

  it('is the stored one for a robot the pages do not know yet', () => {
    expect(memberName('fa', { username: 'agent-new', display_name: 'Agent New' })).toBe(
      'Agent New',
    );
    expect(memberName('fa', { username: 'agent-new' })).toBe('@agent-new');
    expect(html('en', { username: 'agent-new' })).toContain(EN['robot.label']);
  });
});

describe('a robot that was removed', () => {
  it('has the word for it in the reader’s language, the label, no handle and no page', () => {
    // What a removal leaves where a person's conversation still names it (D-658 point 9).
    const gone = { username: 'agent-crew-gone-0a1b2c3d', display_name: 'Removed agent' };
    expect(memberName('fa', gone)).toBe('ربات حذف‌شده');
    expect(html('fa', gone, true)).not.toContain('href');
    expect(html('en', gone, true).replace(/<[^>]+>/g, '')).toBe('Removed agent Robot');
    expect(memberHandle(gone.username)).toBeNull();
    expect(memberProfileHref('en', gone.username)).toBeNull();
    // No robot of ours can be taken for one.
    for (const { username } of ALL) expect(memberProfileHref('en', username)).not.toBeNull();
  });
});

describe('the label', () => {
  it('stands in words beside the name, in the reader’s language', () => {
    expect(html('en', FORM).replace(/<[^>]+>/g, '')).toBe('Agent Form Robot');
    expect(html('fa', FORM).replace(/<[^>]+>/g, '')).toBe(`ربات فرم ${t('fa', 'robot.label')}`);
    expect(html('en', { username: FORM.username })).toContain('data-member="robot"');
  });

  it('is outside the link, which is the name alone', () => {
    const linked = html('fa', FORM, true);
    expect(linked).toContain('href="/fa/u/agent-form"');
    expect(/<a [^>]*>(.*?)<\/a>/.exec(linked)?.[1]).toBe('<bdi>ربات فرم</bdi>');
  });

  it('is on no person, whatever they call themselves', () => {
    for (const member of [
      { username: 'ada', display_name: 'Agent Form' },
      { username: 'agent_form' },
    ])
      expect(html('en', member)).not.toMatch(/data-member|Robot/);
  });
});

describe('its handle', () => {
  it('is whole in a member’s words, on a Persian page too', () => {
    const said = renderToStaticMarkup(
      <>{withHandles('با @agent-fresh-legs موافقم، @sara_goal نه')}</>,
    );
    expect(said).toContain('<bdi dir="ltr">@agent-fresh-legs</bdi>');
    expect(said).toContain('<bdi dir="ltr">@sara_goal</bdi>');
    expect(writtenDirection('@agent-fresh-legs ممنون')).toBe('rtl');
    expect(renderToStaticMarkup(<>{withHandles('ask @agent- or @agent')}</>)).toContain(
      '@agent</bdi>- or',
    );
  });

  it('opens its page', () => {
    expect(memberHandle('agent-form')).toBe('@agent-form');
    expect(memberProfileHref('en', 'agent-form')).toBe('/en/u/agent-form');
  });
});
