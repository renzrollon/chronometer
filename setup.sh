#!/bin/sh
# The bootstrap of the guided setup. Node cannot install itself, so this one file is POSIX sh: it
# does only what must happen before a Node exists, then hands every argument to bin/setup.mjs.
# Spec: guided-setup "Bootstrap works without Node" and the requirements after it.
# Design: sections 3 and 4, D3, D12, D19, D24. The one Node version is the line below.
#
#   sh setup.sh [phase] [--dry-run] [--yes] [--source <target>=<path>] [--help]
#
# What it never does: call sudo, pipe a download into a shell or into tar, take its download host
# from a variable, or replace a ~/opt/node folder that exists.

NODE_VERSION="22.20.0"

# Copied from the guide's Node block (docs/operator-guide.md, "Install Node, the tools and the
# profile"): the platform mapping and the SHA-256 comparison, here with a file for each download.

usage() {
  cat <<USAGE
Usage: sh setup.sh [phase] [--dry-run] [--yes] [--source <target>=<path>] [--help]

Installs Node $NODE_VERSION under ~/opt/node when that folder does not exist, then runs
bin/setup.mjs with the same arguments. That command prepares this account for one phase
(default: plan-mode-smoke): the profile block, the tools at their pins, the targets' sources
and the tasks' builds.

It asks you to type "disposable" first, then shows its plan and asks for a yes.
It never creates an account, never calls sudo, never asks for or stores the Claude token,
and makes no model call.

  --dry-run   download nothing and change nothing; print the plan
  --yes       answer the plan with a yes (it does not stand in for "disposable")
  --source    give a target's source: a bundle file or a folder, never a URL
  --help      print this text
USAGE
}

fail() {
  printf '%s\n' "setup.sh: $*" >&2
  exit 1
}

DRY_RUN=0
for arg in "$@"; do
  case "$arg" in
    --help | -h)
      usage
      exit 0
      ;;
    --dry-run) DRY_RUN=1 ;;
  esac
done

# Refuse root and other systems before anything is read or written.
[ -n "$HOME" ] || fail "HOME is not set"
if [ "$(id -u)" = "0" ]; then
  fail "this does not run as root; run it as the runner account (the account is made by hand, see docs/operator-guide.md)"
fi

SYSTEM=$(uname -s)
MACHINE=$(uname -m)
case "$SYSTEM" in
  Darwin) OS=darwin ;;
  Linux) OS=linux ;;
  *) fail "unsupported system $SYSTEM; macOS and Linux are supported" ;;
esac
case "$MACHINE" in
  x86_64) CPU=x64 ;;
  arm64 | aarch64) CPU=arm64 ;;
  *) fail "unsupported machine type $MACHINE; x86_64 and arm64 are supported" ;;
esac

# Name what is missing, with the line an administrator runs; install nothing.
MISSING=""
command -v curl > /dev/null 2>&1 || MISSING="$MISSING curl"
command -v tar > /dev/null 2>&1 || MISSING="$MISSING tar"
command -v git > /dev/null 2>&1 || MISSING="$MISSING git"
SUM_TOOL=""
if command -v sha256sum > /dev/null 2>&1; then
  SUM_TOOL="sha256sum"
elif command -v shasum > /dev/null 2>&1; then
  SUM_TOOL="shasum -a 256"
else
  MISSING="$MISSING sha256sum"
fi
if [ -n "$MISSING" ]; then
  printf '%s\n' "setup.sh: missing on this system:$MISSING" >&2
  if [ "$OS" = "darwin" ]; then
    printf '%s\n' "An administrator installs them with: xcode-select --install   (or: brew install$MISSING)" >&2
  else
    printf '%s\n' "An administrator installs them with: sudo apt-get update && sudo apt-get install -y git curl ca-certificates tar coreutils" >&2
    printf '%s\n' "On a dnf-based distribution: sudo dnf install -y git curl ca-certificates tar coreutils" >&2
  fi
  exit 1
fi

NODE_HOME="$HOME/opt/node"
HERE=$(cd "$(dirname "$0")" && pwd) || fail "cannot find the folder of this script"
ARCHIVE="node-v$NODE_VERSION-$OS-$CPU.tar.gz"
BASE_URL="https://nodejs.org/dist/v$NODE_VERSION"

# A ~/opt/node at another version is never replaced, and the refusal comes before the dry run.
HAVE_PINNED=0
if [ -e "$NODE_HOME" ] || [ -L "$NODE_HOME" ]; then
  FOUND=""
  if [ -x "$NODE_HOME/bin/node" ]; then
    FOUND=$("$NODE_HOME/bin/node" --version 2> /dev/null | head -n 1 | tr -d '[:space:]')
  fi
  if [ "$FOUND" = "v$NODE_VERSION" ]; then
    HAVE_PINNED=1
  else
    printf '%s\n' "setup.sh: $NODE_HOME holds ${FOUND:-no node I can run}, and this setup pins v$NODE_VERSION." >&2
    printf '%s\n' "Nothing was changed. Move the folder away, then run this again: mv \"$NODE_HOME\" \"$NODE_HOME.old\"" >&2
    exit 1
  fi
fi

if [ "$DRY_RUN" = "1" ] && [ "$HAVE_PINNED" = "0" ]; then
  printf '%s\n' "Dry run: no Node is installed at $NODE_HOME, so nothing is started."
  printf '%s\n' "A real run would download $BASE_URL/$ARCHIVE"
  printf '%s\n' "and $BASE_URL/SHASUMS256.txt, compare the SHA-256, and unpack into a new folder under $HOME/opt renamed to $NODE_HOME."
  printf '%s\n' "With a Node of your own, run: node bin/setup.mjs --dry-run"
  exit 1
fi

if [ "$HAVE_PINNED" = "0" ]; then
  mkdir -p "$HOME/opt" || fail "cannot create $HOME/opt"
  DOWNLOADS="$HOME/opt/node-download.$$"
  UNPACK="$HOME/opt/node-unpack.$$"
  cleanup() {
    rm -rf "$DOWNLOADS" "$UNPACK"
  }
  trap cleanup EXIT
  mkdir "$DOWNLOADS" || fail "cannot create $DOWNLOADS"

  curl -fsSL -o "$DOWNLOADS/$ARCHIVE" "$BASE_URL/$ARCHIVE" || fail "the download of $BASE_URL/$ARCHIVE failed"
  curl -fsSL -o "$DOWNLOADS/SHASUMS256.txt" "$BASE_URL/SHASUMS256.txt" || fail "the download of $BASE_URL/SHASUMS256.txt failed"

  # The rule of checksumFor in lib/setup-plan.mjs: the name is compared whole, never as a pattern, and
  # two different sums for it are refused.
  WANT=""
  while read -r SUM NAME || [ -n "$SUM" ]; do
    NAME=${NAME#\*}
    [ "${NAME#./}" = "$ARCHIVE" ] || continue
    [ -z "$WANT" ] || [ "$WANT" = "$SUM" ] || fail "SHASUMS256.txt gives $ARCHIVE two different sums; nothing was unpacked"
    WANT=$SUM
  done < "$DOWNLOADS/SHASUMS256.txt"
  [ -n "$WANT" ] || fail "SHASUMS256.txt has no line for $ARCHIVE; nothing was unpacked"
  GOT=$($SUM_TOOL "$DOWNLOADS/$ARCHIVE" | cut -d ' ' -f 1)
  if [ "$WANT" != "$GOT" ]; then
    rm -f "$DOWNLOADS/$ARCHIVE"
    fail "the SHA-256 of $ARCHIVE is $GOT, and the published one is $WANT; the download was deleted and nothing was unpacked"
  fi

  mkdir "$UNPACK" || fail "cannot create $UNPACK"
  tar -xzf "$DOWNLOADS/$ARCHIVE" -C "$UNPACK" --strip-components=1 || fail "unpacking $ARCHIVE failed"
  [ -x "$UNPACK/bin/node" ] || fail "$ARCHIVE holds no bin/node"
  if [ -e "$NODE_HOME" ] || [ -L "$NODE_HOME" ]; then
    fail "$NODE_HOME appeared while this ran; it was left as it is"
  fi
  mv "$UNPACK" "$NODE_HOME" || fail "cannot rename the unpacked folder to $NODE_HOME"
  rm -rf "$DOWNLOADS"
  trap - EXIT
fi

exec "$NODE_HOME/bin/node" "$HERE/bin/setup.mjs" "$@"
