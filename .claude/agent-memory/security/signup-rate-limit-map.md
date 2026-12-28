---
name: signup-rate-limit-map
description: Sign-up and sign-in rate limits, the trusted client-address chain, the only account writer and the sign-ups switch, with facts already verified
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
- Account writers, verified 2026-12-27 (PR #1301): the only product path is POST /auth/register ->
  IdentityService.register -> identity-store.ts createUser. scripts/load-match-alerts.mjs inserts
  directly (load test only). Re-check with `git grep "INTO user_account"` when a PR adds accounts
  (the robots' series, T-2350 on, had none outside tests on that day).
- Sign-ups are closed by SIGNUPS_CLOSED or the row in signup_switch (T-2308, D-592), read at each
  sign-up with no cache. Console changes all go through ConsoleActing.act (right read twice, ceiling,
  both audits in one transaction); the password check (confirmPassword) runs before it, outside it.
