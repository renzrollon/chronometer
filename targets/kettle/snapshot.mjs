// Builds the frozen kettle starting points the arms work on, without the answer key.
// Spec: kettle-target. Design: "Snapshot construction".
//
//   buildBaselineSnapshot({ kettleRepo, outDir, expectedCommit = '18a56de', tag = 'demo-baseline' })
//     -> { commit, outDir }
//   buildWiringSnapshot({ kettleRepo, baselineDir, outDir, featureCommit, oraclePaths, sha256? })
//     -> { outDir }
//   snapshotHash(dir) -> sha256 hex over every path and content under dir
//
// A snapshot is a plain file tree: no `.git`, no history, no tags. Both builders work in a
// temporary directory beside `outDir` and rename it into place only after every check passed, so
// a refusal or a failure leaves `outDir` exactly as it was.
//
// Command line (the kettle checkout is KETTLE_REPO, default ~/IdeaProjects/kettle):
//   node targets/kettle/snapshot.mjs baseline [--out DIR]
//   node targets/kettle/snapshot.mjs wiring   [--out DIR]
// Default outputs are .cache/kettle/snapshots/baseline and .cache/kettle/snapshots/wiring.

import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  renameSync,
  rmSync,
  rmdirSync,
  writeFileSync
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { isInside, realish } from '../../lib/scratch.mjs'
import { GIT_ENV, git, gitBuffer, resolveCommit } from './git.mjs'
import { isStripped } from './strip-list.mjs'
import { kettleRepoPath } from './materialize.mjs'

export const BASELINE_COMMIT = '18a56de'
export const BASELINE_TAG = 'demo-baseline'
const SNAPSHOT_ROOT = join('.cache', 'kettle', 'snapshots')

// --- helpers ----------------------------------------------------------------

/** Every file (and symlink) under root as a sorted list of posix paths relative to it. */
function listFiles(root, rel = '') {
  const out = []
  for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
    const path = rel ? `${rel}/${entry.name}` : entry.name
    if (entry.isDirectory()) out.push(...listFiles(root, path))
    else out.push(path)
  }
  return out.sort()
}

/** Remove every empty directory under root, deepest first. The root itself stays. */
function removeEmptyDirs(root, rel = '') {
  for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const path = rel ? `${rel}/${entry.name}` : entry.name
    removeEmptyDirs(root, path)
    if (readdirSync(join(root, path)).length === 0) rmdirSync(join(root, path))
  }
}

/** The git blob id of a file's bytes, in the repository's own object format. */
function blobId(bytes, like) {
  const algorithm = like.length === 64 ? 'sha256' : 'sha1'
  return createHash(algorithm).update(`blob ${bytes.length}\0`).update(bytes).digest('hex')
}

/** What git would store for this path: file bytes, or the link target for a symlink. */
function storedBytes(path) {
  return lstatSync(path).isSymbolicLink() ? Buffer.from(readlinkSync(path)) : readFileSync(path)
}

function assertSafeRelative(path, what) {
  const parts = String(path).split('/')
  if (!path || path.startsWith('/') || parts.some(part => part === '..' || part === '')) {
    throw new Error(`${what} ${JSON.stringify(path)} is not a safe relative path`)
  }
}

/** Refuse to write inside the kettle checkout: a snapshot there would pollute the answer key's repository. */
function assertOutsideKettle(outDir, kettleRepo) {
  const out = realish(outDir)
  const kettle = realish(kettleRepo)
  if (isInside(out, kettle)) {
    throw new Error(`refusing to write ${out}: it lies inside the kettle checkout ${kettle}`)
  }
}

/** A fresh temporary directory beside `outDir`, so the final rename stays on one filesystem. */
function tempBeside(outDir) {
  const parent = dirname(resolve(outDir))
  mkdirSync(parent, { recursive: true })
  return mkdtempSync(join(parent, `.${basename(outDir)}.tmp-`))
}

/** Replace `outDir` with `tempDir`; the old tree is moved aside first and restored if the rename fails. */
function installAtomically(tempDir, outDir) {
  const target = resolve(outDir)
  let aside = null
  if (existsSync(target)) {
    aside = `${tempDir}.old`
    renameSync(target, aside)
  }
  try {
    renameSync(tempDir, target)
  } catch (error) {
    if (aside) renameSync(aside, target)
    throw error
  }
  if (aside) rmSync(aside, { recursive: true, force: true })
}

// --- baseline ---------------------------------------------------------------

/**
 * `git archive` of the tag, minus the strip list, minus emptied directories, verified against
 * the tag's blob ids. Refuses, naming both commits, when the tag has moved.
 */
export async function buildBaselineSnapshot({ kettleRepo, outDir, expectedCommit = BASELINE_COMMIT, tag = BASELINE_TAG }) {
  if (!kettleRepo || !existsSync(kettleRepo)) throw new Error(`the kettle checkout ${kettleRepo} does not exist`)
  assertOutsideKettle(outDir, kettleRepo)

  const commit = resolveCommit(kettleRepo, tag)
  if (!commit) throw new Error(`tag ${tag} does not resolve to a commit in the kettle checkout ${kettleRepo}`)
  if (!commit.startsWith(expectedCommit)) {
    throw new Error(`tag ${tag} resolves to ${commit}, but the baseline must be ${expectedCommit}; refusing to build a snapshot from a moved tag`)
  }

  const tempDir = tempBeside(outDir)
  try {
    const archive = gitBuffer(kettleRepo, ['archive', '--format=tar', commit])
    const untar = spawnSync('tar', ['-x', '-C', tempDir, '-f', '-'], { input: archive, env: GIT_ENV, maxBuffer: 1 << 20 })
    if (untar.error || untar.status !== 0) {
      throw new Error(`tar could not unpack the archive of ${commit} (${untar.error?.message ?? (untar.stderr || '').toString().trim()})`)
    }

    for (const path of listFiles(tempDir)) if (isStripped(path)) rmSync(join(tempDir, path), { force: true })
    removeEmptyDirs(tempDir)

    verifyAgainstTree({ kettleRepo, commit, dir: tempDir })
    installAtomically(tempDir, outDir)
  } catch (error) {
    rmSync(tempDir, { recursive: true, force: true })
    throw error
  }
  return { commit, outDir: resolve(outDir) }
}

/**
 * Every kept path equals the tag's blob, and nothing is present that the tag does not hold.
 * Throws naming the first difference.
 */
function verifyAgainstTree({ kettleRepo, commit, dir }) {
  const listing = git(kettleRepo, ['ls-tree', '-r', '-z', commit]).split('\0').filter(Boolean)
  const blobs = new Map()
  for (const record of listing) {
    const tab = record.indexOf('\t')
    const [, type, id] = record.slice(0, tab).split(' ')
    if (type === 'blob') blobs.set(record.slice(tab + 1), id)
  }
  const present = new Set(listFiles(dir))
  for (const [path, id] of blobs) {
    if (isStripped(path)) {
      if (present.has(path)) throw new Error(`${path} is on the strip list but is still in the snapshot`)
      continue
    }
    if (!present.has(path)) throw new Error(`${path} is in ${commit} but missing from the snapshot`)
    const actual = blobId(storedBytes(join(dir, path)), id)
    if (actual !== id) throw new Error(`${path} differs from ${commit}: snapshot blob ${actual}, tag blob ${id}`)
  }
  for (const path of present) {
    if (!blobs.has(path)) throw new Error(`${path} is in the snapshot but not in ${commit}`)
  }
}

// --- wiring -----------------------------------------------------------------

/**
 * The baseline plus each oracle path read from the feature commit. `sha256`, when given, maps a
 * path to the SHA-256 its task manifest records; a different blob refuses the build.
 */
export async function buildWiringSnapshot({ kettleRepo, baselineDir, outDir, featureCommit, oraclePaths, sha256 = {} }) {
  if (!kettleRepo || !existsSync(kettleRepo)) throw new Error(`the kettle checkout ${kettleRepo} does not exist`)
  if (!baselineDir || !existsSync(baselineDir)) throw new Error(`the baseline snapshot ${baselineDir} does not exist`)
  assertOutsideKettle(outDir, kettleRepo)
  const commit = resolveCommit(kettleRepo, featureCommit)
  if (!commit) throw new Error(`commit ${featureCommit} is not in the kettle checkout ${kettleRepo}`)

  // Read and verify every oracle file before creating anything.
  const files = new Map()
  for (const path of [...new Set(oraclePaths)]) {
    assertSafeRelative(path, 'oracle path')
    let bytes
    try {
      bytes = gitBuffer(kettleRepo, ['show', `${commit}:${path}`])
    } catch (error) {
      throw new Error(`${path} could not be read at ${commit}: ${error.message}`)
    }
    const want = sha256[path]
    if (want) {
      const actual = createHash('sha256').update(bytes).digest('hex')
      if (actual !== want) throw new Error(`${path} at ${commit} hashes to ${actual}, but the manifest records ${want}`)
    }
    files.set(path, bytes)
  }

  const tempDir = tempBeside(outDir)
  try {
    cpSync(baselineDir, tempDir, { recursive: true, verbatimSymlinks: true })
    for (const [path, bytes] of files) {
      mkdirSync(dirname(join(tempDir, path)), { recursive: true })
      writeFileSync(join(tempDir, path), bytes)
    }
    installAtomically(tempDir, outDir)
  } catch (error) {
    rmSync(tempDir, { recursive: true, force: true })
    throw error
  }
  return { outDir: resolve(outDir) }
}

// --- identity ---------------------------------------------------------------

/** SHA-256 over every file's path and content, in path order. The oracle cache keys on it. */
export function snapshotHash(dir) {
  const hash = createHash('sha256')
  for (const path of listFiles(dir)) {
    const content = createHash('sha256').update(storedBytes(join(dir, path))).digest('hex')
    hash.update(`${path}\0${content}\n`)
  }
  return hash.digest('hex')
}

// --- command line -----------------------------------------------------------

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..', '..')

function readManifest(task) {
  return JSON.parse(readFileSync(join(ROOT, 'tasks', task, 'task.json'), 'utf8'))
}

/** The T1-T8 oracle files and their hashes, from the shipped manifests, with T9's feature commit. */
export function wiringInputs() {
  const oraclePaths = []
  const sha256 = {}
  for (const task of ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8']) {
    const manifest = readManifest(task)
    for (const path of manifest.oracle) {
      oraclePaths.push(path)
      sha256[path] = manifest.sha256[path]
    }
  }
  return { oraclePaths, sha256, featureCommit: readManifest('T9').commit }
}

async function main(argv) {
  const [kind, ...rest] = argv
  const flag = rest.indexOf('--out')
  const kettleRepo = kettleRepoPath()
  if (kind === 'baseline') {
    const outDir = flag >= 0 ? resolve(rest[flag + 1]) : join(ROOT, SNAPSHOT_ROOT, 'baseline')
    const built = await buildBaselineSnapshot({ kettleRepo, outDir })
    console.log(`baseline ${built.commit} -> ${built.outDir} (${snapshotHash(built.outDir)})`)
  } else if (kind === 'wiring') {
    const baselineDir = join(ROOT, SNAPSHOT_ROOT, 'baseline')
    if (!existsSync(baselineDir)) await buildBaselineSnapshot({ kettleRepo, outDir: baselineDir })
    const outDir = flag >= 0 ? resolve(rest[flag + 1]) : join(ROOT, SNAPSHOT_ROOT, 'wiring')
    const built = await buildWiringSnapshot({ kettleRepo, baselineDir, outDir, ...wiringInputs() })
    console.log(`wiring -> ${built.outDir} (${snapshotHash(built.outDir)})`)
  } else {
    console.error('usage: node targets/kettle/snapshot.mjs baseline|wiring [--out DIR]')
    process.exitCode = 2
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}

