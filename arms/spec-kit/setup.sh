#!/bin/sh
# spec-kit arm scaffold (design D11, D12). Check uv against the pin in arm.json, then run
# `specify init` from the pinned spec-kit ref (v1.2.2) into the work directory, so the scaffold
# commit holds .specify/ and .claude/skills/speckit-* and keeps them out of the scored diff.
# No clone is made: uv resolves the 40-character SHA itself, and a SHA that does not exist fails.
set -eu

ARM="spec-kit"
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

# The constitution names the task's target, so setup refuses to run without it (design 3).
[ -n "${CHRONOMETER_TARGET_PROJECT_DIR:-}" ] || fail "CHRONOMETER_TARGET_PROJECT_DIR is not set; refusing to set up"

WANT_UV=$(field pins.uv)
[ -n "$WANT_UV" ] || fail "pins.uv is missing in $ARM_JSON"
command -v uv >/dev/null 2>&1 || fail "uv is not on PATH; arm.json pins uv $WANT_UV"
UV_VERSION=$(uv --version | awk '{print $2}')
[ "$UV_VERSION" = "$WANT_UV" ] || fail "uv is $UV_VERSION, but arm.json pins $WANT_UV"

# spec-kit pulls in cryptography through mcp and pyjwt. From 49.0.0 on it has no wheel for macOS on Intel, so uv
# would build it with Rust, which the runner does not have. 48.0.1 is the last release with one. Never build it.
uv tool run --with "cryptography==48.0.1" --no-build-package cryptography --from "git+$URL@$SHA" specify init --here --force --non-interactive --integration claude --script sh \
  || fail "specify init failed for $URL at $SHA"

[ -d .specify ] || fail "specify init left no .specify/ directory"
ls .claude/skills/speckit-* >/dev/null 2>&1 || fail "specify init left no .claude/skills/speckit-* skills"

# The task template's legend line `- [P] tasks = ...` reads as an unfinished task to the harness's task
# counter (OpenSpec's own pattern). Put the mark in backticks, which the counter skips. Zero or several
# matches fail: the pack changed and the recipe has to be read again (design 7, D7).
TEMPLATE=.specify/templates/tasks-template.md
[ -f "$TEMPLATE" ] || fail "$TEMPLATE is missing after specify init"
node -e '
  const fs = require("fs")
  const file = process.argv[1]
  const legend = "- [P] tasks = different files, no dependencies"
  const lines = fs.readFileSync(file, "utf8").split("\n")
  const hits = []
  lines.forEach((line, i) => { if (line.replace(/\r$/, "") === legend) hits.push(i) })
  if (hits.length !== 1) {
    console.error("arm spec-kit setup: " + file + " holds the line \"" + legend + "\" " + hits.length + " times, expected once")
    process.exit(1)
  }
  lines[hits[0]] = lines[hits[0]].replace("[P]", "`[P]`")
  fs.writeFileSync(file, lines.join("\n"))
' "$TEMPLATE" || exit 1

# The constitution is an unfilled template; one line naming the repository's own instruction file and
# the task's test command replaces it.
if [ "$CHRONOMETER_TARGET_PROJECT_DIR" = "." ]; then
  WHERE="the repository root"
else
  WHERE="$CHRONOMETER_TARGET_PROJECT_DIR"
fi
mkdir -p .specify/memory
printf 'Follow the conventions in CLAUDE.md. The test command is `npm test`, run in %s.\n' "$WHERE" > .specify/memory/constitution.md
