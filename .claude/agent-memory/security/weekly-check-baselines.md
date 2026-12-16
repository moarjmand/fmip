---
name: weekly-check-baselines
description: Normal values for the weekly server/site check (ports, SSH, failed logins, reboot pattern, D-332 header stages), how to read what the guard allows, and false alarms already ruled out
metadata:
  type: project
---

Baselines (last updated 2026-12-16):
- Failed SSH logins per 24 h: 1037 (10-31), 1419 (11-02), 268 (11-27), 1752 (12-16). Noise while passwordauthentication is no; only a success from an unknown address matters. No fail2ban; do not propose ufw limit (the agents open many ssh connections in bursts and would lock themselves and the maintainer out).
- Listening: 22/80/443 on 0.0.0.0 and [::]; 5432 and 6379 on 127.0.0.1; 127.0.0.53/54:53 is systemd-resolved (normal). No Docker TCP port, /etc/docker empty.
- Reboots: 2026-11-01 04:07 (kernel 147), 2026-11-27 09:51; 12-16 a new wait (kernel 155, flag dated 12-10). unattended-upgrades never reboots, so reboot-required comes back after each kernel update; threshold 7 days. The flag file's mtime is the LAST touch, not the start: date the wait from /lib/modules and /boot listings (old-kernel removal follows a new kernel). Containers come back by themselves after a reboot.
- Origin lock check from the server returns 000; "locked" only when /en is 200 in the same run. deploy/cloudflare-ranges.caddy matched cloudflare.com/ips-v4 and ips-v6 on 11-27 (22 ranges).
- Edge TLS: Let's Encrypt via Cloudflare, TLS 1.3, TLS 1.1 refused.

Headers (D-332 stages): HSTS is six months (15552000) since before 11-27, no includeSubDomains/preload by decision. Site CSP still report-only; console pages (/agents) carry an enforced nonce CSP and DENY framing.
**How to apply:** server-hardening.sh prints "MISSING: content-security-policy" while only the report-only header is present: known false alarm (sec-2026-11-02-04), not a new finding.

How to check things (took time to find):
- Raw server reads allowed for security by team-guard.mjs: ss, sudo -n sshd -T, ufw status, curl -sI <url>, ls <abs path> (but `ls /boot` with flags was refused on 12-16). One literal command per ssh call (a shell loop variable is refused). journalctl, docker, cat, sha256sum are refused: say "blocked by guard".
- Deployed commit: E:/FMIP/ops/reports/ops-release/snapshots/<latest>.txt, section "deployed commit".
- Running Next version without the server: fetch /en, then its /_next/static/chunks/*.js, grep window.next={version:...}.
- pnpm audit: git archive origin/main lockfile + all package.json into the scratchpad; ~/.npmrc points at a proxy on 127.0.0.1:3128 that is usually down, so run with npm_config_userconfig set to an empty file in the scratchpad (registry is reachable directly).
- Findings only through finding.mjs (seen/add, evidence in scratchpad files); never cat >> or Write. One literal finding.mjs call per id (a loop variable in the id is refused); chain with &&.
- DB reads for re-checks: bash .claude/skills/data-audit/run.sh <abs scratchpad .sql> works for security (read-only session). Write SQL/test files with the Write tool; shell redirects after cd into the scratchpad are refused (absolute paths only). git archive | tar -x -C <literal scratchpad path> works, a $VAR path is refused.
- Migration check can be probed: git archive packages/db into scratchpad, node packages/db/scripts/migration-check.mjs --files <abs .sql> (files need -- Up Migration / -- Down Migration lines).
- Redaction probe: node runs packages/console-publisher/src/redact.ts directly from a scratchpad copy (.mts script importing it).
- E:/FMIP/ops is a junction to E:/FMIP/fmip-ops/ops; on 2026-11-27 the guard refused Write to ops/reports for that reason (fix in PR #964); on 2026-12-16 Write to ops/reports/security and ops/handoffs worked.

Decided, do not re-raise:
- D-330: the guard hook is a seatbelt, not a sandbox, by design.
- POST /console/session rate-limit exemption is sec-2026-11-02-02 (decide): wait for the maintainer.
- Restricted-key step 2 (deny raw ssh fmip-prod) waits for the bridge to be adapted (maintainer rule 2026-11-21).

Status words: new, open, decide, fixed-unverified show as open on the console (detail withheld); resolved only after a re-check of my own. Never write a bypass method, open weakness or exploit step here.

PR reviews: unit specs run from a scratchpad worktree with npx vitest run in apps/api, apps/web, packages/console-publisher; *.http.spec files need Docker (usually off: list as not checked).
- Console now also at agents.traveltohormuz.ir (12-16); /agents on the site host remains until the maintainer empties CONSOLE_PATH. The API is not routed to browsers (Caddy sends all but the chat socket and /media to web), so console writes are held by Next server actions' Origin check, not SameSite (both hosts are one site).
- Cloudflare Bot Fight Mode off since 2026-12-14 (maintainer's yes, for Buffer clip fetches); WAF crawler rule on entity pages stays. Not a finding by itself.
