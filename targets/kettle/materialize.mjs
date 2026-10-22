// Builds the kettle-derived grading files on demand, so no kettle source is ever committed here.
// Spec: kettle-target, "Kettle-derived files are materialized, never committed". Design: D3.
//
//   kettleRepoPath(env, home) -> path       KETTLE_REPO, else <home>/IdeaProjects/kettle
//   materializeTask({ manifest, kettleRepo, cacheDir }) -> { dir }
//
// `materializeTask` reads every hidden and oracle path of a task manifest with
// `git show <commit>:<path>`, verifies each against the SHA-256 the manifest records, and writes
// them to `<cacheDir>/<task>/<path>`. Every blob is read and verified in memory first. Only then
// is a temporary directory created inside `cacheDir` and renamed into place, so a hash mismatch, a
// missing checkout or a missing commit leaves nothing behind, and an earlier finished directory is
// replaced only by a complete one.
//
// Command line: node targets/kettle/materialize.mjs T1 [T2 ...]   (default cache .cache/kettle)

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isInside, realish } from '../../lib/scratch.mjs'
import { gitBuffer, resolveCommit } from './git.mjs'

/** KETTLE_REPO names the checkout; the documented default is ~/IdeaProjects/kettle. */
export function kettleRepoPath(env = process.env, home = homedir()) {
  return env.KETTLE_REPO || join(home, 'IdeaProjects', 'kettle')
}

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

export async function materializeTask({ manifest, kettleRepo, cacheDir }) {
  const task = manifest?.task ?? manifest?.id
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(String(task ?? ''))) throw new Error(`the manifest names no usable task id (${JSON.stringify(task)})`)
  if (!kettleRepo || !existsSync(kettleRepo)) {
    throw new Error(`the kettle checkout ${kettleRepo} does not exist; set KETTLE_REPO to a git repository that holds ${manifest.commit}`)
  }
  const commit = resolveCommit(kettleRepo, manifest.commit ?? manifest.sourceCommit)
  if (!commit) {
    throw new Error(`the kettle checkout ${kettleRepo} is not a git repository containing ${manifest.commit}; set KETTLE_REPO to one that does`)
  }
  if (isInside(realish(cacheDir), realish(kettleRepo))) {
    throw new Error(`refusing to materialize into ${cacheDir}: it lies inside the kettle checkout ${kettleRepo}`)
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
      bytes = gitBuffer(kettleRepo, ['show', `${commit}:${path}`])
    } catch (error) {
      throw new Error(`${task}: ${path} could not be read at ${commit} in ${kettleRepo}: ${error.message}`)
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

// --- command line -----------------------------------------------------------

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

async function main(tasks) {
  if (tasks.length === 0) {
    console.error('usage: node targets/kettle/materialize.mjs T1 [T2 ...]')
    process.exitCode = 2
    return
  }
  const kettleRepo = kettleRepoPath()
  for (const task of tasks) {
    const manifest = JSON.parse(readFileSync(join(ROOT, 'tasks', task, 'task.json'), 'utf8'))
    const { dir } = await materializeTask({ manifest, kettleRepo, cacheDir: join(ROOT, '.cache', 'kettle') })
    console.log(`${task} -> ${dir}`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
