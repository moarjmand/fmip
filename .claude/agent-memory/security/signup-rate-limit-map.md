---
name: signup-rate-limit-map
description: Where the sign-up/sign-in rate limits and the trusted client-address chain live, and facts already verified (no prune job on auth_rate_window, no FK on rate_refusal)
metadata:
  type: reference
---

- Trusted address chain (D-093/D-112), verified 2026-12-11: web reads only CF-Connecting-IP
  (apps/web/src/lib/client-ip.ts, session.ts) -> sends x-fmip-client-ip -> API clientIpOf
  (identity/internal/auth-rate-limit.ts). Caddy aborts non-Cloudflare peers and strips the header on
  the chat socket route (the only route straight to the API). API port is not published in compose.
- Counters: auth_rate_window (subject HMAC, action free text, window_start). No prune job exists, so
  long windows (D-515 daily) are safe from mid-window deletion. rate_refusal has no constraint on
  action; admin report lists CEILINGS only, so actions outside it are invisible there.
- AuthRateLimiter.take counts every check even when one refuses: a wider/longer counter fills from
  refused attempts (lockout cost; see the 2026-12-11 PR #1096 review).
- Tooling: finding.mjs `add` takes no --as (only `seen` does); the guard refuses `$VAR` in
  finding.mjs args, so pass literal scratchpad paths.
