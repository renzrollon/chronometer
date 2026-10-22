#!/usr/bin/env node
// Task catalog commands (spec: task-catalog; design D3, "Task catalog" oracle check).
//
//   node bin/tasks.mjs validate
//   node bin/tasks.mjs materialize <task|all>
//   node bin/tasks.mjs oracle <task|all>
//
// `validate` runs the catalog validator over this repository. `materialize` reads each task's
// hidden and oracle files out of $KETTLE_REPO into .cache/kettle/<task>/, hash verified.
// `oracle` builds the task's snapshot, overlays the oracle files and the hidden tests, and runs
// `testArgv` (graders/hidden.mjs) on the hidden test files and on every baseline test file the
// task did not replace, through lib/shell.mjs. A pass is cached under a key hashed from the
// manifest and the snapshot hash, so an unchanged task is not rerun; a failure is never cached.
//
// Importing this module runs nothing.

import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { TASK_IDS, validateCatalog } from '../lib/catalog.mjs'
import { gradingEnv } from '../lib/env.mjs'
import { assertScratchRootOutside, protectedRoots, realish } from '../lib/scratch.mjs'
import { shell } from '../lib/shell.mjs'
import { argvCommand, assertRelativeInside, baselineRunnableTests } from '../graders/common.mjs'
import { parseTapTests, testArgv } from '../graders/hidden.mjs'
import { kettleRepoPath, materializeTask } from '../targets/kettle/materialize.mjs'
import { buildBaselineSnapshot, buildWiringSnapshot, snapshotHash, wiringInputs } from '../targets/kettle/snapshot.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CACHE_DIR = join(ROOT, '.cache', 'kettle')
const SNAPSHOT_DIR = join(CACHE_DIR, 'snapshots')
export const ORACLE_CACHE_FILE = join(CACHE_DIR, 'oracle-cache.json')
const TAIL_CHARS = 2000

const sha256 = text => createHash('sha256').update(text).digest('hex')

/** Stable text for a manifest's identity: task, snapshot, commit and every listed path with its hash. */
function manifestKey(manifest) {
  const list = key => [...(Array.isArray(manifest[key]) ? manifest[key] : [])].sort()
  const hashes = manifest.sha256 && typeof manifest.sha256 === 'object' ? manifest.sha256 : {}
  const sortedHashes = Object.fromEntries(Object.keys(hashes).sort().map(path => [path, hashes[path]]))
  return JSON.stringify({
    task: manifest.task ?? null,
    snapshot: manifest.snapshot ?? null,
    commit: manifest.commit ?? null,
    hidden: list('hidden'),
    oracle: list('oracle'),
    sha256: sortedHashes
  })
}

function readCache(file) {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function writeCache(file, cache) {
  mkdirSync(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  writeFileSync(temp, `${JSON.stringify(cache, null, 2)}\n`)
  renameSync(temp, file)
}

/**
 * The oracle check with its content cache.
 *
 * `run()` is the actual suite run and returns `{ passed, output }`. The cache key hashes the
 * manifest (task.json's identity and every file hash) together with the snapshot hash, so any
 * change to either reruns it. Only a pass is recorded: a failed check is rerun every time.
 *
 * @returns {Promise<{ passed: boolean, cached: boolean, message: string, output?: string }>}
 */
export async function oracleCheck({ manifest, snapshotHash: snapshot, cacheFile, run }) {
  const task = manifest?.task ?? 'task'
  const key = sha256(`${manifestKey(manifest)}\n${snapshot}`)
  const cache = cacheFile ? readCache(cacheFile) : {}
  const hit = cache[task]
  if (hit && hit.key === key && hit.passed === true) {
    return { passed: true, cached: true, message: `${task}: oracle check passed earlier; reusing the cached pass (task.json and snapshot unchanged)` }
  }
  const result = await run()
  const passed = result?.passed === true
  if (cacheFile) {
    const next = readCache(cacheFile)
    if (passed) next[task] = { key, passed: true, snapshotHash: snapshot }
    else delete next[task]
    writeCache(cacheFile, next)
  }
  return {
    passed,
    cached: false,
    message: passed ? `${task}: oracle check passed` : `${task}: oracle check FAILED`,
    output: result?.output ?? ''
  }
}

/** The snapshot a task works on, built on demand. Returns its directory. */
async function ensureSnapshot({ kind, kettleRepo, snapshotRoot = SNAPSHOT_DIR }) {
  const baselineDir = join(snapshotRoot, 'baseline')
  if (!existsSync(baselineDir)) await buildBaselineSnapshot({ kettleRepo, outDir: baselineDir })
  if (kind === 'baseline') return baselineDir
  const wiringDir = join(snapshotRoot, 'wiring')
  if (!existsSync(wiringDir)) await buildWiringSnapshot({ kettleRepo, baselineDir, outDir: wiringDir, ...wiringInputs() })
  return wiringDir
}

/** The tail of a test run's output, for a refusal message. */
function tail(text) {
  const clean = String(text ?? '').trimEnd()
  return clean.length > TAIL_CHARS ? `...${clean.slice(-TAIL_CHARS)}` : clean
}

/**
 * Overlay the oracle files and hidden tests on a copy of the snapshot and run the tests: the
 * hidden files plus every baseline runnable test file the task did not replace. Every one must
 * pass, and at least one test must have been reported.
 *
 * @returns {{ passed: boolean, output: string }}
 */
export function runOracleSuite({ manifest, snapshotDir, materializedDir, parentEnv = process.env, scratchBase = tmpdir(), repoRoot = ROOT, kettleRepo }) {
  const roots = protectedRoots({ repoRoot, kettleRepo })
  assertScratchRootOutside(scratchBase, roots)
  mkdirSync(scratchBase, { recursive: true })
  const dir = mkdtempSync(join(realish(scratchBase), 'chrono-oracle-'))
  try {
    assertScratchRootOutside(dir, roots)
    cpSync(snapshotDir, dir, { recursive: true, verbatimSymlinks: true })
    const hidden = (manifest.hidden ?? []).map(assertRelativeInside)
    const oracle = (manifest.oracle ?? []).map(assertRelativeInside)
    for (const file of [...oracle, ...hidden]) {
      const from = join(materializedDir, file)
      if (!existsSync(from)) return { passed: false, output: `${file} is not materialized under ${materializedDir}; run: node bin/tasks.mjs materialize ${manifest.task}` }
      mkdirSync(dirname(join(dir, file)), { recursive: true })
      cpSync(from, join(dir, file))
    }
    const replaced = new Set(hidden)
    const others = baselineRunnableTests(snapshotDir).filter(file => !replaced.has(file))
    const files = [...hidden, ...others]
    const command = argvCommand(testArgv(files))
    const run = shell(command, { cwd: dir, env: gradingEnv({ parentEnv }) })
    const { tests } = parseTapTests(run.stdout)
    const failures = tests.filter(t => !t.passed).map(t => t.name)
    const output = `${command}\nexit ${run.exitCode}${run.error ? ` (${run.error})` : ''}\n${tail(run.stdout)}\n${tail(run.stderr)}`
    if (run.error) return { passed: false, output }
    if (tests.length === 0) return { passed: false, output: `no test outcome was reported\n${output}` }
    if (failures.length > 0 || run.exitCode !== 0) {
      const names = failures.length > 0 ? `failing tests: ${failures.join('; ')}\n` : ''
      return { passed: false, output: `${names}${output}` }
    }
    return { passed: true, output: `${tests.length} tests passed` }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function readManifest(task, root = ROOT) {
  return JSON.parse(readFileSync(join(root, 'tasks', task, 'task.json'), 'utf8'))
}

function resolveTasks(arg) {
  if (!arg) throw new Error(`name a task (${TASK_IDS.join(', ')}) or "all"`)
  if (arg === 'all') return [...TASK_IDS]
  if (!TASK_IDS.includes(arg)) throw new Error(`${arg} is not a task; use one of ${TASK_IDS.join(', ')} or "all"`)
  return [arg]
}

async function commandValidate() {
  const errors = await validateCatalog(ROOT)
  if (errors.length === 0) {
    console.log(`catalog valid: ${TASK_IDS.length} tasks`)
    return 0
  }
  for (const error of errors) console.error(error)
  console.error(`${errors.length} problem${errors.length === 1 ? '' : 's'} in the catalog`)
  return 1
}

async function commandMaterialize(arg) {
  const kettleRepo = kettleRepoPath()
  for (const task of resolveTasks(arg)) {
    const { dir } = await materializeTask({ manifest: readManifest(task), kettleRepo, cacheDir: CACHE_DIR })
    console.log(`${task} -> ${dir}`)
  }
  return 0
}

async function commandOracle(arg) {
  const kettleRepo = kettleRepoPath()
  let failed = 0
  for (const task of resolveTasks(arg)) {
    const manifest = readManifest(task)
    const snapshotDir = await ensureSnapshot({ kind: manifest.snapshot, kettleRepo })
    const result = await oracleCheck({
      manifest,
      snapshotHash: snapshotHash(snapshotDir),
      cacheFile: ORACLE_CACHE_FILE,
      run: async () => {
        const { dir } = await materializeTask({ manifest, kettleRepo, cacheDir: CACHE_DIR })
        return runOracleSuite({ manifest, snapshotDir, materializedDir: dir, kettleRepo })
      }
    })
    console.log(result.message)
    if (!result.passed) {
      failed += 1
      if (result.output) console.error(result.output)
    }
  }
  return failed === 0 ? 0 : 1
}

export async function main(argv) {
  const [command, arg] = argv
  switch (command) {
    case 'validate':
      return commandValidate()
    case 'materialize':
      return commandMaterialize(arg)
    case 'oracle':
      return commandOracle(arg)
    default:
      console.error('usage: node bin/tasks.mjs validate | materialize <task|all> | oracle <task|all>')
      return 2
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    code => {
      process.exitCode = code
    },
    error => {
      console.error(error.message)
      process.exitCode = 1
    }
  )
}
