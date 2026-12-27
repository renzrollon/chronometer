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
// For an open task (style "open") the precheck also checks the tests themselves (task-catalog
// "Open tasks are tested through existing entry points", "Behaviours are declared", "No behaviour is
// met at the start"): the contract counts as empty, every declared behaviour must be tested and none
// met on the snapshot, and a task about planted bugs must leave the snapshot's own suite green.
// For a spec-backed task (`specBacked`) it first looks in the snapshot for the living spec of every
// capability the task names ("The precheck finds the specs a task names"); that needs no checkout.
// `oracle` of an open task that names an `alternate` also runs the hidden tests alone over that
// task's oracle files (`runSecondAnswer`, the one function bin/run.mjs `checkOracles` calls too).
//
// The harness root is CHRONOMETER_ROOT when set, else this repository. Importing this module runs
// nothing.

import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { tallyBehaviours } from '../lib/behaviours.mjs'
import { TASK_ID_PATTERN, listTaskIds, loadRules, specBackedProblems, validateCatalog } from '../lib/catalog.mjs'
import { placeDeps } from '../lib/deps.mjs'
import { gradingEnv } from '../lib/env.mjs'
import { matchesAny } from '../lib/globs.mjs'
import { exemptHiddenPaths } from '../lib/grade-run.mjs'
import { checkContract, entryImportProblems, readImports } from '../lib/hidden-imports.mjs'
import { materializeTask } from '../lib/materialize.mjs'
import { adapterOf } from '../lib/runners/index.mjs'
import { assertScratchRootOutside, protectedRoots, realish } from '../lib/scratch.mjs'
import { shell } from '../lib/shell.mjs'
import { buildArchiveSnapshot, snapshotHash } from '../lib/snapshot.mjs'
import { CODE_ROOT, cacheDir, loadTargets, repoPath, runnerOf, snapshotOf, targetOf, testFilesIn } from '../lib/targets.mjs'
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

/**
 * What the cache key takes from a task's `alternate`: its id, its oracle paths and their hashes.
 * `manifest` is the alternate's task.json, in list form or in the map form of a split layout.
 */
export function alternateIdentity(manifest) {
  const oracle = manifest?.oracle
  const paths = Array.isArray(oracle) ? oracle : oracle && typeof oracle === 'object' ? Object.keys(oracle) : []
  const hashOf = path => (Array.isArray(oracle) ? manifest.sha256?.[path] : oracle[path]) ?? null
  const sorted = [...paths].sort()
  return {
    task: manifest?.task ?? null,
    oracle: sorted,
    sha256: Object.fromEntries(sorted.map(path => [path, hashOf(path)]))
  }
}

/**
 * Stable text for a manifest's identity: task, snapshot, commit and every listed path with its hash.
 * The alternate's identity is added only when there is one, so the key of every task without one is
 * the same string as before open tasks.
 */
function manifestKey(manifest, alternate = null) {
  const list = key => [...(Array.isArray(manifest[key]) ? manifest[key] : [])].sort()
  const hashes = manifest.sha256 && typeof manifest.sha256 === 'object' ? manifest.sha256 : {}
  const sortedHashes = Object.fromEntries(Object.keys(hashes).sort().map(path => [path, hashes[path]]))
  return JSON.stringify({
    task: manifest.task ?? null,
    snapshot: manifest.snapshot ?? null,
    commit: manifest.commit ?? null,
    hidden: list('hidden'),
    oracle: list('oracle'),
    sha256: sortedHashes,
    ...(alternate ? { alternate } : {})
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

/** The cache key of a task's oracle pass: the manifest's identity and the snapshot hash. */
function oracleKey(manifest, snapshot, alternate) {
  return sha256(`${manifestKey(manifest, alternate)}\n${snapshot}`)
}

/**
 * True exactly when `oracleCheck` would reuse a cached pass for these arguments. Reads the cache
 * file and writes nothing, so a caller can ask without running or changing anything.
 */
export function oracleCached({ manifest, snapshotHash, cacheFile, alternate = null }) {
  if (!cacheFile) return false
  const task = manifest?.task ?? 'task'
  const hit = readCache(cacheFile)[task]
  return Boolean(hit && hit.key === oracleKey(manifest, snapshotHash, alternate) && hit.passed === true)
}

/**
 * The oracle check with its content cache.
 *
 * `run()` is the actual suite run and returns `{ passed, output }`. The cache key hashes the
 * manifest (task.json's identity and every file hash) together with the snapshot hash, so any
 * change to either reruns it. Only a pass is recorded: a failed check is rerun every time.
 * `alternate` is the identity of the second answer (`alternateIdentity`), when the task has one.
 *
 * @returns {Promise<{ passed: boolean, cached: boolean, message: string, output?: string }>}
 */
export async function oracleCheck({ manifest, snapshotHash: snapshot, cacheFile, run, alternate = null }) {
  const task = manifest?.task ?? 'task'
  const key = oracleKey(manifest, snapshot, alternate)
  if (oracleCached({ manifest, snapshotHash: snapshot, cacheFile, alternate })) {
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

/** Remove the scratch directories a run made; one never made is null and skipped. */
function removeScratch(...dirs) {
  for (const dir of dirs) if (dir) rmSync(dir, { recursive: true, force: true })
}

/**
 * The outcomes an adapter reads back from a run, or `{ error }` when its parser throws on what the
 * runner wrote, so a caller reports a failed check instead of aborting. `leaves` is `tests` for an
 * adapter that gives none.
 */
function parseOutcomes(adapter, args) {
  try {
    const { tests, leaves } = adapter.parse(args)
    const reasons = typeof adapter.failureReasons === 'function' ? adapter.failureReasons(args) : new Map()
    return { tests, leaves: leaves ?? tests, reasons }
  } catch (error) {
    return { error: `the runner's output could not be read: ${error.message}` }
  }
}

/**
 * One line per failing test the runner gave a reason for, `  <name>: <reason>`, for a failed check's
 * output; empty when it gave none.
 *
 * @param {string[]} failures
 * @param {Map<string, string>} [reasons]
 */
export function failureLines(failures, reasons = new Map()) {
  const lines = failures.filter(name => reasons.has(name)).map(name => `  ${name}: ${reasons.get(name)}`)
  return lines.length > 0 ? `${lines.join('\n')}\n` : ''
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
  let dir = null
  let reportDir = null
  try {
    dir = mkdtempSync(join(realish(scratchBase), 'chrono-oracle-'))
    reportDir = mkdtempSync(join(realish(scratchBase), 'chrono-oracle-report-'))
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
    const output = `${command}\nexit ${run.exitCode}${run.error ? ` (${run.error})` : ''}\n${tail(run.stdout)}\n${tail(run.stderr)}`
    if (run.error) return { passed: false, output }
    const parsed = parseOutcomes(adapter, { stdout: run.stdout, reportFile, files, projectDir })
    if (parsed.error) return { passed: false, output: `${parsed.error}\n${output}` }
    const { tests } = parsed
    const failures = tests.filter(t => !t.passed).map(t => t.name)
    if (tests.length === 0) return { passed: false, output: `no test outcome was reported\n${output}` }
    if (failures.length > 0 || run.exitCode !== 0) {
      const names = failures.length > 0 ? `failing tests: ${failures.join('; ')}\n${failureLines(failures, parsed.reasons)}` : ''
      return { passed: false, output: `${names}${output}` }
    }
    return { passed: true, output: `${tests.length} tests passed` }
  } finally {
    removeScratch(dir, reportDir)
  }
}

/**
 * Run the hidden tests alone on a copy of the snapshot: no oracle file, the hidden files overlaid,
 * the dependency copy placed. `failed` counts failing tests and hidden files that could not load.
 * `error` is set when the run itself could not be made (a missing dependency entry, no outcome).
 *
 * `tests` holds every outcome, `{ name, passed }`; `leaves` holds them and the tests that did not
 * run, as the adapter reads them, for the count of behaviours.
 *
 * @returns {{ failed: number, ran: number, tests?: { name: string, passed: boolean }[], leaves?: object[], error?: string }}
 */
export function runPrecheckSuite({ manifest, target, snapshotDir, materializedDir, parentEnv = process.env, scratchBase = tmpdir(), repoRoot = CODE_ROOT }) {
  if (!target) throw new Error('runPrecheckSuite needs the task\'s target declaration')
  const task = manifest.task ?? manifest.id
  const roots = protectedRoots({ repoRoot, env: parentEnv })
  assertScratchRootOutside(scratchBase, roots)
  mkdirSync(scratchBase, { recursive: true })
  let dir = null
  let reportDir = null
  try {
    dir = mkdtempSync(join(realish(scratchBase), 'chrono-precheck-'))
    reportDir = mkdtempSync(join(realish(scratchBase), 'chrono-precheck-report-'))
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
    const parsed = parseOutcomes(adapter, { stdout: run.stdout, reportFile, files, projectDir })
    if (parsed.error) return { failed: 0, ran: 0, error: parsed.error }
    const { tests, leaves } = parsed
    if (tests.length === 0) return { failed: 0, ran: 0, error: 'no hidden test outcome was reported' }
    return { failed: tests.filter(t => !t.passed).length, ran: tests.length, tests, leaves }
  } finally {
    removeScratch(dir, reportDir)
  }
}

/**
 * Run test files on a copy of the snapshot with other files laid over it, through the target's
 * runner in its project directory, the dependency copy placed. `overlays` is a list of
 * `{ dir, paths, hint }`: files read from `dir`, later ones over earlier ones, `hint` the command
 * that rebuilds a missing one. `files` is the checkout-relative list of test files to run.
 *
 * @returns {{ error: string } | { tests: { name: string, passed: boolean }[], reasons: Map<string, string>, command: string, exitCode: number|null, output: string }}
 */
function runFilesOnCopy({ label, task, target, snapshotDir, overlays, files, parentEnv, scratchBase, repoRoot }) {
  const roots = protectedRoots({ repoRoot, env: parentEnv })
  assertScratchRootOutside(scratchBase, roots)
  mkdirSync(scratchBase, { recursive: true })
  let dir = null
  let reportDir = null
  try {
    dir = mkdtempSync(join(realish(scratchBase), `chrono-${label}-`))
    reportDir = mkdtempSync(join(realish(scratchBase), `chrono-${label}-report-`))
    assertScratchRootOutside(dir, roots)
    cpSync(snapshotDir, dir, { recursive: true, verbatimSymlinks: true })
    for (const { dir: from, paths, hint } of overlays) {
      for (const file of paths.map(assertRelativeInside)) {
        if (!existsSync(join(from, file))) return { error: `${file} is not materialized under ${from}; run: ${hint}` }
        mkdirSync(dirname(join(dir, file)), { recursive: true })
        cpSync(join(from, file), join(dir, file))
      }
    }
    let projectDir
    try {
      projectDir = projectDirIn(dir, target)
      placeDeps({ root: repoRoot, target, snapshotDir, treeDir: dir, command: `node bin/targets.mjs install ${target.name} --task ${task}`, env: parentEnv })
    } catch (error) {
      return { error: error.message }
    }
    const adapter = adapterOf(target)
    const reportFile = join(reportDir, 'report.json')
    const depsDir = target.install ? join(dir, target.install.dir) : null
    const relative = files.map(file => relativeToProject(target, file))
    const command = argvCommand(adapter.argv({ files: relative, depsDir, reportFile, workers: target.workers }))
    const run = shell(command, { cwd: projectDir, env: gradingEnv({ parentEnv }) })
    const output = `${command}\nexit ${run.exitCode}${run.error ? ` (${run.error})` : ''}\n${tail(run.stdout)}\n${tail(run.stderr)}`
    if (run.error) return { error: output }
    const parsed = parseOutcomes(adapter, { stdout: run.stdout, reportFile, files: relative, projectDir })
    if (parsed.error) return { error: `${parsed.error}\n${output}` }
    return { tests: parsed.tests, reasons: parsed.reasons, command, exitCode: run.exitCode, output }
  } finally {
    removeScratch(dir, reportDir)
  }
}

/**
 * The second answer of an open task (task-catalog "A second answer proves the tests are fair"): lay
 * the oracle files of the task its `alternate` names over a copy of the snapshot, put the task's
 * hidden tests over them, and run the hidden tests alone. Every one must pass. The alternate's own
 * baseline tests are not run: it solves more than was asked, so some may differ.
 *
 * This is the one implementation; it materializes nothing. Each caller hands it the directories:
 * `hiddenDir` holds the task's hidden files, `alternate.dir` the alternate's oracle files (`oracle`
 * is their paths, `task` its id).
 *
 * @returns {{ passed: boolean, output: string }}
 */
export function runSecondAnswer({ manifest, target, snapshotDir, hiddenDir, alternate, parentEnv = process.env, scratchBase = tmpdir(), repoRoot = CODE_ROOT }) {
  if (!target) throw new Error('runSecondAnswer needs the task\'s target declaration')
  const task = manifest.task ?? manifest.id
  const where = `on the second answer, from ${alternate.task}`
  const hidden = (manifest.hidden ?? []).map(assertRelativeInside)
  const ran = runFilesOnCopy({
    label: 'second',
    task,
    target,
    snapshotDir,
    overlays: [
      { dir: alternate.dir, paths: alternate.oracle ?? [], hint: `node bin/tasks.mjs materialize ${alternate.task}` },
      { dir: hiddenDir, paths: hidden, hint: `node bin/tasks.mjs materialize ${task}` }
    ],
    files: hidden,
    parentEnv,
    scratchBase,
    repoRoot
  })
  if (ran.error) return { passed: false, output: `${where}: ${ran.error}` }
  if (ran.tests.length === 0) return { passed: false, output: `no test outcome was reported ${where}\n${ran.output}` }
  const failures = ran.tests.filter(t => !t.passed).map(t => t.name)
  if (failures.length > 0 || ran.exitCode !== 0) {
    const names = failures.length > 0 ? `failing tests ${where}: ${failures.join('; ')}\n${failureLines(failures, ran.reasons)}` : `the hidden tests failed ${where}\n`
    return { passed: false, output: `${names}${ran.output}` }
  }
  return { passed: true, output: `${ran.tests.length} tests passed ${where}` }
}

/**
 * Run the snapshot's own test files as they are, the hidden tests not laid over them. For a task
 * about planted bugs none may fail, or the failing test would give a bug away.
 *
 * @returns {{ failed: number, ran: number, error?: string }}
 */
export function runSnapshotSuite({ manifest, target, snapshotDir, parentEnv = process.env, scratchBase = tmpdir(), repoRoot = CODE_ROOT }) {
  if (!target) throw new Error('runSnapshotSuite needs the task\'s target declaration')
  const task = manifest.task ?? manifest.id
  const files = testFilesIn({ target, snapshotDir })
  if (files.length === 0) return { failed: 0, ran: 0 }
  const ran = runFilesOnCopy({ label: 'snapshot', task, target, snapshotDir, overlays: [], files, parentEnv, scratchBase, repoRoot })
  if (ran.error) return { failed: 0, ran: 0, error: ran.error }
  if (ran.tests.length === 0) return { failed: 0, ran: 0, error: 'no outcome was reported for the snapshot\'s own tests' }
  return { failed: ran.tests.filter(t => !t.passed).length, ran: ran.tests.length }
}

const CODE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/

/**
 * What the contract leaves out of the hidden tests' imports (task-catalog "The precheck compares
 * the contract with the imports"). Messages begin `<task>: `; an empty list means nothing is missing.
 * For an open task the contract counts as empty: only what the snapshot holds and the `entry` files
 * may be imported, an `entry` file only by a dynamic `import()` with a literal path.
 */
export function contractProblems({ task, manifest, target, snapshotDir, materializedDir, contract }) {
  const hidden = manifest.hidden ?? []
  const open = manifest.style === 'open'
  const entry = open && Array.isArray(manifest.entry) ? manifest.entry : []
  const imports = []
  const asFile = path => join(snapshotDir, assertRelativeInside(path))
  const held = path => existsSync(asFile(path)) && statSync(asFile(path)).isFile()
  const extra = []
  for (const file of hidden) {
    const text = readFileSync(join(materializedDir, assertRelativeInside(file)), 'utf8')
    for (const item of readImports(text)) imports.push({ ...item, file })
    if (open) extra.push(...entryImportProblems({ task, file, text, entry, held }))
  }
  const inGlobs = (globs, path) => matchesAny(globs, path) || CODE_EXTENSIONS.some(extension => matchesAny(globs, path + extension))
  return [
    ...checkContract({
      task,
      contract,
      imports,
      held,
      readHeld: path => {
        try {
          return readFileSync(asFile(path), 'utf8')
        } catch {
          return null
        }
      },
      inSource: path => inGlobs(target.sourcePaths ?? [], path),
      inTests: path => hidden.includes(path) || TEST_FILE.test(path) || matchesAny(target.testPaths ?? [], path),
      open,
      entry
    }),
    ...extra
  ]
}

/**
 * What the precheck finds wrong with an open task's tests themselves, from their outcomes on the
 * snapshot: a behaviour no test carries, an id that is not declared, a test without an id, a
 * behaviour already met, a test that did not run, a baseline file replaced on a runner that cannot
 * tell files apart. It names ids and counts, never a test title. `tests` is the outcome of every
 * hidden test on the snapshot, as the adapter's `leaves` give it.
 *
 * @returns {{ problems: string[], tally: object|null }}
 */
export function behaviourProblems({ task, manifest, target, snapshotDir, tests }) {
  const problems = []
  const exempt = exemptHiddenPaths({ hiddenPaths: manifest.hidden ?? [], snapshotDir })
  if (exempt.length > 0 && runnerOf(target) !== 'vitest') {
    problems.push(`${task}: the hidden file${exempt.length === 1 ? '' : 's'} ${exempt.join(', ')} ${exempt.length === 1 ? 'is' : 'are'} also held by the snapshot, and the ${runnerOf(target)} runner does not name a test by its file; only vitest does`)
  }
  const declared = manifest.behaviours
  if (!declared || typeof declared !== 'object' || Object.keys(declared).length === 0) return { problems, tally: null }
  const tally = tallyBehaviours({ declared, tests, exempt: exempt.map(path => relativeToProject(target, path)) })
  if (tally.untested.length > 0) problems.push(`${task}: no hidden test carries ${tally.untested.join(', ')}; every declared behaviour needs a test`)
  if (tally.undeclared.length > 0) problems.push(`${task}: hidden tests carry ${tally.undeclared.join(', ')}, which task.json does not declare`)
  if (tally.untagged > 0) problems.push(`${task}: ${tally.untagged} hidden test${tally.untagged === 1 ? '' : 's'} carry no single behaviour id at the start of the title, or sit under a describe title that carries one`)
  if (tally.notRun > 0) problems.push(`${task}: ${tally.notRun} hidden test${tally.notRun === 1 ? '' : 's'} did not run (skipped or todo); a test that does not run can never meet its behaviour`)
  const met = Object.keys(declared).filter(id => !tally.unmet.includes(id))
  if (met.length > 0) problems.push(`${task}: ${met.join(', ')} already met on the snapshot; a behaviour must fail before the work is done`)
  return { problems, tally }
}

/**
 * The capabilities a spec-backed task names whose living spec the snapshot does not hold, each with
 * the path looked for (under the first declared directory when there are several). A key the
 * validator refuses is reported instead, and none of its names is looked for. Empty without the key.
 */
export function capabilityProblems({ manifest, target, snapshotDir }) {
  if (manifest.specBacked === undefined) return []
  const refused = specBackedProblems(manifest, target)
  if (refused.length > 0) return refused
  const isFile = path => existsSync(path) && statSync(path).isFile()
  const problems = []
  for (const name of manifest.specBacked.capabilities) {
    const paths = target.livingSpecDirs.map(dir => `${dir}/specs/${name}/spec.md`)
    if (!paths.some(path => isFile(join(snapshotDir, path)))) problems.push(`the snapshot holds no spec of the capability "${name}"; looked for ${paths[0]}`)
  }
  return problems
}

function readManifest(task, root) {
  if (!TASK_ID_PATTERN.test(String(task ?? ''))) throw new Error(`${JSON.stringify(task)} is not a task id; use letters, digits, _ and -, starting with a letter or digit`)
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
      const alternateManifest = typeof manifest.alternate === 'string' ? readManifest(manifest.alternate, root) : null
      const result = await oracleCheck({
        manifest,
        snapshotHash: snapshotHash(snapshot.dir),
        cacheFile: oracleCacheFile(root, target),
        alternate: alternateManifest ? alternateIdentity(alternateManifest) : null,
        run: async () => {
          const { dir } = await materializeTask({ manifest, repo: repoPath(target, env), target, cacheDir: cacheDir(root, target) })
          const first = runOracleSuite({ manifest, target, snapshotDir: snapshot.dir, materializedDir: dir, parentEnv: env, repoRoot: root })
          if (!first.passed || !alternateManifest) return first
          const second = await materializeTask({ manifest: alternateManifest, repo: repoPath(target, env), target, cacheDir: cacheDir(root, target) })
          return runSecondAnswer({
            manifest,
            target,
            snapshotDir: snapshot.dir,
            hiddenDir: dir,
            alternate: { task: alternateManifest.task, dir: second.dir, oracle: alternateIdentity(alternateManifest).oracle },
            parentEnv: env,
            repoRoot: root
          })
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
      let ok = true
      // Before the hidden tests are read: this check needs the snapshot only, not the checkout.
      const unfound = capabilityProblems({ manifest, target, snapshotDir: snapshot.dir })
      for (const problem of unfound) error(`${task}: precheck FAILED: ${problem}`)
      if (unfound.length > 0) ok = false
      else if (manifest.specBacked !== undefined) {
        const count = manifest.specBacked.capabilities.length
        log(`${task}: precheck: the snapshot holds the living specs of the ${count} ${count === 1 ? 'capability' : 'capabilities'} the task names`)
      }
      const { dir } = await materializeTask({ manifest, repo: repoPath(target, env), target, cacheDir: cacheDir(root, target) })
      const suite = runPrecheckSuite({ manifest, target, snapshotDir: snapshot.dir, materializedDir: dir, parentEnv: env, repoRoot: root })
      if (suite.error) {
        ok = false
        error(`${task}: precheck FAILED: ${suite.error}`)
      } else if (suite.failed === 0) {
        ok = false
        error(`${task}: precheck FAILED: the snapshot already solves the task; all ${suite.ran} hidden tests pass without the oracle files`)
      } else {
        log(`${task}: precheck: ${suite.failed} of ${suite.ran} hidden tests fail without the oracle files`)
      }
      const open = manifest.style === 'open'
      let contract = ''
      if (!open) {
        try {
          contract = readFileSync(join(root, 'tasks', task, 'contract.md'), 'utf8')
        } catch {
          // a missing contract names nothing, so every import is reported below
        }
      }
      const missing = contractProblems({ task, manifest, target, snapshotDir: snapshot.dir, materializedDir: dir, contract })
      for (const problem of missing) error(problem)
      if (missing.length > 0) ok = false
      else if (open) log(`${task}: the hidden tests import only what the snapshot holds and the entry files, which they load inside a test`)
      else log(`${task}: contract.md names every module and export the hidden tests import that the snapshot lacks`)
      if (open && !suite.error) {
        const checked = behaviourProblems({ task, manifest, target, snapshotDir: snapshot.dir, tests: suite.leaves ?? suite.tests ?? [] })
        for (const problem of checked.problems) error(problem)
        if (checked.problems.length > 0) ok = false
        else if (checked.tally) log(`${task}: precheck: ${checked.tally.total} behaviours declared, each tested and none met on the snapshot`)
        const kinds = new Set(Object.values(manifest.behaviours ?? {}))
        if (kinds.has('reported') || kinds.has('unreported')) {
          const own = runSnapshotSuite({ manifest, target, snapshotDir: snapshot.dir, parentEnv: env, repoRoot: root })
          if (own.error) {
            ok = false
            error(`${task}: precheck FAILED: ${own.error}`)
          } else if (own.failed > 0) {
            ok = false
            error(`${task}: precheck FAILED: ${own.failed} of ${own.ran} tests of the snapshot fail; a failing test would give a planted bug away`)
          } else {
            log(`${task}: precheck: all ${own.ran} tests of the snapshot pass`)
          }
        }
      }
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
