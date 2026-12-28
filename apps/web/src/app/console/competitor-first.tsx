import type { Competitor } from '@fmip/contracts';
import { useT } from '#console-t';
import { BarePage } from './competitor-parts';
import { firstPages } from './competitor-words';
import { Card } from './ui';

/** What to photograph first, while there is nothing to look at yet. */
export function FirstPictures({ competitors }: { competitors: Competitor[] }) {
  const t = useT();
  const first = firstPages(competitors);
  if (first.length === 0) return null;
  return (
    <Card title={t('از این‌ها شروع کنید', 'Start with these')}>
      <p className="mb-2 max-w-measure text-sm text-muted">
        {t(
          'صفحه را باز کنید، از آن عکس بگیرید و با «افزودن عکس» همان‌جا بچسبانید. دو عکس که داشتید، کنار هم می‌گذاریدشان.',
          'Open the page, take a picture of it and paste it under “Add a picture”. With two of them you can set them side by side.',
        )}
      </p>
      <ul>
        {first.map(({ competitor, page }) => (
          <BarePage key={page.id} competitor={competitor} page={page} named />
        ))}
      </ul>
    </Card>
  );
}
