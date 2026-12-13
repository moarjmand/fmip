import { describe, expect, it } from 'vitest';
import { SOCIAL_NETWORKS, SOCIAL_POST_KINDS } from './social-publishing';
import {
  SOCIAL_VIDEO_ASPECTS,
  SOCIAL_VIDEO_CARD_KIND,
  SOCIAL_VIDEO_DIMENSIONS,
  SOCIAL_VIDEO_EXAMPLE_JOB,
  SOCIAL_VIDEO_EXAMPLE_RESULT,
  SOCIAL_VIDEO_EXAMPLES,
  SOCIAL_VIDEO_FORMATS,
  SOCIAL_VIDEO_KIND_OF,
  SOCIAL_VIDEO_KINDS,
  SOCIAL_VIDEO_NETWORK_ASPECT,
  SOCIAL_VIDEO_QUEUE,
  SOCIAL_VIDEO_TEMPLATE_VERSIONS,
  SOCIAL_VIDEO_WEEK_KEY,
  type SocialVideoFormat,
  socialVideoFiles,
  socialVideoPropsProblems,
} from './social-video';

/**
 * The social videos' contract (T-1934, D-454): its worked examples pass its
 * own check, and the check is an allow-list (rev-2026-11-20-03): a key nobody
 * thought to forbid is refused as surely as `logo`.
 */
const clone = <T>(value: T): Record<string, unknown> =>
  JSON.parse(JSON.stringify(value)) as Record<string, unknown>;

describe('the social videos’ names', () => {
  it('names the queue, one kind per format and the card each clip stands in for', () => {
    expect(SOCIAL_VIDEO_QUEUE).toBe('social-video-render');
    expect(SOCIAL_VIDEO_FORMATS.map((format) => SOCIAL_VIDEO_KIND_OF[format])).toEqual([
      ...SOCIAL_VIDEO_KINDS,
    ]);
    for (const format of SOCIAL_VIDEO_FORMATS) {
      // The database derives the kind the same way (`social_post_video_guard`).
      expect(SOCIAL_VIDEO_KIND_OF[format]).toBe(`video_${format.replaceAll('-', '_')}`);
      expect(SOCIAL_VIDEO_TEMPLATE_VERSIONS[format]).toBeGreaterThanOrEqual(1);
      const card = SOCIAL_VIDEO_CARD_KIND[format];
      if (card !== null) expect(SOCIAL_POST_KINDS).toContain(card);
    }
    // A video kind is never a card kind: the console's lists of card kinds stay as they are.
    expect(
      SOCIAL_VIDEO_KINDS.filter((kind) => (SOCIAL_POST_KINDS as readonly string[]).includes(kind)),
    ).toEqual([]);
  });

  it('sends Instagram 9:16 and X 4:5, both 1080 wide (D-454 point 10)', () => {
    expect(SOCIAL_NETWORKS.map((network) => SOCIAL_VIDEO_NETWORK_ASPECT[network])).toEqual([
      '4:5',
      '9:16',
    ]);
    expect(SOCIAL_VIDEO_ASPECTS.map((aspect) => SOCIAL_VIDEO_DIMENSIONS[aspect])).toEqual([
      { width: 1080, height: 1920 },
      { width: 1080, height: 1350 },
    ]);
  });

  it('reads an ISO week and nothing else as a week key', () => {
    for (const key of ['2026-W01', '2026-W50', '2026-W53'])
      expect(key).toMatch(SOCIAL_VIDEO_WEEK_KEY);
    for (const key of ['2026-W00', '2026-W54', '2026-50', '2026-w50', '26-W50', '2026-W5'])
      expect(key).not.toMatch(SOCIAL_VIDEO_WEEK_KEY);
  });

  it('names a clip’s two files by its id', () => {
    expect(socialVideoFiles(SOCIAL_VIDEO_EXAMPLE_JOB.video_id)).toEqual({
      video: `${SOCIAL_VIDEO_EXAMPLE_JOB.video_id}.mp4`,
      poster: `${SOCIAL_VIDEO_EXAMPLE_JOB.video_id}.png`,
    });
  });
});

describe('the examples', () => {
  it.each(SOCIAL_VIDEO_FORMATS)('%s: the example passes the check', (format) => {
    expect(SOCIAL_VIDEO_EXAMPLES[format].format).toBe(format);
    expect(socialVideoPropsProblems(format, SOCIAL_VIDEO_EXAMPLES[format])).toEqual([]);
  });

  it('gives a job the queue’s shape and a result the worker’s', () => {
    const job = SOCIAL_VIDEO_EXAMPLE_JOB;
    expect(Object.keys(job).sort()).toEqual(['aspect', 'composition', 'props', 'video_id']);
    expect(job.video_id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(SOCIAL_VIDEO_FORMATS).toContain(job.composition);
    expect(job.props.format).toBe(job.composition);
    expect(socialVideoPropsProblems(job.composition, job.props)).toEqual([]);

    const result = SOCIAL_VIDEO_EXAMPLE_RESULT;
    expect(Object.keys(result).sort()).toEqual(['bytes', 'duration_ms', 'sha256', 'versions']);
    expect(result.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(Object.keys(result.versions).sort()).toEqual(['browser', 'remotion', 'template']);
  });
});

describe('the props check is an allow-list', () => {
  const refused = (format: SocialVideoFormat, change: (props: Record<string, unknown>) => void) => {
    const props = clone(SOCIAL_VIDEO_EXAMPLES[format]);
    change(props);
    return socialVideoPropsProblems(format, props);
  };
  const bag = (value: unknown): Record<string, unknown> => value as Record<string, unknown>;

  it.each(SOCIAL_VIDEO_FORMATS)(
    '%s: an unknown key is refused at the top, nested and deep',
    (format) => {
      for (const key of ['logo', 'crestUrl', 'badge', 'picks', 'extra']) {
        expect(refused(format, (p) => (p[key] = 'x'))).toHaveLength(1);
      }
      expect(refused(format, (p) => (p['extra'] = { product: 'founder_analysis' }))).toHaveLength(
        1,
      );
    },
  );

  it('refuses a key inside a team, a name, a goal and the model', () => {
    expect(refused('matchday-preview', (p) => (bag(p['home'])['crest'] = 'ars'))).toEqual([
      expect.stringMatching(/^home\.crest: /),
    ]);
    expect(
      refused('matchday-preview', (p) => (bag(bag(p['home'])['name'])['photo'] = 'x')),
    ).toEqual([expect.stringMatching(/^home\.name\.photo: /)]);
    expect(
      refused('matchday-preview', (p) => (bag(p['prediction'])['community'] = { home: 40 })),
    ).toEqual([expect.stringMatching(/^prediction\.community: /)]);
    expect(
      refused('full-time-result', (p) => (bag((p['goals'] as unknown[])[1])['headshot'] = 'x')),
    ).toEqual([expect.stringMatching(/^goals\[1\]\.headshot: /)]);
    expect(
      refused('weekly-model-check', (p) => (bag(p['record'])['founder'] = { hits: 3 })),
    ).toEqual([expect.stringMatching(/^record\.founder: /)]);
  });

  it('refuses an address under an allowed key, in every form', () => {
    for (const address of [
      'https://example.test/a.png',
      'http://example.test/a.png',
      '//example.test/a.png',
      ' data:image/png;base64,AAAA',
      'file:///etc/passwd',
      'see https://example.test',
    ]) {
      expect(refused('matchday-preview', (p) => (bag(p['home'])['code'] = address))).toEqual([
        expect.stringMatching(/^home\.code: an address/),
      ]);
      expect(
        refused(
          'full-time-result',
          (p) => (bag(bag((p['goals'] as unknown[])[0])['player'])['en'] = address),
        ),
      ).toEqual([expect.stringMatching(/^goals\[0\]\.player\.en: an address/)]);
    }
  });

  it('refuses a bag or a list where a single value belongs, and a value where a bag does', () => {
    expect(refused('matchday-preview', (p) => (p['kickoff_at'] = { at: 'x' }))).toHaveLength(1);
    expect(refused('matchday-preview', (p) => (p['kickoff_at'] = ['x']))).toHaveLength(1);
    expect(refused('matchday-preview', (p) => (p['home'] = 'Arsenal'))).toHaveLength(1);
    expect(refused('full-time-result', (p) => (p['goals'] = { side: 'home' }))).toHaveLength(1);
    expect(
      refused(
        'weekly-model-check',
        (p) => (bag(bag(p['record'])['model'])['versions'] = [{ v: 1 }]),
      ),
    ).toHaveLength(1);
  });

  it('takes a round, a shoot-out, a half-time score and a timeline that are not there', () => {
    expect(refused('matchday-preview', (p) => (bag(p['competition'])['round'] = null))).toEqual([]);
    expect(
      refused('full-time-result', (p) => {
        p['goals'] = null;
        p['half_time'] = null;
      }),
    ).toEqual([]);
  });

  it('takes a team’s colour as #rrggbb in lower case, null or absent, and nothing else (T-2140)', () => {
    for (const colour of ['#ef0107', '#000000', null]) {
      expect(refused('matchday-preview', (p) => (bag(p['away'])['colour'] = colour))).toEqual([]);
      expect(refused('full-time-result', (p) => (bag(p['home'])['colour'] = colour))).toEqual([]);
    }
    expect(refused('full-time-result', (p) => delete bag(p['home'])['colour'])).toEqual([]);
    for (const colour of ['#EF0107', '#fff', 'red', 'ef0107', '#ef01070', 'url(#a)', 7, true, '']) {
      expect(refused('matchday-preview', (p) => (bag(p['home'])['colour'] = colour))).toEqual([
        'home.colour: not #rrggbb in lower case',
      ]);
    }
    expect(
      refused('matchday-preview', (p) => (bag(p['home'])['colour'] = { hex: '#ef0107' })),
    ).toHaveLength(1);
    // The weekly check names no team, so it has no colour.
    expect(refused('weekly-model-check', (p) => (p['colour'] = '#ef0107'))).toHaveLength(1);
  });

  it('names the statistical model alone on the model’s clips (rule 6)', () => {
    for (const product of ['founder_analysis', 'community_consensus', undefined]) {
      expect(
        refused('matchday-preview', (p) => (bag(p['prediction'])['product'] = product)),
      ).toEqual([expect.stringMatching(/^prediction\.product: /)]);
      expect(refused('weekly-model-check', (p) => (bag(p['record'])['product'] = product))).toEqual(
        [expect.stringMatching(/^record\.product: /)],
      );
    }
    // The result names no product at all: there is no key for one.
    expect(
      refused('full-time-result', (p) => (p['prediction'] = { product: 'statistical_model' })),
    ).toHaveLength(1);
  });

  it('refuses another format’s props, another language and what is not an object', () => {
    expect(
      socialVideoPropsProblems('full-time-result', SOCIAL_VIDEO_EXAMPLES['matchday-preview'])
        .length,
    ).toBeGreaterThan(0);
    expect(refused('matchday-preview', (p) => (p['locale'] = 'de'))).toEqual([
      'locale: not "en" or "fa"',
    ]);
    for (const props of [null, 'x', 3, []])
      expect(socialVideoPropsProblems('matchday-preview', props)).toEqual(['props: not an object']);
  });
});
