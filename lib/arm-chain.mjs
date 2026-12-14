// The chain loop of an arm that declares the `openspec-chain` probe (change add-openspec-arm, design
// decision 8, steps 2 to 7). It runs the arm's own declared `claude` steps in order, on the rules the
// driver applies to a step (bin/run.mjs runClaudeStepWithRules), and says what each stage came to.
//
// `callClaude` is given in, so a test needs no process. The probe (bin/probe.mjs) gives it the real
// spawn. Setup (step 1) and the probe's refusals, caps and verdict file stay with the probe.
//
// What runArmChain returns:
//   stages        [{ name, outcome, reason? }] one per declared step; name is the leading word of the
//                 step's prompt; outcome is done | stalled | capped | denied | not fired | unobserved
//                 | not run, and every outcome but done and not run carries its reason
//   change        the change's name, or the string 'unobserved'
//   tasksChecked  number, or the string 'unobserved'
//   tasksTotal    number, or the string 'unobserved'
//   unreadable    { change?, tasks? } the reason for each fact recorded as 'unobserved'
//   answer        'yes ...', 'no ...' or 'unobserved ...'
//   pass          true or false; absent when the verdict is unobserved
//   unobserved    the reason, present only when the verdict is unobserved

import { readdirSync } from 'node:fs'
import { join } from 'node:path'

import { classifyStep, isUsageLimit } from './claude-p.mjs'
import { BUILT_IN_TOKENS, discoverToken, substitute, templateTokens } from './catalog.mjs'
import { checkFired, workflowComplete } from './fired.mjs'
import { decideContinuation, evaluatePredicate } from './gate.mjs'
import { writeScaffold } from './scaffold.mjs'
import { STATUS } from './criterion.mjs'
import { findInit } from './stream.mjs'
import { treeState } from './workdir.mjs'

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

/** Whether a step's repeatUntil holds now; a `{cfg}/` glob is matched in the config directory. */
function predicateMet({ repeatUntil, resultText, workDir, cfgDir, vars }) {
  if (typeof repeatUntil.glob !== 'string') return evaluatePredicate(repeatUntil, { resultText })
  const glob = substitute(repeatUntil.glob.replace(/^\{cfg\}\//, '\0cfg/'), vars)
  const inCfg = glob.startsWith('\0cfg/')
  return evaluatePredicate(
    { ...repeatUntil, glob: inCfg ? glob.slice('\0cfg/'.length) : glob },
    { resultText, paths: listPaths(inCfg ? cfgDir : workDir) }
  )
}

/** A stage is named by the leading word of its prompt. */
const stageName = step => String(step?.prompt ?? '').trim().split(/\s+/)[0] || '(no prompt)'

/**
 * Resolve the declared tokens a step uses into `vars`. Returns null, or the `discover:` reason.
 * Same rule as bin/run.mjs resolveTokens.
 */
async function resolveTokens({ arm, step, vars, workDir, cfgDir, baseTree }) {
  const texts = [step.prompt, step.repeatUntil?.continuePrompt, step.repeatUntil?.glob]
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
 * `callClaude({ prompt, step, sessionId, continueSession, stepNumber, turn })` resolves to
 * `{ run, events }`: what the process did, and its parsed stream events.
 *
 * @param {{
 *   callClaude: Function, arm: object, armDir: string, armName: string, workDir: string, cfgDir: string,
 *   target: object, vars: Record<string, string>, builtinSkills: string[], gateLimit?: number, permissionMode: string
 * }} o
 */
export async function runArmChain({ callClaude, arm, armDir, armName, workDir, cfgDir, target, vars, builtinSkills, gateLimit, permissionMode }) {
  const method = arm.load?.method ?? 'none'
  if (method !== 'none') {
    throw new Error(`the chain probe handles an arm whose load method is none; ${armName} loads by ${method}`)
  }
  for (const [i, step] of arm.steps.entries()) {
    if (step.kind !== 'claude') {
      throw new Error(`the chain probe runs claude steps only; step ${i + 1} of ${armName} is a ${step.kind ?? 'step with no kind'} step`)
    }
  }

  const { baseTree } = writeScaffold({ workDir, armDir, armName, target })
  const tokens = { ...vars }
  const stages = arm.steps.map(step => ({ name: stageName(step), outcome: 'not run' }))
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
        called = await callClaude({ prompt, step, sessionId, continueSession, stepNumber: n, turn })
      } catch (error) {
        settle('unobserved', `spawn: the chain could not run step ${n}: ${error.message}`)
        break
      }
      events.push(...(called.events ?? []))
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
          ? predicateMet({ repeatUntil: step.repeatUntil, resultText, workDir, cfgDir, vars: tokens })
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

    if (stage.outcome === 'done' && i === 0) {
      const fired = checkFired({ events, arm, builtinSkills })
      if (!fired.fired) settle('not fired', fired.reason)
    }
    if (stage.outcome !== 'done') break
  }

  return finish({ arm, armName, stages, workDir, cfgDir, baseTree, vars: tokens })
}

/** Steps 5 to 7: read the facts from disk and give the verdict. */
async function finish({ arm, stages, workDir, cfgDir, baseTree, vars }) {
  const unreadable = {}

  let change = 'unobserved'
  const spec = arm.discover?.change
  if (!spec) {
    unreadable.change = 'the arm declares no change discovery'
  } else {
    const found = await discoverToken({ name: 'change', spec, workDir, cfgDir, baseTree })
    if (found.ok) change = found.value
    else unreadable.change = found.reason
  }

  const withTask = glob => (typeof vars.task === 'string' ? glob.replaceAll('{task}', vars.task) : glob)
  const complete = workflowComplete({
    evidence: (arm.evidence ?? []).map(withTask),
    taskList: typeof arm.taskList === 'string' ? withTask(arm.taskList) : undefined,
    workDir,
    cfgDir,
    baseTree
  })
  let tasksChecked = 'unobserved'
  let tasksTotal = 'unobserved'
  if (complete.status === STATUS.UNOBSERVED || complete.status === STATUS.NOT_APPLICABLE) {
    unreadable.tasks = complete.detail
  } else {
    tasksChecked = complete.tasks?.checked ?? 0
    tasksTotal = complete.tasks?.total ?? 0
  }

  const facts = { stages, change, tasksChecked, tasksTotal, unreadable }
  const stopped = stages.find(stage => stage.outcome !== 'done')
  if (stopped) {
    const text = `${stopped.name} ${stopped.outcome}: ${stopped.reason ?? 'no reason recorded'}`
    if (stopped.outcome === 'unobserved') return { ...facts, answer: `unobserved: ${text}`, unobserved: text }
    return { ...facts, answer: `no: ${text}`, pass: false }
  }
  if (complete.status === STATUS.PASS) {
    return { ...facts, answer: `yes: every stage is done and ${tasksChecked}/${tasksTotal} tasks of ${change} are checked`, pass: true }
  }
  if (complete.status === STATUS.FAIL) {
    return { ...facts, answer: `no: every stage is done, but ${complete.detail}`, pass: false }
  }
  const reason = `workflow-complete: ${complete.detail}`
  return { ...facts, answer: `unobserved: every stage is done, but ${reason}`, unobserved: reason }
}
