#!/usr/bin/env node
// The model judge (spec: judged-grading; design "Judge", D6, D22).
//
//   node bin/judge.mjs <phase-id | phases/<id>.json> [--judge-model M] [--friction] [--seed N]
//                      [--force] [--dry-run] [--ledger FILE] [--runs-dir DIR]
//                      [--timeout-minutes N] [--auth-var NAME]
//
// The harness root is `CHRONOMETER_ROOT` when set, as for the driver (lib/grade-run.mjs
// harnessRoot): phases, tasks, targets, snapshots, runs and the ledger are read under it, and the
// roots `runProtectedRoots` lists stay out of the judge's reach. Each run is judged against the
// conventions its own target names (the target's rules module, `JUDGE_FACTS`), read from the
// snapshot of the run's own task. A run of a target that names none is listed, not judged. Before
// any call, a dry run included, the judge refuses to start when the snapshot of a listed task is
// not built or a section the target names is missing or empty in it.
//
// For every scored (`ok`) run of the phase it builds blind, stripped prompts with
// lib/judge-prep.mjs: for the runs of one task and repetition, one group call per presentation
// order (a seeded shuffle and its reverse) that scores every run on every dimension at once; one
// absolute judgment per run; with --friction, one transcript read per run. A group call's scores
// become the pairwise records: within one order the higher score wins the pair, and a pair whose
// two orders disagree is a tie.
// Every call is `claude -p --output-format json --model <judge> --strict-mcp-config` in an empty
// working directory, with a fresh config directory, no plugin directory and the clean child
// environment of lib/env.mjs. The prompt goes in on stdin, because a diff can be longer than one
// argument may be. An absolute or friction call carries its diff or transcript in the prompt and
// gets `--max-turns 1`. A group call's diffs are files in its working directory instead (`A.diff`,
// `B.diff`, ...), and it gets `--tools Read --permission-mode dontAsk` and GROUP_MAX_TURNS turns: the
// Read tool is its only tool, and a read outside its working directory needs a permission that
// dontAsk refuses. A reply counts only through the last JSON block carrying the call's nonce.
//
// Output, next to the run's own files: `runs/<stamp>/<task>/<arm>/<rep>/judge.json`
//
//   { schema: 'chronometer.judge/2', runId, task, arm, rep, phase, judgeModel,
//     excluded: null | { reason },                 judge-overlap, model-usage-unobserved, diff-unobserved
//     absolute: { status: 'ok', scores, verdict, reasons?, unmet? } | { status: 'unobserved', reason, raw } | null,
//                                                   `reasons` and `unmet` are stored only for a run judged alone;
//                                                   a grouped run takes its reasons from the group entries
//     pairs: [ { dimension, runs: [x, y], winner: 'A' | 'B' | 'tie' | null, status, reason?,
//                orders: { forward: {status, winner|reason, nonce, costUsd}, reverse: {...} } } ],
//                                                   A is the first-listed run `x` in every winner,
//                                                   whatever its position in the call; the same pair is
//                                                   stored in both runs' files. One group call answers
//                                                   every pair and dimension of its order, so its nonce
//                                                   and cost repeat across them
//     groups: [ { order, runs, labels, status, scores|reason, reasons, unmet, nonce, costUsd } ],
//                                                   the group calls this run was in, `runs` in
//                                                   presentation order and `scores[dimension][label]`.
//                                                   `reasons[dimension][label]` is { order, status: 'ok', text,
//                                                   file, line, cut, mark, place? } or { order, status: 'absent',
//                                                   reason }, with mark `anchored` (and its place), `unanchored`
//                                                   or `no line`; `unmet[label]` is a list of { quote, why, mark }
//                                                   with mark `quoted` or `unquoted`, an empty list when the block
//                                                   listed none, and null when it held no list. An entry that lacks
//                                                   a score or a verdict keeps the whole reply in `raw`, and
//                                                   `attempts` holds { reason, raw, costUsd } of a reply that was
//                                                   incomplete and asked for again. The same entry
//                                                   stands in the file of every run of the group; a reader takes
//                                                   its own label from it
//     friction: null | { status: 'ok', events } | { status: 'unobserved', reason, raw },
//     cost: { absoluteUsd, frictionUsd, unobserved: [reason] },
//     calls: [ { kind, dimension?, order?, nonce, costUsd, costReason? } ] }
//
// The judge's cost is each call's own result-envelope total_cost_usd. It is never priced from the
// price table and never added to an arm's cost. A call with no cost in its envelope records the
// reason and stays out of the totals, never zero. The batch total is written to
// `results/judge-<phase>.json`.
//
// A run whose modelUsage includes the judge model is left out of every pair and absolute
// judgment and listed with reason `judge-overlap`; the other runs are still judged. A run that is
// not `ok` appears in no pair and gets no judge.json.
//
// Importing this module runs nothing.

import { spawn } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { loadRules } from '../lib/catalog.mjs'
import { killProcessGroup } from '../lib/claude-p.mjs'
import { cleanChildEnv, loginShellArgv } from '../lib/env.mjs'
import { harnessRoot } from '../lib/grade-run.mjs'
import {
  ABSOLUTE_DIFF_FILE,
  armScrubTerms,
  changedPaths,
  combineOrders,
  groupFileName,
  inputsHash,
  isQuoted,
  originalPolicy,
  reasonMark,
  stripArtifactHunks,
  TASK_BRIEF_FILE,
  TASK_CONTRACT_FILE,
  NO_BLOCK,
  parseAbsoluteJudgment,
  parseFrictionJudgment,
  parseJudgeEnvelope,
  parseGroupJudgment,
  absoluteFromGroups,
  prepareJudgeBatch
} from '../lib/judge-prep.mjs'
import { readRows } from '../lib/ledger.mjs'
import { withheldDirs } from '../lib/living-specs.mjs'
import { assertClaudeCli } from '../lib/phase.mjs'
import { assertScratchRootOutside, realish, runProtectedRoots } from '../lib/scratch.mjs'
import { createConfigDir } from '../lib/workdir.mjs'
import { DIMENSIONS, loadBriefs, loadConventions } from '../judge/rubric.mjs'
import { loadTargets, snapshotOf } from '../lib/targets.mjs'
import { JUDGE_SCHEMA, JUDGE_SCHEMA_1, readJudgeFile } from '../lib/judge-file.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

export const DEFAULT_JUDGE_MODEL = 'claude-fable-5-1'
export const DEFAULT_AUTH_VAR = 'CLAUDE_CODE_OAUTH_TOKEN'
export const DEFAULT_TIMEOUT_MINUTES = 15
/** A call that reads files with the Read tool, a group call or an absolute call, gets longer. */
export const DEFAULT_GROUP_TIMEOUT_MINUTES = 45
/** Turns for a call that reads files, before one more for each file: a read per chunk, then the answer. */
export const GROUP_MAX_TURNS = 60
/** No call gets more turns than this, however many files it holds. */
export const MAX_TURNS_CAP = 200
/** The turns of a call that reads `fileCount` files: 60 plus one for each, at most 200. */
export const turnBound = fileCount => Math.min(MAX_TURNS_CAP, GROUP_MAX_TURNS + Math.max(0, Number.isInteger(fileCount) ? fileCount : 0))
/** The time limit of a call, in milliseconds: friction reads one transcript; the others read files. */
export const callTimeoutMs = (kind, timeoutMinutes) => (timeoutMinutes ?? (kind === 'friction' ? DEFAULT_TIMEOUT_MINUTES : DEFAULT_GROUP_TIMEOUT_MINUTES)) * 60_000
/** The closed list of reasons a run is left out of judging, as judge.json records them. */
export const EXCLUDE_REASONS = Object.freeze(['judge-overlap', 'model-usage-unobserved', 'diff-unobserved', 'superseded'])
/** The friction read sends at most this many characters of transcript, the tail kept. */
export const FRICTION_MAX_CHARS = 400_000

// --- reading a stored run -------------------------------------------------------

const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

/** The manifest of a task under the harness root, or null when it is unreadable. */
export function readTaskManifest(task, root = ROOT) {
  return typeof task === 'string' && TASK_ID.test(task) ? tryJson(join(root, 'tasks', task, 'task.json')) : null
}

/** The target a run's task names, read from the task manifest; null when the manifest is unreadable or names none. */
export function targetNameOfTask(task, root = ROOT) {
  const manifest = readTaskManifest(task, root)
  return typeof manifest?.target === 'string' && manifest.target !== '' ? manifest.target : null
}

/** Why a run is listed and not judged: its target names no conventions for the judge. */
export const notJudgedReason = target => `target ${target ?? '(unknown)'} gives the judge no conventions`

export const runIdOf = row => row.runId ?? `${row.task}-${row.arm}-${row.rep}`

/** `runs/<stamp>/<task>/<arm>/<rep>`: the row's own `runDir`, else built from its stamp. */
export function runDirOf(row, runsDir = join(ROOT, 'runs'), root = ROOT) {
  if (typeof row.runDir === 'string' && row.runDir) return isAbsolute(row.runDir) ? row.runDir : join(root, row.runDir)
  if (typeof row.stamp === 'string' && row.stamp) return join(runsDir, row.stamp, row.task, row.arm, String(row.rep))
  return null
}

function tryRead(file) {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

function tryJson(file) {
  const text = tryRead(file)
  if (text === null) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** Merge the per-model records of every step's result.json; null when no step recorded any. */
function modelUsageFromSteps(dir) {
  const steps = join(dir, 'steps')
  if (!existsSync(steps)) return null
  let usage = null
  for (const entry of readdirSync(steps).sort()) {
    const result = tryJson(join(steps, entry, 'result.json'))
    if (result?.modelUsage && typeof result.modelUsage === 'object') usage = { ...(usage ?? {}), ...result.modelUsage }
  }
  return usage
}

function transcriptFiles(dir) {
  const out = []
  const walk = current => {
    let entries
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries.sort((x, y) => (x.name < y.name ? -1 : 1))) {
      const path = join(current, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.isFile() && entry.name.endsWith('.jsonl')) out.push(path)
    }
  }
  walk(join(dir, 'transcripts'))
  return out
}

function transcriptText(dir, max = FRICTION_MAX_CHARS) {
  const files = transcriptFiles(dir)
  if (files.length === 0) return null
  const text = files.map(file => `# ${file.slice(join(dir, 'transcripts').length + 1)}\n${tryRead(file) ?? ''}`).join('\n')
  return text.length > max ? `[transcript truncated to its last ${max} characters]\n${text.slice(-max)}` : text
}

/**
 * A ledger row as prepareJudgeBatch reads it: `{ id, task, rep, arm, status, modelUsage, diff,
 * transcript, withheldDirs }`, plus the run's directory. A missing modelUsage or diff stays null, which
 * the batch turns into an excluded reason; nothing is guessed. The transcript is read only when asked.
 * `withheldDirs` are the living-spec directories the run started without, from the row's `livingSpecs`,
 * or from meta.json when the row has no such field; a malformed record is refused.
 */
export function loadRun(row, { runsDir, root = ROOT, friction = false } = {}) {
  const dir = runDirOf(row, runsDir, root)
  const run = { id: runIdOf(row), task: row.task, rep: row.rep, arm: row.arm, status: row.status, startedAt: row.startedAt ?? null, dir, modelUsage: null, diff: null, transcript: null, withheldDirs: [] }
  if (!dir || !existsSync(dir)) return run
  run.modelUsage = row.modelUsage && typeof row.modelUsage === 'object' ? row.modelUsage : modelUsageFromSteps(dir)
  run.diff = tryRead(join(dir, 'diff.patch'))
  run.withheldDirs = withheldDirs(row.livingSpecs === undefined ? tryJson(join(dir, 'meta.json'))?.livingSpecs : row.livingSpecs)
  if (friction) run.transcript = transcriptText(dir)
  return run
}

// --- the judge call -------------------------------------------------------------

/**
 * The judge's command-line arguments. With files (a group call and an absolute call alike), the
 * call may read them and nothing else: Read is its only tool, dontAsk refuses every permission it
 * would have to ask for, a read outside its working directory included, and its turns are
 * `turnBound(fileCount)`. Without files it has one turn.
 */
export function judgeArgs({ model, withFiles = false, fileCount = 0 }) {
  const base = ['-p', '--output-format', 'json', '--model', model, '--strict-mcp-config']
  return withFiles
    ? [...base, '--tools', 'Read', '--permission-mode', 'dontAsk', '--max-turns', String(turnBound(fileCount))]
    : [...base, '--max-turns', '1']
}

/** Whether a judge file name stays inside the working directory: a relative path with no `..`, no empty part and no backslash. */
const isSafeFileName = name =>
  typeof name === 'string' && name !== '' && !isAbsolute(name) && !name.includes('\\') && !name.includes('\0') && name.split('/').every(part => part !== '' && part !== '.' && part !== '..')

/** The process groups of the calls under way. Each leads its own, so a terminal's SIGINT never reaches them. */
const live = new Set()

/** Kill every call under way, with everything it started, for an interrupt. The call then ends like any other. */
export function killLiveCalls() {
  for (const pid of live) killProcessGroup(pid)
  live.clear()
}

/**
 * One isolated judge call. Returns `{ stdout, stderr, exitCode, timedOut, error }`; never rejects.
 * The working directory is a new directory outside every protected root, holding only `files`
 * (name to text, in folders where the name has them, such as `original/src/a.mjs`; a name that
 * leaves the directory is refused), and the config directory is new, so nothing the judge could
 * read or write belongs to a run or to this repository.
 */
export async function callJudge({ prompt, files = null, model, claudePath, parentEnv, authVar, timeoutMs, scratchBase = tmpdir(), roots }) {
  let cfg = null
  let cwd = null
  try {
    assertScratchRootOutside(scratchBase, roots)
    mkdirSync(scratchBase, { recursive: true })
    cwd = mkdtempSync(join(realish(scratchBase), 'chrono-judge-'))
    assertScratchRootOutside(cwd, roots)
    const names = Object.keys(files ?? {})
    const withFiles = names.length > 0
    for (const name of names) {
      const target = isSafeFileName(name) ? resolve(cwd, name) : null
      if (!target || !target.startsWith(`${resolve(cwd)}${sep}`)) throw new Error(`a judge file name must be a bare name or a path under the working directory: ${name}`)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, files[name])
    }
    cfg = createConfigDir({ base: scratchBase })
    const env = cleanChildEnv({ parentEnv, authVar, runEnv: { CLAUDE_CONFIG_DIR: cfg } })
    const argv = loginShellArgv(claudePath, judgeArgs({ model, withFiles, fileCount: names.length }))
    return await new Promise(resolvePromise => {
      const state = { stdout: '', stderr: '', exitCode: null, timedOut: false, error: null }
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        live.delete(child.pid)
        resolvePromise(state)
      }
      let child
      try {
        child = spawn(argv[0], argv.slice(1), { cwd, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] })
      } catch (error) {
        state.error = error.message
        resolvePromise(state)
        return
      }
      if (child.pid) live.add(child.pid)
      const timer = setTimeout(() => {
        state.timedOut = true
        try {
          process.kill(-child.pid, 'SIGKILL')
        } catch {
          child.kill('SIGKILL')
        }
      }, timeoutMs)
      child.stdout.on('data', chunk => {
        state.stdout += chunk.toString('utf8')
      })
      child.stderr.on('data', chunk => {
        state.stderr = (state.stderr + chunk.toString('utf8')).slice(-8192)
      })
      child.on('error', error => {
        state.error = error.message
        finish()
      })
      child.on('close', code => {
        state.exitCode = code
        finish()
      })
      child.stdin.on('error', () => {})
      child.stdin.end(prompt)
    })
  } catch (error) {
    return { stdout: '', stderr: '', exitCode: null, timedOut: false, error: error.message }
  } finally {
    if (cfg) rmSync(cfg, { recursive: true, force: true })
    if (cwd) rmSync(cwd, { recursive: true, force: true })
  }
}

const unobserved = (reason, raw = null) => ({ status: 'unobserved', reason, raw })

/**
 * Turn one finished call into a parsed judgment plus its cost record. The cost is the envelope's
 * own `total_cost_usd`; when the envelope has none the call is `costUsd: null` with the reason.
 */
export function interpretCall(call, prompt, parse, { maxTurns = null } = {}) {
  const envelope = parseJudgeEnvelope(call.stdout)
  const cost = envelope.costUsd !== null
    ? { costUsd: envelope.costUsd }
    : { costUsd: null, costReason: call.timedOut || call.error ? 'no result envelope: the call did not finish' : 'result envelope carried no total_cost_usd' }
  let judgment
  if (call.timedOut) judgment = unobserved('the judge call hit its wall-clock limit', call.stdout.slice(-2000))
  else if (call.error) judgment = unobserved(`the judge call failed to start: ${call.error}`)
  else if (envelope.subtype === 'error_max_turns') {
    judgment = unobserved(`the judge call reached its limit of ${maxTurns === null ? 'turns' : `${maxTurns} turns`} before it answered`, (envelope.text ?? call.stdout).slice(-2000))
  }
  else if (envelope.text === null) judgment = unobserved(envelope.reason ?? `the judge returned no result text (exit ${call.exitCode}, subtype ${envelope.subtype ?? 'none'})`, call.stdout.slice(-2000) || call.stderr)
  else if (envelope.isError) judgment = unobserved(`the judge returned an error result (subtype ${envelope.subtype ?? 'none'})`, envelope.text)
  else judgment = parse(envelope.text)
  return { judgment, ...cost }
}

// --- reasons and unmet lists as stored ---------------------------------------------

/**
 * One parsed reason as the judge file keeps it: with the order it came from and a mark, found
 * against the very text of the diff file the judge read. An absent reason stays absent, with why.
 */
export function storedReason(parsed, diffText, order) {
  if (parsed?.status !== 'ok') return { order, status: 'absent', reason: parsed?.reason ?? 'the block held no reason for it' }
  const { mark, place } = reasonMark(diffText, parsed)
  return { order, status: 'ok', text: parsed.text, file: parsed.file, line: parsed.line, cut: parsed.cut, mark, ...(place ? { place } : {}) }
}

/** An unmet list as stored: each claim marked `quoted` when its quote is in the brief or the contract; null stays null. */
export function storedUnmet(list, taskTexts) {
  if (!Array.isArray(list)) return null
  return list.map(claim => ({ quote: claim.quote, why: claim.why, mark: isQuoted(claim.quote, taskTexts) ? 'quoted' : 'unquoted' }))
}

const taskTextsOf = files => [files?.[TASK_BRIEF_FILE], files?.[TASK_CONTRACT_FILE]].filter(text => typeof text === 'string')

// --- one batch ------------------------------------------------------------------

/**
 * Whether a stored answer was asked what `prompt` asks now: the same prompt and the same files
 * (`inputsHash`). An answer stored before the hash was kept has none, so it cannot be checked: it is
 * reused as it always was, and counted, rather than paid for again unasked.
 */
const askedTheSame = (stored, prompt) => stored?.inputs === undefined || stored.inputs === inputsHash(prompt)

/** A stored group call to reuse: the same judge model, order, inputs and runs in the same positions, answered. */
const groupCache = (existing, prompt, judgeModel) => {
  if (existing?.judgeModel !== judgeModel) return null
  const hit = existing?.groups?.find(g => g.order === prompt.order && g.status === 'ok' && JSON.stringify(g.runs) === JSON.stringify(prompt.runs))
  return hit && askedTheSame(hit, prompt) && groupGap(hit, prompt.dimensions) === null ? hit : null
}

/**
 * What an answered group call lacks, or null when it scored every dimension and gave every verdict. A reply
 * can carry the nonce and still hold no score: phase spec-backed paid for one with six verdicts and no
 * scores, and its reports averaged the other order alone without a word.
 */
export function groupGap(judgment, dimensions) {
  if (judgment.status !== 'ok') return judgment.reason
  const missing = dimensions.filter(dimension => !judgment.scores?.[dimension])
  const parts = [...(missing.length === dimensions.length ? ['no scores for any dimension'] : missing.map(dimension => judgment.problems?.[dimension] ?? `no scores for ${dimension}`)), ...(judgment.verdicts ? [] : [judgment.problems?.verdicts ?? 'no verdicts'])]
  return parts.length ? parts.join('; ') : null
}

/** How often one group call is asked when its reply came but was incomplete. A call that failed or ran out is not asked again. */
export const GROUP_ATTEMPTS = 2

/** What a group entry stores of a parsed judgment: the scores with their marked reasons, or why there are none. */
function groupAnswer(judgment, prompt) {
  if (judgment.status !== 'ok') return { status: 'unobserved', reason: judgment.reason, raw: judgment.raw }
  return {
    status: 'ok',
    ...(groupGap(judgment, prompt.dimensions) === null ? {} : { raw: judgment.raw ?? null }),
    scores: judgment.scores,
    verdicts: judgment.verdicts,
    ...(Object.keys(judgment.problems).length ? { problems: judgment.problems } : {}),
    reasons: Object.fromEntries(
      prompt.dimensions.map(dimension => [
        dimension,
        Object.fromEntries(prompt.labels.map(label => [label, storedReason(judgment.reasons?.[dimension]?.[label], prompt.files?.[groupFileName(label)], prompt.order)]))
      ])
    ),
    unmet: Object.fromEntries(prompt.labels.map(label => [label, storedUnmet(judgment.unmet?.[label], taskTextsOf(prompt.files))]))
  }
}

/**
 * A stored group call whose reply no parser of its time could read, read again: the reply is
 * paid for and kept whole in `raw`, so a parser that can read it now saves the call. It must be the
 * same judge model, order, runs and labels, carry that call's own nonce, and score every dimension
 * with a verdict for every change; otherwise null, and the call is made again. A call that failed
 * for another reason (a limit, an error) is never read again.
 */
function rereadGroup(existing, prompt, judgeModel) {
  if (existing?.judgeModel !== judgeModel) return null
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  const stored = existing.groups?.find(g => g.order === prompt.order && (g.status === 'ok' || g.reason === NO_BLOCK) && same(g.runs, prompt.runs) && same(g.labels, prompt.labels))
  if (typeof stored?.raw !== 'string' || typeof stored.nonce !== 'string' || !stored.nonce || !askedTheSame(stored, prompt)) return null
  const judgment = parseGroupJudgment(stored.raw, stored.nonce, { dimensions: prompt.dimensions, labels: prompt.labels })
  if (judgment.status !== 'ok' || !judgment.verdicts || !prompt.dimensions.every(d => judgment.scores[d])) return null
  return {
    order: stored.order,
    runs: stored.runs,
    labels: stored.labels,
    ...groupAnswer(judgment, prompt),
    ...(stored.inputs === undefined ? {} : { inputs: stored.inputs }),
    nonce: stored.nonce,
    ...(stored.attempts ? { attempts: stored.attempts } : {}),
    costUsd: stored.costUsd,
    ...(stored.costReason ? { costReason: stored.costReason } : {})
  }
}

/** One order's winner of the pair (x, y) from a group call's scores: 'A' for x, 'B' for y. */
function pairWinner(scores, labelOf, x, y) {
  const [sx, sy] = [scores[labelOf.get(x)], scores[labelOf.get(y)]]
  return sx > sy ? 'A' : sx < sy ? 'B' : 'tie'
}

/**
 * The runs the judge takes, and the rest with the reason. A run is judged against the conventions
 * and the description of its own target, which it carries as `conventions` and `description`; a
 * run without conventions belongs to a target that names none, so it is listed, never judged
 * against another target's. A dry run leaves out the same runs.
 */
export function splitByTarget(allRuns) {
  const takes = run => typeof run.conventions === 'string' && run.conventions.trim() !== ''
  const runs = allRuns.filter(takes)
  const notJudged = allRuns.filter(run => !takes(run)).map(run => ({ id: run.id, target: run.target ?? null, reason: notJudgedReason(run.target) }))
  return { runs, notJudged }
}

const isFacts = facts =>
  typeof facts?.description === 'string' &&
  facts.description.trim() !== '' &&
  Array.isArray(facts.sections) &&
  facts.sections.length > 0 &&
  facts.sections.every(section => typeof section?.name === 'string' && section.heading instanceof RegExp)

/**
 * What the judge needs of every listed task, read under the harness root: the target the task
 * names, and for a target whose rules module exports `JUDGE_FACTS`, its description and the named
 * sections of the task's own snapshot. A target with no such export, or a task whose manifest names
 * no declared target, gets no facts and its runs are left unjudged. Throws, naming every problem,
 * when a listed task of a target with facts has a snapshot that is not built or a named section
 * that is missing or empty in it: judging one task against fewer rules than another would not show
 * in any table.
 *
 * @returns {Promise<Map<string, { target: string | null, facts: { description: string, conventions: string } | null }>>}
 */
export async function resolveJudgeFacts({ root, tasks, rulesOf = loadRules }) {
  const targets = loadTargets(root)
  const byTask = new Map()
  const problems = []
  for (const task of [...new Set(tasks)].sort()) {
    const manifest = readTaskManifest(task, root)
    const name = typeof manifest?.target === 'string' && manifest.target !== '' ? manifest.target : null
    const entry = { target: name, facts: null }
    byTask.set(task, entry)
    if (name === null || !Object.hasOwn(targets, name)) continue
    const rules = await rulesOf(name)
    if (!isFacts(rules?.JUDGE_FACTS)) continue
    const { description, sections } = rules.JUDGE_FACTS
    let dir
    try {
      dir = snapshotOf({ root, target: targets[name], manifest }).dir
    } catch (error) {
      problems.push(`task ${task}: ${error.message}`)
      continue
    }
    if (!existsSync(dir)) {
      problems.push(`the snapshot of ${task} is not built (${dir}); build it with: node bin/tasks.mjs oracle ${task}`)
      continue
    }
    const read = loadConventions(dir, sections)
    for (const problem of read.problems) {
      problems.push(`task ${task}: the section "${problem.section}" is ${problem.reason === 'missing' ? 'missing from' : 'empty in'} the CLAUDE.md of its snapshot (${dir})`)
    }
    if (read.problems.length === 0) entry.facts = { description, conventions: read.text }
  }
  if (problems.length) throw new Error(`the judge refuses to start, before any call:\n  ${problems.join('\n  ')}`)
  return byTask
}

/** The task's brief and contract under the harness root, and for each one that is missing or empty, the problem it makes. */
function readTaskFile(root, task, name) {
  const file = join(root, 'tasks', task, name)
  const text = TASK_ID.test(task) ? tryRead(file) : null
  if (text === null) return { problem: `task ${task}: ${name} is missing (${file})` }
  if (text.trim() === '') return { problem: `task ${task}: ${name} is empty (${file})` }
  return { text }
}

/**
 * The brief and the contract of every listed task, read under the harness root. Throws, naming
 * every problem, when one is missing or empty: the judge scores the quality of the code against a
 * task it can read, and a call without the task would be a different judgment.
 *
 * @returns {Map<string, { brief: string, contract: string }>}
 */
export function resolveTaskFiles({ root, tasks }) {
  const byTask = new Map()
  const problems = []
  for (const task of [...new Set(tasks)].sort()) {
    const brief = readTaskFile(root, task, 'brief.md')
    const contract = readTaskFile(root, task, 'contract.md')
    for (const read of [brief, contract]) if (read.problem) problems.push(read.problem)
    if (!brief.problem && !contract.problem) byTask.set(task, { brief: brief.text, contract: contract.text })
  }
  if (problems.length) throw new Error(`the judge refuses to start, before any call:\n  ${problems.join('\n  ')}`)
  return byTask
}

/**
 * The version the task's snapshot has of each source file a run's stripped diff changes, for
 * `prepareJudgeBatch`: `{ path: text }`, or `{ path: null }` for a file that is not text. A file
 * the snapshot lacks is left out (a file the run adds has none), a path that is not safe or not a
 * source file is never read (see `originalPolicy`), and nothing but a regular file is read. A file
 * over the size cap is still returned, so the prompt can name it as not shown. `withheldDirs` are the
 * run's (`loadRun`): nothing under one is read.
 */
export function readOriginals({ snapshotDir, diff, withheldDirs = [], cache = new Map() }) {
  const originals = {}
  if (typeof diff !== 'string' || !snapshotDir) return originals
  for (const path of changedPaths(stripArtifactHunks(diff, { withheldDirs }))) {
    if (!originalPolicy(path, { withheldDirs }).include) continue
    const file = join(snapshotDir, path)
    if (!cache.has(file)) cache.set(file, readOriginal(file))
    const text = cache.get(file)
    if (text !== undefined) originals[path] = text
  }
  return originals
}

function readOriginal(file) {
  try {
    if (!lstatSync(file).isFile()) return undefined
    const bytes = readFileSync(file)
    if (bytes.includes(0)) return null
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch (error) {
    return error?.code === 'ENOENT' || error?.code === 'ENOTDIR' ? undefined : null
  }
}

/** The snapshot directory of a task, or null when its manifest names none or the target is not declared. */
export function snapshotDirOf(task, root, targets) {
  const manifest = readTaskManifest(task, root)
  const name = typeof manifest?.target === 'string' ? manifest.target : null
  if (name === null || !Object.hasOwn(targets, name)) return null
  try {
    return snapshotOf({ root, target: targets[name], manifest }).dir
  } catch {
    return null
  }
}

/**
 * Move a judge file of schema 1 out of the way before a new one is written: to `judge.1.json`, or
 * the first free `judge.1.2.json`, `judge.1.3.json`, ... so that no kept file is overwritten.
 * Returns the name it was moved to, or null when the directory holds no such file.
 */
export function keepSchema1(dir) {
  const stored = readJudgeFile(dir)
  if (stored?.schema !== JUDGE_SCHEMA_1) return null
  for (let n = 1; ; n += 1) {
    const name = n === 1 ? 'judge.1.json' : `judge.1.${n}.json`
    if (existsSync(join(dir, name))) continue
    renameSync(join(dir, 'judge.json'), join(dir, name))
    return name
  }
}

const notJudgedText = notJudged => (notJudged.length ? `; not judged: ${notJudged.map(e => `${e.id} (${e.reason})`).join(', ')}` : '')

/**
 * Judge a set of runs. `runs` are loadRun results; `call({prompt, nonce})` makes the model call
 * and returns `{stdout, stderr, exitCode, timedOut, error}`. `existing` maps a run id to its stored
 * judge.json, so a call already answered is not paid for again unless `force`.
 *
 * @returns {Promise<{ files: Map<string, object>, totals: object, excluded: object[] }>}
 */
export async function judgeBatch({
  runs: allRuns,
  phaseId = null,
  judgeModel,
  briefs,
  dimensions = DIMENSIONS,
  friction = false,
  seed = null,
  extraTerms = [],
  call,
  existing = new Map(),
  force = false,
  newNonce,
  onProgress = () => {}
}) {
  const { runs, notJudged } = splitByTarget(allRuns)
  const batch = prepareJudgeBatch({ runs, dimensions, briefs, judgeModel, friction, seed, extraTerms, ...(newNonce ? { newNonce } : {}) })
  const byId = new Map(runs.map(run => [run.id, run]))
  const files = new Map()
  const fileFor = run => {
    if (!files.has(run.id)) {
      files.set(run.id, {
        schema: JUDGE_SCHEMA,
        runId: run.id,
        task: run.task,
        arm: run.arm,
        rep: run.rep,
        phase: phaseId,
        judgeModel,
        excluded: null,
        absolute: null,
        pairs: [],
        groups: [],
        friction: null,
        cost: { absoluteUsd: null, frictionUsd: null, unobserved: [] },
        calls: []
      })
    }
    return files.get(run.id)
  }

  // Runs set aside, with their reason. An unscored run gets no file at all.
  const excluded = batch.excluded.filter(entry => entry.reason !== 'unscored')
  for (const entry of excluded) {
    const run = byId.get(entry.id)
    if (!run) continue
    if (entry.reason === 'transcript-unobserved') {
      const file = fileFor(run)
      file.friction = unobserved('the run has no transcript to read')
    } else {
      fileFor(run).excluded = { reason: entry.reason }
    }
  }

  const judged = new Set()
  for (const pair of batch.pairs) for (const id of pair.runs) judged.add(id)
  for (const prompt of batch.prompts) if (prompt.runId) judged.add(prompt.runId)
  for (const id of judged) fileFor(byId.get(id))

  // Pair records, created up front so a failed call still leaves its order recorded as unobserved.
  // A group call fills the records of every pair and dimension of its group for its own order.
  const pairRecords = new Map()
  const pairKey = (runsPair, dimension) => JSON.stringify([runsPair, dimension])
  for (const pair of batch.pairs) {
    for (const dimension of dimensions) {
      const record = { dimension, task: pair.task, rep: pair.rep, runs: pair.runs, winner: null, status: 'unobserved', orders: {} }
      pairRecords.set(pairKey(pair.runs, dimension), record)
    }
  }

  // `unchecked`: answers reused without knowing what they were asked, stored before the hash was kept.
  // `incomplete`: group calls that still lack a score or a verdict after the last attempt.
  const totals = { calls: 0, reused: 0, unchecked: 0, incomplete: 0 }
  const reuse = stored => {
    totals.reused += 1
    if (stored.inputs === undefined) totals.unchecked += 1
  }

  let index = 0
  for (const prompt of batch.prompts) {
    index += 1
    onProgress({ index, total: batch.prompts.length, kind: prompt.kind, task: prompt.task })
    if (prompt.kind === 'group') {
      const stored = force ? null : existing.get(prompt.runs[0])
      let entry = groupCache(stored, prompt, judgeModel) ?? rereadGroup(stored, prompt, judgeModel)
      if (entry) reuse(entry)
      else {
        const attempts = []
        let outcome
        for (;;) {
          let answered = false
          outcome = interpretCall(
            await call({ prompt: prompt.prompt, files: prompt.files, nonce: prompt.nonce, kind: 'group' }),
            prompt.prompt,
            text => {
              answered = true
              return { raw: text, ...parseGroupJudgment(text, prompt.nonce, { dimensions: prompt.dimensions, labels: prompt.labels }) }
            },
            { maxTurns: turnBound(Object.keys(prompt.files ?? {}).length) }
          )
          totals.calls += 1
          const gap = groupGap(outcome.judgment, prompt.dimensions)
          if (gap === null || !answered || attempts.length + 1 >= GROUP_ATTEMPTS) break
          attempts.push({ reason: gap, raw: outcome.judgment.raw ?? null, costUsd: outcome.costUsd })
        }
        const { judgment } = outcome
        if (groupGap(judgment, prompt.dimensions) !== null) totals.incomplete += 1
        entry = {
          order: prompt.order,
          runs: prompt.runs,
          labels: prompt.labels,
          ...groupAnswer(judgment, prompt),
          inputs: inputsHash(prompt),
          nonce: prompt.nonce,
          ...(attempts.length ? { attempts } : {}),
          costUsd: outcome.costUsd,
          ...(outcome.costReason ? { costReason: outcome.costReason } : {})
        }
      }
      for (const id of prompt.runs) fileFor(byId.get(id)).groups.push(entry)
      const shared = { nonce: entry.nonce, costUsd: entry.costUsd, ...(entry.costReason ? { costReason: entry.costReason } : {}) }
      const labelOf = new Map(entry.runs.map((id, i) => [id, entry.labels[i]]))
      for (const record of pairRecords.values()) {
        if (!labelOf.has(record.runs[0]) || !labelOf.has(record.runs[1]) || !prompt.dimensions.includes(record.dimension)) continue
        const scores = entry.status === 'ok' ? entry.scores[record.dimension] : null
        record.orders[prompt.order] = scores
          ? { status: 'ok', winner: pairWinner(scores, labelOf, ...record.runs), ...shared }
          : { status: 'unobserved', reason: entry.status === 'ok' ? entry.problems?.[record.dimension] ?? `no scores for ${record.dimension}` : entry.reason, ...shared }
      }
    } else if (prompt.kind === 'absolute') {
      const run = byId.get(prompt.runId)
      const file = fileFor(run)
      const stored = force ? null : existing.get(run.id)?.absolute
      if (stored && stored.status === 'ok' && existing.get(run.id)?.judgeModel === judgeModel && askedTheSame(stored, prompt)) {
        file.absolute = stored
        file.cost.absoluteUsd = existing.get(run.id).cost?.absoluteUsd ?? null
        file.calls.push(...(existing.get(run.id).calls ?? []).filter(c => c.kind === 'absolute'))
        reuse(stored)
        continue
      }
      const outcome = interpretCall(await call({ prompt: prompt.prompt, files: prompt.files, nonce: prompt.nonce, kind: 'absolute' }), prompt.prompt, text => parseAbsoluteJudgment(text, prompt.nonce, { dimensions }), {
        maxTurns: turnBound(Object.keys(prompt.files ?? {}).length)
      })
      totals.calls += 1
      file.absolute =
        outcome.judgment.status === 'ok'
          ? {
              ...outcome.judgment,
              inputs: inputsHash(prompt),
              reasons: Object.fromEntries(dimensions.map(dimension => [dimension, storedReason(outcome.judgment.reasons?.[dimension], prompt.files?.[ABSOLUTE_DIFF_FILE], 'absolute')])),
              unmet: storedUnmet(outcome.judgment.unmet, taskTextsOf(prompt.files))
            }
          : outcome.judgment
      file.cost.absoluteUsd = outcome.costUsd
      file.calls.push({ kind: 'absolute', nonce: prompt.nonce, costUsd: outcome.costUsd, ...(outcome.costReason ? { costReason: outcome.costReason } : {}) })
      if (outcome.costReason) file.cost.unobserved.push(`absolute: ${outcome.costReason}`)
    } else if (prompt.kind === 'friction') {
      const run = byId.get(prompt.runId)
      const file = fileFor(run)
      const stored = force ? null : existing.get(run.id)?.friction
      if (stored && stored.status === 'ok' && existing.get(run.id)?.judgeModel === judgeModel && askedTheSame(stored, prompt)) {
        file.friction = stored
        file.cost.frictionUsd = existing.get(run.id).cost?.frictionUsd ?? null
        file.calls.push(...(existing.get(run.id).calls ?? []).filter(c => c.kind === 'friction'))
        reuse(stored)
        continue
      }
      const outcome = interpretCall(await call({ prompt: prompt.prompt, nonce: prompt.nonce, kind: 'friction' }), prompt.prompt, text => parseFrictionJudgment(text, prompt.nonce), { maxTurns: 1 })
      totals.calls += 1
      // Friction is stored apart from outcome scores: its own key, never folded into `absolute`.
      file.friction = outcome.judgment.status === 'ok' ? { ...outcome.judgment, inputs: inputsHash(prompt) } : outcome.judgment
      file.cost.frictionUsd = outcome.costUsd
      file.calls.push({ kind: 'friction', nonce: prompt.nonce, costUsd: outcome.costUsd, ...(outcome.costReason ? { costReason: outcome.costReason } : {}) })
      if (outcome.costReason) file.cost.unobserved.push(`friction: ${outcome.costReason}`)
    }
  }

  // A grouped run's scores and verdict come from its group calls, not from a call of its own.
  for (const group of batch.groups) {
    for (const id of group.runs) {
      const file = fileFor(byId.get(id))
      file.absolute = absoluteFromGroups(file.groups, { dimensions, runId: id })
    }
  }

  // A rerun without --friction keeps the friction read an earlier run stored; it is never sent again.
  if (!friction) {
    for (const [id, file] of files) {
      const stored = existing.get(id)
      if (!stored?.friction || file.friction) continue
      file.friction = stored.friction
      file.cost.frictionUsd = stored.cost?.frictionUsd ?? null
      file.calls.push(...(stored.calls ?? []).filter(c => c.kind === 'friction'))
    }
  }

  // Fold the two orders of each pair. Different winners in the two orders is a tie; an order with
  // no parsed winner leaves the pair unobserved.
  for (const record of pairRecords.values()) {
    const { forward, reverse } = record.orders
    const winner = forward?.status === 'ok' && reverse?.status === 'ok' ? combineOrders(forward.winner, reverse.winner) : null
    record.winner = winner
    record.status = winner ? 'ok' : 'unobserved'
    if (!winner) record.reason = [['forward', forward], ['reverse', reverse]].map(([name, o]) => (o?.status === 'ok' ? null : `${name}: ${o?.reason ?? 'not judged'}`)).filter(Boolean).join('; ')
    for (const id of record.runs) fileFor(byId.get(id)).pairs.push(record)
  }
  for (const file of files.values()) {
    file.pairs.sort((p, q) => (p.dimension + p.runs.join() < q.dimension + q.runs.join() ? -1 : 1))
  }
  return { files, totals, excluded, notJudged }
}

/**
 * The judge's total cost over a set of judge.json files: each run's absolute and friction calls,
 * plus each pair order's call once. A pair is stored in both runs' files, and one group call
 * answers every pair and dimension of its order, so an order's call is counted once per nonce. An
 * incomplete reply that was asked for again is counted too, from the entry's `attempts`.
 * Calls with no envelope cost are counted, never priced.
 */
export function judgeCostOf(files) {
  let usd = 0
  let unobservedCalls = 0
  const seen = new Set()
  const seenNonces = new Set()
  const seenAttempts = new Set()
  const add = value => {
    if (typeof value === 'number') usd += value
    else unobservedCalls += 1
  }
  for (const file of files) {
    for (const call of file.calls ?? []) add(call.costUsd)
    for (const group of file.groups ?? []) {
      if (!Array.isArray(group?.attempts) || seenAttempts.has(group.nonce)) continue
      seenAttempts.add(group.nonce)
      for (const attempt of group.attempts) add(attempt.costUsd)
    }
    for (const pair of file.pairs ?? []) {
      const key = JSON.stringify([pair.runs, pair.dimension])
      if (seen.has(key)) continue
      seen.add(key)
      for (const order of Object.values(pair.orders ?? {})) {
        if (typeof order?.nonce === 'string') {
          if (seenNonces.has(order.nonce)) continue
          seenNonces.add(order.nonce)
        }
        add(order?.costUsd)
      }
    }
  }
  return { usd, unobservedCalls }
}

// --- command line ---------------------------------------------------------------

function parseArgs(argv) {
  const options = { force: false, friction: false, dryRun: false }
  const positional = []
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const value = () => {
      i += 1
      if (i >= argv.length) throw new Error(`${arg} needs a value`)
      return argv[i]
    }
    if (arg === '--friction') options.friction = true
    else if (arg === '--force') options.force = true
    else if (arg === '--dry-run') options.dryRun = true
    else if (arg === '--judge-model') options.judgeModel = value()
    else if (arg === '--seed') options.seed = value()
    else if (arg === '--ledger') options.ledger = value()
    else if (arg === '--runs-dir') options.runsDir = value()
    else if (arg === '--auth-var') options.authVar = value()
    else if (arg === '--timeout-minutes') options.timeoutMinutes = Number(value())
    else if (arg.startsWith('--')) throw new Error(`unknown option ${arg}`)
    else positional.push(arg)
  }
  return { options, positional }
}

function loadPhase(arg, root = ROOT) {
  const file = arg.endsWith('.json') ? resolve(arg) : join(root, 'phases', `${arg}.json`)
  if (!existsSync(file)) throw new Error(`no phase file at ${file}`)
  const phase = JSON.parse(readFileSync(file, 'utf8'))
  if (typeof phase.id !== 'string') throw new Error(`${file} has no phase id`)
  return phase
}

/** Armscrub terms for every catalog arm of the harness root and of this repository, so an arm absent from this phase's runs is scrubbed too. */
export function catalogScrubTerms(root = ROOT) {
  const terms = new Set()
  for (const base of new Set([resolve(root), ROOT])) {
    const armsDir = join(base, 'arms')
    if (!existsSync(armsDir)) continue
    for (const entry of readdirSync(armsDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === '_shared') continue
      const arm = tryJson(join(armsDir, entry.name, 'arm.json'))
      if (arm) for (const term of armScrubTerms(arm)) terms.add(term)
    }
  }
  return [...terms]
}

function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`)
  renameSync(temp, file)
}

export async function main(argv, env = process.env) {
  const { options, positional } = parseArgs(argv)
  if (positional.length !== 1) {
    console.error('usage: node bin/judge.mjs <phase-id|phase.json> [--judge-model M] [--friction] [--seed N] [--force] [--dry-run]')
    return 2
  }
  const root = harnessRoot(env)
  const phase = loadPhase(positional[0], root)
  const judgeModel = options.judgeModel ?? DEFAULT_JUDGE_MODEL
  const authVar = options.authVar ?? phase.authVar ?? DEFAULT_AUTH_VAR
  const runsDir = resolve(options.runsDir ?? join(root, 'runs'))
  const ledger = resolve(options.ledger ?? join(root, 'results', 'runs.jsonl'))

  const rows = readRows(ledger).filter(row => row.phase === phase.id)
  if (rows.length === 0) {
    console.error(`${ledger} holds no rows for ${phase.id}; nothing to judge`)
    return 1
  }
  // Refuses, before any call and in a dry run too, on a snapshot that is not built or a section the target names that is not in it.
  const facts = await resolveJudgeFacts({ root, tasks: rows.map(row => row.task) })
  // The same refusal for the task a judged run was made for: its brief and its contract must be there.
  const taskFiles = resolveTaskFiles({ root, tasks: rows.map(row => row.task).filter(task => facts.get(task)?.facts) })
  const targets = loadTargets(root)
  const originalsCache = new Map()
  const runs = rows.map(row => {
    const entry = facts.get(row.task)
    const run = loadRun(row, { runsDir, root, friction: options.friction })
    const judged = Boolean(entry?.facts)
    return {
      ...run,
      target: entry?.target ?? null,
      ...(judged
        ? {
            conventions: entry.facts.conventions,
            description: entry.facts.description,
            ...taskFiles.get(row.task),
            originals: readOriginals({ snapshotDir: snapshotDirOf(row.task, root, targets), diff: run.diff, withheldDirs: run.withheldDirs, cache: originalsCache })
          }
        : {})
    }
  })
  const briefs = loadBriefs()
  const extraTerms = catalogScrubTerms(root)
  const existing = new Map()
  for (const run of runs) {
    // An answer of schema 1 answered another prompt: it is never reused.
    const stored = readJudgeFile(run.dir)
    if (stored?.schema === JUDGE_SCHEMA) existing.set(run.id, stored)
  }

  if (options.dryRun) {
    const { runs: judged, notJudged } = splitByTarget(runs)
    const batch = prepareJudgeBatch({ runs: judged, briefs, judgeModel, friction: options.friction, seed: options.seed ?? null, extraTerms })
    const kinds = batch.prompts.reduce((acc, p) => ({ ...acc, [p.kind]: (acc[p.kind] ?? 0) + 1 }), {})
    const superseded = batch.excluded.filter(e => e.reason === 'superseded')
    const others = batch.excluded.filter(e => e.reason !== 'superseded')
    const setAside = others.length ? ` (${others.map(e => `${e.id}: ${e.reason}${e.status ? ` ${e.status}` : ''}`).join(', ')})` : ''
    const groupsText = batch.groups.map(g => `${g.task}: ${g.runs.join(', ')}`).join('; ')
    console.log(
      `dry run: ${batch.groups.length} groups, ${batch.pairs.length} pairs, ${JSON.stringify(kinds)} calls, ${others.length} runs set aside${setAside}, ${superseded.length} earlier runs superseded; nothing was sent${notJudgedText(notJudged)}` +
        (groupsText ? `\njudged: ${groupsText}` : '')
    )
    return 0
  }
  const claude = assertClaudeCli({ pathEnv: env.PATH, pin: phase.cli, env: { HOME: env.HOME ?? '' } })
  cleanChildEnv({ parentEnv: env, authVar, runEnv: {} })
  const roots = runProtectedRoots({ root, env })
  const call = ({ prompt, files, kind }) =>
    callJudge({ prompt, files, model: judgeModel, claudePath: claude.path, parentEnv: env, authVar, timeoutMs: callTimeoutMs(kind, options.timeoutMinutes), roots })

  const { files, totals, excluded, notJudged } = await judgeBatch({
    runs,
    phaseId: phase.id,
    judgeModel,
    briefs,
    friction: options.friction,
    seed: options.seed ?? null,
    extraTerms,
    call,
    existing,
    force: options.force,
    onProgress: ({ index, total, kind }) => process.stderr.write(`\rjudge ${index}/${total} (${kind})   `)
  })
  process.stderr.write('\n')

  const byId = new Map(runs.map(run => [run.id, run]))
  for (const [id, file] of files) {
    const run = byId.get(id)
    if (run?.dir && existsSync(run.dir)) {
      keepSchema1(run.dir)
      writeJson(join(run.dir, 'judge.json'), file)
    }
  }
  const cost = judgeCostOf(files.values())
  const summary = {
    schema: JUDGE_SCHEMA,
    phase: phase.id,
    judgeModel,
    friction: options.friction,
    judgedRuns: [...files.values()].filter(f => !f.excluded).length,
    excluded: excluded.filter(e => EXCLUDE_REASONS.includes(e.reason)).map(e => ({ id: e.id, reason: e.reason })),
    frictionUnobserved: excluded.filter(e => e.reason === 'transcript-unobserved').map(e => e.id),
    notJudged,
    calls: totals.calls,
    reused: totals.reused,
    reusedUnchecked: totals.unchecked,
    incomplete: totals.incomplete,
    costUsd: cost.usd,
    costUnobservedCalls: cost.unobservedCalls,
    note: 'cost is the sum of each judge call result envelope total_cost_usd; it is never priced from the price table and is not part of any arm cost'
  }
  writeJson(join(dirname(ledger), `judge-${phase.id}.json`), summary)
  console.log(
    `judged ${summary.judgedRuns} runs with ${judgeModel}: ${totals.calls} calls, ${totals.reused} reused, judge cost $${cost.usd.toFixed(4)}` +
      (cost.unobservedCalls ? ` (${cost.unobservedCalls} calls had no envelope cost)` : '') +
      (totals.unchecked ? `; ${totals.unchecked} of the reused answers are older than the check of what a call was asked, so a change to the prompt or the diffs since then does not show; --force asks again` : '') +
      (totals.incomplete ? `; ${totals.incomplete} group ${totals.incomplete === 1 ? 'call' : 'calls'} still without every score or verdict after ${GROUP_ATTEMPTS} attempts: the scores of that task rest on one order at most, so run this command again` : '') +
      notJudgedText(notJudged) +
      (summary.excluded.some(e => e.reason !== 'superseded')
        ? `; set aside: ${summary.excluded.filter(e => e.reason !== 'superseded').map(e => `${e.id} (${e.reason})`).join(', ')}`
        : '') +
      (summary.excluded.some(e => e.reason === 'superseded') ? `; ${summary.excluded.filter(e => e.reason === 'superseded').length} earlier runs superseded` : '')
  )
  return 0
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
