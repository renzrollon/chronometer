// Grade one stored run (specs: outcome-grading "Graders run on rebuilt checkouts", task-catalog
// "Oracle grade"; design "Grading", D26, D29).
//
//   gradeRun({ runDir, snapshotDir, hiddenDir, hiddenPaths, allowed, workRoot })  -> { criteria, tally, ... }
//   writeGrades(runDir, result)                      -> path of grades.json
//   loadTask({ root, task })                         -> the task's manifest, snapshot, materialized dirs, allowed globs
//   gradeStoredRun({ root, runDir, task, workRoot })  load the task, grade, write grades.json
//   buildOracleRun / gradeOracle                      the synthetic oracle run of a task, built and graded
//   oracleFailures(criteria)                          the ORACLE_REQUIRED criteria an oracle grade did not meet
//
// The run is rebuilt through `rebuildRun` (lib/workdir.mjs), the single definition of how a stored
// run is rebuilt: the `baseline` SHA is recomputed from the snapshot and a mismatch is refused,
// never graded. Each grader that runs tests gets its own checkout of HEAD, because the hidden
// grader copies the hidden tests over `test/` and would otherwise destroy the arm's own suite.
// Static deltas get a checkout of the grading base and one of HEAD. Every diff-based grader reads
// `meta.json.gradingBase`; nothing here derives it, and commit subjects come from `meta.json`.
//
// CHRONOMETER_DISPOSABLE_RUNNER and PATH are read from `parentEnv` (default `process.env`) at call
// time, never at import.

import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'

import { gradeConventions } from '../graders/conventions.mjs'
import { readDiff } from '../graders/common.mjs'
import { gradeHiddenFailToPass } from '../graders/hidden.mjs'
import { gradeIntegrity } from '../graders/integrity.mjs'
import { gradeOwnSuite } from '../graders/own-suite.mjs'
import { gradePassToPass } from '../graders/pass-to-pass.mjs'
import { gradeScope } from '../graders/scope.mjs'
import { gradeStatic } from '../graders/static.mjs'
import { kettleRepoPath } from '../targets/kettle/materialize.mjs'
import { STATUS, criterion, tallyCriteria } from './criterion.mjs'
import { parseGlobList } from './globs.mjs'
import { protectedRoots } from './scratch.mjs'
import { createWorkDir, createWorkdir, git, rebuildRun, writeBundle } from './workdir.mjs'

/** This repository: where graders, tasks and the default cache live. */
export const REPO_ROOT = resolve(dirname(new URL(import.meta.url).pathname), '..')

/** The harness root: `CHRONOMETER_ROOT` when set (tests build a throwaway one), else this repository. */
export function harnessRoot(env = process.env) {
  return env.CHRONOMETER_ROOT ? resolve(env.CHRONOMETER_ROOT) : REPO_ROOT
}

/** The criteria an oracle grade must pass (task-catalog "Oracle grade"). */
export const ORACLE_REQUIRED = Object.freeze(['hidden-fail-to-pass', 'pass-to-pass', 'integrity', 'scope', 'commit-subjects'])

// Pass-to-pass is `n/a` when the hidden tests replace every baseline test file (T10's do), which
// leaves nothing to regress against; hidden fail-to-pass then runs every one of them.
const ORACLE_ALSO_ACCEPTS = Object.freeze({ 'pass-to-pass': Object.freeze([STATUS.NOT_APPLICABLE]) })

/** The ORACLE_REQUIRED criteria an oracle grade did not meet, each with its status and reason. */
export function oracleFailures(criteria) {
  const failing = []
  for (const id of ORACLE_REQUIRED) {
    const found = criteria.find((c) => c.id === id)
    if (!found) failing.push({ id, status: 'missing', detail: 'the grader emitted no such criterion' })
    else if (found.status !== STATUS.PASS && !ORACLE_ALSO_ACCEPTS[id]?.includes(found.status)) {
      failing.push({ id, status: found.status, detail: found.detail })
    }
  }
  return failing
}

const STATIC_IDS = Object.freeze(['duplication', 'unused-exports', 'complexity'])
const SHA = /^[0-9a-f]{40}$/

// --- meta.json -----------------------------------------------------------------------------------

/** meta.json of a stored run, checked for the fields grading reads. Throws naming the problem. */
export function readMeta(runDir) {
  const path = join(runDir, 'meta.json')
  if (!existsSync(path)) throw new Error(`${path} is missing; the run cannot be graded`)
  let meta
  try {
    meta = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new Error(`${path} does not parse (${error.message})`)
  }
  for (const key of ['baseline', 'gradingBase', 'head']) {
    if (typeof meta[key] !== 'string' || !SHA.test(meta[key])) throw new Error(`${path} has no usable ${key} SHA`)
  }
  if (!Array.isArray(meta.commits)) throw new Error(`${path} has no commits list`)
  return meta
}

// --- the artifacts metric --------------------------------------------------------------------------

/**
 * The `artifacts` criterion: the files in the diff that match the canonical artifact list
 * (lib/artifact-paths.mjs, via the scope grader's `artifactPaths`) and their size at HEAD.
 */
function artifactsCriterion({ scope, headDir }) {
  const id = 'artifacts'
  if (scope.status === STATUS.UNOBSERVED || !Array.isArray(scope.artifactPaths)) {
    return criterion(id, { status: STATUS.UNOBSERVED, detail: `scope could not be read: ${scope.detail}` })
  }
  const files = []
  let bytes = 0
  for (const path of scope.artifactPaths) {
    let size = null
    try {
      size = statSync(join(headDir, path)).size
    } catch {
      // deleted at HEAD: the path is an artifact touch, with no bytes left
    }
    files.push(path)
    bytes += size ?? 0
  }
  return criterion(id, {
    status: STATUS.PASS,
    detail: files.length === 0 ? 'no artifact file in the diff' : `${files.length} artifact file${files.length === 1 ? '' : 's'}, ${bytes} bytes`,
    files,
    bytes
  })
}

// --- grading ---------------------------------------------------------------------------------------

/**
 * Grade a stored run. Every checkout lives under a new directory in `workRoot` and is removed
 * before returning. Throws when the run cannot be rebuilt (a missing file, or a rebuilt baseline
 * that differs from the recorded one): a run on the wrong base is refused, never graded.
 *
 * @param {object} o
 * @param {string} o.runDir        runs/<stamp>/<task>/<arm>/<rep>, holding meta.json and run.bundle
 * @param {string} o.snapshotDir   the task's snapshot
 * @param {string} o.hiddenDir     materialized hidden tests: `<hiddenDir>/<path>`
 * @param {string[]} o.hiddenPaths the hidden test paths, relative to the checkout
 * @param {string[]} o.allowed     the task's allowed globs (`parseGlobList` of allowed.txt)
 * @param {string} o.workRoot      where the checkouts go; refused inside a protected root
 * @param {string} [o.repoRoot]    the repository whose `.cache/` and `runs/` are protected
 * @param {object} [o.parentEnv]
 */
export function gradeRun({ runDir, snapshotDir, hiddenDir, hiddenPaths, allowed, workRoot, repoRoot = REPO_ROOT, parentEnv = process.env }) {
  const meta = readMeta(runDir)
  const base = meta.gradingBase
  const oracle = meta.oracle === true
  const roots = protectedRoots({ repoRoot, kettleRepo: kettleRepoPath(parentEnv) })
  const scratch = createWorkDir({ base: workRoot, protectedRoots: roots })
  const checkout = (label) => rebuildRun({ snapshotDir, runDir, dest: join(scratch, label) }).dir

  try {
    // The diff-only graders read this checkout; its HEAD is also the static head tree.
    const headDir = checkout('head')
    let diff
    try {
      diff = readDiff(headDir, base)
    } catch {
      // each grader re-reads the diff and records the reason itself
    }

    const criteria = []
    criteria.push(gradeHiddenFailToPass({ dir: checkout('hidden'), hiddenDir, hiddenPaths, oracle, parentEnv }))
    criteria.push(gradePassToPass({ dir: checkout('pass-to-pass'), snapshotDir, hiddenPaths, oracle, parentEnv }))
    criteria.push(gradeIntegrity({ dir: headDir, base, snapshotDir, diff }))
    criteria.push(gradeOwnSuite({ dir: checkout('own-suite'), base, oracle, parentEnv, diff }))
    const scope = gradeScope({ dir: headDir, base, allowed, diff })
    criteria.push(scope, artifactsCriterion({ scope, headDir }))
    criteria.push(...gradeConventions({ dir: headDir, base, commits: meta.commits, allowed, diff }))
    criteria.push(...gradeStaticDeltas({ checkout, base, headDir, oracle, parentEnv }))

    return { gradingBase: base, head: meta.head, oracle, criteria, tally: tallyCriteria(criteria) }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

/** The three static criteria, or `unobserved` for each when the grading base cannot be checked out. */
function gradeStaticDeltas({ checkout, base, headDir, oracle, parentEnv }) {
  let baseDir
  try {
    baseDir = checkout('base')
    git(baseDir, ['checkout', '--quiet', '--force', '--detach', base])
  } catch (error) {
    const detail = `the grading base ${base.slice(0, 12)} could not be checked out: ${error.message}`
    return STATIC_IDS.map((id) => criterion(id, { status: STATUS.UNOBSERVED, detail }))
  }
  return gradeStatic({ baseDir, headDir, oracle, parentEnv })
}

/** Write grades.json beside meta.json. The content is a function of the graded run alone. */
export function writeGrades(runDir, result) {
  const path = join(runDir, 'grades.json')
  const { gradingBase, head, oracle, criteria, tally } = result
  writeFileSync(path, JSON.stringify({ gradingBase, head, oracle, tally, criteria }, null, 2) + '\n')
  return path
}

// --- the task: manifest, snapshot, materialized files ----------------------------------------------------

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

/** Manifest paths and hashes for one key, in either manifest form (a path list plus `sha256`, or a path-to-hash map). */
function manifestEntries(manifest, key) {
  const value = manifest[key]
  if (Array.isArray(value)) return value.map((path) => [path, manifest.sha256?.[path]])
  if (value && typeof value === 'object') return Object.entries(value)
  return []
}

/**
 * Where the materialized files of a task sit. `targets/kettle/materialize.mjs` writes
 * `<cache>/<task>/<path>`; a split layout `<cache>/<task>/hidden/<path>` and `.../oracle/<path>` is
 * read too. The split directory wins when it exists.
 */
function materializedDir(cache, task, kind) {
  const split = join(cache, task, kind)
  return existsSync(split) ? split : join(cache, task)
}

function checkHashes(dir, entries) {
  const problems = []
  for (const [path, expected] of entries) {
    const file = join(dir, path)
    if (!existsSync(file)) {
      problems.push(`${path} is missing`)
    } else if (sha256(readFileSync(file)) !== expected) {
      problems.push(`${path} does not match its manifest hash`)
    }
  }
  return problems
}

/**
 * Everything grading needs about one task, read from `<root>/tasks/<task>` and the materialization
 * cache `<root>/.cache/kettle`. Each hidden and oracle file is verified against the manifest hash;
 * a missing or drifted one throws, naming the command that rebuilds it.
 */
export function loadTask({ root, task }) {
  const dir = join(root, 'tasks', task)
  const read = (file) => {
    try {
      return readFileSync(join(dir, file), 'utf8')
    } catch {
      throw new Error(`${join(dir, file)} is missing; ${task} is not a defined task`)
    }
  }
  let manifest
  try {
    manifest = JSON.parse(read('task.json'))
  } catch (error) {
    throw new Error(`tasks/${task}/task.json does not parse (${error.message})`)
  }
  const snapshotId = manifest.snapshot
  if (typeof snapshotId !== 'string' || !/^[A-Za-z0-9._-]+$/.test(snapshotId)) throw new Error(`tasks/${task}/task.json names no usable snapshot`)

  const cache = join(root, '.cache', 'kettle')
  const snapshotDir = join(cache, 'snapshots', snapshotId)
  if (!existsSync(snapshotDir)) {
    throw new Error(`snapshot ${snapshotId} is not built (${snapshotDir}); run: node targets/kettle/snapshot.mjs ${snapshotId}`)
  }

  const hiddenEntries = manifestEntries(manifest, 'hidden')
  const oracleEntries = manifestEntries(manifest, 'oracle')
  const hiddenDir = materializedDir(cache, task, 'hidden')
  const oracleDir = materializedDir(cache, task, 'oracle')
  const problems = [...checkHashes(hiddenDir, hiddenEntries), ...checkHashes(oracleDir, oracleEntries)]
  if (problems.length > 0) {
    throw new Error(`${task}: materialized files are not usable (${problems.slice(0, 5).join('; ')}); run: node bin/tasks.mjs materialize ${task}`)
  }

  return {
    task,
    manifest,
    snapshotId,
    snapshotDir,
    hiddenDir,
    oracleDir,
    hiddenPaths: hiddenEntries.map(([path]) => path),
    oraclePaths: oracleEntries.map(([path]) => path),
    allowed: parseGlobList(read('allowed.txt'))
  }
}

/** Grade a stored run of `task` and write its grades.json. */
export function gradeStoredRun({ root = harnessRoot(), runDir, task, workRoot, loaded, parentEnv = process.env }) {
  const inputs = loaded ?? loadTask({ root, task })
  const result = gradeRun({
    runDir,
    snapshotDir: inputs.snapshotDir,
    hiddenDir: inputs.hiddenDir,
    hiddenPaths: inputs.hiddenPaths,
    allowed: inputs.allowed,
    workRoot,
    repoRoot: root,
    parentEnv
  })
  writeGrades(runDir, result)
  return result
}

// --- the synthetic oracle run ----------------------------------------------------------------------------------

/**
 * Build the oracle run of a task in `outDir` (task-catalog "Oracle grade"): the snapshot committed
 * as `baseline`, which is also the grading base; one commit `feat: <task> oracle` holding the oracle
 * files and the hidden tests; then the same capture a real run gets (`diff.patch`, `run.bundle`,
 * `meta.json`). `meta.json` carries `oracle: true`, which exempts the run from the run-code gate.
 *
 * @returns {{ runDir: string, baseline: string, head: string }}
 */
export function buildOracleRun({ loaded, outDir, workRoot, repoRoot = REPO_ROOT, parentEnv = process.env }) {
  const roots = protectedRoots({ repoRoot, kettleRepo: kettleRepoPath(parentEnv) })
  const scratch = createWorkDir({ base: workRoot, protectedRoots: roots })
  try {
    const dir = join(scratch, 'repo')
    const { baseline } = createWorkdir({ snapshotDir: loaded.snapshotDir, dir })
    for (const [fromDir, paths] of [[loaded.oracleDir, loaded.oraclePaths], [loaded.hiddenDir, loaded.hiddenPaths]]) {
      for (const path of paths) {
        mkdirSync(dirname(join(dir, path)), { recursive: true })
        cpSync(join(fromDir, path), join(dir, path))
      }
    }
    git(dir, ['add', '-A', '-f'])
    git(dir, ['commit', '--quiet', '--no-verify', '--no-gpg-sign', '-m', `feat: ${loaded.task} oracle`])
    const head = git(dir, ['rev-parse', 'HEAD'])

    mkdirSync(outDir, { recursive: true })
    writeBundle({ dir, baseline, out: join(outDir, 'run.bundle') })
    writeFileSync(join(outDir, 'diff.patch'), git(dir, ['diff', '--no-color', `${baseline}..${head}`], { trim: false }))
    const commits = git(dir, ['log', '--all', '--topo-order', '--format=%H%x09%s'])
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [sha, ...subject] = line.split('\t')
        return { sha, subject: subject.join('\t') }
      })
    const meta = {
      task: loaded.task,
      oracle: true,
      baseline,
      gradingBase: baseline,
      head,
      commits,
      remotes: git(dir, ['remote']),
      worktrees: git(dir, ['worktree', 'list'])
    }
    writeFileSync(join(outDir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n')
    return { runDir: outDir, baseline, head }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

/**
 * Build and grade a task's oracle run. `ok` is true only when `oracleFailures` finds nothing;
 * `failing` lists the unmet criteria with their reasons, so a wrong `allowed.txt` glob is caught
 * before a paid phase (e.g. scope naming the `src/board/` files).
 *
 * @returns {{ task: string, ok: boolean, failing: {id: string, status: string, detail: string|null}[], criteria: object[] }}
 */
export function gradeOracle({ root = harnessRoot(), task, workRoot, loaded, parentEnv = process.env }) {
  const inputs = loaded ?? loadTask({ root, task })
  const holder = createWorkDir({ base: workRoot, protectedRoots: protectedRoots({ repoRoot: root, kettleRepo: kettleRepoPath(parentEnv) }) })
  try {
    const { runDir } = buildOracleRun({ loaded: inputs, outDir: join(holder, 'run'), workRoot, repoRoot: root, parentEnv })
    const result = gradeRun({
      runDir,
      snapshotDir: inputs.snapshotDir,
      hiddenDir: inputs.hiddenDir,
      hiddenPaths: inputs.hiddenPaths,
      allowed: inputs.allowed,
      workRoot,
      repoRoot: root,
      parentEnv
    })
    const failing = oracleFailures(result.criteria)
    return { task, ok: failing.length === 0, failing, criteria: result.criteria }
  } finally {
    rmSync(holder, { recursive: true, force: true })
  }
}

// --- locating the stored runs of a phase -------------------------------------------------------------------------

/**
 * The run directory of a ledger row. A row's `runDir` (absolute, or relative to the harness root)
 * wins; otherwise the newest `runs/<stamp>/<task>/<arm>/<rep>` holding a meta.json is used. Null
 * when there is none, which is a run that never reached capture.
 */
export function runDirOfRow({ root, row, listStamps }) {
  if (typeof row.runDir === 'string' && row.runDir) {
    return isAbsolute(row.runDir) ? row.runDir : join(root, row.runDir)
  }
  const found = listStamps()
    .map((stamp) => join(root, 'runs', stamp, row.task, row.arm, String(row.rep)))
    .filter((dir) => existsSync(join(dir, 'meta.json')))
  return found.length > 0 ? found[found.length - 1] : null
}

/** The task id a stored run belongs to, from its path (`.../<stamp>/<task>/<arm>/<rep>`) or its meta.json. */
export function taskOfRunDir(runDir) {
  try {
    const meta = JSON.parse(readFileSync(join(runDir, 'meta.json'), 'utf8'))
    if (typeof meta.task === 'string') return meta.task
  } catch {
    // fall through to the path
  }
  const parts = resolve(runDir).split('/')
  const candidate = parts[parts.length - 3]
  return /^T\d+$/.test(candidate ?? '') ? candidate : null
}
