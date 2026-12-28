---
name: console-client-form-leads
description: Faults to look for in the console's client forms (React form reset, self-refresh under an open form) and how to run the real components in headless Chromium
metadata:
  type: reference
---

Web specs draw static markup and mock `useActionState`, so nothing below is ever caught by CI (PRs #1287 to #1289, 2026-12-27).

- **React empties a form after its action.** Controlled inputs and textareas survive; a controlled `<select>` goes back to its first
  option while its state does not, until the component renders again. Ask: what is sent on a second press with nothing typed?
- **The console refreshes itself.** `console-nav.tsx` calls `router.refresh()` on the first touch once the layout is 10 minutes old.
  Client state stays and props change, so an open form or draft silently gets a new `seen`: the 409 is bypassed. Two opposite changes
  under one React key (pause / resume) turn into each other with the typed reason kept.
- **Words against code:** a held language (D-155) leaves the picker and gets `noindex` in `proxy.ts`; its own pages still answer in that language.
- **Focus:** a button that unmounts itself drops focus to `body`; a sticky bar needs `scroll-padding` (WCAG 2.4.11, T-2051 in `globals.css`).

**Real browser without a build:** esbuild (`node_modules/.pnpm/esbuild@*`) bundles the component with a resolve plugin: `react`, `react-dom/client`
and `scheduler` to `next/dist/compiled/*`, `#console-t` to `lang-context.tsx`, `@fmip/contracts` to its `src`, server actions and
`next/navigation` to stubs. Then drive the page with `node_modules/.pnpm/playwright@*` and its installed headless Chromium. About a minute of
work, light on the machine. See also [[review-toolbox]].

**Second-round leads (same PRs):** a draft equal to the saved list but still held comes back as "unsaved moves" when somebody else's data
arrives; a 409 whose list is already the saved one ends with no word; a button that vanishes by its own success drops the focus.
