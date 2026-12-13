# The Console gate line of check-setup.sh (T-2117, arc-2026-11-27-04), as a
# function of two files, so it can be tested without a server. Sourced by
# check-setup.sh and by its spec (apps/api/src/deploy-console-gate-verdict.spec.ts).
#
#     console_gate_verdict <installed gate> <the repository's copy>
#
# The installed gate is /usr/local/bin/fmip-console-gate, root-owned, the forced
# command of the console publisher's ssh key (T-1927); the repository keeps
# deploy/fmip-console-gate as its copy (T-2033), and a change is made there
# first and installed by the maintainer. This only reads both: a gate that
# differs from the repository is a change merged and never installed, or one
# made on the server and never brought back.
#
# Prints one line, `<state>|<detail>|<note>`. Never fails the run: the console
# is not the site, and a missing gate is a deployment without the publisher.

console_gate_verdict() {
  local installed="$1" repo="$2" have want
  if [ ! -f "$repo" ]; then
    printf '%s|%s|%s\n' 'unknown' "no $repo in this checkout" ''
    return 0
  fi
  if [ ! -e "$installed" ]; then
    printf '%s|%s|%s\n' 'off' "no $installed; the console publisher has no restricted key here" ''
    return 0
  fi
  if [ ! -r "$installed" ]; then
    printf '%s|%s|%s\n' 'unknown' "$installed cannot be read by this user" ''
    return 0
  fi
  have="$(sha256sum "$installed" | cut -d' ' -f1)"
  want="$(sha256sum "$repo" | cut -d' ' -f1)"
  if [ "$have" = "$want" ]; then
    printf '%s|%s|%s\n' 'ON' "$installed is the repository's copy (sha256 ${have:0:12})" ''
  else
    printf '%s|%s|%s\n' 'DIFFERS' "installed sha256 ${have:0:12}, repository ${want:0:12}" \
      "Console gate: $installed is not $repo. If the repository's copy is the newer one, the maintainer installs it: install -o root -m 755 $repo /usr/local/bin/ (T-2033). If the server's is, bring it back to the repository first."
  fi
}
