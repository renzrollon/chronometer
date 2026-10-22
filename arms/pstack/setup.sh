#!/bin/sh
# pstack arm scaffold (design D10, D12). Clone cursor/plugins at the pinned commit, fail unless HEAD
# is the pin, and fail unless the Claude Code build reports the version the plan names (0.15.28).
# The driver loads <clone>/harness/pstack/claude-code with --plugin-dir. That whole tree is
# installed, never a trimmed copy, because pstack's skills reference each other by path.
# The clone lives beside the work directory: $CHRONOMETER_ARM_DIR, else <work directory>.arm.
set -eu

ARM="pstack"
HERE=$(cd "$(dirname "$0")" && pwd)
ARM_JSON="$HERE/arm.json"
GIT_TERMINAL_PROMPT=0
export GIT_TERMINAL_PROMPT

fail() {
  echo "arm $ARM setup: $*" >&2
  exit 1
}

# jsonfield <file> <dotted.path>: the value in a JSON file, or nothing when it is absent or null.
jsonfield() {
  node -e '
    const fs = require("fs")
    const doc = JSON.parse(fs.readFileSync(process.argv[1], "utf8"))
    const value = process.argv[2].split(".").reduce((o, k) => (o == null ? o : o[k]), doc)
    if (value !== null && value !== undefined) process.stdout.write(String(value))
  ' "$1" "$2"
}

field() {
  jsonfield "$ARM_JSON" "$1"
}

URL=$(field source.url)
SHA=$(field source.sha)
[ -n "$URL" ] || fail "source.url is missing or null in $ARM_JSON; refusing to set up"
[ -n "$SHA" ] || fail "source.sha is missing or null in $ARM_JSON; refusing to set up"
case "$SHA" in
  *[!0-9a-f]*) fail "source.sha $SHA is not a full commit SHA" ;;
esac
[ "${#SHA}" -eq 40 ] || fail "source.sha $SHA is not a full 40-character commit SHA"

# The clone sits beside the work directory, never inside it, so nothing it holds reaches the
# scaffold commit. CHRONOMETER_ARM_DIR overrides the default of <work directory>.arm.
WORK=$(pwd -P)
CLONE="${CHRONOMETER_ARM_DIR:-$WORK.arm}"
[ ! -e "$CLONE" ] || fail "$CLONE already exists; every run needs a fresh clone"

git clone --quiet "$URL" "$CLONE" || fail "git clone of $URL failed"
# The pin may be a commit id or an annotated tag's object id (Interlock's v1.7.0 pin is the latter);
# either peels to one commit, and HEAD must be exactly that commit.
PIN_COMMIT=$(git -C "$CLONE" rev-parse --verify --quiet "$SHA^{commit}") || fail "$SHA is not in $URL"
git -C "$CLONE" checkout --quiet --detach "$PIN_COMMIT" || fail "could not check out $PIN_COMMIT in $CLONE"
HEAD_SHA=$(git -C "$CLONE" rev-parse HEAD)
[ "$HEAD_SHA" = "$PIN_COMMIT" ] || fail "pin mismatch: $CLONE is at $HEAD_SHA, arm.json pins $SHA ($PIN_COMMIT)"
git -C "$CLONE" remote remove origin

BUILD="$CLONE/harness/pstack/claude-code"
PLUGIN_JSON="$BUILD/.claude-plugin/plugin.json"
[ -f "$PLUGIN_JSON" ] || fail "$PLUGIN_JSON is missing; $SHA has no Claude Code build of pstack"
WANT=$(field pins.pstack)
[ -n "$WANT" ] || fail "pins.pstack is missing in $ARM_JSON"
VERSION=$(jsonfield "$PLUGIN_JSON" version)
[ "$VERSION" = "$WANT" ] || fail "$PLUGIN_JSON reports version $VERSION, but the plan names $WANT"
