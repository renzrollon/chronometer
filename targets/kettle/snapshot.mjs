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
// Command line (the checkout and the snapshot root come from kettle's declaration through
// lib/targets.mjs: the declared variable, else the declared default):
//   node targets/kettle/snapshot.mjs baseline [--out DIR]
//   node targets/kettle/snapshot.mjs wiring   [--out DIR]
// Default outputs are .cache/kettle/snapshots/baseline and .cache/kettle/snapshots/wiring.

import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isInside, realish } from '../../lib/scratch.mjs'
import { buildArchiveSnapshot, installAtomically, snapshotHash, tempBeside } from '../../lib/snapshot.mjs'
import { gitBuffer, resolveCommit } from '../../lib/target-git.mjs'
import { cacheDir, loadTargets, repoPath } from '../../lib/targets.mjs'
import { STRIP_LIST } from './strip-list.mjs'

// The pin has one definition: kettle's declaration, snapshots.baseline.
const BASELINE_PIN = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'target.json'), 'utf8')).snapshots.baseline
export const BASELINE_COMMIT = BASELINE_PIN.commit
export const BASELINE_TAG = BASELINE_PIN.ref

// --- helpers ----------------------------------------------------------------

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

  return buildArchiveSnapshot({ repo: kettleRepo, commit, strip: STRIP_LIST, outDir })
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

// The hash moved to lib/snapshot.mjs, where every target's oracle check reads it.
export { snapshotHash }

// --- command line -----------------------------------------------------------

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..', '..')

/** `<root>/.cache/kettle/snapshots`, from the declaration. */
const snapshotRoot = target => join(cacheDir(ROOT, target), 'snapshots')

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
  const target = loadTargets(ROOT).kettle
  const kettleRepo = repoPath(target)
  const snapshots = snapshotRoot(target)
  if (kind === 'baseline') {
    const outDir = flag >= 0 ? resolve(rest[flag + 1]) : join(snapshots, 'baseline')
    const built = await buildBaselineSnapshot({ kettleRepo, outDir })
    console.log(`baseline ${built.commit} -> ${built.outDir} (${snapshotHash(built.outDir)})`)
  } else if (kind === 'wiring') {
    const baselineDir = join(snapshots, 'baseline')
    if (!existsSync(baselineDir)) await buildBaselineSnapshot({ kettleRepo, outDir: baselineDir })
    const outDir = flag >= 0 ? resolve(rest[flag + 1]) : join(snapshots, 'wiring')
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

