// The chain loop of an arm that declares a chain probe: `openspec-chain`, `interlock-chain`,
// `spec-kit-chain`, `superpowers-chain` or `mattpocock-chain` (changes add-openspec-arm, design decision
// 8, steps 2 to 7, and add-pack-arms, design 6). It runs the arm's own declared steps in order, on the
// rules the driver applies to a step (bin/run.mjs runClaudeStepWithRules), and says what each stage came to.
//
// The fired check (lib/fired.mjs checkFired) runs on the first `claude` stage in two parts (design D13).
// Its load part, the plugins and skills that `system/init` lists with the bootstrap marker set aside, runs
// after that stage's first call, before any repeat or gate prompt, and a failure settles the stage
// `not fired` with no further call. The whole check, marker included, runs on the stage's events when it
// ends `done` or `stalled`; `not fired` outranks `stalled`.
//
// `callClaude` is given in, so a test needs no process. The probe (bin/probe.mjs) gives it the real
// spawn. Setup (step 1) and the probe's refusals, caps and verdict file stay with the probe.
//
// What runArmChain returns:
//   stages        [{ name, outcome, reason? }] one per declared step; name is the leading word of the
//                 step's prompt, or the step's declared `stage` when the caller asks (`stageNames:
//                 'declared'`); outcome is done | stalled | capped | denied | not fired | unobserved
//                 | not run, and every outcome but done and not run carries its reason
//   change        the work's name (`discover.change`, else the first declared token's value), or the
//                 string 'unobserved'
//   tasksChecked  number, or the string 'unobserved'; always 'unobserved' for an arm with no `taskList`
//   tasksTotal    number, or the string 'unobserved'; always 'unobserved' for an arm with no `taskList`
//   sourceChanged only for an arm with no `taskList`: the number of files under the target's
//                 `sourcePaths` that differ from the scaffold commit (committed, staged, unstaged or
//                 untracked); the verdict passes only at 1 or more
//   unreadable    { change?, tasks? } the reason for each fact recorded as 'unobserved'
//   answer        'yes ...', 'no ...' or 'unobserved ...'
//   pass          true or false; absent when the verdict is unobserved
//   unobserved    the reason, present only when the verdict is unobserved

import { readdirSync } from 'node:fs'
import { join } from 'node:path'

import { classifyShellStep, classifyStep, isUsageLimit } from './claude-p.mjs'
import { BUILT_IN_TOKENS, discoverToken, substitute, templateTokens } from './catalog.mjs'
import { checkFired, readTaskLists, workflowComplete } from './fired.mjs'
import { decideContinuation, evaluatePredicate } from './gate.mjs'
import { matchesAny } from './globs.mjs'
import { writeScaffold } from './scaffold.mjs'
import { STATUS } from './criterion.mjs'
import { findInit } from './stream.mjs'
import { git, treeState } from './workdir.mjs'

/**
 * Judge one finished `claude` call as the driver judges a step (design decision 8, "What counts as an
 * answer"). `run` is what the process did (`timedOut`, `spawnError`, `exitCode`, `signal`, ...);
 * `events` are the stream's parsed events.
 *
 * `kind` is `unobserved` (a usage limit, a `spawn:` or `subtype:` failure, or a kill at the wall clock
 * before the call's first stream event: none says anything about the arm), `denied` (a `permission:`
 * failure: every run of the arm would end that way), `capped`, or `ok`.
 *
 * @param {{ run: object, events: object[], permissionMode: string, stepNumber: number }} o
 * @returns {{ kind: 'ok'|'capped'|'denied'|'unobserved', reason: string|null, result: object|null, sessionId: string|null }}
 */
export function judgeCall({ run, events, permissionMode, stepNumber }) {
  const list = Array.isArray(events) ? events : []
  const init = findInit(list)
  let result = null
  for (const event of list) if (event && event.type === 'result') result = event
  const sessionId = result?.session_id ?? init?.session_id ?? null
  const done = (kind, reason) => ({ kind, reason, result, sessionId })

  if (isUsageLimit(result)) {
    return done('unobserved', `usage limit at step ${stepNumber}: ${String(result.result ?? '').slice(0, 200)}`)
  }
  const outcome = { ...(run ?? {}), init, result, permissionMode }
  const classified = classifyStep({ outcome, stepNumber })
  if (classified.status === 'ok') return done('ok', null)
  if (classified.status === 'capped') {
    if (outcome.timedOut && list.length === 0) {
      return done('unobserved', `wall-clock at step ${stepNumber}, killed before its first stream event`)
    }
    return done('capped', classified.reason)
  }
  if (classified.reason?.startsWith('permission:')) return done('denied', classified.reason)
  return done('unobserved', classified.reason)
}

/** Every path under `root` (directories included), relative and `/`-separated; `.git` and `node_modules` are not entered. */
function listPaths(root) {
  const out = []
  const visit = rel => {
    let entries
    try {
      entries = readdirSync(join(root, rel), { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue
      const path = rel ? `${rel}/${entry.name}` : entry.name
      out.push(path)
      if (entry.isDirectory()) visit(path)
    }
  }
  visit('')
  return out
}

/**
 * Whether a step's repeatUntil holds now; a `{cfg}/` glob is matched in the config directory. A
 * `tasksChecked` glob reads the task lists it matches; in the work tree it skips the files the
 * scaffold commit holds, as `workflow-complete` does.
 */
function predicateMet({ repeatUntil, resultText, workDir, cfgDir, vars, baseTree }) {
  const rooted = template => {
    const glob = substitute(template.replace(/^\{cfg\}\//, '\0cfg/'), vars)
    const inCfg = glob.startsWith('\0cfg/')
    return { inCfg, root: inCfg ? cfgDir : workDir, pattern: inCfg ? glob.slice('\0cfg/'.length) : glob }
  }
  const predicate = { ...repeatUntil }
  const inputs = { resultText }
  if (typeof repeatUntil.glob === 'string') {
    const { root, pattern } = rooted(repeatUntil.glob)
    predicate.glob = pattern
    inputs.paths = listPaths(root)
  }
  if (typeof repeatUntil.tasksChecked === 'string') {
    const { inCfg, root, pattern } = rooted(repeatUntil.tasksChecked)
    const paths = listPaths(root).filter(path => inCfg || !baseTree?.has(path))
    inputs.taskLists = readTaskLists({ root, pattern, paths })
  }
  return evaluatePredicate(predicate, inputs)
}

/**
 * A stage is named by the leading word of its prompt (a shell step: of its command), or, when the
 * caller asks for `declared` names, by the stage the step declares. A step that declares none falls
 * back to the leading word.
 */
function stageName(step, names) {
  if (names === 'declared' && typeof step?.stage === 'string' && step.stage !== '') return step.stage
  const text = String(step?.kind === 'shell' ? step.command ?? '' : step?.prompt ?? '').trim()
  return text.split(/\s+/)[0] || (step?.kind === 'shell' ? '(no command)' : '(no prompt)')
}

const PLAIN_WORD = /^[A-Za-z0-9._/@%+=:,-]+$/

// Copied from this repository's bin/run.mjs shellWord (a lib module cannot import the driver).
/** A substituted value for a shell command, quoted unless it is a plain word. */
function shellWord(value) {
  const text = String(value)
  return PLAIN_WORD.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`
}

/** `--plugin-dir <clone>[/<subpath>]` for a plugin-dir arm; nothing otherwise (as bin/run.mjs loadFlags). */
function loadFlagsOf(load, cloneDir) {
  if (load?.method !== 'plugin-dir') return []
  return ['--plugin-dir', load.subpath ? join(cloneDir, load.subpath) : cloneDir]
}

/** The clone subdirectory the arm puts first on PATH, or null (as bin/run.mjs pathPrependOf). */
function pathPrefixOf(load, cloneDir) {
  if (!load || !cloneDir) return null
  const sub = typeof load.pathPrepend === 'string' ? load.pathPrepend : load.method === 'path-prepend' ? 'bin' : null
  return sub ? join(cloneDir, sub) : null
}

/**
 * Resolve the declared tokens a step uses into `vars`. Returns null, or the `discover:` reason.
 * Same rule as bin/run.mjs resolveTokens.
 */
async function resolveTokens({ arm, step, vars, workDir, cfgDir, baseTree }) {
  const texts = [step.kind === 'shell' ? step.command : step.prompt, step.repeatUntil?.continuePrompt, step.repeatUntil?.glob, step.repeatUntil?.tasksChecked]
  const wanted = new Set(texts.flatMap(text => templateTokens(text)).filter(token => !BUILT_IN_TOKENS.includes(token)))
  for (const name of wanted) {
    const spec = arm.discover?.[name]
    if (!spec) return `discover: {${name}} is not declared in arm.json discover`
    const found = await discoverToken({ name, spec, workDir, cfgDir, baseTree })
    if (!found.ok) return found.matches.length ? `${found.reason}: ${found.matches.join(', ')}` : found.reason
    vars[name] = found.value
  }
  return null
}

/**
 * Run the arm's steps as the driver would, on a work tree that setup has already prepared.
 *
 * `callClaude({ prompt, step, sessionId, continueSession, stepNumber, turn, stage, loadFlags, pathPrefix })`
 * resolves to `{ run, events }`: what the process did, and its parsed stream events. `loadFlags` is
 * the arm's `--plugin-dir` pair (empty for an arm that loads nothing) and `pathPrefix` the clone
 * directory the arm puts first on PATH (or null); the caller puts both on the spawn.
 *
 * `callShell({ command, step, stepNumber, stage, pathPrefix })` runs a `shell` step, under the
 * caller's wall-clock and transcript-budget rules, and resolves to `{ run, usageLimit? }`: `run` is
 * what the process did (`overBudget`, `timedOut`, `spawnError`, `exitCode`, `signal`), judged here by
 * classifyShellStep, the driver's own rule; `usageLimit` is the text of a usage-limit message the
 * caller found in the step's transcripts, or null. It is read only for a non-zero exit, as the driver
 * reads it. An arm with a shell step needs `callShell`.
 *
 * `cloneDir` is the arm's clone, needed by an arm that loads by `plugin-dir`. `stageNames: 'declared'`
 * names each stage by the step's declared `stage`; the default is the leading word of the step.
 *
 * @param {{
 *   callClaude: Function, callShell?: Function, arm: object, armDir: string, armName: string, workDir: string,
 *   cfgDir: string, cloneDir?: string, stageNames?: 'declared'|'prompt', target: object, vars: Record<string, string>,
 *   builtinSkills: string[], gateLimit?: number, permissionMode: string
 * }} o
 */
export async function runArmChain({
  callClaude,
  callShell,
  arm,
  armDir,
  armName,
  workDir,
  cfgDir,
  cloneDir,
  stageNames,
  target,
  vars,
  builtinSkills,
  gateLimit,
  permissionMode
}) {
  const method = arm.load?.method ?? 'none'
  if (method !== 'none' && method !== 'plugin-dir') {
    throw new Error(`the chain probe handles an arm whose load method is none or plugin-dir; ${armName} loads by ${method}`)
  }
  if (method === 'plugin-dir' && typeof cloneDir !== 'string') {
    throw new Error(`${armName} loads by plugin-dir; the chain needs the arm's cloneDir for its load flags`)
  }
  for (const [i, step] of arm.steps.entries()) {
    if (step.kind === 'shell' && typeof callShell === 'function') continue
    if (step.kind !== 'claude') {
      throw new Error(`the chain probe runs claude steps${typeof callShell === 'function' ? '' : ' and, given callShell, shell steps'} only; step ${i + 1} of ${armName} is a ${step.kind ?? 'step with no kind'} step`)
    }
  }
  const loadFlags = loadFlagsOf(arm.load, cloneDir)
  const pathPrefix = pathPrefixOf(arm.load, cloneDir)
  const firstClaude = arm.steps.findIndex(step => step.kind === 'claude')

  const { baseTree, gradingBase } = writeScaffold({ workDir, armDir, armName, target })
  const tokens = { ...vars }
  const stages = arm.steps.map(step => ({ name: stageName(step, stageNames), outcome: 'not run' }))
  let lastSessionId = null

  for (const [i, step] of arm.steps.entries()) {
    const n = i + 1
    const stage = stages[i]
    const settle = (outcome, reason) => {
      stage.outcome = outcome
      if (reason !== undefined && reason !== null) stage.reason = reason
    }

    const stall = await resolveTokens({ arm, step, vars: tokens, workDir, cfgDir, baseTree })
    if (stall) {
      settle('stalled', stall)
      break
    }

    if (step.kind === 'shell') {
      await runShell({ step, n, stage, settle, callShell, tokens, pathPrefix })
      if (stage.outcome !== 'done') break
      continue
    }

    const before = treeState(workDir)
    let sessionId = null
    let continueSession = false
    if (step.resume === 'last') {
      sessionId = lastSessionId
      continueSession = sessionId === null
    } else if (step.resume === 'continue') {
      continueSession = true
    }
    let prompt = substitute(step.prompt, tokens)
    let repeatsDone = 0
    let gatesDone = 0
    const events = []
    let ended = false

    for (let turn = 0; !ended; turn += 1) {
      let called
      try {
        called = await callClaude({ prompt, step, sessionId, continueSession, stepNumber: n, turn, stage: stage.name, loadFlags, pathPrefix })
      } catch (error) {
        settle('unobserved', `spawn: the chain could not run step ${n}: ${error.message}`)
        break
      }
      events.push(...(called.events ?? []))
      // The load part of the fired check, on the first call of the first claude stage and before anything
      // else is decided about the call: an arm that did not load answers nothing about its workflow.
      if (i === firstClaude && turn === 0 && findInit(called.events ?? [])) {
        const loaded = checkFired({ events: called.events, arm: { ...arm, bootstrapMarker: null }, builtinSkills })
        if (!loaded.fired) {
          settle('not fired', loaded.reason)
          break
        }
      }
      const judged = judgeCall({ run: called.run, events: called.events, permissionMode, stepNumber: n })
      if (judged.sessionId) {
        sessionId = judged.sessionId
        continueSession = false
        lastSessionId = judged.sessionId
      }
      if (judged.kind !== 'ok') {
        settle(judged.kind, judged.reason)
        break
      }

      const resultText = typeof judged.result?.result === 'string' ? judged.result.result : ''
      const decision = decideContinuation({
        stepIndex: n,
        step,
        resultText,
        treeChanged: treeState(workDir) !== before,
        predicateMet: step.repeatUntil
          ? predicateMet({ repeatUntil: step.repeatUntil, resultText, workDir, cfgDir, vars: tokens, baseTree })
          : undefined,
        repeatsDone,
        gatesDone,
        gateLimit
      })
      if (decision.action === 'next') {
        settle('done')
        ended = true
      } else if (decision.action === 'stalled') {
        settle('stalled', decision.reason)
        break
      } else {
        if (decision.rule === 'gate') gatesDone += 1
        else repeatsDone += 1
        prompt = decision.prompt
      }
    }

    if ((stage.outcome === 'done' || stage.outcome === 'stalled') && i === firstClaude && events.length > 0) {
      const fired = checkFired({ events, arm, builtinSkills })
      if (!fired.fired) settle('not fired', fired.reason)
    }
    if (stage.outcome !== 'done') break
  }

  return finish({ arm, armName, stages, workDir, cfgDir, baseTree, gradingBase, target, vars: tokens })
}

/**
 * One `shell` step: substitute its command (each value quoted as the driver quotes it), call the
 * caller's `callShell` once, and settle the stage on classifyShellStep. A usage limit the caller
 * found in the transcripts of a non-zero exit is unobserved, as in the driver.
 */
async function runShell({ step, n, stage, settle, callShell, tokens, pathPrefix }) {
  let command
  try {
    command = String(step.command).replace(/(?<!\$)\{([A-Za-z][A-Za-z0-9]*)\}/g, (_, key) => {
      if (!Object.hasOwn(tokens, key)) throw new Error(`template token {${key}} has no value`)
      return shellWord(tokens[key])
    })
  } catch (error) {
    settle('unobserved', `spawn: the chain could not run step ${n}: ${error.message}`)
    return
  }
  let called
  try {
    called = await callShell({ command, step, stepNumber: n, stage: stage.name, pathPrefix })
  } catch (error) {
    settle('unobserved', `spawn: the chain could not run step ${n}: ${error.message}`)
    return
  }
  const classified = classifyShellStep({ outcome: called?.run ?? {}, stepNumber: n })
  if (classified.status === 'ok') return settle('done')
  if (classified.status === 'capped') return settle('capped', classified.reason)
  if (classified.status === 'stalled') {
    const text = called?.usageLimit?.text ?? called?.usageLimit
    if (typeof text === 'string' && text !== '') return settle('unobserved', `usage limit at step ${n}: ${text.slice(0, 200)}`)
    return settle('stalled', classified.reason)
  }
  settle('unobserved', classified.reason)
}

// How long one git call of changedSource may take before it is killed: a stuck lock ends the probe as
// unobserved instead of holding it.
const GIT_TIMEOUT_MS = 30_000

/**
 * The files under the target's `sourcePaths` that differ from the scaffold commit: committed, staged,
 * unstaged (git diff of the work tree against that commit) and untracked ones, an ignored file excepted.
 */
function changedSource({ workDir, gradingBase, target }) {
  const names = text => text.split('\0').filter(Boolean)
  const tracked = names(git(workDir, ['diff', '--name-only', '-z', gradingBase, '--'], { trim: false, timeoutMs: GIT_TIMEOUT_MS }))
  const untracked = names(git(workDir, ['ls-files', '--others', '--exclude-standard', '-z'], { trim: false, timeoutMs: GIT_TIMEOUT_MS }))
  return [...new Set([...tracked, ...untracked])].filter(path => matchesAny(target?.sourcePaths ?? [], path)).sort()
}

/** Steps 5 to 7: read the facts from disk and give the verdict. */
async function finish({ arm, stages, workDir, cfgDir, baseTree, gradingBase, target, vars }) {
  const unreadable = {}

  // The work's name: `discover.change`, else the first token the arm declares (design 6, D5).
  let change = 'unobserved'
  const declared = arm.discover ?? {}
  const nameOfWork = declared.change ? 'change' : Object.keys(declared)[0]
  if (!nameOfWork) {
    unreadable.change = 'the arm declares no change discovery'
  } else {
    const found = await discoverToken({ name: nameOfWork, spec: declared[nameOfWork], workDir, cfgDir, baseTree })
    if (found.ok) change = found.value
    else unreadable.change = found.reason
  }

  const withTask = glob => (typeof vars.task === 'string' ? glob.replaceAll('{task}', vars.task) : glob)
  const hasTaskList = typeof arm.taskList === 'string' && arm.taskList !== ''
  const complete = workflowComplete({
    evidence: (arm.evidence ?? []).map(withTask),
    taskList: hasTaskList ? withTask(arm.taskList) : undefined,
    workDir,
    cfgDir,
    baseTree
  })
  let tasksChecked = 'unobserved'
  let tasksTotal = 'unobserved'
  let sourceFiles
  let sourceError = null
  if (!hasTaskList) {
    // No task list to count: the tasks are unobserved, never zero, and changed source stands in for them.
    unreadable.tasks = 'the arm declares no task list'
    try {
      sourceFiles = changedSource({ workDir, gradingBase, target })
    } catch (error) {
      sourceError = `the changed source files could not be listed: ${error.message}`
      unreadable.source = sourceError
    }
  } else if (complete.status === STATUS.UNOBSERVED || complete.status === STATUS.NOT_APPLICABLE) {
    unreadable.tasks = complete.detail
  } else {
    tasksChecked = complete.tasks?.checked ?? 0
    tasksTotal = complete.tasks?.total ?? 0
  }

  const facts = { stages, change, tasksChecked, tasksTotal, ...(sourceFiles ? { sourceChanged: sourceFiles.length } : {}), unreadable }
  const stopped = stages.find(stage => stage.outcome !== 'done')
  if (stopped) {
    const text = `${stopped.name} ${stopped.outcome}: ${stopped.reason ?? 'no reason recorded'}`
    if (stopped.outcome === 'unobserved') return { ...facts, answer: `unobserved: ${text}`, unobserved: text }
    return { ...facts, answer: `no: ${text}`, pass: false }
  }
  if (sourceError) return { ...facts, answer: `unobserved: every stage is done, but ${sourceError}`, unobserved: sourceError }
  if (complete.status === STATUS.PASS) {
    if (!sourceFiles) {
      return { ...facts, answer: `yes: every stage is done and ${tasksChecked}/${tasksTotal} tasks of ${change} are checked`, pass: true }
    }
    if (sourceFiles.length === 0) {
      return { ...facts, answer: `no: every stage is done and ${change} exists, but no source file changed`, pass: false }
    }
    return { ...facts, answer: `yes: every stage is done, ${change} exists and ${sourceFiles.length} source file${sourceFiles.length === 1 ? '' : 's'} changed`, pass: true }
  }
  if (complete.status === STATUS.FAIL) {
    return { ...facts, answer: `no: every stage is done, but ${complete.detail}`, pass: false }
  }
  const reason = `workflow-complete: ${complete.detail}`
  return { ...facts, answer: `unobserved: every stage is done, but ${reason}`, unobserved: reason }
}
