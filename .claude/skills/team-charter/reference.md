# The team's tools, for the engineering session

Moved out of the charter in T-2241 (D-550): no agent runs either of these, so none needs to read this.

## The verifier

**The verifier** (`bin/verify.mjs`, T-1896, D-463) is run by the coordinator after each deploy, never
by an agent (the guard refuses it): it re-runs the `verify` of every `fixed-unverified` finding and
appends `resolved` or `open` with what it saw. Give a fix you can prove a `verify` when you file it
(`add --verify "..."`) or later (`seen <id> --status fixed-unverified --verify "..." --as <you>
--evidence-file ...`, keeping the status); a finding without one waits for its owner to re-check it
by hand. Whoever sets the check chooses the proof, so the verifier judges only a check set by the
finding's own agent or the engineering session, and never a security finding. **`lacks` on a list
proves nothing**: `/en/news lacks "..."` passes once the story has scrolled off, fixed or not; name
the item's own page or an invariant (the verifier refuses `lacks` on a path of fewer than three
segments).

## Fixture mode

**Fixture mode** (T-1895): with `FMIP_FIXTURE=<dir>` and `FMIP_FIXTURE_OK=1` the five read-only
scripts print `<dir>/<script name>.txt` (run.sh: `run-<query name>.txt` for a query other than
the invariants) between two `FIXTURE REPLAY ... not the server` lines and exit with
`<dir>/<script name>.exit` instead of reaching the server; `FMIP_FIXTURE` alone is refused, so one
left over never passes for the server. `OPS_ROOT=<dir>` moves every folder they and `finding.mjs`
write; the evals set all three.
