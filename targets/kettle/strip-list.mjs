// The answer key and the operator's own tooling, removed from every kettle snapshot.
// Spec: kettle-target, "Baseline snapshot with the answer key stripped". The nine entries are
// the spec's list verbatim; `isStripped` is the one matcher, so the snapshot builder and any
// reader agree on what a strip-list path is.

import { matchesAny } from '../../lib/globs.mjs'

export const STRIP_LIST = Object.freeze([
  'openspec/changes/open-the-second-counter/**',
  'docs/second-counter-brief.md',
  '.claude/skills/**',
  '.claude/commands/**',
  '.claude/settings.json',
  '.claude/autonomy.json',
  '.claude/metrics/**',
  '.claude/testing/**',
  'RECORDING.md'
])

/** The paths the spec says a snapshot keeps. Documentation of intent; the builder removes only STRIP_LIST. */
export const KEEP_LIST = Object.freeze([
  'src/**',
  'test/**',
  'package.json',
  'CLAUDE.md',
  'README.md',
  'CHANGELOG.md',
  '.gitignore',
  'openspec/specs/**',
  'openspec/config.yaml',
  'openspec/initial-architecture.md'
])

/** True when a posix path relative to the snapshot root is on the strip list. */
export function isStripped(path) {
  return matchesAny(STRIP_LIST, path)
}
