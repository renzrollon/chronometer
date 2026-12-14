// Builds a target's grading files on demand, so no target source is ever committed here.
// Moved from targets/kettle/materialize.mjs materializeTask (task 2.7 of pluggable-eval-targets).
// Spec: eval-targets "Targets resolve in one place"; kettle-target "Kettle-derived files are
// materialized, never committed". Design: D3.
//
//   materializeTask({ manifest, repo, target, cacheDir }) -> { dir }
//
// Reads every hidden and oracle path of a task manifest with `git show <commit>:<path>` in the
// target's checkout `repo`, verifies each against the SHA-256 the manifest records, and writes
// them to `<cacheDir>/<task>/<path>`. Every blob is read and verified in memory first. Only then
// is a temporary directory created inside `cacheDir` and renamed into place, so a hash mismatch, a
// missing checkout or a missing commit leaves nothing behind, and an earlier finished directory is
// replaced only by a complete one. A message that asks the operator for the checkout names the
// target and the variable its declaration gives (`target.repo.env`).

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { TASK_ID_PATTERN } from './catalog.mjs'
import { isInside, realish } from './scratch.mjs'
import { gitBuffer, resolveCommit } from './target-git.mjs'

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

/** `[path, expectedHash]` for every hidden and oracle file of a manifest (list form, or path-to-hash maps). */
function wantedFiles(manifest) {
  const entries = []
  for (const key of ['hidden', 'oracle']) {
    const value = manifest[key]
    if (Array.isArray(value)) {
      for (const path of value) entries.push([path, manifest.sha256?.[path]])
    } else if (value && typeof value === 'object') {
      for (const [path, hash] of Object.entries(value)) entries.push([path, hash])
    }
  }
  return entries
}

function assertSafeRelative(path, what) {
  const parts = String(path).split('/')
  if (!path || path.startsWith('/') || parts.some(part => part === '..' || part === '')) {
    throw new Error(`${what} ${JSON.stringify(path)} is not a safe relative path`)
  }
}

/**
 * @param {{ manifest: object, repo: string, target: { name: string, repo: { env: string } }, cacheDir: string }} o
 * @returns {Promise<{ dir: string }>}
 */
export async function materializeTask({ manifest, repo, target, cacheDir }) {
  const task = manifest?.task ?? manifest?.id
  if (!TASK_ID_PATTERN.test(String(task ?? ''))) throw new Error(`the manifest names no usable task id (${JSON.stringify(task)})`)
  if (!repo || !existsSync(repo)) {
    throw new Error(`the ${target.name} checkout ${repo} does not exist; set ${target.repo.env} to a git repository that holds ${manifest.commit}`)
  }
  const commit = resolveCommit(repo, manifest.commit ?? manifest.sourceCommit)
  if (!commit) {
    throw new Error(`the ${target.name} checkout ${repo} is not a git repository containing ${manifest.commit}; set ${target.repo.env} to one that does`)
  }
  if (isInside(realish(cacheDir), realish(repo))) {
    throw new Error(`refusing to materialize into ${cacheDir}: it lies inside the ${target.name} checkout ${repo}`)
  }

  const wanted = wantedFiles(manifest)
  if (wanted.length === 0) throw new Error(`${task}: the manifest lists no hidden or oracle files`)

  // Read and verify everything before touching the cache.
  const verified = []
  for (const [path, expected] of wanted) {
    assertSafeRelative(path, `${task}: path`)
    if (!/^[0-9a-f]{64}$/.test(String(expected ?? ''))) throw new Error(`${task}: ${path} has no SHA-256 in the manifest`)
    let bytes
    try {
      bytes = gitBuffer(repo, ['show', `${commit}:${path}`])
    } catch (error) {
      throw new Error(`${task}: ${path} could not be read at ${commit} in ${repo}: ${error.message}`)
    }
    const actual = sha256(bytes)
    if (actual !== expected) {
      throw new Error(`${task}: ${path} hashes to ${actual} at ${commit}, but the manifest records ${expected}`)
    }
    verified.push([path, bytes])
  }

  const root = resolve(cacheDir)
  mkdirSync(root, { recursive: true })
  const finalDir = join(root, task)
  const tempDir = mkdtempSync(join(root, `.${task}.tmp-`))
  let aside = null
  try {
    for (const [path, bytes] of verified) {
      mkdirSync(dirname(join(tempDir, path)), { recursive: true })
      writeFileSync(join(tempDir, path), bytes)
    }
    if (existsSync(finalDir)) {
      aside = `${tempDir}.old`
      renameSync(finalDir, aside)
    }
    try {
      renameSync(tempDir, finalDir)
    } catch (error) {
      if (aside) renameSync(aside, finalDir)
      throw error
    }
  } catch (error) {
    rmSync(tempDir, { recursive: true, force: true })
    throw error
  }
  if (aside) rmSync(aside, { recursive: true, force: true })
  return { dir: finalDir }
}
