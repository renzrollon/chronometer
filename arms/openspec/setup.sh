#!/bin/sh
# OpenSpec arm scaffold (design D3, D4). Pre-registered from OpenSpec 2.3.0 (@fission-ai/openspec): refuse
# a Node below the CLI's floor and any `openspec --version` but the pin, install the CLI's skills for
# Claude Code into this work tree, and fail unless exactly the seven skills of the `core` profile came out.
# The arm has no source to clone. Its workflow is the CLI's own, so the pin is a version.
#
# At 2.3.0 `openspec init` defaults to the global scope, which writes the skills into the runner's home,
# and a global config on the runner can change the profile and the delivery. So the install names its
# tool, profile and scope itself, and runs with its configuration and data folders under the arm scratch
# directory: $CHRONOMETER_ARM_DIR, else <work directory>.arm. That folder lies beside the work tree, never
# inside it, so nothing it holds reaches the scaffold commit.
set -eu

ARM="openspec"
HERE=$(cd "$(dirname "$0")" && pwd)
ARM_JSON="$HERE/arm.json"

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

# 1. Node (design D3): the floor OpenSpec 2.3.0 declares. Source: @fission-ai/openspec@2.3.0 engines.node.
# `engines` is advisory, so an older Node may still print the right openspec version and fail part-way
# through a paid run. Repeated from arms/interlock/setup.sh, not shared: the recipe hash covers an arm's own
# three files only, so a shared script would change an arm without changing its hash.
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

# 2. The CLI version is the pin (arm.json pins.openspec, design D3); any other fails before anything is installed.
WANT_OPENSPEC=$(field pins.openspec)
[ -n "$WANT_OPENSPEC" ] || fail "pins.openspec is missing in $ARM_JSON"
command -v openspec >/dev/null 2>&1 \
  || fail "the openspec CLI is not on PATH; arm.json pins openspec $WANT_OPENSPEC (npm install -g @fission-ai/openspec@$WANT_OPENSPEC)"
OPENSPEC_VERSION=$(openspec --version 2>/dev/null | head -n 1 | tr -d '[:space:]')
[ "$OPENSPEC_VERSION" = "$WANT_OPENSPEC" ] \
  || fail "openspec is ${OPENSPEC_VERSION:-(no version printed)}, but arm.json pins $WANT_OPENSPEC (npm install -g @fission-ai/openspec@$WANT_OPENSPEC)"

# 3. The install (design D4). One scratch directory from an earlier run could carry its configuration into
# this install, so an existing one fails. XDG_CONFIG_HOME and XDG_DATA_HOME point into it: the data folder is
# where init records the project path, and neither may be the runner's.
WORK=$(pwd -P)
SCRATCH="${CHRONOMETER_ARM_DIR:-$WORK.arm}"
[ ! -e "$SCRATCH" ] || fail "$SCRATCH already exists; every run needs a fresh arm scratch directory"
mkdir -p "$SCRATCH/xdg-config" "$SCRATCH/xdg-data" || fail "could not create $SCRATCH"
XDG_CONFIG_HOME="$SCRATCH/xdg-config"
XDG_DATA_HOME="$SCRATCH/xdg-data"
export XDG_CONFIG_HOME XDG_DATA_HOME
openspec init --tools claude --profile core --scope project --no-animation . \
  || fail "openspec init failed"

# 4. Exactly the seven skills of the core profile, no more and no fewer. A different set would mean a
# different arm, so each missing and each unexpected name is reported.
WANT_SKILLS="openspec openspec-explore openspec-propose openspec-apply-change openspec-archive-change openspec-sync-specs openspec-update-change"
MISSING=""
UNEXPECTED=""
for skill in $WANT_SKILLS; do
  [ -e ".claude/skills/$skill" ] || MISSING="$MISSING $skill"
done
if [ -d .claude/skills ]; then
  for entry in .claude/skills/* .claude/skills/.[!.]*; do
    [ -e "$entry" ] || [ -L "$entry" ] || continue
    name=${entry#.claude/skills/}
    case " $WANT_SKILLS " in
      *" $name "*) ;;
      *) UNEXPECTED="$UNEXPECTED $name" ;;
    esac
  done
fi
if [ -n "$MISSING" ] || [ -n "$UNEXPECTED" ]; then
  fail "the install left the wrong skills in .claude/skills/; missing:${MISSING:- none}; unexpected:${UNEXPECTED:- none}"
fi
