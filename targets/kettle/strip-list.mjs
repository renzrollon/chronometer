// The answer key and the operator's own tooling, removed from every kettle snapshot.
// Spec: kettle-target, "Baseline snapshot with the answer key stripped". The list is read from
// targets/kettle/target.json (`strip`), where the nine entries are the spec's list verbatim;
// `isStripped` is the one matcher, so the snapshot builder and any reader agree on what a
// strip-list path is.

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { matchesAny } from '../../lib/globs.mjs'

/** The strip list has one definition: kettle's declaration, `strip`. */
export const STRIP_LIST = Object.freeze([
  ...JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'target.json'), 'utf8')).strip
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
