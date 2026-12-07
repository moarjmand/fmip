'use client';

import dynamic from 'next/dynamic';

/**
 * The search page's own field (T-2054), through a dynamic import as the
 * header's is (`search-combobox-lazy.tsx`): a page whose client code imports
 * `SearchCombobox` statically makes Turbopack (Next 16.3) name, in that page's
 * react-loadable-manifest, a chunk for `HeaderSearchFieldLazy` without the
 * modules the page already holds -- a chunk it never writes, so /search
 * preloaded a 404 on every load. The server still draws the field. A module
 * of its own, so the header's code on every page does not grow.
 * `pnpm --filter @fmip/web build:check-chunks` fails on any such name.
 */
export const SearchComboboxLazy = dynamic(
  () => import('@/components/search-combobox').then((m) => m.SearchCombobox),
  { ssr: true },
);
