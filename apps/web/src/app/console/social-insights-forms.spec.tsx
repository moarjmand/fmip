import type { SocialExperimentResult, SocialInsightsView } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CONSOLE_T, type ConsoleLang } from '@/lib/console-lang';
import {
  EXPERIMENTS,
  INSIGHTS,
  INSIGHTS_EMPTY,
  POSTS,
  insightPost,
} from './social-insights.fixture';
import { Experiments, Followers, PostMarks, ReadingControl } from './social-insights-forms';
import { RESULT_NAME, resultWords } from './social-insights-forms-words';

const lang = vi.hoisted(() => ({ now: 'en' as ConsoleLang }));
vi.mock('#console-t', async () => {
  const { CONSOLE_T: made } = await import('@/lib/console-lang');
  return { useT: () => made[lang.now], useWordedNow: () => true };
});
vi.mock('@/lib/social-insights-actions', () => {
  const action = async () => ({ error: null, done: null });
  return {
    markSocialPost: action,
    unmarkSocialPost: action,
    startSocialExperiment: action,
    endSocialExperiment: action,
    countSocialFollowers: action,
    setSocialReading: action,
    deleteSocialReadings: action,
  };
});

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ');
const render = renderToStaticMarkup;
/** The control of a name, as it is written. */
const control = (html: string, name: string) =>
  new RegExp(`<(?:input|select|textarea)\\b[^>]*\\bname="${name}"[^>]*>`).exec(html)?.[0] ?? '';

beforeEach(() => {
  lang.now = 'en';
});

describe('what a person writes down about the posts (T-2335, D-602)', () => {
  it('opens a mark with the reader’s own choice, and shows everybody’s', () => {
    const html = render(<PostMarks post={POSTS[0]!} />);
    expect(text(html)).toContain('Good What the post says');
    expect(text(html)).toContain('Weak How it reads on a phone');
    expect(html).toMatch(/<input[^>]*checked=""[^>]*value="good"/);
    expect(html).toMatch(/<option value="angle" selected="">/);
    expect(text(html)).toContain('Take my mark back');
    // Nobody marked this one: nothing is chosen for the reader, and there is nothing to take back.
    const fresh = render(<PostMarks post={insightPost(2, 3)} />);
    expect(fresh).not.toContain('checked=""');
    expect(text(fresh)).not.toContain('Take my mark back');
  });

  it('starts an experiment tomorrow at the earliest, on a network that has none open', () => {
    const none: SocialInsightsView = { ...INSIGHTS, experiments: [] };
    const html = render(<Experiments view={none} />);
    expect(control(html, 'from')).toContain('min="2026-12-28"');
    expect(control(html, 'from')).toContain('value="2026-12-28"');
    expect(control(html, 'until')).toContain('min="2027-01-03"');
    const one = render(<Experiments view={{ ...INSIGHTS, experiments: [EXPERIMENTS[0]!] }} />);
    expect(one).toContain('<option value="x"');
    expect(one).not.toContain('<option value="instagram"');
    // Both have one open: the form is not there, and why is said.
    const both = render(<Experiments view={INSIGHTS} />);
    expect(control(both, 'title')).toBe('');
    expect(text(both)).toContain('Each network has an open experiment');
  });

  it('asks for the conclusion when its posts can be read, without counts or names in it', () => {
    const due = render(<Experiments view={{ ...INSIGHTS, experiments: [EXPERIMENTS[0]!] }} />);
    expect(due).toContain('<details open="">');
    expect(text(due)).toContain('Write it in words, without counts or names');
    const planned = render(<Experiments view={{ ...INSIGHTS, experiments: [EXPERIMENTS[1]!] }} />);
    expect(planned).not.toContain('<details open="">');
    expect(text(planned)).toContain('End it before its time');
    const ended = render(<Experiments view={{ ...INSIGHTS, experiments: [EXPERIMENTS[2]!] }} />);
    expect(control(ended, 'conclusion')).toBe('');
    expect(ended).toContain('شبکه عددی نداد');
  });

  it('says of a result what its posts allow, and never "because of"', () => {
    const [up, , uncounted] = EXPERIMENTS.map((e) => e.result);
    const said = resultWords(up!, CONSOLE_T.en);
    expect(said).toBe(
      'Before: 12 posts (1 with no seventh-day count), middle 60; in those days: 14 posts, middle 90. ' +
        'The middle became 1.5 times what it was. This is “after” the change, not surely “because of” it: ' +
        'the two sides also differ in time of day, competition.',
    );
    // Ten went out and none has a count: that is not "too few posts".
    expect(resultWords(uncounted!, CONSOLE_T.en)).toBe(
      'Before: 9 posts (9 with no seventh-day count); in those days: 10 posts (10 with no seventh-day count). ' +
        'These posts went out, but the network gave no count for them or it was not read in time, so nothing can be said.',
    );
  });

  it('has words for every state of a result in both languages', () => {
    const base: object = EXPERIMENTS[0]!.result;
    for (const state of Object.keys(RESULT_NAME) as SocialExperimentResult['state'][]) {
      const result = { ...base, state, from: '2026-12-30T00:00:00Z' } as SocialExperimentResult;
      for (const t of [CONSOLE_T.fa, CONSOLE_T.en]) {
        expect(resultWords(result, t).length, `${state} ${t.lang}`).toBeGreaterThan(20);
        expect(resultWords(result, t)).not.toMatch(/undefined|null|NaN/);
      }
    }
  });

  it('shows how the followers changed, and says when none were ever written', () => {
    const html = text(render(<Followers view={INSIGHTS} />));
    expect(html).toMatch(/129 -2 .*131 \+13 .*118 —/);
    expect(html).toContain('X Not written down yet');
    expect(control(render(<Followers view={INSIGHTS} />), 'day')).toContain('max="2026-12-27"');
  });

  it('turns reading on with a reason, and deletes only with the box ticked', () => {
    const off = render(<ReadingControl view={INSIGHTS_EMPTY} />);
    expect(control(off, 'on')).toContain('value="true"');
    expect(control(off, 'reason')).toContain('required');
    // Nothing was read, so there is nothing to delete.
    expect(control(off, 'sure')).toBe('');
    const on = render(<ReadingControl view={INSIGHTS} />);
    expect(control(on, 'on')).toContain('value="false"');
    expect(control(on, 'sure')).toContain('required');
    expect(text(on)).toContain('it cannot be undone');
  });

  it('gives every field a name a screen reader says', () => {
    for (const now of ['fa', 'en'] as const) {
      lang.now = now;
      const html = [
        <ReadingControl key="r" view={INSIGHTS} />,
        <PostMarks key="p" post={POSTS[0]!} />,
        <Experiments key="e" view={{ ...INSIGHTS, experiments: [] }} />,
        <Followers key="f" view={INSIGHTS} />,
      ]
        .map((part) => render(part))
        .join('');
      const inLabels = [...html.matchAll(/<label\b[\s\S]*?<\/label>/g)].map(([label]) => label);
      const fields = [...html.matchAll(/<(?:input|select|textarea)\b[^>]*>/g)]
        .map(([field]) => field)
        .filter((field) => !field.includes('type="hidden"'));
      expect(fields.length).toBeGreaterThan(12);
      for (const field of fields) {
        expect(
          inLabels.some((label) => label.includes(field)),
          field,
        ).toBe(true);
      }
    }
  });
});
