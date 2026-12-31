#!/usr/bin/env node
// Run every probe a review stored on every answer of its task, and count each answer's problems
// (spec: problem-count; design 8 of prepare-spec-backed-3). No model is called.
//
//   node bin/grid.mjs <phase id | phase.json> [options]; --help lists them
//
// The answers of a task are the runs of the phase, and of the phase its `control` names, that have a
// finished review, and the answers of the `--answers` list. A cell is one probe on one answer, run by
// lib/probe.mjs only where CHRONOMETER_DISPOSABLE_RUNNER=1; no record of an answer exempts it. What
// counts is decided by lib/review-grid.mjs. The record is results/<phase>/grid/<task>.json, or
// <task>.listed.json with --listed-only, written after every answer:
//
//   { schema, phase, task, kind: 'runs' | 'listed',
//     answers: [{ id, runId?, role, phase?, arm?, rep?, parent?, dir, deciding }],   the columns
//     leftOut: [{ id, runId, phase, arm, reason, models? }],     the runs of pass 1 that are no column
//     floors,
//     passes: { '<n>': {
//       model, waitsFor, setAside, leftOut,
//       probes: [{ answer, problem, sha256, key, mark, cells: { <answer id>: { state, reason, ms, head } } }],
//       cells: { '<answer>/<problem>': <the cells of that probe> },
//       answers: { <id>: figures }, tallies, ...the rest as lib/review-grid.mjs gives it } } }
//
// `dir` is read from the harness root. A run of the control whose run id the phase also uses is
// `<control>/<run id>`. No review.json, grade or ledger row is written. Importing this module runs nothing.

import { createHash } from 'node:crypto'
import { existsSync, readFileSync, rmSync, rmdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, posix, relative, resolve } from 'node:path'
import { setImmediate as tick } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

import { executionGate } from '../graders/common.mjs'
import { readAnswersList } from '../lib/answers-list.mjs'
import { loadRules } from '../lib/catalog.mjs'
import { readChecklist } from '../lib/checklist.mjs'
import { depsEntryDir, depsKey, inputsFromSnapshot, nodeMajorOf } from '../lib/deps.mjs'
import { gradingEnv } from '../lib/env.mjs'
import { harnessRoot } from '../lib/grade-run.mjs'
import { gridFileProblem, readGridFile, writeGridFile } from '../lib/grid-file.mjs'
import { buildGroups } from '../lib/judge-prep.mjs'
import { isScored, readRows } from '../lib/ledger.mjs'
import { controlProblems, interleave, normalizePhase, phasePathOf } from '../lib/phase.mjs'
import { NOT_ON_RUNNER, killLiveProbes, probeProblem, runProbes } from '../lib/probe.mjs'
import { readReviewFile, reviewFileProblem } from '../lib/review-file.mjs'
import { gradeGrid, gridAnswerDecides, problemKey } from '../lib/review-grid.mjs'
import { resolveInTree, runProtectedRoots } from '../lib/scratch.mjs'
import { loadTargets } from '../lib/targets.mjs'
import { createWorkDir, rebuildRun } from '../lib/workdir.mjs'
import { DEFAULT_JUDGE_MODEL, loadRun, notJudgedReason, readTaskManifest, resolveTaskFiles, runIdOf, snapshotDirOf } from './judge.mjs'

const USAGE = `usage: node bin/grid.mjs <phase id | phase.json> [options]

Runs every probe of the stored reviews of each task on every answer of that task, and counts what each
answer breaks. It calls no model.

  --tasks a,b                  only these tasks of the phase
  --answers FILE               also the answers this list names: without --listed-only, reference answers only
  --listed-only                the answers of the list alone, stored as <task>.listed.json
  --probe-timeout-minutes N    the time limit of a cell (5)
  --dry-run                    print the answers, probes and cells of each task and what it waits for; run
                               and write nothing
  --rerun                      run stored cells again
  --help                       print this

Cells run only where CHRONOMETER_DISPOSABLE_RUNNER=1. Elsewhere they are stored as unobserved, and the
same command run there later runs them.`

// --- arguments -------------------------------------------------------------------------------

const SWITCHES = { '--listed-only': 'listedOnly', '--dry-run': 'dryRun', '--rerun': 'rerun', '--help': 'help' }
const VALUES = { '--tasks': 'tasks', '--answers': 'answers', '--probe-timeout-minutes': 'probeTimeoutMinutes' }

function parseArgs(argv) {
  const options = {}
  const positional = []
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (Object.hasOwn(SWITCHES, arg)) options[SWITCHES[arg]] = true
    else if (Object.hasOwn(VALUES, arg)) {
      i += 1
      if (i >= argv.length || argv[i] === '') throw new Error(`${arg} needs a value`)
      options[VALUES[arg]] = argv[i]
    } else if (arg.startsWith('--')) throw new Error(`unknown option ${arg}`)
    else positional.push(arg)
  }
  if (options.help) return { options }
  if (positional.length !== 1) throw new Error(USAGE)
  if (options.listedOnly && !options.answers) throw new Error('--listed-only needs --answers, the list whose answers it holds')
  if (options.tasks !== undefined) {
    options.tasks = options.tasks.split(',').map(name => name.trim()).filter(Boolean)
    if (options.tasks.length === 0) throw new Error('--tasks needs a name')
  }
  if (options.probeTimeoutMinutes !== undefined) {
    const minutes = Number(options.probeTimeoutMinutes)
    if (!Number.isFinite(minutes) || minutes <= 0) throw new Error(`--probe-timeout-minutes must be a positive number, not ${JSON.stringify(options.probeTimeoutMinutes)}`)
    options.probeTimeoutMinutes = minutes
  }
  return { options, name: positional[0] }
}

// --- the phase -------------------------------------------------------------------------------

const refusal = problems => new Error(`the grid refuses to start, before any cell:\n  ${problems.join('\n  ')}`)

function readPhaseAt(file) {
  if (!existsSync(file)) throw refusal([`no phase file at ${file}`])
  const phase = normalizePhase(JSON.parse(readFileSync(file, 'utf8')))
  if (typeof phase.id !== 'string' || !Array.isArray(phase.tasks) || !Array.isArray(phase.arms)) throw refusal([`${file} is no phase: it needs an id, arms and tasks`])
  return phase
}

/** The phase and, when it names one, its control: beside the phase file, else in `phases/` of the root. */
function readPhases(root, name) {
  const path = phasePathOf(root, name)
  const phase = readPhaseAt(path)
  if (phase.control === undefined) return { phase, control: null }
  const beside = join(dirname(resolve(path)), `${phase.control}.json`)
  const control = readPhaseAt(existsSync(beside) ? beside : join(root, 'phases', `${phase.control}.json`))
  const problems = controlProblems(phase, control)
  if (problems.length) throw refusal(problems)
  return { phase, control }
}

// --- the answers of a task -------------------------------------------------------------------

const cellId = (task, arm, rep) => `${task}-${arm}-${rep}`

/** The runs of one task that have a row, in ledger order, the phase's before the control's. */
function runsOf({ root, phase, control, task, ledger, problems }) {
  const rows = id => ledger.filter(row => row.phase === id && row.task === task)
  // The driver's run ids hold no phase, so one of the control may be that of a run of the phase.
  const taken = new Set(control ? [...rows(phase.id).map(runIdOf), ...interleave(phase).map(cell => cellId(cell.task, cell.arm, cell.rep))] : [])
  return [phase, control].filter(Boolean).flatMap(of => rows(of.id).flatMap(row => {
    const runId = runIdOf(row)
    const id = of === control && taken.has(runId) ? `${control.id}/${runId}` : runId
    let loaded
    try {
      loaded = loadRun(row, { runsDir: join(root, 'runs'), root })
    } catch (error) {
      problems.push(`${id}: ${error.message}`)
      return []
    }
    if (isScored(row.status) && !(loaded.dir && existsSync(loaded.dir))) {
      problems.push(`${id}: its run directory ${loaded.dir ?? '(none named)'} is not there, so it cannot be rebuilt`)
      return []
    }
    return [{ id, runId, role: 'run', phase: of.id, arm: row.arm, rep: row.rep, unmet: row.hidden?.behaviours?.unmet ?? [], dir: loaded.dir, loaded }]
  }))
}

/** The planned runs of the control's arms in both phases that have no row. */
function unmadeOf({ phase, control, task, ledger }) {
  return [phase, control].flatMap(of => interleave(of)
    .filter(cell => cell.task === task && control.arms.includes(cell.arm))
    .filter(cell => !ledger.some(row => row.phase === of.id && row.task === task && row.arm === cell.arm && row.rep === cell.rep))
    .map(cell => ({ id: `${of.id}/${task}/${cell.arm}/${cell.rep}`, role: 'run', phase: of.id, arm: cell.arm, rep: cell.rep, noRow: true })))
}

/** A review is finished when both its calls are: `{ problems, model }`, or `{ why }` it is not. */
function finishedReview(record) {
  if (!record) return { why: 'no review of this pass is stored' }
  const { review, secondReader } = record.calls ?? {}
  if (review?.status !== 'ok') return { why: `the review call is ${review?.status ?? 'not stored'}: ${review?.reason ?? 'no reason stored'}` }
  if (!Array.isArray(record.problems)) return { why: 'its record holds no list of problems' }
  if (record.problems.some(problem => problem.status !== 'dropped')) {
    if (!secondReader) return { why: 'the second reader was not asked' }
    if (secondReader.status !== 'ok') return { why: `the second reader's call is ${secondReader.status}: ${secondReader.reason}` }
  }
  return { problems: record.problems, model: review.model }
}

/** Why `--every-run` of the review sets each of these runs aside: the judge's own selection, every run kept. */
function setAsideBy(runs, { model, noConventions }) {
  const aside = new Map()
  const rest = []
  for (const run of runs) {
    if (noConventions) aside.set(run.id, noConventions)
    else if (isScored(run.loaded.status) && typeof run.loaded.diff !== 'string') aside.set(run.id, 'diff-unobserved')
    // A run of no arm is a group of its own, so none replaces another.
    else rest.push({ ...run.loaded, id: run.id, arm: undefined })
  }
  for (const { id, reason, status } of buildGroups(rest, { judgeModel: model }).excluded) {
    aside.set(id, reason === 'unscored' ? `not ok: ${status ?? 'no status'}` : reason)
  }
  return aside
}

/**
 * What one pass of a task holds before any cell: the model its deciding answers were reviewed with, its
 * finished reviews, its columns, what it waits for and the runs that are no column.
 */
function passOf({ task, n, runs, unmade, listed, kind, control, noConventions, problems }) {
  const decides = answer => gridAnswerDecides(answer, { kind, control })
  const reviewed = new Map([...runs, ...listed.filter(answer => answer.role !== 'reference')]
    .map(answer => [answer.id, finishedReview(readReviewFile(answer.dir)?.passes[n])]))

  const scoredAside = setAsideBy(runs, { model: DEFAULT_JUDGE_MODEL, noConventions })
  // A run that only the review model's own overlap would set aside is still asked which model reviewed it.
  const askable = [...runs.filter(run => [undefined, 'judge-overlap'].includes(scoredAside.get(run.id))), ...listed]
  const models = new Map()
  for (const answer of askable.filter(decides)) {
    const { model } = reviewed.get(answer.id) ?? {}
    if (model && !models.has(model)) models.set(model, answer.id)
  }
  if (models.size > 1) {
    problems.push(`task ${task} pass ${n}: the deciding answers were reviewed by ${models.size} models: ${[...models].map(([model, id]) => `${model} (${id})`).join(' and ')}`)
  }
  const model = [...models.keys()][0] ?? null

  const aside = setAsideBy(runs, { model: model ?? DEFAULT_JUDGE_MODEL, noConventions })
  const setAside = runs.filter(run => aside.has(run.id)).map(run => ({ id: run.id, runId: run.runId, phase: run.phase, arm: run.arm, reason: aside.get(run.id) }))
  const otherModel = new Map()
  for (const run of runs) {
    const own = reviewed.get(run.id).model
    if (!aside.has(run.id) && !decides(run) && model && own && own !== model) otherModel.set(run.id, [own, model])
  }

  const answers = [
    ...runs.map(run => {
      const reason = aside.get(run.id) ?? (otherModel.has(run.id) ? 'reviewed by another model' : undefined)
      return reason ? { ...run, aside: reason } : run
    }),
    ...unmade,
    ...listed
  ]
  const reviews = {}
  for (const answer of answers) {
    const { problems: found } = reviewed.get(answer.id) ?? {}
    if (found && !answer.aside) reviews[answer.id] = found
  }
  const columns = answers.filter(answer => !answer.aside && !answer.noRow && (answer.role !== 'run' || reviews[answer.id]))

  const leftOut = runs.filter(run => !columns.some(column => column.id === run.id)).map(run => {
    const other = otherModel.get(run.id)
    const reason = aside.get(run.id) ?? (other ? 'reviewed by another model' : reviewed.get(run.id).why)
    return { id: run.id, runId: run.runId, phase: run.phase, arm: run.arm, reason, ...(other ? { models: other } : {}) }
  })
  const waitsFor = control && kind === 'runs'
    ? [
        ...unmade.map(({ phase, arm, rep }) => ({ run: { phase, arm, rep } })),
        ...runs.filter(run => control.arms.includes(run.arm) && !aside.has(run.id) && !reviews[run.id])
          .map(run => ({ review: run.id, reason: reviewed.get(run.id).why }))
      ]
    : []
  return { model, reviews, answers, columns, setAside, leftOut, waitsFor }
}

// --- what is checked before any cell ---------------------------------------------------------

/** Why no probe of this task could run here, or null. */
function depsProblem({ root, task, target, snapshotDir, env }) {
  if (!target.install) return null
  const key = depsKey({ target, inputs: inputsFromSnapshot({ target, snapshotDir }), nodeMajor: nodeMajorOf(gradingEnv({ parentEnv: env })) })
  if (existsSync(join(depsEntryDir({ root, target, key }), target.install.dir))) return null
  return `task ${task}: the dependencies of its snapshot are not installed; run: node bin/targets.mjs install ${target.name} --task ${task}`
}

/** The manifest, target, snapshot and contract of a task, or null with the problem recorded. */
function taskFiles({ root, task, targets, problems }) {
  const manifest = readTaskManifest(task, root)
  const target = manifest && Object.hasOwn(targets, manifest.target) ? targets[manifest.target] : null
  const snapshotDir = target ? snapshotDirOf(task, root, targets) : null
  if (!snapshotDir) {
    problems.push(`task ${task}: tasks/${task}/task.json names no declared target and snapshot`)
    return null
  }
  if (!existsSync(snapshotDir)) {
    const command = manifest.snapshot !== undefined ? `node targets/${target.name}/snapshot.mjs ${manifest.snapshot}` : `node bin/tasks.mjs oracle ${task}`
    problems.push(`task ${task}: its snapshot is not built (${snapshotDir}); build it with: ${command}`)
    return null
  }
  try {
    const { brief, contract } = resolveTaskFiles({ root, tasks: [task] }).get(task)
    return { manifest, target, snapshotDir, brief, contract }
  } catch (error) {
    problems.push(`task ${task}: ${error.message.replace(/^.*\n\s*/, '')}`)
    return null
  }
}

/** The checklist's items: what names a behaviour and gives a counted problem its class. */
function itemsOf({ root, phase, task, files, problems }) {
  const { manifest, target, snapshotDir, brief, contract } = files
  try {
    const checklist = readChecklist({ dir: join(root, '.cache', 'review', 'checklists'), task, brief, contract, snapshotDir, livingSpecDirs: target.livingSpecDirs ?? [], behaviours: Object.keys(manifest.behaviours ?? {}) })
    const pinned = phase.reviewChecklists?.[task]
    if (phase.reviewChecklists !== undefined && String(pinned).toLowerCase() !== checklist.sha256) {
      problems.push(`task ${task}: its checklist is not the one the phase pins in reviewChecklists: pinned ${pinned ?? 'nothing'}, the file has ${checklist.sha256}`)
    }
    return checklist.items
  } catch (error) {
    problems.push(error.message)
    return []
  }
}

/** Remove a tree. A process that was just killed may still be on its way out of it, hence the retries. */
const removeTree = dir => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })

const hashOf = text => createHash('sha256').update(text).digest('hex')

const STATE_OF = { shown: 'fails', 'not-shown': 'passes' }
const stateOf = status => STATE_OF[status] ?? 'undecided'

const policyProblem = ({ files, probe, answerDir }) => {
  const { manifest, target, snapshotDir, contract } = files
  return probeProblem({ path: probe.path, text: probe.text, target, snapshotDir, answerDir, contract: manifest.style === 'open' ? '' : contract, entry: manifest.entry ?? [] })
}

/**
 * Rebuild every column answer once, so that one that cannot be rebuilt refuses the command before any
 * cell. Gives each one's head, and for each probe its review never ran whether the policy accepts it on
 * the answer it was written for.
 */
async function inspect({ columns, passes, files, work, problems, interrupt }) {
  const heads = new Map()
  const refused = new Set()
  for (const answer of columns) {
    await tick()
    if (interrupt.signal) break
    const dest = join(work, 'answer')
    try {
      heads.set(answer.id, rebuildRun({ snapshotDir: files.snapshotDir, runDir: answer.dir, dest }).head)
      for (const [n, pass] of Object.entries(passes)) {
        for (const { id, probe } of pass.reviews[answer.id] ?? []) {
          if (typeof probe?.text === 'string' && !probe.result && policyProblem({ files, probe, answerDir: dest }) !== null) refused.add(`${n}/${answer.id}/${id}`)
        }
      }
    } catch (error) {
      problems.push(`${answer.id}: ${error.message}`)
    } finally {
      removeTree(dest)
    }
  }
  return { heads, refused }
}

/** The accepted probes of a pass, each with a cell for every column: taken from the review, stored, or open. */
function probesOf({ n, pass, stored, heads, refused, canRun }) {
  const before = new Map((Array.isArray(stored?.probes) ? stored.probes : []).map(probe => [`${probe.answer}/${probe.problem}`, probe]))
  const probes = []
  let notAccepted = 0
  for (const author of pass.columns) {
    for (const problem of pass.reviews[author.id] ?? []) {
      const { probe } = problem
      if (typeof probe?.text !== 'string') continue
      if (refused.has(`${n}/${author.id}/${problem.id}`)) {
        notAccepted += 1
        continue
      }
      const sha256 = hashOf(probe.text)
      const old = before.get(`${author.id}/${problem.id}`)
      const cells = {}
      const fromReview = new Set()
      for (const { id } of pass.columns) {
        const head = heads.get(id)
        const kept = old?.sha256 === sha256 ? old.cells?.[id] : undefined
        if (id === author.id && probe.result) {
          cells[id] = { state: stateOf(probe.result.status), reason: probe.result.reason, ms: 0, head }
          fromReview.add(id)
        } else if (kept && kept.head === head && kept.state !== 'unobserved') cells[id] = kept
        else cells[id] = { state: 'unobserved', reason: canRun ? 'the cell was not run' : NOT_ON_RUNNER, ms: 0, head }
      }
      probes.push({ answer: author.id, problem: problem.id, sha256, key: problemKey(problem), path: probe.path, text: probe.text, cells, fromReview })
    }
  }
  return { probes, notAccepted }
}

/** Everything a task needs before its first cell. Problems are recorded, not thrown, so all are named. */
async function readTask({ root, phase, control, task, kind, ledger, listed, options, targets, canRun, env, work, problems, interrupt }) {
  const file = join(root, 'results', phase.id, 'grid', `${task}${kind === 'listed' ? '.listed' : ''}.json`)
  const unusable = gridFileProblem(file)
  if (unusable) problems.push(`${file}: ${unusable}; the file is left as it is`)
  const stored = readGridFile(file)

  const runs = kind === 'runs' ? runsOf({ root, phase, control, task, ledger, problems }) : []
  const unmade = kind === 'runs' && control ? unmadeOf({ phase, control, task, ledger }) : []
  const own = listed.filter(answer => answer.task === task)
  const ids = new Set()
  for (const { id } of [...runs, ...own]) {
    if (ids.has(id)) problems.push(`task ${task}: two answers have the id ${id}`)
    ids.add(id)
  }

  const unread = [...runs, ...own].flatMap(answer => {
    const why = answer.dir ? reviewFileProblem(answer.dir) : null
    return why ? [`${answer.id}: ${join(answer.dir, 'review.json')}: ${why}`] : []
  })
  problems.push(...unread)

  const empty = { task, file, runs, passes: {}, control, kind }
  const files = runs.length + own.length === 0 ? null : taskFiles({ root, task, targets, problems })
  if ((runs.length + own.length > 0 && !files) || unread.length) return empty

  const rules = files ? await loadRules(files.target.name) : null
  const noConventions = files && !rules?.JUDGE_FACTS ? notJudgedReason(files.target.name) : null
  const numbers = new Set(['1'])
  for (const answer of [...runs, ...own]) {
    for (const n of Object.keys(answer.dir ? readReviewFile(answer.dir)?.passes ?? {} : {})) numbers.add(n)
  }
  const passes = Object.fromEntries([...numbers].sort((a, b) => Number(a) - Number(b))
    .map(n => [n, passOf({ task, n, runs, unmade, listed: own, kind, control, noConventions, problems })]))

  const columns = [...new Map(Object.values(passes).flatMap(pass => pass.columns).map(answer => [answer.id, answer])).values()]
  if (columns.length === 0) return { ...empty, passes: Object.fromEntries(Object.entries(passes).map(([n, pass]) => [n, { ...pass, probes: [], notAccepted: 0 }])), columns, files, items: [] }
  const items = itemsOf({ root, phase, task, files, problems })
  const { heads, refused } = await inspect({ columns, passes, files, work, problems, interrupt })
  for (const [n, pass] of Object.entries(passes)) Object.assign(pass, probesOf({ n, pass, stored: stored?.passes?.[n], heads, refused, canRun }))
  if (canRun && Object.values(passes).some(pass => pass.probes.length)) {
    const missing = depsProblem({ root, task, target: files.target, snapshotDir: files.snapshotDir, env })
    if (missing) problems.push(missing)
  }
  return { ...empty, passes, columns, files, items }
}

// --- the cells -------------------------------------------------------------------------------

const isDirectory = path => statSync(path, { throwIfNoEntry: false })?.isDirectory() === true

/** Why a folder of the answer cannot be made or used: a part of it is there and is no folder. */
function folderProblem(tree, folder) {
  const parts = folder.split('/').filter(part => part !== '.')
  for (let i = 1; i <= parts.length; i += 1) {
    const prefix = parts.slice(0, i).join('/')
    const stats = statSync(resolveInTree(tree, prefix), { throwIfNoEntry: false })
    if (!stats) return null
    if (!stats.isDirectory()) return `${prefix} is no folder in this answer`
  }
  return null
}

/**
 * Why the answer's own tree keeps a probe from being placed, or null: `runProbes` would report such a
 * cell as never started on every rerun.
 */
function placementProblem({ tree, target, snapshotDir, path }) {
  try {
    for (const frozen of target.frozen) {
      const at = resolveInTree(tree, frozen)
      if (!statSync(join(snapshotDir, frozen), { throwIfNoEntry: false })?.isFile()) continue
      if (isDirectory(at)) return `${frozen} is a folder in this answer, so the frozen file cannot be restored`
      const blocked = folderProblem(tree, posix.dirname(frozen))
      if (blocked) return `${blocked}, so ${frozen} cannot be restored`
    }
    const blocked = folderProblem(tree, posix.dirname(path))
    return blocked && `${blocked}, so the probe cannot be placed`
  } catch (error) {
    return error.message
  }
}

/** The end of a run by a signal. */
class Stop extends Error {}

/** Run the open cells of one answer, over every pass. A signal ends the cell under way and throws a Stop. */
async function runAnswer({ answer, state, root, work, options, env, interrupt }) {
  const { files } = state
  const open = Object.values(state.passes).flatMap(pass => pass.probes)
    .filter(probe => probe.cells[answer.id] && !probe.fromReview.has(answer.id) && (options.rerun || probe.cells[answer.id].state === 'unobserved'))
  if (open.length === 0) return
  const head = open[0].cells[answer.id].head
  const set = (probe, cell) => { probe.cells[answer.id] = { ms: 0, ...cell, head } }
  const dest = join(work, 'answer')
  const waiting = []
  try {
    rebuildRun({ snapshotDir: files.snapshotDir, runDir: answer.dir, dest })
    for (const probe of open) {
      const refused = policyProblem({ files, probe, answerDir: dest })
      const problem = refused !== null ? `the probe was refused: ${refused}` : placementProblem({ tree: dest, target: files.target, snapshotDir: files.snapshotDir, path: probe.path })
      if (problem) set(probe, { state: 'undecided', reason: problem })
      else waiting.push(probe)
    }
  } finally {
    removeTree(dest)
  }
  const probes = waiting.map((probe, index) => ({ id: String(index), path: probe.path, text: probe.text }))
  const timeoutMs = options.probeTimeoutMinutes === undefined ? undefined : options.probeTimeoutMinutes * 60_000
  let since = Date.now()
  for await (const { id, ran, status, reason } of runProbes({ root, runDir: answer.dir, snapshotDir: files.snapshotDir, target: files.target, probes, scratchDir: work, timeoutMs, env })) {
    await tick()
    if (interrupt.signal) throw new Stop(`${interrupt.signal}: stopped, and the cell under way was ended`)
    const now = Date.now()
    set(waiting[Number(id)], { state: ran ? stateOf(status) : 'unobserved', reason, ms: now - since })
    since = now
  }
}

// --- what is stored and printed --------------------------------------------------------------

/** The grid of a task as its cells stand now. */
function gridOf(state, { root, phase }) {
  const { task, kind, control, files, items, passes } = state
  const cellsOfPass = pass => Object.fromEntries(pass.probes.map(probe => [`${probe.answer}/${probe.problem}`, probe.cells]))
  const graded = gradeGrid({
    kind,
    control: control && kind === 'runs' ? { arms: control.arms } : null,
    kinds: files?.manifest.behaviours ?? {},
    checklist: items ?? [],
    answers: passes['1'].answers,
    passes: Object.fromEntries(Object.entries(passes).map(([n, pass]) => [n, { model: pass.model, reviews: pass.reviews, answers: pass.answers, cells: cellsOfPass(pass) }]))
  })
  const stored = Object.fromEntries(Object.entries(passes).map(([n, pass]) => {
    const { probes: marks, answers, tallies, ...rest } = graded.passes[n]
    return [n, {
      model: pass.model,
      ...rest,
      waitsFor: pass.waitsFor,
      setAside: pass.setAside,
      leftOut: pass.leftOut,
      probes: pass.probes.map(({ answer, problem, sha256, key, cells }) => ({ answer, problem, sha256, key, mark: marks[`${answer}/${problem}`].mark, cells })),
      cells: cellsOfPass(pass),
      answers: Object.fromEntries(Object.entries(answers).map(([id, figures]) => [id, { ...figures, reviewedProblems: figures.reviewed }])),
      tallies: { ...tallies, notAccepted: pass.notAccepted }
    }]
  }))
  const columns = new Map(Object.values(passes).flatMap(pass => pass.columns).map(answer => [answer.id, answer]))
  return {
    phase: phase.id,
    task,
    kind,
    answers: [...columns.values()].map(({ id, runId, role, phase: of, arm, rep, parent, dir }) => ({
      id, runId, role, phase: of, arm, rep, parent, dir: relative(root, dir), deciding: gridAnswerDecides({ role, arm }, { kind, control })
    })),
    leftOut: passes['1'].leftOut,
    floors: graded.floors,
    passes: stored
  }
}

const counted = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

/** What a pass of a grid holds and lacks: all a dry run says, and the head of the closing lines. */
function outline(head, pass) {
  const columns = Object.keys(pass.answers).length
  const lines = [`${head}: ${counted(columns, 'answer')}, ${counted(pass.probes.length, 'probe')}, ${counted(columns * pass.probes.length, 'cell')}`]
  const runs = pass.waitsFor.filter(entry => entry.run)
  const reviews = pass.waitsFor.filter(entry => entry.review)
  if (pass.waitsFor.length) {
    const what = [runs.length ? counted(runs.length, 'run') : '', reviews.length ? counted(reviews.length, 'review') : ''].filter(Boolean).join(' and ')
    const names = [
      ...runs.map(({ run }) => `no row for ${run.phase} ${run.arm} rep ${run.rep}`),
      ...reviews.map(entry => `no finished review of ${entry.review}`)
    ]
    lines.push(`${head}: waits for ${what}: ${names.join('; ')}`)
  }
  for (const { id, reason } of pass.setAside) lines.push(`${head}: set aside by the review: ${id} (${reason})`)
  for (const { id, reason, models } of pass.leftOut) {
    if (pass.setAside.some(entry => entry.id === id)) continue
    lines.push(`${head}: no column: ${id} (${models ? `${reason}: ${models[0]}, the deciding answers by ${models[1]}` : reason})`)
  }
  return lines
}

const figure = value => (Number.isFinite(value) ? String(Number(value.toFixed(2))) : value)

/** The closing lines of one grid. */
function summary(data) {
  const lines = []
  for (const [n, pass] of Object.entries(data.passes)) {
    const head = `${data.task} pass ${n}`
    const { tallies } = pass
    lines.push(...outline(head, pass))
    const state = pass.complete ? 'complete' : `incomplete (${pass.reason}), so what rests on an admitted probe is unobserved`
    lines.push(`${head}: ${state}; ${counted(pass.deciding.length, data.kind === 'runs' ? 'deciding run' : 'deciding answer')}`)
    for (const [id, answer] of Object.entries(pass.answers)) {
      const count = Number.isFinite(answer.count)
        ? `count ${answer.count} (${counted(answer.reviewed, 'reviewed problem')}, ${counted(answer.unmet.length, 'unmet behaviour')})`
        : `count unobserved (${counted(answer.unmet.length, 'unmet behaviour')})`
      lines.push(`${head}: ${id}: ${count}${answer.readOnly.length ? `; read-only ${answer.readOnly.join(', ')}` : ''}`)
    }
    lines.push(`${head}: problems: ${tallies.dropped} dropped, ${tallies.refuted} refuted, ${tallies.undecided} undecided, ${tallies.readOnly} read-only`)
    lines.push(`${head}: probes: ${tallies.accepted} accepted, ${tallies.notAccepted} not accepted; ${tallies.reached} of ${tallies.accepted} reached a result on the answer they were written for; ` +
      `${tallies.admitted} admitted; ${Object.entries(tallies.marks).map(([mark, count]) => `${count} ${mark}`).join(', ')}`)
    lines.push(`${head}: unmet behaviours found by both: ${tallies.foundByBoth} of ${tallies.unmet}`)
    const open = pass.probes.flatMap(probe => Object.values(probe.cells)).filter(cell => cell.state === 'unobserved')
    for (const [reason, cells] of Map.groupBy(open, cell => cell.reason)) lines.push(`${head}: not run: ${counted(cells.length, 'cell')}: ${reason}`)
    for (const mean of pass.means) lines.push(`${head}: ${mean.phase} ${mean.arm}: ${figure(mean.mean)} reviewed problems a run, over ${counted(mean.runs, 'run')}`)
    if (data.kind === 'listed') {
      lines.push(`${head}: planted answers found: ${pass.planted.found} of ${pass.planted.of}`)
      for (const [id, reviewed] of Object.entries(pass.good.answers)) lines.push(`${head}: good answer ${id}: ${reviewed} reviewed problems`)
    }
  }
  for (const [name, floor] of Object.entries(data.floors)) {
    lines.push(`${data.task}: ${name} floor: ${Number.isFinite(floor.value) ? `${figure(floor.value)} over ${counted(floor.pairs, 'pair')}` : `unobserved (${floor.reason})`}`)
  }
  return lines
}

// --- the command -----------------------------------------------------------------------------

const EXIT_CODES = { SIGINT: 130, SIGTERM: 143 }

/**
 * For the length of `main`: SIGINT and SIGTERM end the cell under way, which no signal of the terminal
 * reaches, and leave the rest to the normal way out, which removes the copies and keeps what was done.
 */
function watchSignals() {
  const interrupt = { signal: null }
  const handler = signal => {
    interrupt.signal ??= signal
    killLiveProbes()
  }
  for (const signal of Object.keys(EXIT_CODES)) process.on(signal, handler)
  interrupt.stopWatching = () => { for (const signal of Object.keys(EXIT_CODES)) process.removeListener(signal, handler) }
  return interrupt
}

function readListed({ phase, options }) {
  if (!options.answers) return []
  const listed = readAnswersList(resolve(options.answers), { tasks: phase.tasks })
  const beside = options.listedOnly ? [] : listed.filter(answer => answer.role !== 'reference')
  if (beside.length) {
    throw refusal(beside.map(answer => `answer ${answer.id} is ${answer.role}: beside the runs a list holds reference answers only; a grid of listed answers takes --listed-only`))
  }
  return listed
}

async function gridPhase({ name, options, env, log, interrupt, base }) {
  const root = harnessRoot(env)
  const { phase, control } = readPhases(root, name)
  const unknown = (options.tasks ?? []).filter(task => !phase.tasks.includes(task))
  if (unknown.length) throw refusal([`phase ${phase.id} holds no task ${unknown.join(', ')}`])
  const kind = options.listedOnly ? 'listed' : 'runs'
  const listed = readListed({ phase, options })
  const tasks = phase.tasks.filter(task => (!options.tasks || options.tasks.includes(task)) && (kind === 'runs' || listed.some(answer => answer.task === task)))
  if (tasks.length === 0) throw refusal(['the list names no answer of the tasks asked for'])

  const ledger = readRows(join(root, 'results', 'runs.jsonl'))
  const targets = loadTargets(root)
  const canRun = executionGate({ parentEnv: env }).allowed
  const work = createWorkDir({ base, protectedRoots: runProtectedRoots({ root, env }) })
  try {
    const problems = []
    const states = []
    for (const task of tasks) {
      states.push(await readTask({ root, phase, control: kind === 'runs' ? control : null, task, kind, ledger, listed, options, targets, canRun, env, work, problems, interrupt }))
      if (interrupt.signal) throw new Error(`${interrupt.signal}: stopped before any cell`)
    }
    if (problems.length) throw refusal(problems)
    if (options.dryRun) {
      for (const state of states) {
        const data = gridOf(state, { root, phase })
        for (const [n, pass] of Object.entries(data.passes)) for (const line of outline(`${state.task} pass ${n}`, pass)) log(line)
      }
      log('dry run: no cell was run and nothing was written')
      return 0
    }

    const store = state => {
      const data = gridOf(state, { root, phase })
      writeGridFile(state.file, data)
      return data
    }
    if (!canRun) log(`no cell is run here: ${NOT_ON_RUNNER}`)
    for (const state of states) {
      try {
        for (const answer of canRun ? state.columns ?? [] : []) {
          await tick()
          if (interrupt.signal) throw new Stop(`${interrupt.signal}: stopped`)
          await runAnswer({ answer, state, root, work, options, env, interrupt })
          store(state)
        }
      } catch (error) {
        store(state)
        if (!(error instanceof Stop)) throw error
        log(`${error.message}; the cells that were done are kept in ${state.file}`)
        return 1
      }
      for (const line of summary(store(state))) log(line)
      log(`${state.task}: stored in ${state.file}`)
    }
    return 0
  } finally {
    removeTree(work)
  }
}

/** Run the command line and return the exit code. */
export async function main(argv, { env = process.env, log = console.log, warn = console.error } = {}) {
  let parsed
  try {
    parsed = parseArgs(argv)
  } catch (error) {
    warn(error.message)
    return 2
  }
  if (parsed.options.help) {
    log(USAGE)
    return 0
  }
  const interrupt = watchSignals()
  // The cells' copies are the review's scratch, which the cleanup lists.
  const base = join(tmpdir(), 'chronometer-review')
  let code
  try {
    code = await gridPhase({ ...parsed, env, log, interrupt, base })
  } catch (error) {
    warn(error.message)
    code = 1
  } finally {
    try {
      rmdirSync(base)
    } catch {
      // not made, or a review is using it
    }
    // A signal that ended a command this one was waiting for is seen here.
    await tick()
    interrupt.stopWatching()
  }
  return EXIT_CODES[interrupt.signal] ?? code
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code }, error => { console.error(error.stack ?? error.message); process.exitCode = 1 })
}
