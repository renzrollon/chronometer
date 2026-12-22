#!/bin/sh
# superpowers arm scaffold (design D12, D31). Clone obra/superpowers at the pinned commit (v7.0.1)
# and fail unless HEAD is the pin. The driver loads the clone with --plugin-dir; its SessionStart
# hook injects the using-superpowers bootstrap. Superpowers refuses to implement on the default
# branch, so arm.json declares branch eval/{task}, which the driver checks out BEFORE this script
# runs; the check below fails loudly if it did not.
# The clone lives beside the work directory: $CHRONOMETER_ARM_DIR, else <work directory>.arm.
set -eu

ARM="superpowers"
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

[ -n "${CHRONOMETER_TASK:-}" ] || fail "CHRONOMETER_TASK is not set; cannot check the work branch"
BRANCH=$(git symbolic-ref --quiet --short HEAD) || fail "the work directory is not on a branch (detached or not a git repository)"
[ "$BRANCH" = "eval/$CHRONOMETER_TASK" ] || fail "the work directory is on branch $BRANCH, expected eval/$CHRONOMETER_TASK"

# Superpowers commits every task, and each of its reviews reads the range between two commits.
# A run has no git identity of its own, and git then refuses the commit with "Author identity unknown".
# This one is local to the work repository and never enters the graded diff.
git config user.name chronometer || fail "could not set the git identity of the work repository"
git config user.email eval@chronometer.invalid || fail "could not set the git identity of the work repository"
