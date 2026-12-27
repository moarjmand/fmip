import type { SocialInsightComparison, SocialInsightsView } from '@fmip/contracts';
import {
  SOCIAL_COMPARE_AT_DAYS,
  SOCIAL_DIRECTION_FROM,
  SOCIAL_HEADLINE,
} from '@fmip/contracts/console';
import { useT } from '#console-t';
import { plural } from '@/lib/console-lang';
import {
  COMPARE_WORDS,
  FIGURE_WORDS,
  GROUP_WORDS,
  NETWORK_NAME,
  NETWORK_ORDER,
  NUMBERS,
  verdictWords,
} from './social-insights-words';
import { Ltr } from './social-parts';
import { Badge, Card } from './ui';

/**
 * Two groups of one network's posts side by side (T-2334, D-601): each post a
 * dot at its count on the seventh day, on one scale, with the middle marked.
 * Only what the number of posts allows is said, in words; a question with too
 * few posts is one line with how many are still needed, not a chart.
 */

/** One group's posts along the scale. Zero is at the left in both languages. */
function Lane({
  values,
  middle,
  top,
}: {
  values: readonly number[];
  middle: number | null;
  top: number;
}) {
  const at = (v: number) => `${String((v / Math.max(1, top)) * 100)}%`;
  return (
    <div dir="ltr" aria-hidden="true" className="relative mx-1.5 h-5">
      <span className="absolute inset-x-0 top-1/2 border-t border-caption/25" />
      {values.map((v, i) => (
        <span
          key={i}
          className="absolute top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-pill bg-fg/50"
          style={{ insetInlineStart: at(v) }}
        />
      ))}
      {middle !== null && (
        <span
          className="absolute top-0 h-5 w-0.5 -translate-x-1/2 bg-fg"
          style={{ insetInlineStart: at(middle) }}
        />
      )}
    </div>
  );
}

function Answered({ c }: { c: SocialInsightComparison }) {
  const t = useT();
  const top = Math.max(...c.groups.flatMap((g) => g.values));
  return (
    <li className="flex flex-col gap-2 py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-sm font-bold">{t(COMPARE_WORDS[c.by])}</h4>
        {c.strong && (
          <Badge tone="border-success text-success">{t('فرق روشن', 'Clear difference')}</Badge>
        )}
      </div>
      <dl className="flex flex-col gap-2">
        {c.groups.map((g) => (
          <div
            key={g.key}
            className="grid grid-cols-[1fr_auto] items-center gap-x-3 sm:grid-cols-[11rem_1fr_auto]"
          >
            <dt className="text-sm">
              {t(GROUP_WORDS[g.key])}{' '}
              <span className="text-xs text-muted">
                ({t(`${t.n(g.posts)} پست`, plural(g.posts, 'post'))})
              </span>
            </dt>
            <dd className="order-3 col-span-2 sm:order-none sm:col-span-1">
              <Lane values={g.values} middle={g.median} top={top} />
            </dd>
            <dd className={`text-end text-sm ${NUMBERS}`}>
              {g.median === null ? (
                <span className="text-muted">{t('میانه ندارد', 'No middle yet')}</span>
              ) : (
                <>
                  <span className="text-xs text-muted">{t('میانه', 'middle')}</span>{' '}
                  <b>{t.n(g.median)}</b>
                </>
              )}
            </dd>
          </div>
        ))}
      </dl>
      <p className="max-w-measure text-sm text-muted">{verdictWords(c, t)}</p>
    </li>
  );
}

export function Comparisons({ view }: { view: SocialInsightsView }) {
  const t = useT();
  const networks = NETWORK_ORDER.map((network) => {
    const own = view.comparisons.filter((c) => c.network === network);
    return {
      network,
      posts: view.posts.some((p) => p.network === network),
      ready: own.filter((c) => c.verdict !== 'too_few'),
      early: own.filter((c) => c.verdict === 'too_few'),
    };
  });
  const any = networks.some((n) => n.ready.length + n.early.length > 0);
  return (
    <section id="compare" aria-label={t('مقایسه‌ها', 'Comparisons')} className="scroll-mt-4">
      <Card title={t('چه چیزی بیشتر دیده می‌شود؟', 'What is seen more?')}>
        <p className="max-w-measure text-sm text-muted">
          {t(
            `هر پست با عددش در ${t.n(SOCIAL_COMPARE_AT_DAYS)} روزگی مقایسه می‌شود تا پست‌های قدیمی جلو نیفتند، و هر شبکه جداست. هر نقطه یک پست است و خط ایستاده میانه‌ی گروه.`,
            `Each post is compared by its count on day ${t.n(SOCIAL_COMPARE_AT_DAYS)}, so older posts are not ahead for their age, and each network stands alone. A dot is a post; the upright line is the group’s middle.`,
          )}
        </p>
        {!any ? (
          <p className="mt-3 rounded-tile border border-dashed border-default p-4 text-sm text-muted">
            {t(
              'هنوز دو گروه برای مقایسه نیست. وقتی پست‌ها به هفت روز برسند و آمارشان خوانده شود، مقایسه‌ها اینجا می‌آیند.',
              'There are no two groups to compare yet. The comparisons come here once posts are seven days old and their counts are read.',
            )}
          </p>
        ) : (
          <div className="mt-4 flex flex-col gap-6">
            {networks
              .filter((n) => n.posts)
              .map((n) => (
                <div key={n.network} className="flex flex-col gap-3">
                  <h3 className="flex flex-wrap items-baseline gap-x-2 border-b border-default pb-1 text-sm font-bold">
                    <Ltr>{NETWORK_NAME[n.network]}</Ltr>
                    <span className="text-xs font-normal text-muted">
                      {t(FIGURE_WORDS[SOCIAL_HEADLINE[n.network]].name)}
                    </span>
                  </h3>
                  {n.ready.length + n.early.length === 0 && (
                    <p className="text-sm text-muted">
                      {t(
                        'هنوز عددی برای مقایسه نیست؛ دلیلش کنار هر پست در فهرست آمده است.',
                        'No counts to compare yet; the list says why beside each post.',
                      )}
                    </p>
                  )}
                  {n.ready.length > 0 && (
                    <ul className="divide-y divide-default">
                      {n.ready.map((c) => (
                        <Answered key={c.by} c={c} />
                      ))}
                    </ul>
                  )}
                  {n.early.length > 0 && (
                    <div className="flex flex-col gap-2 rounded-tile border border-dashed border-default p-3">
                      <h4 className="text-xs text-muted">
                        {t(
                          `هنوز زود است؛ از هر گروه ${t.n(SOCIAL_DIRECTION_FROM)} پست لازم است:`,
                          `Too early to say; ${t.n(SOCIAL_DIRECTION_FROM)} posts are needed in each group:`,
                        )}
                      </h4>
                      <ul className="flex flex-col gap-2 text-sm">
                        {n.early.map((c) => (
                          <li
                            key={c.by}
                            className="flex flex-col sm:flex-row sm:items-baseline sm:gap-x-2"
                          >
                            <span>{t(COMPARE_WORDS[c.by])}</span>
                            <span className="text-xs text-muted">
                              {c.groups
                                .map((g) => `${t(GROUP_WORDS[g.key])}: ${t.n(g.posts)}`)
                                .join(t.comma)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ))}
          </div>
        )}
        {view.posts.length > 0 && !view.posts.some((p) => /[\u0600-\u06ff]/.test(p.body)) && (
          <p className="mt-4 text-xs text-caption">
            {t(
              'زبان‌ها را هنوز نمی‌شود مقایسه کرد: متن همه‌ی این پست‌ها انگلیسی است.',
              'Languages cannot be compared yet: all of these posts are written in English.',
            )}
          </p>
        )}
      </Card>
    </section>
  );
}
