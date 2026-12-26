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

/**
 * True for a path a workflow leaves behind, which is not the change. `withheldDirs` are the living-spec
 * directories the run started without (`withheldDirs` in lib/living-specs.mjs; none for any other run).
 * The run's tree never held them, so every path under one is the workflow's own: the OpenSpec CLI, for
 * one, writes `openspec/config.yaml` again when it starts a change.
 */
export function isArtifactPath(path, withheldDirs = []) {
  return matchesAny(ARTIFACT_GLOBS, path) || withheldDirs.some(dir => path.startsWith(`${dir}/`))
}
