---
name: guard-blocks-raw-ssh
description: team-guard refuses raw `ssh fmip-prod '<cmd>'` for ops-release; only ops-check.sh, run.sh, check-setup.sh reach the server, so file-level inventories (du, find, git status) cannot be done by this agent
metadata:
  type: reference
---

On 2026-12-11 a cleanup-inventory request using raw `ssh fmip-prod 'du ...'` was refused by
`.claude/hooks/team-guard.mjs` ("outside the six read-only scripts"). Do not retry or reword.

**Why:** guard enforces charter rule 3; the agent file allows only the scripts, not arbitrary read shapes.
**How to apply:** for requests needing du/find/ls/git status on the server, run `ops-check.sh` for what it
covers (df, `docker system df` totals, backups state, build cache), state the rest as "blocked by guard"
with the exact commands for the engineering session. Backup policy: local 7 days, remote 90 days
(`scripts/backup/backup.sh`), PITR 7 days.
