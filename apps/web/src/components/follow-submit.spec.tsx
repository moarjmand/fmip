import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FollowSubmit } from './follow-submit';

/** The follow button, one shape on every page (T-2296, D-582). */
describe('FollowSubmit', () => {
  const draw = (props: Partial<Parameters<typeof FollowSubmit>[0]> = {}) =>
    renderToStaticMarkup(<FollowSubmit locale="en" followed={false} {...props} />);
  const said = (html: string) => html.replace(/<[^>]+>/g, '');

  it('is a bell and "Follow", then a check and "Following" that says what a press does', () => {
    expect(said(draw())).toBe('Follow');
    expect(said(draw({ followed: true }))).toBe('Following · Stop following');
    expect(said(draw({ followed: true, locale: 'fa' }))).toBe('دنبال می‌کنید · لغو دنبال کردن');
    const icon = (html: string) => /<svg[^]*?<\/svg>/.exec(html)?.[0];
    expect(icon(draw())).not.toBe(icon(draw({ followed: true })));
    expect(draw()).toContain('type="submit"');
  });

  it('names what it follows for a screen reader, and takes longer words before it is followed', () => {
    expect(draw({ name: 'Liverpool' })).toContain('<span class="sr-only"> Liverpool</span>');
    expect(said(draw({ children: 'Follow this match' }))).toBe('Follow this match');
    expect(said(draw({ followed: true, children: 'Follow this match' }))).toContain('Following');
  });

  it('is the view’s one filled button only while there is something to follow', () => {
    expect(draw({ primary: true })).toContain('bg-brand');
    expect(draw({ primary: true, followed: true })).not.toContain('bg-brand');
  });

  it('is the button of every follow form', () => {
    const forms = readdirSync(__dirname)
      .filter((file) => file.endsWith('.tsx') && !file.endsWith('.spec.tsx'))
      .filter((file) =>
        /\bfollowAction\b|storyFollowAction/.test(readFileSync(join(__dirname, file), 'utf8')),
      );
    expect(forms.length).toBeGreaterThan(5);
    for (const file of forms)
      expect(readFileSync(join(__dirname, file), 'utf8'), file).toContain('<FollowSubmit');
  });
});
