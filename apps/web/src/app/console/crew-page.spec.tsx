import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { ConsoleCrewMember } from '@fmip/contracts';
import { CONSOLE_CREW_REMOVING } from '@fmip/contracts/console';
import type * as ReactModule from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConsoleLang } from '@/lib/console-lang';
import {
  CREW,
  CREW_ACTS_DONE,
  CREW_DATA,
  CREW_TROUBLES,
  crewActsAnswer,
  crewAnswer,
  crewContactsAnswer,
  crewMemberAnswer,
} from './crew.fixture';
import { CREW_ACTS, CREW_HABITS, CREW_LEANS, CREW_MISSIONS, CREW_REASONS } from './crew-words';
import { ConsoleLangProvider } from './lang-context';
import type { SiteChangeState } from './site-offers';

/**
 * The page of the robot crew (T-2465, D-658): whether all is well, what they
 * did, what went wrong, and the list of members they speak with. Unmade,
 * unread, read-only, withheld and refused are each said.
 */

const NOTHING: SiteChangeState = { error: null, done: null, section: null, conflict: false };
const world = vi.hoisted(() => ({
  state: { error: null, done: null, section: null, conflict: false } as unknown,
  answers: {} as Record<string, unknown>,
  asked: [] as { path: string; body: unknown }[],
  read: 0,
  open: null as string | null,
}));

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('react', async (original) => {
  const react = await original<typeof ReactModule>();
  return {
    ...react,
    useActionState: () => [world.state, () => undefined, false],
    // Which form is open is pressed in a browser, and is given here.
    useState: (first: unknown) =>
      react.useState(
        first !== null && typeof first === 'object' && 'under' in first
          ? { ...first, open: world.open }
          : first,
      ),
  };
});
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined }),
  notFound: () => {
    throw new Error('NOT FOUND');
  },
  redirect: (to: string) => {
    throw new Error(`TO ${to}`);
  },
}));
vi.mock('next/cache', () => ({
  revalidatePath: () => {
    world.read += 1;
  },
}));
vi.mock('@/app/console/console-link', () => ({
  ConsoleLink: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/lib/console-base', () => ({ consoleUrl: (path: string) => Promise.resolve(path) }));
vi.mock('@/lib/console-api', () => {
  const answer = (path: string, body?: unknown) => {
    world.asked.push({ path, body });
    return Promise.resolve(world.answers[path.split('?')[0]!] ?? { ok: false, status: 0 });
  };
  return {
    consoleCall: (path: string, init: { body?: unknown } = {}) => answer(path, init.body),
    consoleCrew: () => answer('crew'),
    consoleCrewMember: (name: string) => answer(`crew/members/${name}`),
    consoleCrewActs: (query: string) => answer(`crew/acts?${query}`),
    consoleCrewContacts: () => answer('crew/contacts'),
    consoleSnapshot: () => answer('snapshot'),
  };
});

const { CrewContacts, CrewOverview } = await import('./crew-page');
const { CrewJournal, journalQuery, journalView } = await import('./crew-journal');
const { changeCrew } = await import('@/lib/console-crew-actions');
const { default: Overview } = await import('./(app)/robots/crew/page');
const { default: Member } = await import('./(app)/robots/crew/[name]/page');
const { default: Journal } = await import('./(app)/robots/crew/journal/page');
const { default: Contacts } = await import('./(app)/robots/crew/contacts/page');

const draw = (page: ReactNode, lang: ConsoleLang = 'fa') =>
  renderToStaticMarkup(<ConsoleLangProvider lang={lang}>{page}</ConsoleLangProvider>);
const text = (html: string): string =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const buttons = (html: string): string[] =>
  [...html.matchAll(/<button[^>]*aria-expanded[^>]*>(.*?)<\/button>/g)].map((m) => text(m[1]!));
const overview = (over: Parameters<typeof crewAnswer>[0] = {}, lang: ConsoleLang = 'fa') =>
  draw(<CrewOverview data={crewAnswer(over)} />, lang);
const verdict = (over: Parameters<typeof crewAnswer>[0]) =>
  text(/<h2 id="crew-verdict".*?<\/p>/s.exec(overview(over))?.[0] ?? '');
const all = (over: Partial<ConsoleCrewMember>) => CREW.map((one) => ({ ...one, ...over }));
const ok = (data: unknown) => ({ ok: true, status: 200, data });
const asked = (over: Record<string, string> = {}) => Promise.resolve(over);
const WHOLE = { outcome: null, said: false, act: null, page: 1 };
const journal = (over: Parameters<typeof crewActsAnswer>[0] = {}, lang: ConsoleLang = 'fa') =>
  draw(<CrewJournal data={crewActsAnswer(over)} view={WHOLE} path="/x" />, lang);

beforeEach(() => {
  world.open = null;
  world.state = NOTHING;
  world.answers = {};
  world.asked = [];
  world.read = 0;
});

describe('the words of the crew (T-2465)', () => {
  const INTERNAL = join(import.meta.dirname, '../../../../api/src/modules/crew/internal');
  const read = (file: string) => readFileSync(join(INTERNAL, file), 'utf8');
  const quoted = (source: string) => [...source.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);

  it('has words for every act, trait and mission', () => {
    const acts = [
      .../ACTS = \{(.*?)\n\}/s.exec(read('plan.ts'))![1]!.matchAll(/^ {2}([a-z_]+):/gm),
    ].map((m) => m[1]!);
    expect(Object.keys(CREW_ACTS).sort()).toEqual(acts.sort());
    const list = (name: string) =>
      quoted(new RegExp(`${name} = \\[(.*?)\\]`, 's').exec(read('persona.ts'))![1]!);
    expect(Object.keys(CREW_MISSIONS).sort()).toEqual(list('MISSIONS').sort());
    expect(Object.keys(CREW_LEANS).sort()).toEqual(list('LEANS').sort());
    expect(Object.keys(CREW_HABITS).sort()).toEqual(list('HABITS').sort());
  });

  it('has words for every reason an act is not done, and for every text refused', () => {
    const acts = readdirSync(join(INTERNAL, 'acts')).filter((file) => !file.endsWith('.spec.ts'));
    const skips = [...acts.map((file) => `acts/${file}`), 'rules.ts', 'writer.ts', 'plan.ts']
      .map(read)
      .flatMap((source) =>
        [...source.matchAll(/\bskip(?:: | = )[^;\n]*/g)].flatMap((found) => quoted(found[0])),
      );
    expect(new Set(skips).size).toBeGreaterThan(20);
    const refusals = quoted(/WordsRefusal =(.*?);/s.exec(read('words.ts'))![1]!);
    expect(refusals).toHaveLength(14);
    expect(
      [...skips, ...refusals.map((one) => `words_${one}`)].filter(
        (code) => !Object.hasOwn(CREW_REASONS, code),
      ),
    ).toEqual([]);
  });
});

describe('a crew that is on and does nothing (T-2465 review)', () => {
  const now = Date.parse(crewAnswer().generated_at);
  const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  const all = (over: object) =>
    crewAnswer().members.map((one) => ({ ...one, acting: true, ...over }));

  it('is never called well: its acts are past their hour', () => {
    const late = { next: { act: 'predict', at: ago(9 * 60) }, last_act_at: ago(30 * 60) };
    expect(verdict({ members: all(late) })).toContain('هیچ کاری انجام نمی‌شود');
    // A turn that is a little behind is no standstill.
    const behind = { next: { act: 'predict', at: ago(25) }, last_act_at: ago(30) };
    expect(verdict({ members: all(behind) })).toContain('روبه‌راه است');
    // Switched on again after a night: what it left undone meanwhile is not late yet.
    expect(verdict({ members: all({ ...late, switched_at: ago(5) }) })).toContain('روبه‌راه است');
    expect(verdict({ members: all({ ...late, switched_at: ago(4 * 60) }) })).toContain(
      'هیچ کاری انجام نمی‌شود',
    );
  });

  it('nor when nothing is planned and nothing was done for longer than a night', () => {
    const none = { next: null, last_act_at: ago(30 * 60), switched_at: ago(48 * 60) };
    expect(verdict({ members: all(none) })).toContain('هیچ کاری انجام نمی‌شود');
    expect(verdict({ members: all({ ...none, last_act_at: ago(9 * 60) }) })).toContain(
      'روبه‌راه است',
    );
    // Just switched on: its first plan has not come yet.
    expect(verdict({ members: all({ ...none, switched_at: ago(5) }) })).toContain('روبه‌راه است');
  });
});

describe('the crew at a glance (T-2465)', () => {
  it('says before it is made that there is nobody, and offers nothing', () => {
    const html = overview({ members: [], made_at: null });
    expect(text(html)).toContain('هنوز ربات گروه ساخته نشده است.');
    expect(buttons(html)).toEqual([]);
  });

  it('gives the first verdict that is true', () => {
    expect(verdict({ members: all({ username: null, acting: false }) })).toContain(
      'حساب‌هایشان برداشته شده است',
    );
    const failing = { today: { done: 1, refused: 0, failed: 2, skipped: 0, waiting: 0 } };
    expect(verdict({ ...failing, members: all({ acting: false }) })).toContain('همه متوقف‌اند');
    expect(verdict(failing)).toContain('چیزی خراب شده است امروز ۲ کار خطا داد.');
    // One a restart cut off is in no list of troubles: the page points at nothing further down.
    const cut = verdict({ ...failing, troubles: [] });
    expect(cut).toContain('کاری نیمه‌تمام ماند امروز ۲ کار');
    expect(cut).not.toContain('پایین‌تر');
    expect(verdict({ members: all({ whole: false }) })).toContain(
      'برنامه‌ی بعضی‌ها خوانده نمی‌شود',
    );
    const words = { ...crewAnswer().words, stopped: 'no_calls_left' as const };
    expect(verdict({ words })).toContain('امروز دیگر چیزی نمی‌نویسند');
    expect(verdict({})).toContain('۱۹ ربات از ۲۰ روشن‌اند و امروز خطایی نبود.');
  });

  it('offers to stop those at work and to start those that are not, with what will happen', () => {
    expect(buttons(overview())).toEqual([
      'همه را متوقف کن… همه‌ی گروه',
      'همه را روشن کن… همه‌ی گروه',
    ]);
    expect(buttons(overview({ members: all({ acting: true }) }))).toHaveLength(1);
    expect(buttons(overview({ members: all({ acting: false }) }))).toEqual([
      'همه را روشن کن… همه‌ی گروه',
    ]);
    // Read alone: nothing to press, and why.
    const closed = overview({ acting: 'not_linked' });
    expect(buttons(closed)).toEqual([]);
  });

  it('names each of the twenty, and what the week broke', () => {
    const html = overview();
    for (const one of CREW_DATA) {
      expect(html).toContain(`/robots/crew/${one.name}"`);
      expect(text(html)).toContain(one.display_name_fa);
      expect(text(overview({}, 'en'))).toContain(one.display_name);
    }
    for (const words of [
      '«پاسخ در گفت‌وگوی بازی» خطا داد',
      '۳ بار · ۲ ربات',
      'سایت «دنبال کردن» را نپذیرفت',
      'دوباره که نگاه کرد آن‌جا نبود',
      'کند بود: تا ۳٫۴ ثانیه',
      '۴۰ از ۴۰۰',
      '۲ عضو در فهرست‌اند، از ۹ عضو فعال سایت.',
    ])
      expect(text(html), words).toContain(words);
    expect(html).toContain('/robots/crew/journal?act=reply_panel&amp;outcome=failed');
    expect(text(overview({ troubles: [] }))).toContain('هیچ چیز: نه خطایی');
    expect(text(html)).not.toContain('مورد اول');
    const many = Array.from({ length: 50 }, (_, at) => ({ ...CREW_TROUBLES[0]!, why: `w${at}` }));
    expect(text(overview({ troubles: many }))).toContain('فقط ۵۰ مورد اول این‌جاست.');
    // It comes first on a day something failed.
    const order = (html: string) => html.indexOf('چه چیزی خراب شد') < html.indexOf('کارهای امروز');
    expect(order(html)).toBe(false);
    expect(order(overview({ today: { ...crewAnswer().today, failed: 1 } }))).toBe(true);
  });
});

describe('the journal (T-2465)', () => {
  it('reads its view from the address, and takes the rest for the whole of it', () => {
    expect(journalView({})).toEqual(WHOLE);
    expect(journalView({ outcome: 'won', act: 'toString', page: '0', said: '1' })).toEqual(WHOLE);
    const view = journalView({ outcome: 'failed', act: 'predict', page: '2' });
    expect(view).toEqual({ outcome: 'failed', act: 'predict', page: 2, said: false });
    expect(journalQuery(view, 'rabona')).toBe('name=rabona&act=predict&outcome=failed&page=2');
  });

  it('says what each act was, how it ended, and what the reader may not see', () => {
    const html = journal();
    for (const words of [
      'نوشتن در گفت‌وگوی بازی',
      'مهاباد امشب با یک گل می‌برد.',
      'POST /panels/:id/posts · 201 · 180 ms',
      '@sample_member',
      'متن و نام‌ها را فقط حسابی می‌بیند که به مدیر سایت وصل است.',
      'برای ربات باز نیست؛ انتظارش را نداشت',
      'بازی مناسبی نبود',
      'آن‌چه نوشت و درباره‌ی چه بود، پس از یک برچیدن پاک شده است.',
      /ساعت [۰-۹:]+ ?، مهاباد/.exec(text(html))?.[0] ?? 'what it followed',
      'در نگاه دوم آن‌جا نبود',
      /برای [۰-۹]+ دی/.exec(text(html))?.[0] ?? 'no planned hour',
    ])
      expect(text(html), words).toContain(words);
    expect(text(journal({ acts: [{ ...CREW_ACTS_DONE[4]!, why: 'a_new_code' }] }))).toContain(
      'a_new_code',
    );
  });

  it('keeps an empty journal, an empty page and one not read apart', () => {
    expect(text(journal({ acts: [], total: 0 }))).toContain('هنوز چیزی نیست');
    expect(text(journal({ acts: [], total: 31, page: 4 }))).toContain('این صفحه خالی است');
    const unread = text(draw(<CrewJournal data={null} view={WHOLE} path="/x" />));
    expect(unread).toContain('نه این‌که خالی است');
    expect(unread).not.toContain('هنوز چیزی نیست');
  });
});

describe('its pages (T-2465)', () => {
  const member = (name: string, query = {}) =>
    Member({ params: Promise.resolve({ name }), searchParams: asked(query) });

  it('reads one of them with its own acts, and says when it is nobody', async () => {
    const [stopped, working] = CREW;
    world.answers = {
      [`crew/members/${working!.name}`]: ok(crewMemberAnswer(working!.name)),
      [`crew/members/${stopped!.name}`]: ok(crewMemberAnswer(stopped!.name)),
      'crew/members/nobody': { ok: false, status: 404 },
      'crew/acts': ok(crewActsAnswer()),
    };
    const html = draw(await member(working!.name, { outcome: 'failed' }));
    expect(world.asked.map((one) => one.path)).toContain(
      `crew/acts?name=${working!.name}&outcome=failed`,
    );
    expect(buttons(html)).toEqual([`متوقف کن… ${working!.display_name_fa}`]);
    for (const words of [
      CREW_DATA[1]!.voice,
      'روشن شد: ',
      'نسخه‌ی ۱ شخصیت',
      'تیم‌ها مهاباد',
      `@agent-crew-${working!.name}`,
    ])
      expect(text(html), words).toContain(words.trim());
    const other = draw(await member(stopped!.name));
    expect(text(other)).toContain('پنهان از بازدیدکننده‌ها');
    expect(buttons(other)).toEqual([`روشن کن… ${stopped!.display_name_fa}`]);
    expect(text(other)).not.toContain('تا روشن نشود');
    await expect(member('nobody')).rejects.toThrow('NOT FOUND');

    // One whose persona is not whole is there all the same, with its stop.
    const whole = crewMemberAnswer(working!.name);
    const left = { ...whole.member, whole: false, mission: '' };
    world.answers[`crew/members/${working!.name}`] = ok({ ...whole, member: left, persona: null });
    const broken = draw(await member(working!.name));
    expect(text(broken)).toContain('شخصیت ذخیره‌شده‌اش کامل نیست');
    expect(buttons(broken)).toHaveLength(1);
    // Stopped with a day planned: the number alone would say it is about to act.
    const halted = { ...whole.member, acting: false };
    world.answers[`crew/members/${working!.name}`] = ok({ ...whole, member: halted });
    expect(text(draw(await member(working!.name)))).toContain('تا روشن نشود انجام نمی‌شود');
  });

  it('shows the list of members, who left the site, and how to change it', () => {
    const html = draw(<CrewContacts data={crewContactsAnswer()} />);
    expect(text(html)).toContain('دیگر عضو فعال نیست؛ با او حرف نمی‌زنند.');
    expect(buttons(html)).toEqual([
      'افزودن عضو…',
      'از فهرست بردار… @sample_member',
      'از فهرست بردار… @former_member',
    ]);
    expect(text(draw(<CrewContacts data={crewContactsAnswer({ contacts: [] })} />))).toContain(
      'ربات‌ها فقط با هم حرف می‌زنند',
    );
    expect(
      buttons(
        draw(<CrewContacts data={crewContactsAnswer({ acting: 'not_linked', choices: null })} />),
      ),
    ).toEqual([]);
  });

  it('says on every page that it could not be read', async () => {
    for (const page of [
      await Overview(),
      await member('rabona'),
      await Contacts(),
      await Journal({ searchParams: asked() }),
    ])
      expect(draw(page)).toMatch(/role="alert"[^>]*>[^<]*خوانده نمی‌شو/);
  });

  it('names whose each act is, in the journal of them all', async () => {
    world.answers = { crew: ok(crewAnswer()), 'crew/acts': ok(crewActsAnswer()) };
    const html = draw(await Journal({ searchParams: asked({ said: 'true' }) }));
    expect(world.asked.map((one) => one.path)).toContain('crew/acts?said=true');
    expect(text(html)).toContain(`${CREW[1]!.display_name_fa} : نوشتن در گفت‌وگوی بازی`);
  });
});

describe('a change of the crew (T-2465)', () => {
  const send = (fields: Record<string, string>, more: string[] = []) => {
    const form = new FormData();
    for (const one of more) form.append('target', one);
    for (const [name, value] of Object.entries({
      reason: 'روز اول',
      section: 'crew-all',
      ...fields,
    }))
      form.set(name, value);
    return changeCrew(NOTHING, form);
  };

  it('stops at once, says what is still under way, and reads the page again', async () => {
    world.answers['crew/members/all/stop'] = ok({ changed: ['rabona', 'nutmeg'], under_way: 1 });
    const made = await send({ do: 'crew-stop', target: 'all' });
    expect(made).toMatchObject({ error: null, section: 'crew-all' });
    expect(made.done).toContain('۲ ربات متوقف شد. ۱ کار هنوز در راه است');
    expect(world.asked).toEqual([
      { path: 'crew/members/all/stop', body: { reason: expect.any(String) as string } },
    ]);
    expect(world.read).toBe(1);
    world.answers['crew/members/all/stop'] = ok({ changed: ['rabona'], under_way: null });
    expect((await send({ do: 'crew-stop', target: 'all' })).done).toContain('خوانده نشد');
  });

  it('starts what the page showed, and says when it changed meanwhile', async () => {
    world.answers['crew/members/rabona/start'] = { ok: false, status: 409, error: null };
    const seen = '2026-12-29T10:00:00.000Z';
    expect(await send({ do: 'crew-start', target: 'rabona', seen })).toMatchObject({
      conflict: true,
      done: null,
    });
    expect(world.asked[0]!.body).toMatchObject({ seen });
    expect(world.read).toBe(1);
  });

  it('says of one whose acts are being removed that it waits for that', async () => {
    world.answers['crew/members/rabona/start'] = {
      ok: false,
      status: 409,
      error: { message: CONSOLE_CREW_REMOVING },
    };
    const said = await send({
      do: 'crew-start',
      target: 'rabona',
      seen: '2026-12-29T10:00:00.000Z',
    });
    expect(said.error).toContain('دارد برچیده می‌شود');
    expect(said.conflict).toBe(false);
  });

  it('offers the members by username, and nobody to whoever may not add one', () => {
    const { choices } = crewContactsAnswer();
    world.open = 'crew-contact-add';
    const html = draw(<CrewContacts data={crewContactsAnswer()} />);
    expect(html.match(/type="checkbox"/g)).toHaveLength(2);
    expect(text(html)).toContain('@another_member عضو دیگر');
    expect(text(html)).toContain('هنوز کسی انتخاب نشده است.');
    // A handful is read at a glance; more get a field to find one by.
    expect(html).not.toContain('type="search"');
    const many = Array.from({ length: 9 }, (_, i) => ({ username: `m${i}`, display_name: 'ع' }));
    const longer = draw(
      <CrewContacts data={crewContactsAnswer({ choices: { members: many, total: 300 } })} />,
    );
    expect(longer).toContain('type="search"');
    expect(text(longer)).toContain('۹ نفر از ۳۰۰ نفر آمده‌اند.');
    expect(choices!.members).toHaveLength(2);
    const none = draw(
      <CrewContacts data={crewContactsAnswer({ choices: { members: [], total: 0 } })} />,
    );
    expect(text(none)).toContain('همه‌ی عضوهای فعال سایت در فهرست‌اند.');
    expect(buttons(none)).not.toContain('افزودن عضو…');
    // With the last choice the form is gone, and what it was refused is not.
    world.state = { ...NOTHING, error: 'یکی افزوده نشد', section: 'crew-contacts' };
    expect(
      text(
        draw(<CrewContacts data={crewContactsAnswer({ choices: { members: [], total: 0 } })} />),
      ),
    ).toContain('یکی افزوده نشد');
  });

  it('adds each of the chosen, and says what was done beside what was refused', async () => {
    const path = (name: string) => `crew/contacts/${name}/add`;
    // Without the marks that keep each name's sign in front of it.
    const plain = (words: string | null) => words?.replace(/[\u2066-\u2069]/g, '');
    for (const name of ['one', 'two', 'three'])
      world.answers[path(name)] = ok({ username: name, listed: true });
    const both = await send({ do: 'crew-contact-add' }, ['one', 'two']);
    expect(both.error).toBeNull();
    expect(both.done).toContain('\u2068@one\u2069');
    expect(plain(both.done)).toBe('@one، @two به فهرست افزوده شدند.');
    expect(world.asked.map((one) => one.path)).toEqual([path('one'), path('two')]);
    expect(world.read).toBe(1);
    world.answers[path('two')] = { ok: false, status: 409, error: null };
    const some = await send({ do: 'crew-contact-add' }, ['one', 'two', 'three']);
    expect(some).toMatchObject({ done: null, conflict: true });
    expect(plain(some.error)).toBe('@one، @three به فهرست افزوده شدند. @two از پیش در فهرست است.');
    // Past the hour's ceiling the next would be told the same.
    world.answers[path('two')] = { ok: false, status: 429, error: null };
    world.asked = [];
    const full = await send({ do: 'crew-contact-add' }, ['one', 'two', 'three']);
    expect(world.asked.map((one) => one.path)).toEqual([path('one'), path('two')]);
    expect(full).toMatchObject({ done: null, conflict: false });
    expect(plain(full.error)).toMatch(/^@one به فهرست افزوده شد\. @two: به سقف این ساعت/);
    // A reason refused is the form's, not a member's.
    world.answers[path('two')] = { ok: false, status: 400, error: { fields: { reason: 'x' } } };
    expect((await send({ do: 'crew-contact-add' }, ['two'])).error).toMatch(/^دلیل را در ۳ تا/);
    // The right taken back is the same for all; a session that ended asks for a sign-in.
    world.answers[path('two')] = { ok: false, status: 403, error: null };
    world.asked = [];
    expect((await send({ do: 'crew-contact-add' }, ['two', 'three'])).error).toContain('اجازه');
    expect(world.asked).toHaveLength(1);
    world.answers[path('two')] = { ok: false, status: 401, error: null };
    await expect(send({ do: 'crew-contact-add' }, ['two'])).rejects.toThrow('TO /login');
    // One who is no active member any more keeps the form, and the page is read again.
    world.answers[path('two')] = { ok: false, status: 404, error: null };
    world.read = 0;
    expect(await send({ do: 'crew-contact-add' }, ['two'])).toMatchObject({ conflict: false });
    expect(world.read).toBe(1);
    world.asked = [];
    expect((await send({ do: 'crew-contact-add' })).error).toContain('دست‌کم یک عضو');
    // One bad name, or more than an hour holds, and none is sent.
    expect((await send({ do: 'crew-contact-add' }, ['one', 'a b'])).error).toContain('نه ایمیل');
    const many = Array.from({ length: 21 }, (_, i) => `m${i}`);
    expect((await send({ do: 'crew-contact-add' }, many)).error).toContain('هر بار تا ۲۰ نفر');
    expect(world.asked).toEqual([]);
  });

  it('takes a username as it is read, and says why one is not put on the list', async () => {
    const path = 'crew/contacts/sample_member/add';
    const add = (target: string) => send({ do: 'crew-contact-add', target });
    world.answers[path] = ok({ username: 'sample_member', listed: true });
    expect((await add(' @sample_member ')).done).toMatch(/@sample_member\S* به فهرست افزوده شد\./);
    world.answers[path] = { ok: false, status: 409, error: null };
    expect(await add('sample_member')).toMatchObject({ conflict: true, done: null });
    world.answers[path] = { ok: false, status: 404, error: null };
    expect((await add('sample_member')).error).toMatch(/با نام کاربری \S*@sample_member\S* نیست/);
    world.asked = [];
    expect((await add('someone@example.test')).error).toContain('نه ایمیل');
    expect((await send({ do: 'crew-remove-all', target: 'all' })).error).not.toBeNull();
    expect(world.asked).toEqual([]);
  });
});
