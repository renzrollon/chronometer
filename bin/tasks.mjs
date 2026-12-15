#!/usr/bin/env node
// Task catalog commands (spec: task-catalog; eval-targets "Targets resolve in one place"; design D3,
// "Task catalog" oracle check).
//
//   node bin/tasks.mjs validate
//   node bin/tasks.mjs materialize <task|all>
//   node bin/tasks.mjs oracle <task|all>
//   node bin/tasks.mjs precheck <task|all>
//
// A task argument is a directory name under `tasks/` (`listTaskIds`), and `all` means every one of
// them; the task names its target, and the target's declaration decides everything else.
// `validate` runs the catalog validator over the harness root and prints the task and target counts.
// `materialize` reads each task's hidden and oracle files out of the target's checkout into
// `.cache/<target>/<task>/`, hash verified.
// `oracle` builds the task's snapshot (the target's own builder for a declared snapshot id,
// `git archive` of the base commit for a `base`), overlays the oracle files and the hidden tests on a
// copy, places the target's dependency copy, and runs the target's test runner in the project
// directory on the hidden test files and on every baseline test file the task did not replace,
// reading the outcomes through the runner adapter. A pass is cached per target in
// `<cacheDir>/oracle-cache.json` under a key hashed from the manifest and the snapshot hash, so an
// unchanged task is not rerun; a failure, and a missing dependency entry, is never cached.
// `precheck` shows what `oracle` cannot (design D28). It runs the hidden tests alone on the snapshot
// with no oracle file and fails unless one of them fails or cannot load; then it reads the relative
// imports of the hidden tests (lib/hidden-imports.mjs) and fails unless `contract.md` names every
// module they import that the snapshot does not hold and every name the snapshot does not export.
// It writes nothing to the oracle cache and prints counts and paths, never test text.
//
// The harness root is CHRONOMETER_ROOT when set, else this repository. Importing this module runs
// nothing.

import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { listTaskIds, loadRules, validateCatalog } from '../lib/catalog.mjs'
import { placeDeps } from '../lib/deps.mjs'
import { gradingEnv } from '../lib/env.mjs'
import { matchesAny } from '../lib/globs.mjs'
import { checkContract, readImports } from '../lib/hidden-imports.mjs'
import { materializeTask } from '../lib/materialize.mjs'
import { adapterOf } from '../lib/runners/index.mjs'
import { assertScratchRootOutside, protectedRoots, realish } from '../lib/scratch.mjs'
import { shell } from '../lib/shell.mjs'
import { buildArchiveSnapshot, snapshotHash } from '../lib/snapshot.mjs'
import { CODE_ROOT, cacheDir, loadTargets, repoPath, snapshotOf, targetOf, testFilesIn } from '../lib/targets.mjs'
import { argvCommand, assertRelativeInside, projectDirIn, relativeToProject } from '../graders/common.mjs'

const TAIL_CHARS = 2000

/** The harness root: CHRONOMETER_ROOT when set, else this repository. */
function rootOf(env) {
  return env.CHRONOMETER_ROOT ? resolve(env.CHRONOMETER_ROOT) : CODE_ROOT
}

/** A target's oracle cache: one file per target, beside its snapshots and dependency entries. */
export function oracleCacheFile(root, target) {
  return join(cacheDir(root, target), 'oracle-cache.json')
}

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

/**
 * The snapshot a task works on, built on demand. A declared snapshot id is built by the target's
 * rules module (`buildSnapshot`), a `base` commit by `git archive` with the target's strip globs and
 * the task's own. Returns `{ id, dir }`.
 */
export async function ensureSnapshot({ root, target, manifest, env = process.env }) {
  const { id, dir } = snapshotOf({ root, target, manifest })
  if (existsSync(dir)) return { id, dir }
  const repo = repoPath(target, env)
  if (!existsSync(repo)) {
    throw new Error(`the snapshot ${id} of target ${target.name} is not built and the ${target.name} checkout ${repo} does not exist; set ${target.repo.env} to it`)
  }
  if (typeof manifest.snapshot === 'string') {
    const rules = await loadRules(target.name)
    if (typeof rules?.buildSnapshot !== 'function') {
      throw new Error(`target ${target.name} names the snapshot ${id} but its rules module exports no buildSnapshot`)
    }
    await rules.buildSnapshot({ id, repo, outDir: dir, root })
  } else {
    await buildArchiveSnapshot({ repo, commit: manifest.base, strip: [...target.strip, ...(manifest.strip ?? [])], outDir: dir })
  }
  return { id, dir }
}

/** The tail of a test run's output, for a refusal message. */
function tail(text) {
  const clean = String(text ?? '').trimEnd()
  return clean.length > TAIL_CHARS ? `...${clean.slice(-TAIL_CHARS)}` : clean
}

/**
 * Overlay the oracle files and hidden tests on a copy of the snapshot, place the target's
 * dependency copy, and run the target's tests in its project directory: the hidden files plus every
 * baseline test file (`testFilesIn`) the task did not replace. Every one must pass, and at least
 * one test must have been reported. A missing dependency entry is a failure that names the install
 * command. `target` is the task's declaration; every caller passes it.
 *
 * @returns {{ passed: boolean, output: string }}
 */
export function runOracleSuite({ manifest, target, snapshotDir, materializedDir, parentEnv = process.env, scratchBase = tmpdir(), repoRoot = CODE_ROOT }) {
  if (!target) throw new Error('runOracleSuite needs the task\'s target declaration')
  const task = manifest.task ?? manifest.id
  const roots = protectedRoots({ repoRoot, env: parentEnv })
  assertScratchRootOutside(scratchBase, roots)
  mkdirSync(scratchBase, { recursive: true })
  const dir = mkdtempSync(join(realish(scratchBase), 'chrono-oracle-'))
  const reportDir = mkdtempSync(join(realish(scratchBase), 'chrono-oracle-report-'))
  try {
    assertScratchRootOutside(dir, roots)
    cpSync(snapshotDir, dir, { recursive: true, verbatimSymlinks: true })
    const hidden = (manifest.hidden ?? []).map(assertRelativeInside)
    const oracle = (manifest.oracle ?? []).map(assertRelativeInside)
    for (const file of [...oracle, ...hidden]) {
      const from = join(materializedDir, file)
      if (!existsSync(from)) return { passed: false, output: `${file} is not materialized under ${materializedDir}; run: node bin/tasks.mjs materialize ${task}` }
      mkdirSync(dirname(join(dir, file)), { recursive: true })
      cpSync(from, join(dir, file))
    }
    let projectDir
    try {
      projectDir = projectDirIn(dir, target)
      placeDeps({ root: repoRoot, target, snapshotDir, treeDir: dir, command: `node bin/targets.mjs install ${target.name} --task ${task}`, env: parentEnv })
    } catch (error) {
      return { passed: false, output: error.message }
    }
    const replaced = new Set(hidden)
    const others = testFilesIn({ target, snapshotDir }).filter(file => !replaced.has(file))
    const files = [...hidden, ...others].map(file => relativeToProject(target, file))
    const adapter = adapterOf(target)
    const reportFile = join(reportDir, 'report.json')
    const depsDir = target.install ? join(dir, target.install.dir) : null
    const command = argvCommand(adapter.argv({ files, depsDir, reportFile, workers: target.workers }))
    const run = shell(command, { cwd: projectDir, env: gradingEnv({ parentEnv }) })
    const { tests } = adapter.parse({ stdout: run.stdout, reportFile, files, projectDir })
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
    rmSync(reportDir, { recursive: true, force: true })
  }
}

/**
 * Run the hidden tests alone on a copy of the snapshot: no oracle file, the hidden files overlaid,
 * the dependency copy placed. `failed` counts failing tests and hidden files that could not load.
 * `error` is set when the run itself could not be made (a missing dependency entry, no outcome).
 *
 * @returns {{ failed: number, ran: number, error?: string }}
 */
export function runPrecheckSuite({ manifest, target, snapshotDir, materializedDir, parentEnv = process.env, scratchBase = tmpdir(), repoRoot = CODE_ROOT }) {
  if (!target) throw new Error('runPrecheckSuite needs the task\'s target declaration')
  const task = manifest.task ?? manifest.id
  const roots = protectedRoots({ repoRoot, env: parentEnv })
  assertScratchRootOutside(scratchBase, roots)
  mkdirSync(scratchBase, { recursive: true })
  const dir = mkdtempSync(join(realish(scratchBase), 'chrono-precheck-'))
  const reportDir = mkdtempSync(join(realish(scratchBase), 'chrono-precheck-report-'))
  try {
    assertScratchRootOutside(dir, roots)
    cpSync(snapshotDir, dir, { recursive: true, verbatimSymlinks: true })
    const hidden = (manifest.hidden ?? []).map(assertRelativeInside)
    for (const file of hidden) {
      const from = join(materializedDir, file)
      if (!existsSync(from)) return { failed: 0, ran: 0, error: `${file} is not materialized under ${materializedDir}; run: node bin/tasks.mjs materialize ${task}` }
      mkdirSync(dirname(join(dir, file)), { recursive: true })
      cpSync(from, join(dir, file))
    }
    let projectDir
    try {
      projectDir = projectDirIn(dir, target)
      placeDeps({ root: repoRoot, target, snapshotDir, treeDir: dir, command: `node bin/targets.mjs install ${target.name} --task ${task}`, env: parentEnv })
    } catch (error) {
      return { failed: 0, ran: 0, error: error.message }
    }
    const files = hidden.map(file => relativeToProject(target, file))
    const adapter = adapterOf(target)
    const reportFile = join(reportDir, 'report.json')
    const depsDir = target.install ? join(dir, target.install.dir) : null
    const run = shell(argvCommand(adapter.argv({ files, depsDir, reportFile, workers: target.workers })), { cwd: projectDir, env: gradingEnv({ parentEnv }) })
    if (run.error) return { failed: 0, ran: 0, error: `the hidden tests could not be run (${run.error})` }
    const { tests } = adapter.parse({ stdout: run.stdout, reportFile, files, projectDir })
    if (tests.length === 0) return { failed: 0, ran: 0, error: 'no hidden test outcome was reported' }
    return { failed: tests.filter(t => !t.passed).length, ran: tests.length }
  } finally {
    rmSync(dir, { recursive: true, force: true })
    rmSync(reportDir, { recursive: true, force: true })
  }
}

const CODE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/

/**
 * What the contract leaves out of the hidden tests' imports (task-catalog "The precheck compares
 * the contract with the imports"). Messages begin `<task>: `; an empty list means nothing is missing.
 */
export function contractProblems({ task, manifest, target, snapshotDir, materializedDir, contract }) {
  const hidden = manifest.hidden ?? []
  const imports = []
  for (const file of hidden) {
    const text = readFileSync(join(materializedDir, assertRelativeInside(file)), 'utf8')
    for (const entry of readImports(text)) imports.push({ ...entry, file })
  }
  const asFile = path => join(snapshotDir, assertRelativeInside(path))
  const inGlobs = (globs, path) => matchesAny(globs, path) || CODE_EXTENSIONS.some(extension => matchesAny(globs, path + extension))
  return checkContract({
    task,
    contract,
    imports,
    held: path => existsSync(asFile(path)) && statSync(asFile(path)).isFile(),
    readHeld: path => {
      try {
        return readFileSync(asFile(path), 'utf8')
      } catch {
        return null
      }
    },
    inSource: path => inGlobs(target.sourcePaths ?? [], path),
    inTests: path => hidden.includes(path) || TEST_FILE.test(path) || matchesAny(target.testPaths ?? [], path)
  })
}

function readManifest(task, root) {
  const manifest = JSON.parse(readFileSync(join(root, 'tasks', task, 'task.json'), 'utf8'))
  return { ...manifest, task: manifest.task ?? task }
}

/** The task ids an argument names: one directory under `tasks/`, or all of them. */
function resolveTasks(arg, root) {
  const ids = listTaskIds(root)
  if (!arg) throw new Error(`name a task (${ids.join(', ')}) or "all"`)
  if (arg === 'all') return ids
  if (!ids.includes(arg)) throw new Error(`${arg} is not a task; use one of ${ids.join(', ')} or "all"`)
  return [arg]
}

async function commandValidate({ root, log, error }) {
  const errors = await validateCatalog(root)
  if (errors.length === 0) {
    const tasks = listTaskIds(root).length
    const targets = Object.keys(loadTargets(root)).length
    log(`catalog valid: ${tasks} task${tasks === 1 ? '' : 's'}, ${targets} target${targets === 1 ? '' : 's'}`)
    return 0
  }
  for (const problem of errors) error(problem)
  error(`${errors.length} problem${errors.length === 1 ? '' : 's'} in the catalog`)
  return 1
}

async function commandMaterialize({ arg, root, env, log }) {
  const targets = loadTargets(root)
  for (const task of resolveTasks(arg, root)) {
    const manifest = readManifest(task, root)
    const target = targetOf(manifest, targets)
    const { dir } = await materializeTask({ manifest, repo: repoPath(target, env), target, cacheDir: cacheDir(root, target) })
    log(`${task} -> ${dir}`)
  }
  return 0
}

async function commandOracle({ arg, root, env, log, error }) {
  const targets = loadTargets(root)
  let failed = 0
  for (const task of resolveTasks(arg, root)) {
    try {
      const manifest = readManifest(task, root)
      const target = targetOf(manifest, targets)
      const snapshot = await ensureSnapshot({ root, target, manifest, env })
      const result = await oracleCheck({
        manifest,
        snapshotHash: snapshotHash(snapshot.dir),
        cacheFile: oracleCacheFile(root, target),
        run: async () => {
          const { dir } = await materializeTask({ manifest, repo: repoPath(target, env), target, cacheDir: cacheDir(root, target) })
          return runOracleSuite({ manifest, target, snapshotDir: snapshot.dir, materializedDir: dir, parentEnv: env, repoRoot: root })
        }
      })
      log(result.message)
      if (!result.passed) {
        failed += 1
        if (result.output) error(result.output)
      }
    } catch (problem) {
      failed += 1
      error(`${task}: ${problem.message}`)
    }
  }
  return failed === 0 ? 0 : 1
}

async function commandPrecheck({ arg, root, env, log, error }) {
  const targets = loadTargets(root)
  let failed = 0
  for (const task of resolveTasks(arg, root)) {
    try {
      const manifest = readManifest(task, root)
      const target = targetOf(manifest, targets)
      const snapshot = await ensureSnapshot({ root, target, manifest, env })
      const { dir } = await materializeTask({ manifest, repo: repoPath(target, env), target, cacheDir: cacheDir(root, target) })
      const suite = runPrecheckSuite({ manifest, target, snapshotDir: snapshot.dir, materializedDir: dir, parentEnv: env, repoRoot: root })
      let ok = true
      if (suite.error) {
        ok = false
        error(`${task}: precheck FAILED: ${suite.error}`)
      } else if (suite.failed === 0) {
        ok = false
        error(`${task}: precheck FAILED: the snapshot already solves the task; all ${suite.ran} hidden tests pass without the oracle files`)
      } else {
        log(`${task}: precheck: ${suite.failed} of ${suite.ran} hidden tests fail without the oracle files`)
      }
      let contract = ''
      try {
        contract = readFileSync(join(root, 'tasks', task, 'contract.md'), 'utf8')
      } catch {
        // a missing contract names nothing, so every import is reported below
      }
      const missing = contractProblems({ task, manifest, target, snapshotDir: snapshot.dir, materializedDir: dir, contract })
      for (const problem of missing) error(problem)
      if (missing.length > 0) ok = false
      else log(`${task}: contract.md names every module and export the hidden tests import that the snapshot lacks`)
      if (!ok) failed += 1
    } catch (problem) {
      failed += 1
      error(`${task}: ${problem.message}`)
    }
  }
  return failed === 0 ? 0 : 1
}

/** Run the command line. Returns the exit code. `root` defaults to the harness root `env` names. */
export async function main(argv, { env = process.env, root = rootOf(env), log = console.log, error = console.error } = {}) {
  const [command, arg] = argv
  switch (command) {
    case 'validate':
      return commandValidate({ root, log, error })
    case 'materialize':
      return commandMaterialize({ arg, root, env, log })
    case 'oracle':
      return commandOracle({ arg, root, env, log, error })
    case 'precheck':
      return commandPrecheck({ arg, root, env, log, error })
    default:
      error('usage: node bin/tasks.mjs validate | materialize <task|all> | oracle <task|all> | precheck <task|all>')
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
