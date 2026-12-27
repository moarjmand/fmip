import type { NewsImage, NewsStoryCard } from '@fmip/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NewsStory, type NewsStoryVariant } from './news-story';

/**
 * One story on the news front page (T-1570; T-1613, D-284). The publisher's
 * headline and summary carry the story's language and their own direction,
 * so an English story on `/fa` reads left to right with its full stop at its
 * end; the reader's own words around them keep the page's language. Every
 * shape says the source and the time, files the story under its clubs with
 * their crests, links each to its page by id, and gives its links a touch
 * target on a phone. A photo is always credited; without one the picture is
 * the designed panel, never a stand-in photo.
 */

const NOW = '2026-10-26T00:10:00.000Z';
const LIVERPOOL = '00000000-0000-4000-8000-000000000601';
const CREST = `/api/media/crest/${LIVERPOOL}/abcdef123456.png`;

const card: NewsStoryCard = {
  story_id: '00000000-0000-4000-8000-000000000001',
  article_id: '00000000-0000-4000-8000-000000000101',
  headline: 'Howe open to talks',
  summary: 'Eddie Howe is open to talks, plus more.',
  byline: null,
  language: 'en-US',
  origin: 'publisher',
  review_state: null,
  published_at: '2026-10-25T21:10:00.000Z',
  fetched_at: '2026-10-25T21:35:00.000Z',
  url: 'https://example.org/1',
  source: { id: 's', name: 'Yahoo Sports', homepage_url: 'https://example.org', rights: 'summary' },
  entities: [
    {
      entity_type: 'fixture',
      entity_id: '00000000-0000-4000-8000-000000000901',
      name: null,
      localised_name: null,
    },
    {
      entity_type: 'team',
      entity_id: LIVERPOOL,
      name: 'Liverpool',
      localised_name: 'لیورپول',
      media: { coverage: 'available', url: CREST },
    },
  ],
  other_reports: 2,
  type: { coverage: 'not_supplied', data: null, last_updated_at: null },
  discussion: null,
  debate: null,
  breaking: null,
} as NewsStoryCard;

const PHOTO: NewsImage = {
  url: '/media/news/0b6f9c1e-3a52-4e0c-9d7a-1f2e3d4c5b6a.jpg',
  credit: 'Tehran Times / Mehr News Agency',
  licence: 'cc-by-4.0',
  licence_url: 'https://creativecommons.org/licenses/by/4.0/',
  width: 1200,
  height: 800,
};

const PHYSICAL = /\b(?:m|p|border|rounded)-?[lr]-|\b(?:left|right)-\d|text-(?:left|right)\b/;
const VARIANTS: NewsStoryVariant[] = ['lead', 'row'];

const render = (variant: NewsStoryVariant, over: Partial<NewsStoryCard> = {}, locale = 'fa') =>
  renderToStaticMarkup(
    <NewsStory
      card={{ ...card, ...over }}
      locale={locale}
      timeZone="UTC"
      now={NOW}
      variant={variant}
    />,
  );
const srcs = (markup: string) =>
  [...markup.matchAll(/<img [^>]*src="([^"]*)"/g)].map((m) => m[1] ?? '');

describe('a story on the news page', () => {
  const html = render('lead');

  it("marks the publisher's words with their language and direction, not the whole card", () => {
    expect(html).toMatch(/<article [^>]*data-testid="story"/);
    expect(html).not.toMatch(/<article [^>]*lang=/);
    // The heading alone says the direction: `dir="auto"` skips a child that has its own.
    expect(html).toMatch(/<h2 dir="auto"[^>]*><a [^>]*lang="en-US"[^>]*data-testid="story-link"/);
    expect(html).not.toMatch(/<a [^>]*dir="auto"/);
    expect(html).toMatch(/<p [^>]*lang="en-US" dir="auto" data-testid="story-summary">/);
  });

  it('gives its links a touch target on a phone', () => {
    expect(html).toMatch(/data-testid="story-more"><a [^>]*class="[^"]*min-h-touch[^"]*md:min-h-6/);
    expect(html).toMatch(
      /<a [^>]*class="[^"]*min-h-touch[^"]*"[^>]*data-testid="story-tag"[^>]*>.*?<bdi>لیورپول<\/bdi>/,
    );
  });
});

describe('the two shapes (T-1613, D-284; T-2297, D-583)', () => {
  for (const variant of VARIANTS) {
    it(`${variant}: the source and the time, the story filed under its club with its crest`, () => {
      const out = render(variant, {}, 'en');
      expect(out).toContain(`data-variant="${variant}"`);
      expect(out).toMatch(/data-testid="story-source"[^>]*>.*Yahoo Sports/);
      // Three hours before the page's clock: said as an age, the full time on hover.
      expect(out).toMatch(
        /<time dateTime="2026-10-25T21:10:00.000Z" title="[^"]+">3 hr ago<\/time>/,
      );
      expect(out).toContain(`href="/en/team/${LIVERPOOL}"`);
      expect(out).toMatch(/data-testid="story-tag" data-type="team"/);
      // Clubs before the match, whatever order the API gave.
      expect(out.indexOf('data-type="team"')).toBeLessThan(out.indexOf('data-type="fixture"'));
      expect(out).not.toMatch(PHYSICAL);
    });

    it(`${variant}: without a photo, its crest -- the panel on the lead only, no stand-in photo`, () => {
      const out = render(variant);
      expect(out.includes('data-testid="news-panel"')).toBe(variant === 'lead');
      expect(out.includes('data-testid="news-marks"')).toBe(variant === 'row');
      expect(out).not.toContain('data-testid="news-image"');
      expect(out).not.toContain('data-testid="news-image-credit"');
      expect(srcs(out).every((src) => src.startsWith('/api/media/'))).toBe(true);
    });

    it(`${variant}: with a licensed photo, the photo and its credit, once`, () => {
      const out = render(variant, { image: PHOTO });
      expect(srcs(out)).toContain(PHOTO.url);
      expect(out).not.toContain('data-testid="news-panel"');
      expect(out.match(/data-testid="news-image-credit"/g)).toHaveLength(1);
      expect(out).toContain('>CC BY 4.0</a>');
    });
  }

  it('says the date, not an age, for a story more than a day old', () => {
    const out = render('row', { published_at: '2026-10-20T09:00:00.000Z' }, 'en');
    expect(out).toMatch(/<time dateTime="2026-10-20T09:00:00.000Z"[^>]*>20 Oct<\/time>/);
  });

  it('says a publisher gave no time, never the fetch time', () => {
    const out = render('row', { published_at: null }, 'en');
    expect(out).not.toContain('<time');
    expect(out).toContain('time not given by the publisher');
  });

  it('loads only the lead at once', () => {
    expect(render('lead', { image: PHOTO })).toContain('loading="eager"');
    expect(render('row', { image: PHOTO })).toContain('loading="lazy"');
  });

  it('heads the lead at h2, a row at h3', () => {
    expect(render('lead')).toMatch(/<h2[^>]*><a [^>]*data-testid="story-link"/);
    expect(render('row')).toMatch(/<h3[^>]*><a [^>]*data-testid="story-link"/);
  });

  it('keeps a row short: no summary, and what it is filed under named in its line, not in chips', () => {
    const out = render('row', {}, 'en');
    expect(out).not.toContain('data-testid="story-summary"');
    expect(out).not.toContain('data-testid="story-entities"');
    // Each name a link of at least 24px, inside the source's line.
    expect(out).toMatch(
      /data-testid="story-source".*<a [^>]*class="[^"]*min-h-6[^"]*"[^>]*data-testid="story-tag"/,
    );
    expect(out).toMatch(
      /<a [^>]*data-testid="story-others"[^>]*href="\/en\/news\/story\/00000000-0000-4000-8000-000000000001"/,
    );
  });

  it("carries the editor's breaking note and the story type where there is one", () => {
    const out = render(
      'row',
      {
        breaking: { note: 'Signed', marked_at: NOW, ends_at: NOW },
        type: {
          coverage: 'available',
          last_updated_at: NOW,
          data: { type: 'transfer', origin: 'publisher' },
        },
      },
      'en',
    );
    expect(out).toMatch(/data-testid="story-breaking"[^>]*>.*Signed/);
    expect(out).toMatch(/data-testid="story-type" data-type="transfer"/);
  });
});

describe('the headline face and the story-page link (T-1805, D-403, D-404)', () => {
  it('sets every headline in the interface face, never the serif', () => {
    for (const variant of VARIANTS) {
      const out = render(variant, {}, 'en');
      expect(out).not.toContain('font-serif');
      expect(out).toMatch(/<h[23] dir="auto" class="[^"]*font-(?:bold|semibold)[^"]*"/);
    }
  });

  it('links the story page only when a second report exists, in every shape', () => {
    for (const variant of VARIANTS) {
      const two = render(variant, {}, 'en');
      expect(two).toMatch(/<a [^>]*data-testid="story-others"[^>]*>2 more reports on this story/);
      const one = render(variant, { other_reports: 0 }, 'en');
      expect(one).not.toContain('data-testid="story-more"');
      expect(one).not.toContain('Story, languages and other reports');
    }
  });

  it('leaves the lead’s designed panel out on a phone, never its licensed photo', () => {
    expect(render('lead')).toMatch(
      /<a [^>]*class="[^"]*max-sm:hidden[^"]*"[^>]*>.*data-testid="news-panel"/,
    );
    expect(render('row')).not.toContain('max-sm:hidden"');
    expect(render('lead', { image: PHOTO })).toContain('data-testid="news-image"');
    // Three lines of the summary on a phone, all of it from 640px.
    expect(render('lead')).toMatch(
      /class="[^"]*line-clamp-3[^"]*sm:line-clamp-none[^"]*"[^>]*data-testid="story-summary"/,
    );
  });
});
