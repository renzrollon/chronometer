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


WANT_UV=$(field pins.uv)
[ -n "$WANT_UV" ] || fail "pins.uv is missing in $ARM_JSON"
command -v uv >/dev/null 2>&1 || fail "uv is not on PATH; arm.json pins uv $WANT_UV"
UV_VERSION=$(uv --version | awk '{print $2}')
[ "$UV_VERSION" = "$WANT_UV" ] || fail "uv is $UV_VERSION, but arm.json pins $WANT_UV"

uv tool run --from "git+$URL@$SHA" specify init --here --force --non-interactive --integration claude --script sh \
  || fail "specify init failed for $URL at $SHA"

[ -d .specify ] || fail "specify init left no .specify/ directory"
ls .claude/skills/speckit-* >/dev/null 2>&1 || fail "specify init left no .claude/skills/speckit-* skills"

# The constitution is an unfilled template; one line naming kettle's conventions and test command replaces it.
mkdir -p .specify/memory
cat > .specify/memory/constitution.md <<'MD'
Follow the conventions in CLAUDE.md (integer-pence money, domain errors as classes, injected clocks, zero dependencies, .mjs modules); the test command is `npm test`.
MD
