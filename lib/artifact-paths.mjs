// Single canonical artifact list (outcome-grading spec). Import it; never restate it.
import { matchesAny } from './globs.mjs'

export const ARTIFACT_GLOBS = Object.freeze([
  'openspec/changes/**',
  '.specify/**',
  'specs/**',
  'docs/superpowers/**',
  '.superpowers/**',
  '.scratch/**',
  'docs/plans/**',
  'docs/adr/**',
  'GLOSSARY.md'
])

export function isArtifactPath(path) {
  return matchesAny(ARTIFACT_GLOBS, path)
}
