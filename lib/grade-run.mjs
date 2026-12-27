// Grade one stored run (specs: outcome-grading "Graders run on rebuilt checkouts", task-catalog
// "Oracle grade"; design "Grading", D26, D29).
//
//   gradeRun({ runDir, snapshotDir, hiddenDir, hiddenPaths, allowed, target, workRoot })  -> { criteria, tally, ... }
//   tallyGraded(criteria)                            -> the tally of a graded run, the measurements counted apart
//   writeGrades(runDir, result)                      -> path of grades.json
//   loadTask({ root, task })                         -> the task's manifest, target, snapshot, materialized dirs, allowed globs
//   gradeStoredRun({ root, runDir, task, workRoot })  load the task, grade, write grades.json
//   buildOracleRun / gradeOracle                      the synthetic oracle run of a task, built and graded
//   oracleFailures(criteria)                          the ORACLE_REQUIRED criteria an oracle grade did not meet
//
// The run is rebuilt through `rebuildRun` (lib/workdir.mjs), the single definition of how a stored
// run is rebuilt: the `baseline` SHA is recomputed from the snapshot and a mismatch is refused,
// never graded. Each grader that runs tests gets its own checkout of HEAD, because the hidden
// grader copies the hidden tests over `test/` and would otherwise destroy the arm's own suite.
// When the task's target declares an install, each test-running checkout also gets its own
// dependency copy (lib/deps.mjs `placeDeps`), taken from the entry of the snapshot's install files,
// never the run's; a missing entry or a failed copy makes those graders `unobserved`. So does a run
// tree whose project directory is a link out of the checkout: nothing runs or is replaced there.
// Static deltas get a checkout of the grading base and one of HEAD. Every diff-based grader reads
// `meta.json.gradingBase`; nothing here derives it, and commit subjects come from `meta.json`.
//
// CHRONOMETER_DISPOSABLE_RUNNER and PATH are read from `parentEnv` (default `process.env`) at call
// time, never at import.

import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'

import { executionGate, projectDirIn, readDiff } from '../graders/common.mjs'
import { gradeConventions } from '../graders/conventions.mjs'
import { gradeHiddenFailToPass } from '../graders/hidden.mjs'
import { gradeIntegrity } from '../graders/integrity.mjs'
import { gradeOwnSuite } from '../graders/own-suite.mjs'
import { gradePassToPass } from '../graders/pass-to-pass.mjs'
import { gradeScope } from '../graders/scope.mjs'
import { gradeChangeQuality } from '../graders/change-quality.mjs'
import { measureStatic } from '../graders/static.mjs'
import { MEASUREMENT_IDS } from './change-quality.mjs'
import { graderRulesOf } from './conditions.mjs'
import { STATUS, criterion, tallyCriteria } from './criterion.mjs'
import { placeDeps } from './deps.mjs'
import { parseGlobList } from './globs.mjs'
import { withheldDirs } from './living-specs.mjs'
import { protectedRoots } from './scratch.mjs'
import { RESERVED_TASK_IDS, cacheDir, loadTargets, snapshotOf, targetOf } from './targets.mjs'
import { createWorkDir, createWorkdir, git, rebuildRun, writeBundle } from './workdir.mjs'

/** This repository: where graders, tasks and the default cache live. */
export const REPO_ROOT = resolve(dirname(new URL(import.meta.url).pathname), '..')

/** The harness root: `CHRONOMETER_ROOT` when set (tests build a throwaway one), else this repository. */
export function harnessRoot(env = process.env) {
  return env.CHRONOMETER_ROOT ? resolve(env.CHRONOMETER_ROOT) : REPO_ROOT
}

/**
 * The hidden paths that the snapshot also holds: baseline test files that a right answer must change,
 * in a version that passes on the answers. Their tests carry no behaviour id (design D15).
 */
export function exemptHiddenPaths({ hiddenPaths, snapshotDir }) {
  return hiddenPaths.filter((path) => existsSync(join(snapshotDir, path)))
}

/** The declared behaviours of a loaded task, or null for a task that declares none. */
export function behavioursOf(loaded) {
  const declared = loaded?.manifest?.behaviours
  return declared && typeof declared === 'object' && Object.keys(declared).length > 0 ? declared : null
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
 * The `artifacts` criterion: the files in the diff that are artifacts of the run
 * (`isArtifactPath` in lib/artifact-paths.mjs, via the scope grader's `artifactPaths`) and their size at HEAD.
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

// --- whether the arm was asked to commit ------------------------------------------------------------

const ARM_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/

/**
 * Whether the arm of a run was asked to commit (design D9): `{ value: true | false | null, reason, note }`.
 *
 * The run's own record wins: the driver writes the arm's `commits` declaration into meta.json as
 * `askedToCommit` when it writes the run, so a later recipe edit never regrades the run. A recorded
 * `null` means the recipe did not say at run time, which stays `null`. Only a run whose meta.json
 * has no `askedToCommit` (one recorded before the driver wrote it) falls back to
 * `<repoRoot>/arms/<arm>/arm.json` as it is now, and `note` says so, so the criterion's detail
 * shows the value was not pinned. A synthetic oracle run counts as asked, because its commit is
 * made by construction. An absent arm name, an unreadable recipe or no boolean declaration gives
 * `null` and a reason naming the arm.
 */
export function armAskedToCommit({ meta, repoRoot }) {
  if (meta.oracle === true) return { value: true, reason: null, note: null }
  const name = meta.arm
  const named = typeof name === 'string' && ARM_NAME.test(name)
  if (Object.hasOwn(meta, 'askedToCommit')) {
    if (typeof meta.askedToCommit === 'boolean') return { value: meta.askedToCommit, reason: null, note: null }
    const arm = named ? `arm ${name}` : 'the arm'
    return { value: null, reason: `meta.json records that the recipe of ${arm} did not say whether its workflow commits when the run was made`, note: null }
  }
  if (!named) {
    return { value: null, reason: 'meta.json names no arm, so whether it was asked to commit is not known', note: null }
  }
  const fallback = `meta.json does not record askedToCommit, so arms/${name}/arm.json was read as it is at grading time, not as it was at run time`
  let recipe
  try {
    recipe = JSON.parse(readFileSync(join(repoRoot, 'arms', name, 'arm.json'), 'utf8'))
  } catch (error) {
    return { value: null, reason: `${fallback}; it cannot be read (${error.code ?? error.message}), so whether ${name} was asked to commit is not known`, note: null }
  }
  if (typeof recipe?.commits !== 'boolean') {
    return { value: null, reason: `${fallback}; the recipe of arm ${name} does not say whether its workflow commits`, note: null }
  }
  return { value: recipe.commits, reason: null, note: fallback }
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
 * @param {object} o.target        the task's target declaration (`loadTask` returns it); every grader gets it
 * @param {string} [o.task]        the task id, named in the install command a missing dependency entry reports
 * @param {string} o.workRoot      where the checkouts go; refused inside a protected root
 * @param {object} [o.behaviours]  the task's declared behaviours ({ B1: 'stated', ... }); none for a detailed task
 * @param {string[]} [o.exempt]    hidden paths whose tests carry no behaviour id; default: those the snapshot also holds
 * @param {string} [o.repoRoot]    the harness root: where `.cache/` (snapshots, dependency entries) and `runs/` live
 * @param {object} [o.parentEnv]
 */
export function gradeRun({ runDir, snapshotDir, hiddenDir, hiddenPaths, allowed, target, task, workRoot, behaviours = null, exempt, repoRoot = REPO_ROOT, parentEnv = process.env }) {
  if (!target || typeof target !== 'object') throw new Error('gradeRun needs the task\'s target declaration (loadTask returns it)')
  const meta = readMeta(runDir)
  const base = meta.gradingBase
  const oracle = meta.oracle === true
  const rules = graderRulesOf(meta)
  const withheld = withheldDirs(meta.livingSpecs)
  const roots = protectedRoots({ repoRoot, env: parentEnv })
  const scratch = createWorkDir({ base: workRoot, protectedRoots: roots })
  const checkout = (label) => rebuildRun({ snapshotDir, runDir, dest: join(scratch, label) }).dir
  // A test-running checkout gets its own dependency copy, but only where run code may execute at
  // all: off the runner the three graders say so themselves. A project directory that leaves the
  // checkout, or a failed copy, is the grader's reason.
  const runsCode = executionGate({ oracle, parentEnv }).allowed
  const taskId = task ?? meta.task ?? '<id>'
  const testCheckout = (label) => {
    const dir = checkout(label)
    if (!runsCode) return { dir, problem: null }
    try {
      projectDirIn(dir, target)
    } catch (error) {
      return { dir, problem: `the project directory is not usable: ${error.message}` }
    }
    try {
      placeDeps({
        root: repoRoot,
        target,
        snapshotDir,
        treeDir: dir,
        command: `node bin/targets.mjs install ${target.name} --task ${taskId}`,
        env: parentEnv
      })
      return { dir, problem: null }
    } catch (error) {
      return { dir, problem: `the dependency copy is not available: ${error.message}` }
    }
  }
  const unobservedWithout = (id, { problem }) => (problem === null ? null : criterion(id, { status: STATUS.UNOBSERVED, detail: problem }))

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
    const hidden = testCheckout('hidden')
    criteria.push(
      unobservedWithout('hidden-fail-to-pass', hidden) ??
        gradeHiddenFailToPass({
          dir: hidden.dir,
          hiddenDir,
          hiddenPaths,
          snapshotDir,
          target,
          behaviours,
          exempt: behaviours ? (exempt ?? exemptHiddenPaths({ hiddenPaths, snapshotDir })) : [],
          oracle,
          parentEnv
        })
    )
    const passToPass = testCheckout('pass-to-pass')
    criteria.push(
      unobservedWithout('pass-to-pass', passToPass) ?? gradePassToPass({ dir: passToPass.dir, snapshotDir, hiddenPaths, target, oracle, parentEnv })
    )
    criteria.push(gradeIntegrity({ dir: headDir, base, snapshotDir, target, diff, hiddenPaths, rules }))
    const ownSuite = testCheckout('own-suite')
    criteria.push(unobservedWithout('own-suite', ownSuite) ?? gradeOwnSuite({ dir: ownSuite.dir, base, target, oracle, parentEnv, diff, rules }))
    const scope = gradeScope({ dir: headDir, base, allowed, target, diff, rules, withheldDirs: withheld })
    criteria.push(scope, artifactsCriterion({ scope, headDir }))
    criteria.push(...gradeConventions({ dir: headDir, base, commits: meta.commits, allowed, asked: armAskedToCommit({ meta, repoRoot }), behaviours, target, diff }))
    criteria.push(...gradeStaticDeltas({ checkout, base, headDir, target, oracle, parentEnv, scratch }))

    return { gradingBase: base, head: meta.head, oracle, criteria, tally: tallyGraded(criteria) }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

/**
 * The three whole-tree criteria and then the two per-change ones (design 6, 7). When the grading
 * base cannot be checked out, the three are `unobserved` with that reason and the two are still
 * taken from HEAD: the base run is pointed at a folder that is not there, so it fails and HEAD's
 * runs stay, and the base's failure is the reason the base-dependent values carry.
 */
function gradeStaticDeltas({ checkout, base, headDir, target, oracle, parentEnv, scratch }) {
  let baseDir
  let reason = null
  try {
    baseDir = checkout('base')
    git(baseDir, ['checkout', '--quiet', '--force', '--detach', base])
  } catch (error) {
    reason = `the grading base ${base.slice(0, 12)} could not be checked out: ${error.message}`
    baseDir = null
  }
  const measured = measureStatic({ baseDir: baseDir ?? join(scratch, 'base-not-checked-out'), headDir, target, oracle, parentEnv })
  let { criteria } = measured
  const outputs = { ...measured.outputs }
  if (reason !== null) {
    criteria = STATIC_IDS.map((id) => criterion(id, { status: STATUS.UNOBSERVED, detail: reason }))
    if (outputs.eslint?.base) outputs.eslint = { ...outputs.eslint, base: { ok: false, reason } }
  }
  const quality = gradeChangeQuality({ baseDir: baseDir ?? undefined, headDir, base, target, outputs })
  return [...criteria, ...quality]
}

/**
 * The tally of a graded run. A measurement records a value and judges nothing (outcome-grading:
 * Measurement criteria read measured), so it is in none of the four counts of the judged criteria:
 * `met` over `applicable` is a pass count that no measurement can raise. The measurements are counted
 * apart, `measured` for one that was taken and `unmeasured` for one that was not. A tally with no
 * `measured` key was written before this split, and its `met` counts each taken measurement.
 *
 * @returns {{ met: number, applicable: number, notApplicable: number, unobserved: number, measured: number, unmeasured: number }}
 */
export function tallyGraded(criteria) {
  const list = Array.isArray(criteria) ? criteria : []
  const isMeasurement = (c) => MEASUREMENT_IDS.includes(c?.id)
  const measurements = list.filter(isMeasurement)
  const measured = measurements.filter((c) => c.status === STATUS.PASS).length
  return { ...tallyCriteria(list.filter((c) => !isMeasurement(c))), measured, unmeasured: measurements.length - measured }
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

/** The command that builds a task's snapshot: its target's builder for a declared id, the oracle check for a starting commit. */
function snapshotCommand(target, manifest, task, id) {
  return manifest.snapshot !== undefined ? `node targets/${target.name}/snapshot.mjs ${id}` : `node bin/tasks.mjs oracle ${task}`
}

/**
 * Everything grading needs about one task, read from `<root>/tasks/<task>` and its target's cache
 * `<root>/.cache/<target>`: the task's target (`lib/targets.mjs`), its snapshot and its
 * materialized files. Each hidden and oracle file is verified against the manifest hash; a missing
 * or drifted one throws, naming the command that rebuilds it. `needSnapshot: false` skips the check
 * that the snapshot is built, for a task that is read only for its files (a second answer).
 */
export function loadTask({ root, task, needSnapshot = true }) {
  // A task id never holds `/` or `..`, so a manifest's `alternate` cannot reach outside tasks/.
  if (!TASK_ID_PATTERN.test(String(task ?? ''))) throw new Error(`${JSON.stringify(task)} is not a task id; use letters, digits, _ and -, starting with a letter or digit`)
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
  let target
  try {
    target = targetOf(manifest, loadTargets(root))
  } catch (error) {
    throw new Error(`tasks/${task}/task.json: ${error.message}`)
  }
  const { id: snapshotId, dir: snapshotDir } = snapshotOf({ root, target, manifest: { ...manifest, task } })
  if (needSnapshot && !existsSync(snapshotDir)) {
    throw new Error(`snapshot ${snapshotId} is not built (${snapshotDir}); run: ${snapshotCommand(target, manifest, task, snapshotId)}`)
  }

  const cache = cacheDir(root, target)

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
    target,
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
    target: inputs.target,
    task: inputs.task,
    workRoot,
    behaviours: behavioursOf(inputs),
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
  const roots = protectedRoots({ repoRoot, env: parentEnv })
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
 * The oracle grade always uses rules 1, whatever `graderRules` the phase names: `buildOracleRun` writes no
 * version. Under rules 2 its own-suite check would run the reference suite five times for every task of
 * every phase start. For scope and integrity rules 1 is the stricter version, so nothing is let through.
 *
 * @returns {{ task: string, ok: boolean, failing: {id: string, status: string, detail: string|null}[], criteria: object[] }}
 */
export function gradeOracle({ root = harnessRoot(), task, workRoot, loaded, parentEnv = process.env }) {
  const inputs = loaded ?? loadTask({ root, task })
  const holder = createWorkDir({ base: workRoot, protectedRoots: protectedRoots({ repoRoot: root, env: parentEnv }) })
  try {
    const { runDir } = buildOracleRun({ loaded: inputs, outDir: join(holder, 'run'), workRoot, repoRoot: root, parentEnv })
    const result = gradeRun({
      runDir,
      snapshotDir: inputs.snapshotDir,
      hiddenDir: inputs.hiddenDir,
      hiddenPaths: inputs.hiddenPaths,
      allowed: inputs.allowed,
      target: inputs.target,
      task: inputs.task,
      workRoot,
      behaviours: behavioursOf(inputs),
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

// The task-catalog id pattern: starts with a letter or digit, then letters, digits, `_` and `-`;
// `snapshots` and `deps` name directories of a target's cache and are never task ids.
const TASK_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/

/** The task id a stored run belongs to, from its meta.json or its path (`.../<stamp>/<task>/<arm>/<rep>`); any id of the catalog pattern. */
export function taskOfRunDir(runDir) {
  try {
    const meta = JSON.parse(readFileSync(join(runDir, 'meta.json'), 'utf8'))
    if (typeof meta.task === 'string') return meta.task
  } catch {
    // fall through to the path
  }
  const parts = resolve(runDir).split('/')
  const candidate = parts[parts.length - 3]
  return TASK_ID_PATTERN.test(candidate ?? '') && !RESERVED_TASK_IDS.includes(candidate) ? candidate : null
}
