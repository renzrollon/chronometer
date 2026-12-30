#!/usr/bin/env node
// Review stored answers one at a time (spec: answer-review; design 2, 5 and 8 of the change that added it).
//
//   node bin/review.mjs <phase id | phase.json> --ceiling-usd N [options], or --dry-run; --help lists them
//
// For each arm's latest scored run of a task, or with --every-run each scored run, and for each answer
// that a list names with --answers, it makes two model calls, each as a judge call with files:
// one that checks the answer against the task's checklist and lists problems, and one that tries to
// disprove each problem, by a line of the code or by a test. Where CHRONOMETER_DISPOSABLE_RUNNER=1 the
// harness then runs those tests; elsewhere they are stored and wait. No model gives a score, and nothing
// here is counted. The record is `review.json` in the run directory (lib/review-file.mjs), written after
// every call and every probe run:
//
//   passes.<n> = {
//     checklist: { sha256 },
//     tree: { files, notShown: [{ path, reason }], leftForName },
//     calls: { review: call, secondReader?: call },
//        call = { status: 'ok' | 'unobserved', reason?, unread?, nonce, model, tools, inputs, costUsd, costReason?, raw }
//        `inputs` is the hash of what was asked; `unread` marks a reply that came and could not be read
//     items: [{ id, verdict, note? }], problems: [...], cut }      as lib/review-prep.mjs gives them
//        a problem whose probe has run holds `probe.result`, { status, reason }
//
// A run's ledger row, its grades and its judge.json are never touched. Importing this module runs nothing.

import { existsSync, readFileSync, rmSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setImmediate as tick } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

import { executionGate } from '../graders/common.mjs'
import { readAnswersList } from '../lib/answers-list.mjs'
import { readChecklist } from '../lib/checklist.mjs'
import { USAGE_LIMIT_TEXT, isUsageLimit } from '../lib/claude-p.mjs'
import { depsEntryDir, depsKey, inputsFromSnapshot, nodeMajorOf } from '../lib/deps.mjs'
import { cleanChildEnv, gradingEnv } from '../lib/env.mjs'
import { harnessRoot } from '../lib/grade-run.mjs'
import { buildGroups, inputsHash, issueNonce } from '../lib/judge-prep.mjs'
import { isScored, readRows } from '../lib/ledger.mjs'
import { assertClaudeCli, normalizePhase, phasePathOf } from '../lib/phase.mjs'
import { NOT_ON_RUNNER, killLiveProbes, probeProblem, runProbes } from '../lib/probe.mjs'
import { readReviewFile, reviewFileProblem, writeReviewPass } from '../lib/review-file.mjs'
import { parseReview, parseSecondReply, reviewCall, secondCall, secondUnobserved } from '../lib/review-prep.mjs'
import { buildReviewTree } from '../lib/review-tree.mjs'
import { runProtectedRoots } from '../lib/scratch.mjs'
import { loadTargets } from '../lib/targets.mjs'
import { createWorkDir } from '../lib/workdir.mjs'
import {
  DEFAULT_AUTH_VAR,
  DEFAULT_JUDGE_MODEL,
  callJudge,
  callTimeoutMs,
  catalogScrubTerms,
  interpretCall,
  judgeArgs,
  killLiveCalls,
  loadRun,
  notJudgedReason,
  readTaskManifest,
  resolveJudgeFacts,
  resolveTaskFiles,
  runIdOf,
  snapshotDirOf,
  turnBound
} from './judge.mjs'

const DEFAULT_CHECKLISTS = join('.cache', 'review', 'checklists')

const USAGE = `usage: node bin/review.mjs <phase id | phase.json> --ceiling-usd N [options]
       node bin/review.mjs <phase id | phase.json> --dry-run [options]

Reviews each arm's latest scored run of each task, or what --every-run and --answers widen that to, one
answer per call, against the task's checklist.

  --ceiling-usd N              stop before the next call once the calls of this command cost N dollars; a paid
                               review needs it, and one call can pass it
  --dry-run                    count the answers, the calls and the size of each review call; send nothing
  --every-run                  every scored run of each arm and task, not only the latest
  --answers FILE               also the answers this list names, but a reference answer; with it a phase
                               without rows has these left to review
  --tasks a,b                  only the answers of these tasks
  --arms x,y                   only the answers of these arms; a listed answer has none
  --pass N                     the pass the replies are stored under (1)
  --checklists DIR             where <task>.json is read (${DEFAULT_CHECKLISTS} under the harness root)
  --review-model M             the model of both calls (${DEFAULT_JUDGE_MODEL})
  --auth-var NAME              the variable that holds the sign-in token (the phase's, or ${DEFAULT_AUTH_VAR})
  --timeout-minutes N          the time limit of a call (that of a group call of the judge)
  --probe-timeout-minutes N    the time limit of a probe (5)
  --force                      ask again, also where a usable reply is stored
  --rerun-probes               run stored probes again, also those that have a result
  --help                       print this

A checklist is written by hand before the review. The harness checks that each item quotes the brief, the
contract or a file of the snapshot; that the quote says what the item says is for its author to answer for.
A phase that holds reviewChecklists pins the SHA-256 of each reviewed task's checklist: another file, or a
task it leaves out, refuses the command before any call.
Probes run only where CHRONOMETER_DISPOSABLE_RUNNER=1. Elsewhere they are stored, and the same command run
there later runs them without a model call.`

// --- arguments -------------------------------------------------------------------------------

const SWITCHES = { '--dry-run': 'dryRun', '--every-run': 'everyRun', '--force': 'force', '--rerun-probes': 'rerunProbes', '--help': 'help' }
const VALUES = {
  '--answers': 'answers',
  '--tasks': 'tasks',
  '--arms': 'arms',
  '--pass': 'pass',
  '--checklists': 'checklists',
  '--review-model': 'reviewModel',
  '--auth-var': 'authVar',
  '--ceiling-usd': 'ceilingUsd',
  '--timeout-minutes': 'timeoutMinutes',
  '--probe-timeout-minutes': 'probeTimeoutMinutes'
}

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

  const positive = (flag, value) => {
    const number = Number(value)
    if (!Number.isFinite(number) || number <= 0) throw new Error(`${flag} must be a positive number, not ${JSON.stringify(value ?? null)}`)
    return number
  }
  if (!/^[1-9]\d*$/.test(options.pass ?? '1')) throw new Error(`--pass must be a whole number of at least 1, not ${JSON.stringify(options.pass)}`)
  options.pass = String(options.pass ?? '1')
  for (const [flag, key] of [['--timeout-minutes', 'timeoutMinutes'], ['--probe-timeout-minutes', 'probeTimeoutMinutes']]) {
    if (options[key] !== undefined) options[key] = positive(flag, options[key])
  }
  for (const [flag, key] of [['--tasks', 'tasks'], ['--arms', 'arms']]) {
    if (options[key] === undefined) continue
    options[key] = options[key].split(',').map(name => name.trim()).filter(Boolean)
    if (options[key].length === 0) throw new Error(`${flag} needs a name`)
  }
  if (!options.dryRun) {
    if (options.ceilingUsd === undefined) throw new Error('a review that is no --dry-run spends money, so it needs --ceiling-usd, the dollars at which it stops')
    options.ceilingUsd = positive('--ceiling-usd', options.ceilingUsd)
  }
  return { options, name: positional[0] }
}

// --- which answers ---------------------------------------------------------------------------

/**
 * The phase, every arm of its ledger rows, those rows and the answers of the `--answers` list, each less
 * the ones that `--tasks` and `--arms` leave out.
 */
function readPhase({ root, name, options }) {
  const path = phasePathOf(root, name)
  if (!existsSync(path)) throw new Error(`no phase file at ${path}`)
  const phase = normalizePhase(JSON.parse(readFileSync(path, 'utf8')))
  if (typeof phase.id !== 'string') throw new Error(`${path} has no phase id`)
  const ledger = join(root, 'results', 'runs.jsonl')
  const all = readRows(ledger).filter(row => row.phase === phase.id)
  if (all.length === 0 && !options.answers) throw new Error(`${ledger} holds no rows of phase ${phase.id}: no answer is left to review`)
  let rows = all
  for (const [key, field] of [['tasks', 'task'], ['arms', 'arm']]) {
    if (!options[key]) continue
    const held = new Set([...all.map(row => row[field]), ...(Array.isArray(phase[key]) ? phase[key] : [])])
    const unknown = options[key].filter(wanted => !held.has(wanted))
    if (unknown.length) throw new Error(`phase ${phase.id} holds no ${field} ${unknown.join(', ')}`)
    rows = rows.filter(row => options[key].includes(row[field]))
  }
  let listed = []
  if (options.answers) {
    const tasks = Array.isArray(phase.tasks) ? phase.tasks : []
    listed = readAnswersList(resolve(options.answers), { tasks })
      // A listed answer is of no arm, so `--arms` leaves every one out.
      .filter(answer => !options.arms && (!options.tasks || options.tasks.includes(answer.task)))
  }
  return { phase, arms: all.map(row => row.arm), rows, listed }
}

/** The problems an error of the judge's own refusals lists, without its first line, which names the judge. */
const problemsOf = error => error.message.replace(/^the judge refuses to start, before any call:\s*/, '').split('\n').map(line => line.trim())

const refusal = problems => new Error(`the review refuses to start, before any call:\n  ${problems.join('\n  ')}`)

/**
 * The answers of these rows, in ledger order, then those of the list, and the ones set aside, each with
 * its reason. This is the judge's own selection (`buildGroups`, `resolveJudgeFacts`), and the one place
 * that picks an answer. With `everyRun` an earlier run is not superseded. A listed answer is read like a
 * run; its models are those the list gives, and a reference answer is not reviewed.
 *
 * @returns {Promise<{ answers: object[], setAside: { id: string, reason: string, unusable?: true }[] }>}
 */
export async function answersOf({ rows, listed = [], everyRun = false, root, reviewModel }) {
  const setAside = []
  const load = row => {
    try {
      return loadRun(row, { runsDir: join(root, 'runs'), root })
    } catch (error) {
      throw refusal([`${runIdOf(row)}: ${error.message}`])
    }
  }
  const select = (runs, { every = false } = {}) => {
    const withDiff = []
    for (const run of runs) {
      if (isScored(run.status) && typeof run.diff !== 'string') setAside.push({ id: run.id, reason: 'diff-unobserved' })
      else withDiff.push(run)
    }
    // A run of no arm is a group of its own, so none replaces another.
    const { groups, excluded } = buildGroups(every ? withDiff.map(run => ({ ...run, arm: undefined })) : withDiff, { judgeModel: reviewModel })
    for (const { id, reason, status, by } of excluded) {
      setAside.push({ id, reason: reason === 'unscored' ? `not ok: ${status ?? 'no status'}` : by ? `${reason} by ${by}` : reason })
    }
    const picked = new Set(groups.flatMap(group => group.runs))
    return withDiff.filter(run => isScored(run.status) && picked.has(run.id))
  }
  const latest = select(rows.map(load), { every: everyRun })
  for (const { id, role } of listed) {
    if (role === 'reference') setAside.push({ id, reason: 'reference' })
  }
  // The list alone says who wrote a listed answer: `loadRun` would look for it in the directory too.
  latest.push(...select(listed.filter(answer => answer.role !== 'reference').map(({ id, task, dir, models }) => ({
    ...load({ runId: id, task, runDir: dir, status: 'ok' }),
    modelUsage: models.length ? Object.fromEntries(models.map(model => [model, {}])) : null
  }))))

  let facts
  try {
    facts = await resolveJudgeFacts({ root, tasks: latest.map(run => run.task) })
  } catch (error) {
    throw refusal(problemsOf(error))
  }
  const answers = []
  for (const run of latest) {
    const { target, facts: own } = facts.get(run.task)
    const problem = own ? reviewFileProblem(run.dir) : null
    if (!own) setAside.push({ id: run.id, reason: notJudgedReason(target) })
    else if (problem) setAside.push({ id: run.id, reason: `${problem}; the file is left as it is`, unusable: true })
    else answers.push({ ...run, conventions: own.conventions })
  }
  return { answers, setAside }
}

// --- what is checked before anything is spent ------------------------------------------------

/** Why no probe of this task could run here, or null. */
function depsProblem({ root, task, target, snapshotDir, env }) {
  if (!target.install) return null
  const key = depsKey({ target, inputs: inputsFromSnapshot({ target, snapshotDir }), nodeMajor: nodeMajorOf(gradingEnv({ parentEnv: env })) })
  if (existsSync(join(depsEntryDir({ root, target, key }), target.install.dir))) return null
  return `task ${task}: the dependencies of its snapshot are not installed; run: node bin/targets.mjs install ${target.name} --task ${task}`
}

/** Why the checklist that was read is not the one the phase pins in `reviewChecklists`, or null. */
function pinProblem(pins, task, sha256) {
  if (pins === undefined) return null
  const pinned = pins && Object.hasOwn(pins, task) ? pins[task] : undefined
  if (typeof pinned !== 'string') return `task ${task}: the phase holds reviewChecklists and no hash for this task`
  if (pinned.toLowerCase() === sha256) return null
  return `task ${task}: its checklist is not the one the phase pins in reviewChecklists: pinned ${pinned}, the file has ${sha256}`
}

/** What both calls and the probes need of each task. Throws, naming every task that lacks something. */
function readTasks({ root, tasks, checklists, pins, env }) {
  const problems = []
  let texts
  try {
    texts = resolveTaskFiles({ root, tasks })
  } catch (error) {
    throw refusal(problemsOf(error))
  }
  const targets = loadTargets(root)
  const canRun = executionGate({ parentEnv: env }).allowed
  const byTask = new Map()
  for (const task of new Set(tasks)) {
    const manifest = readTaskManifest(task, root)
    const target = targets[manifest.target]
    const snapshotDir = snapshotDirOf(task, root, targets)
    const { brief, contract } = texts.get(task)
    try {
      const checklist = readChecklist({ dir: checklists, task, brief, contract, snapshotDir, livingSpecDirs: target.livingSpecDirs ?? [], behaviours: Object.keys(manifest.behaviours ?? {}) })
      const changed = pinProblem(pins, task, checklist.sha256)
      if (changed) problems.push(changed)
      const missing = canRun ? depsProblem({ root, task, target, snapshotDir, env }) : null
      if (missing) problems.push(missing)
      byTask.set(task, { target, snapshotDir, brief, contract, checklist, entry: manifest.entry ?? [], open: manifest.style === 'open' })
    } catch (error) {
      problems.push(error.message.startsWith(`task ${task}: `) ? error.message : `task ${task}: ${error.message}`)
    }
  }
  if (problems.length) throw refusal(problems)
  return byTask
}

/** The blind tree of an answer and what each of its calls is built from. */
function inputOf({ answer, task, armTerms, dest }) {
  const { target, snapshotDir, brief, contract, checklist } = task
  const tree = buildReviewTree({ runDir: answer.dir, snapshotDir, target, dest, brief, contract, armTerms })
  return { tree, checklist, brief, contract, conventions: answer.conventions, armTerms }
}

/**
 * Rebuild every answer once and build its review call, so that one that cannot be rebuilt refuses the
 * command before another is paid for. Gives the line a dry run prints for each.
 */
async function tryAnswers({ answers, tasks, armTerms, work, interrupt }) {
  const problems = []
  const lines = []
  for (const answer of answers) {
    await tick()
    if (interrupt.signal) return []
    const dest = join(work, 'answer')
    try {
      const input = inputOf({ answer, task: tasks.get(answer.task), armTerms, dest })
      const about = [input.tree.notShown.length ? `${input.tree.notShown.length} not shown` : '', input.tree.leftForName ? `${input.tree.leftForName} left out for their names` : ''].filter(Boolean)
      lines.push(`${answer.id}: ${sizeOf(input)}${about.length ? ` (${about.join(', ')})` : ''}`)
    } catch (error) {
      problems.push(`${answer.id}: ${error.message}`)
    } finally {
      removeTree(dest)
    }
  }
  if (problems.length) throw refusal(problems)
  return lines
}

function sizeOf(input) {
  let call
  try {
    call = reviewCall({ ...input, nonce: issueNonce() })
  } catch (error) {
    return `its review call would not be sent: ${error.message}`
  }
  const texts = Object.values(call.files)
  return `${texts.length} files, ${[call.prompt, ...texts].reduce((sum, text) => sum + Buffer.byteLength(text), 0)} bytes with the prompt`
}

// --- one call --------------------------------------------------------------------------------

/** The batch ends here, before its last answer: its message says why. */
class Stop extends Error {}

/** The tools `judgeArgs` gives a call with files. */
function toolsOf(model) {
  const args = judgeArgs({ model, withFiles: true })
  return args[args.indexOf('--tools') + 1]
}

/** The result envelope of a call as the CLI wrote it, or null. */
function envelopeOf(stdout) {
  for (const text of [stdout, stdout.trim().split('\n').at(-1)]) {
    try {
      const value = JSON.parse(text)
      return Array.isArray(value) ? value.findLast(event => event?.type === 'result') ?? null : value
    } catch {
      // the next form
    }
  }
  return null
}

/** Whether a finished call was refused by a usage limit, in its envelope or, without one, in what it printed. */
function hitUsageLimit(reply) {
  const envelope = envelopeOf(reply.stdout)
  if (envelope) return isUsageLimit(envelope)
  return !reply.timedOut && !reply.error && USAGE_LIMIT_TEXT.test(`${reply.stdout}\n${reply.stderr}`)
}

const dollars = usd => `$${usd.toFixed(2)}`
const counted = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

/** The calls of one command: the ceiling before each, the cost after each, and what a stop must say. */
class Calls {
  constructor({ options, model, authVar, phase, root, env, interrupt }) {
    Object.assign(this, { options, model, authVar, phase, root, env, interrupt, made: 0, usd: 0, unpriced: 0, reused: 0 })
  }

  /** Found at the first call that is needed: a run that only runs stored probes needs no CLI and no token. */
  setUp() {
    const { env, authVar, phase, root } = this
    this.claude ??= assertClaudeCli({ pathEnv: env.PATH, pin: phase.cli, env: { HOME: env.HOME ?? '' } })
    cleanChildEnv({ parentEnv: env, authVar })
    this.roots ??= runProtectedRoots({ root, env })
  }

  costText() {
    return `${counted(this.made, 'call')} cost ${dollars(this.usd)}${this.unpriced ? `, with the cost of ${this.unpriced} of them unobserved and counted as 0` : ''}`
  }

  /** Make one call and return `{ judgment, record, limit }`. Throws a Stop when it may not be made or was cut short. */
  async make(asked, parse) {
    this.setUp()
    // A signal that came during the work since the last call is seen here.
    await tick()
    if (this.interrupt.signal) throw new Stop(`${this.interrupt.signal}: stopped; ${this.costText()}`)
    if (this.usd >= this.options.ceilingUsd) {
      const over = this.usd - this.options.ceilingUsd
      throw new Stop(`stopped before the next call: ${this.costText()}, which reaches --ceiling-usd ${this.options.ceilingUsd}${over > 0 ? ` and passes it by ${dollars(over)}` : ''}`)
    }
    const { prompt, files, nonce, inputs } = asked
    const { model, env, authVar, roots, claude } = this
    const reply = await callJudge({ prompt, files, model, claudePath: claude.path, parentEnv: env, authVar, timeoutMs: callTimeoutMs('group', this.options.timeoutMinutes), roots })
    if (this.interrupt.signal && reply.exitCode === null) {
      throw new Stop(`${this.interrupt.signal}: stopped, and the call under way was ended, so the cost of 1 call is unobserved; ${this.costText()} before it`)
    }
    let raw = null
    const { judgment, costUsd, costReason } = interpretCall(reply, prompt, text => {
      raw = text
      return parse(text, nonce)
    }, { maxTurns: turnBound(Object.keys(files).length) })
    this.made += 1
    if (costUsd === null) this.unpriced += 1
    else this.usd += costUsd
    const limit = hitUsageLimit(reply)
    const answered = judgment.status === 'ok'
    const record = {
      status: judgment.status,
      ...(answered ? {} : { reason: limit ? `the call ended on a usage limit: ${judgment.reason}` : judgment.reason }),
      // The reply came and no parser of this time reads it, so a later one may.
      ...(!answered && raw !== null ? { unread: true } : {}),
      nonce,
      model,
      tools: toolsOf(model),
      inputs,
      costUsd,
      ...(costReason ? { costReason } : {}),
      raw: raw ?? judgment.raw ?? null
    }
    return { judgment, record, limit }
  }

  /** What a call that was built is asked, or why it may not be sent. */
  ask(build) {
    const nonce = issueNonce()
    try {
      const { prompt, files } = build(nonce)
      return { prompt, files, nonce, inputs: inputsHash({ prompt, files, nonce }) }
    } catch (error) {
      return { refused: { status: 'unobserved', reason: `the call was not sent: ${error.message}`, nonce: null, model: this.model, tools: toolsOf(this.model), inputs: null, costUsd: 0, raw: null } }
    }
  }

  /**
   * What a stored call gives for this question: `{ record }` when it was answered, `{ record, judgment }`
   * when its reply could not be read then and can be now, and null when the call has to be made.
   */
  stored(call, asked, parse) {
    if (!call || call.inputs !== asked.inputs || call.model !== this.model || call.tools !== toolsOf(this.model)) return null
    if (call.status === 'ok') {
      this.reused += 1
      return { record: call }
    }
    if (!call.unread || typeof call.raw !== 'string') return null
    const judgment = parse(call.raw, call.nonce)
    if (judgment.status !== 'ok') return null
    this.reused += 1
    const { reason, unread, ...rest } = call
    return { judgment, record: { ...rest, status: 'ok' } }
  }
}

// --- one answer ------------------------------------------------------------------------------

/** Remove a tree. A process that was just killed may still be on its way out of it, hence the retries. */
const removeTree = dir => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })

const usageStop = calls => new Stop(`stopped: the last call ended on a usage limit; ${calls.costText()}`)

/** The record of the answer after its review call, stored or made now. */
async function reviewStep({ calls, input, task, stored, store }) {
  const { checklist, brief, contract, tree } = input
  const parse = (text, nonce) => parseReview(text, nonce, { checklist, tree, brief, contract, snapshotDir: task.snapshotDir, livingSpecDirs: task.target.livingSpecDirs ?? [] })
  const recordOf = (call, { items = [], problems = [], cut = 0 } = {}) => ({
    checklist: { sha256: checklist.sha256 },
    tree: { files: Object.keys(tree.files).length, notShown: tree.notShown, leftForName: tree.leftForName },
    calls: { review: call },
    items,
    problems,
    cut
  })
  const asked = calls.ask(nonce => reviewCall({ ...input, nonce }))
  if (asked.refused) return store(recordOf(asked.refused))
  const known = stored?.checklist?.sha256 === checklist.sha256 ? calls.stored(stored.calls?.review, asked, parse) : null
  if (known) return known.judgment ? store(recordOf(known.record, known.judgment)) : structuredClone(stored)
  const { judgment, record, limit } = await calls.make(asked, parse)
  // A limit is no reply about this answer: what is stored of it, if anything, stays.
  if (limit) throw usageStop(calls)
  return store(recordOf(record, judgment.status === 'ok' ? judgment : {}))
}

/** The record after the second reader, which is asked only when a problem was kept. */
async function secondStep({ calls, input, task, record, store }) {
  if (record.problems.every(problem => problem.status === 'dropped')) return record
  const { problems } = record
  const parse = (text, nonce) => parseSecondReply(text, nonce, { problems, tree: input.tree })
  const after = (call, next) => store({ ...record, calls: { ...record.calls, secondReader: call }, problems: next })
  const asked = calls.ask(nonce => secondCall({ ...input, nonce, problems, target: task.target, entry: task.entry }))
  if (asked.refused) return after(asked.refused, secondUnobserved(problems, asked.refused.reason))
  const known = calls.stored(record.calls.secondReader, asked, parse)
  if (known) return known.judgment ? after(known.record, known.judgment.problems) : record
  const { judgment, record: call, limit } = await calls.make(asked, parse)
  const next = after(call, judgment.status === 'ok' ? judgment.problems : secondUnobserved(problems, call.reason))
  if (limit) throw usageStop(calls)
  return next
}

/** Run every stored probe that waits, or say why it does not run. */
async function probeStep({ calls, answer, task, answerDir, record, store, work, options, root, env, interrupt }) {
  const canRun = executionGate({ parentEnv: env }).allowed
  let { problems } = record
  // Without a result the probe counts as one that has not run, whatever an earlier run of it gave.
  const settle = (id, status, reason, result) => {
    problems = problems.map(problem => {
      if (problem.id !== id) return problem
      const { path, text } = problem.probe
      return { ...problem, status, reason, probe: { path, text, ...(result ? { result } : {}) } }
    })
    store({ ...record, problems })
  }
  const waiting = []
  for (const { id, probe } of problems) {
    if (typeof probe?.text !== 'string' || (probe.result && !(options.rerunProbes && canRun))) continue
    const { target, snapshotDir, contract, open, entry } = task
    const problem = probeProblem({ path: probe.path, text: probe.text, target, snapshotDir, answerDir, contract: open ? '' : contract, entry })
    if (problem === null && canRun) waiting.push({ id, path: probe.path, text: probe.text })
    else settle(id, 'undecided', problem === null ? NOT_ON_RUNNER : `the probe was refused: ${problem}`)
  }
  if (waiting.length === 0) return 0
  let ran = 0
  const timeoutMs = options.probeTimeoutMinutes === undefined ? undefined : options.probeTimeoutMinutes * 60_000
  for await (const result of runProbes({ root, runDir: answer.dir, snapshotDir: task.snapshotDir, target: task.target, probes: waiting, scratchDir: work, timeoutMs, env })) {
    await tick()
    if (interrupt.signal) throw new Stop(`${interrupt.signal}: stopped, and the probe under way was ended; ${calls.costText()}`)
    const { id, status, reason } = result
    settle(id, status, reason, result.ran ? { status, reason } : null)
    if (result.ran) ran += 1
  }
  return ran
}

/** What an answer's record says, on one line. */
function answerLine(answer, record) {
  const { review, secondReader } = record.calls
  if (review.status !== 'ok') return `${answer.id}: review unobserved: ${review.reason}`
  const statuses = new Map()
  for (const { status } of record.problems) statuses.set(status, (statuses.get(status) ?? 0) + 1)
  const problems = statuses.size ? `problems: ${[...statuses].map(([status, n]) => `${n} ${status}`).join(', ')}` : 'no problem'
  return `${answer.id}: ${problems}${secondReader && secondReader.status !== 'ok' ? `; second reader unobserved: ${secondReader.reason}` : ''}`
}

async function reviewAnswer({ answer, task, calls, armTerms, work, options, root, env, interrupt }) {
  const dest = join(work, 'answer')
  const stored = options.force ? null : readReviewFile(answer.dir)?.passes[options.pass] ?? null
  let written = JSON.stringify(stored)
  const store = record => {
    const text = JSON.stringify(record)
    if (text !== written) writeReviewPass(answer.dir, options.pass, record)
    written = text
    return record
  }
  try {
    const input = inputOf({ answer, task, armTerms, dest })
    let record = await reviewStep({ calls, input, task, stored, store })
    let ran = 0
    if (record.calls.review.status === 'ok') {
      record = await secondStep({ calls, input, task, record, store })
      ran = await probeStep({ calls, answer, task, answerDir: dest, record, store, work, options, root, env, interrupt })
    }
    return { ran, record: JSON.parse(written) }
  } finally {
    removeTree(dest)
  }
}

// --- the command -----------------------------------------------------------------------------

const EXIT_CODES = { SIGINT: 130, SIGTERM: 143 }

/**
 * For the length of `main`: SIGINT and SIGTERM end the call or the probe under way, which no signal of
 * the terminal reaches, and leave the rest to the normal way out, which removes the copies and says
 * what is stored.
 */
function watchSignals() {
  const interrupt = { signal: null }
  const handler = signal => {
    interrupt.signal ??= signal
    killLiveCalls()
    killLiveProbes()
  }
  for (const signal of Object.keys(EXIT_CODES)) process.on(signal, handler)
  interrupt.stopWatching = () => { for (const signal of Object.keys(EXIT_CODES)) process.removeListener(signal, handler) }
  return interrupt
}

/** Which of these answers have a record of this pass on disk. */
function storedText(answers, pass) {
  const ids = answers.filter(answer => readReviewFile(answer.dir)?.passes[pass]).map(answer => answer.id)
  return ids.length ? `stored for pass ${pass}: ${ids.join(', ')}` : `nothing is stored for pass ${pass}`
}

async function reviewPhase({ name, options, env, log, interrupt, base }) {
  const root = harnessRoot(env)
  const { phase, arms, rows, listed } = readPhase({ root, name, options })
  const model = options.reviewModel ?? DEFAULT_JUDGE_MODEL
  const { answers, setAside } = await answersOf({ rows, listed, everyRun: options.everyRun, root, reviewModel: model })
  for (const { id, reason } of setAside) log(`not reviewed: ${id} (${reason})`)
  if (answers.length === 0) throw new Error(`no answer is left to review in phase ${phase.id}`)
  // A file that cannot be used is for the operator to look at, so the command does not end as a success.
  const done = setAside.some(entry => entry.unusable) ? 1 : 0

  const checklists = options.checklists ? resolve(options.checklists) : join(root, DEFAULT_CHECKLISTS)
  const tasks = readTasks({ root, tasks: answers.map(answer => answer.task), checklists, pins: phase.reviewChecklists, env })
  // Of the whole phase, so that narrowing a review does not change what a call is asked.
  const armTerms = [...new Set([...arms, ...catalogScrubTerms(root)])]
  const work = createWorkDir({ base, protectedRoots: runProtectedRoots({ root, env }) })
  try {
    const lines = await tryAnswers({ answers, tasks, armTerms, work, interrupt })
    if (interrupt.signal) throw new Error(`${interrupt.signal}: stopped before any call`)
    if (options.dryRun) {
      for (const line of lines) log(line)
      log(`dry run: ${counted(answers.length, 'answer')}, at most ${counted(answers.length * 2, 'call')}; nothing was sent`)
      return done
    }

    const calls = new Calls({ options, model, authVar: options.authVar ?? phase.authVar ?? DEFAULT_AUTH_VAR, phase, root, env, interrupt })
    let probes = 0
    try {
      for (const answer of answers) {
        await tick()
        if (interrupt.signal) throw new Stop(`${interrupt.signal}: stopped; ${calls.costText()}`)
        const { ran, record } = await reviewAnswer({ answer, task: tasks.get(answer.task), calls, armTerms, work, options, root, env, interrupt })
        probes += ran
        log(answerLine(answer, record))
      }
    } catch (error) {
      if (!(error instanceof Stop)) {
        log(`${calls.costText()}; ${storedText(answers, options.pass)}`)
        throw error
      }
      log(`${error.message}; ${storedText(answers, options.pass)}`)
      return 1
    }
    log(`reviewed ${counted(answers.length, 'answer')} with ${model}: ${calls.costText()}; ${calls.reused} stored replies used again; ${counted(probes, 'probe')} run; ${storedText(answers, options.pass)}`)
    return done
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
  const base = join(tmpdir(), 'chronometer-review')
  let code
  try {
    code = await reviewPhase({ ...parsed, env, log, interrupt, base })
  } catch (error) {
    warn(error.message)
    code = 1
  } finally {
    try {
      rmdirSync(base)
    } catch {
      // not made, or another review is using it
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
