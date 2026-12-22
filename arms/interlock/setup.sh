#!/bin/sh
# Interlock arm scaffold (design D7, D12, D19). Pre-registered from docs/01-first-hour.md at
# v1.27.0+2bfb930 (2bfb930): clone the pinned release, fail unless HEAD is the pin, check the binaries, Node and
# OpenSpec, write the test profile the ship loop reads from the target's runner and project directory. The driver loads the clone with --plugin-dir and
# puts its cli/ first on PATH (arm.json load), because `interlock-run` on the runner's own PATH could be a
# different release.
# The clone lives beside the work directory: $CHRONOMETER_ARM_DIR, else <work directory>.arm.
set -eu

ARM="interlock"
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

# The target (design D16): the driver and every probe that runs a setup export these. Checked before the clone, so a
# run by hand without them, or with a runner the profile has no form for, writes and clones nothing.
KNOWN_RUNNERS="node-test vitest"
RUNNER="${CHRONOMETER_TARGET_RUNNER:-}"
PROJECT_DIR="${CHRONOMETER_TARGET_PROJECT_DIR:-}"
[ -n "$RUNNER" ] || fail "CHRONOMETER_TARGET_RUNNER is not set; it names the target's test runner ($KNOWN_RUNNERS)"
[ -n "$PROJECT_DIR" ] || fail "CHRONOMETER_TARGET_PROJECT_DIR is not set; it names the target's project directory, . for the repository root"
case " $KNOWN_RUNNERS " in
  *" $RUNNER "*) ;;
  *) fail "unknown runner $RUNNER; the profile has a form for: $KNOWN_RUNNERS" ;;
esac

# The clone sits beside the work directory, never inside it, so nothing it holds reaches the
# scaffold commit. CHRONOMETER_ARM_DIR overrides the default of <work directory>.arm.
WORK=$(pwd -P)
CLONE="${CHRONOMETER_ARM_DIR:-$WORK.arm}"
[ ! -e "$CLONE" ] || fail "$CLONE already exists; every run needs a fresh clone"

git clone --quiet "$URL" "$CLONE" || fail "git clone of $URL failed"
# The pin is a commit id (v1.27.0+2bfb930 is 2bfb930...); an annotated tag's object id also peels to one
# commit, and HEAD must be exactly that commit.
PIN_COMMIT=$(git -C "$CLONE" rev-parse --verify --quiet "$SHA^{commit}") || fail "$SHA is not in $URL"
git -C "$CLONE" checkout --quiet --detach "$PIN_COMMIT" || fail "could not check out $PIN_COMMIT in $CLONE"
HEAD_SHA=$(git -C "$CLONE" rev-parse HEAD)
[ "$HEAD_SHA" = "$PIN_COMMIT" ] || fail "pin mismatch: $CLONE is at $HEAD_SHA, arm.json pins $SHA ($PIN_COMMIT)"
git -C "$CLONE" remote remove origin

# The binaries (design D10): the driver puts <clone>/<load.pathPrepend> first on PATH, and the shell
# step runs interlock-run from there. A missing or non-executable file would let the runner's own
# interlock-run, of another release, answer instead, so it fails here by name. An empty field would test
# the clone root, and a directory passes an executable test alone, hence the regular-file test too.
PATH_PREPEND=$(field load.pathPrepend)
[ -n "$PATH_PREPEND" ] || fail "load.pathPrepend is missing in $ARM_JSON; it names the clone directory that holds interlock-run"
RUN_BIN="$CLONE/$PATH_PREPEND/interlock-run"
{ [ -f "$RUN_BIN" ] && [ -x "$RUN_BIN" ]; } \
  || fail "$RUN_BIN is not an executable file; the pinned clone must ship $PATH_PREPEND/interlock-run"

# Node (design D22): the floor the pinned OpenSpec declares. Source: @fission-ai/openspec@2.3.0
# engines.node. The D2 fallback (OpenSpec 2.0.0) lowers it to 22.12.0. `engines` is advisory, so an
# older Node may still print the right openspec version and fail part-way through a paid run.
NODE_FLOOR="22.20.0"
NODE_VERSION=$(node --version 2>/dev/null | head -n 1 | tr -d '[:space:]')
[ -n "$NODE_VERSION" ] || fail "node is (no version printed), but openspec needs Node $NODE_FLOOR or newer"
NODE_NUMBERS=${NODE_VERSION#v}
NODE_NUMBERS=${NODE_NUMBERS%%[-+]*}
NODE_MAJOR=${NODE_NUMBERS%%.*}
NODE_REST=${NODE_NUMBERS#*.}
NODE_MINOR=${NODE_REST%%.*}
NODE_PATCH=${NODE_REST#*.}
FLOOR_MAJOR=${NODE_FLOOR%%.*}
FLOOR_REST=${NODE_FLOOR#*.}
FLOOR_MINOR=${FLOOR_REST%%.*}
FLOOR_PATCH=${FLOOR_REST#*.}
node_ok=0
case "$NODE_NUMBERS" in
  '' | *[!0-9.]* | .* | *..*) node_ok=0 ;;
  *.*.*)
    # Compared as numbers, field by field: a string comparison puts 22.9.0 above 22.20.0.
    if [ "$NODE_MAJOR" -gt "$FLOOR_MAJOR" ]; then
      node_ok=1
    elif [ "$NODE_MAJOR" -eq "$FLOOR_MAJOR" ]; then
      if [ "$NODE_MINOR" -gt "$FLOOR_MINOR" ]; then
        node_ok=1
      elif [ "$NODE_MINOR" -eq "$FLOOR_MINOR" ] && [ "$NODE_PATCH" -ge "$FLOOR_PATCH" ]; then
        node_ok=1
      fi
    fi
    ;;
esac
[ "$node_ok" -eq 1 ] || fail "node is ${NODE_VERSION#v}, but openspec needs Node $NODE_FLOOR or newer"

# Interlock drives the openspec CLI; /interlock:spec stops at its first command without it. The
# version is pinned (arm.json pins.openspec, design D3) the way spec-kit pins uv: any other fails.
WANT_OPENSPEC=$(field pins.openspec)
[ -n "$WANT_OPENSPEC" ] || fail "pins.openspec is missing in $ARM_JSON"
command -v openspec >/dev/null 2>&1 \
  || fail "the openspec CLI is not on PATH; arm.json pins openspec $WANT_OPENSPEC (npm install -g @fission-ai/openspec@$WANT_OPENSPEC); /interlock:spec needs it"
OPENSPEC_VERSION=$(openspec --version 2>/dev/null | head -n 1 | tr -d '[:space:]')
[ "$OPENSPEC_VERSION" = "$WANT_OPENSPEC" ] \
  || fail "openspec is ${OPENSPEC_VERSION:-(no version printed)}, but arm.json pins $WANT_OPENSPEC (npm install -g @fission-ai/openspec@$WANT_OPENSPEC)"

# The test profile (design D16): written from the target's runner and project directory, in the form of
# shared/TEST-PROFILE.md at the pinned release. The runner was checked at the top, before anything ran.
mkdir -p .claude/testing
CHRONOMETER_PROFILE_RUNNER="$RUNNER" CHRONOMETER_PROFILE_DIR="$PROJECT_DIR" node -e '
  const runner = process.env.CHRONOMETER_PROFILE_RUNNER
  const cwd = process.env.CHRONOMETER_PROFILE_DIR
  const forms = {
    "node-test": {
      runner: "node:test",
      single_file: "node --test <path>",
      filter_syntax: "node --test --test-name-pattern \u0027<regex>\u0027 <path>"
    },
    vitest: {
      runner: "vitest",
      single_file: "npx vitest run <path>",
      filter_syntax: "npx vitest run -t \u0027<pattern>\u0027 <path>"
    }
  }
  const form = forms[runner]
  const profile = {
    version: 1,
    runner: form.runner,
    packageManager: "npm",
    unit: { command: "npm test", cwd, single_file: form.single_file, filter_syntax: form.filter_syntax },
    e2e: null,
    known_flaky: []
  }
  process.stdout.write(JSON.stringify(profile, null, 2) + "\n")
' > .claude/testing/profile.json
