#!/bin/sh
# mattpocock arm scaffold (design D12). Clone mattpocock/skills at the pinned commit and fail unless
# HEAD is the pin. The driver loads the clone's root with --plugin-dir; it is the plugin
# (.claude-plugin/plugin.json, name mattpocock-skills). Never --bare, which hides the skill list.
#
# /setup-matt-pocock-skills is interactive, so this script does what its README section 4 does for
# the answers the plan fixes: local-markdown tracker (A), default triage labels (B, the `triage`
# skill ships with the plugin) and single-context domain docs (C). It copies the skill's own seed
# templates from the pinned clone, appends the ticket-closing section to the tracker document, and
# adds the `## Agent skills` block to CLAUDE.md.
# The clone lives beside the work directory: $CHRONOMETER_ARM_DIR, else <work directory>.arm.
set -eu

ARM="mattpocock"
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

SEEDS="$CLONE/skills/engineering/setup-matt-pocock-skills"
for seed in issue-tracker-local.md domain.md triage-labels.md; do
  [ -f "$SEEDS/$seed" ] || fail "$SEEDS/$seed is missing from the pinned clone"
done
[ -f CLAUDE.md ] || fail "CLAUDE.md is missing; the setup skill edits the file that exists and never creates one"

# The pack commits its work, and its code review compares a commit with HEAD, so it needs that commit.
# A run has no git identity of its own, and git then refuses the commit with "Author identity unknown".
# This one is local to the work repository and never enters the graded diff.
git config user.name chronometer || fail "could not set the git identity of the work repository"
git config user.email eval@chronometer.invalid || fail "could not set the git identity of the work repository"

mkdir -p docs/agents
cp "$SEEDS/issue-tracker-local.md" docs/agents/issue-tracker.md
cp "$SEEDS/domain.md" docs/agents/domain.md
cp "$SEEDS/triage-labels.md" docs/agents/triage-labels.md

# The pack says a ticket is resolved "the way the issue tracker closes work", and its local-markdown
# tracker document does not say how. The tracker document is where a repository states that, so the
# closing rule goes there (design 5). Completeness and the implement repeat read the checkboxes.
cat >> docs/agents/issue-tracker.md <<'MD'

## When a skill says to resolve or close a ticket

Write every acceptance criterion of a ticket as a checkbox (`- [ ]`), at least one per ticket. Tick each criterion that holds (`- [x]`), then set the ticket's `**Status:**` line to `resolved`. Leave a criterion that does not hold unticked.
MD

cat >> CLAUDE.md <<'MD'

## Agent skills

### Issue tracker

Issues and specs live as local markdown under `.scratch/<feature-slug>/`. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default triage labels. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
MD
