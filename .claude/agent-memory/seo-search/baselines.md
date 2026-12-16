---
name: baselines
description: SEO baselines and ruled-out false alarms as of 2026-12-14
metadata:
  type: project
---
- Sitemap: 8550 (to 11-30), 12540 (12-06, after T-2004), 12420 (12-07), 12130 (12-14: team 8446, comp 98, match 1570, news 2000). Log E:/FMIP/ops/sitemap-count.log; its "2026-12-14 0" line is false (script blind).
- seo-check.sh / structured-data.sh curl from fmip-prod; on 2026-12-14 Cloudflare challenged that address (403 "Just a moment..."). If every page is 403, fetch by hand from the PC (sitemap is https://traveltohormuz.ir/sitemap-0.xml; python is not installed, use node). Do not blast many requests: team/competition/match paths got challenged from the PC after a burst (qa-2026-12-13-01).
- og:image present on all pages (fixed 11-16). Match description no longer has raw ISO (12-07). BreadcrumbList on match/competition; team still lacks it (seo-2026-12-07-01). News story has NewsArticle (12-14).
- Not a finding: team title "'s Gravenwezel-Schilde"; match SportsEvent without location (rule 3); /en/model-accuracy no JSON-LD; news story alternates en,fa only (T-2010).
- /en/news: 0.71 (11-30), 1.95 (12-07), 1.00 (12-14); /fa/news 2.06 then 1.18: noisy single samples, limit 1.5 s.
- WebSearch never shows the site (11-09 to 12-14); site: operator ignored. Marketing decision d-2026-11-16-02: "not seen" is not a new finding until Search Console. Arabic yeh/kaf variant tested 11-30.
