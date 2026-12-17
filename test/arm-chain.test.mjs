// The chain loop (change add-openspec-arm, task 2.1; spec phase-zero-probes "OpenSpec chain probe").
// runArmChain runs the shipped openspec recipe (a copy of arms/openspec) with a scripted callClaude that
// returns stream events and changes the work tree. No process is spawned and no `claude` is called.
// The scenarios that need the probe command (setup failure, refusals, the verdict file) are task 3.1's.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { judgeCall, runArmChain } from '../lib/arm-chain.mjs'
import { SHARED_ANSWER } from '../lib/gate.mjs'
import { git } from '../lib/workdir.mjs'

const SHIPPED = resolve(import.meta.dirname, '..', 'arms', 'openspec')
const BUILTIN = ['update-config', 'simplify']
const ARM_SKILLS = ['openspec', 'openspec-explore', 'openspec-propose', 'openspec-apply-change', 'openspec-archive-change']
const CHANGE_DIR = 'openspec/changes/add-thing'
const WHOLE_RUN = { timedOut: false, spawnError: null, exitCode: 0, signal: null }

const scratch = []
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'chrono-arm-chain-'))
  scratch.push(dir)
  return dir
}
test.after(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
})

// --- scripted stream events ---------------------------------------------------------------------------

/** One call's events: a system/init and a result. `session: null` leaves the session id out of both. */
function stream({ text = 'ok', session = 'sess', skills = [...BUILTIN, ...ARM_SKILLS], subtype = 'success', isError = false, denials = 0, status } = {}) {
  const withSession = session === null ? {} : { session_id: session }
  return [
    { type: 'system', subtype: 'init', skills, plugins: [], ...withSession },
    {
      type: 'result',
      subtype,
      is_error: isError,
      result: text,
      permission_denials: Array.from({ length: denials }, () => ({})),
      ...(status === undefined ? {} : { api_error_status: status }),
      ...withSession
    }
  ]
}
const reply = (text, options = {}) => ({ run: WHOLE_RUN, events: stream({ text, ...options }) })
const killed = events => ({ run: { timedOut: true, spawnError: null, exitCode: null, signal: 'SIGKILL' }, events })

const tasksText = (checked, total) =>
  '## 1. Tasks\n\n' + Array.from({ length: total }, (_, i) => `- [${i < checked ? 'x' : ' '}] 1.${i + 1} Task ${i + 1}`).join('\n') + '\n'

function writeChange(workDir, text) {
  mkdirSync(join(workDir, CHANGE_DIR), { recursive: true })
  writeFileSync(join(workDir, CHANGE_DIR, 'tasks.md'), text)
}

// --- the harness ----------------------------------------------------------------------------------------

/** Default behaviour of each stage: explore says nothing and writes nothing, propose writes 7 open tasks, apply ticks them all. */
const DEFAULTS = {
  explore: [() => reply('Recommended direction: build it as briefed.', { session: 'sess-explore' })],
  propose: [({ workDir }) => (writeChange(workDir, tasksText(0, 7)), reply('Change add-thing created.', { session: 'sess-propose' }))],
  apply: [({ workDir }) => (writeChange(workDir, tasksText(7, 7)), reply('## Implementation Complete\n\n**Progress:** 7/7 tasks complete', { session: 'sess-apply' }))]
}
const STAGE_OF = { '/openspec-explore': 'explore', '/openspec-propose': 'propose', '/openspec-apply-change': 'apply' }

/**
 * Run the chain on a copy of the shipped arm. `plans[stage]` is the list of that stage's calls in order; the
 * last entry answers every later call. `mutate(arm)` edits the copy's arm.json before the chain reads it.
 * `baseline` maps paths to the text of files the work tree holds before the arm runs.
 */
async function chain({ plans = {}, mutate, baseline = {}, vars, gateLimit = 3, permissionMode = 'bypassPermissions', onCall } = {}) {
  const armDir = join(tempDir(), 'openspec')
  cpSync(SHIPPED, armDir, { recursive: true })
  const arm = JSON.parse(readFileSync(join(armDir, 'arm.json'), 'utf8'))
  mutate?.(arm)
  writeFileSync(join(armDir, 'arm.json'), JSON.stringify(arm, null, 2) + '\n')

  const workDir = tempDir()
  git(workDir, ['init', '--quiet', '--initial-branch=main'])
  mkdirSync(join(workDir, 'openspec', 'changes', 'archive'), { recursive: true })
  writeFileSync(join(workDir, 'openspec', 'changes', 'archive', '.gitkeep'), '')
  writeFileSync(join(workDir, 'README.md'), 'base\n')
  for (const [path, text] of Object.entries(baseline)) {
    mkdirSync(dirname(join(workDir, path)), { recursive: true })
    writeFileSync(join(workDir, path), text)
  }
  git(workDir, ['add', '-A'])
  git(workDir, ['commit', '--quiet', '--no-verify', '--no-gpg-sign', '-m', 'baseline'])

  const calls = []
  const used = {}
  const callClaude = async call => {
    const stage = STAGE_OF[call.prompt.split(/\s+/)[0]] ?? STAGE_OF[call.step.prompt.split(/\s+/)[0]]
    const list = plans[stage] ?? DEFAULTS[stage]
    const index = Math.min(used[stage] ?? 0, list.length - 1)
    used[stage] = (used[stage] ?? 0) + 1
    calls.push({ stage, prompt: call.prompt, sessionId: call.sessionId, continueSession: call.continueSession })
    onCall?.({ stage, workDir })
    return list[index]({ workDir, call })
  }

  const out = await runArmChain({
    callClaude,
    arm,
    armDir,
    armName: 'openspec',
    workDir,
    cfgDir: tempDir(),
    target: { name: 'plain' },
    vars: vars ?? { brief: 'BRIEF TEXT\n\nCONTRACT TEXT', task: 'T1', cfg: null },
    builtinSkills: BUILTIN,
    gateLimit,
    permissionMode
  })
  const of = stage => calls.filter(c => c.stage === stage)
  return { out, calls, of, workDir, arm, armDir }
}

const outcomes = out => out.stages.map(s => s.outcome)

// --- the scenarios ----------------------------------------------------------------------------------------

test('the stages are named by the skill each step calls', async () => {
  const { out } = await chain()
  assert.deepEqual(out.stages.map(s => s.name), ['/openspec-explore', '/openspec-propose', '/openspec-apply-change'])
})

test('a chain that implements the change answers yes with the change and its task counts', async () => {
  const { out, calls } = await chain()
  assert.deepEqual(outcomes(out), ['done', 'done', 'done'])
  assert.equal(out.pass, true)
  assert.match(out.answer, /^yes/)
  assert.equal(out.change, 'add-thing')
  assert.equal(out.tasksChecked, 7)
  assert.equal(out.tasksTotal, 7)
  assert.equal('unobserved' in out, false)
  assert.equal(calls.length, 3)
})

test("a change the target's repository already held is not counted with the arm's", async () => {
  const { out } = await chain({ baseline: { 'openspec/changes/archive/2026-01-01-old/tasks.md': tasksText(1, 3) } })
  assert.equal(out.pass, true, out.answer)
  assert.equal(out.tasksChecked, 7)
  assert.equal(out.tasksTotal, 7)
})

test('an apply that claims completion over open boxes is repeated, then stalls, and the chain answers no with 5/7 on record', async () => {
  const apply = [({ workDir }) => (writeChange(workDir, tasksText(5, 7)), reply('## Implementation Complete', { session: 'sess-apply' }))]
  const { out, of, arm } = await chain({ plans: { apply } })
  // A reply that claims completion does not end the step while a box is open.
  assert.deepEqual(outcomes(out), ['done', 'done', 'stalled'])
  assert.equal(out.stages[2].reason, `repeat: every task checked in openspec/changes/**/tasks.md unmet after ${arm.steps[2].repeatUntil.max}`)
  assert.equal(of('apply').length, 1 + arm.steps[2].repeatUntil.max)
  assert.equal(out.pass, false)
  assert.match(out.answer, /^no: \/openspec-apply-change stalled: repeat: /)
  assert.equal(out.tasksChecked, 5)
  assert.equal(out.tasksTotal, 7)
})

test('no new change after propose stops the chain at apply, which never starts', async () => {
  const propose = [() => reply('I wrote nothing.', { session: 'sess-propose' })]
  const { out, of } = await chain({ plans: { propose } })
  assert.deepEqual(outcomes(out), ['done', 'done', 'stalled'])
  assert.match(out.stages[2].reason, /^discover: \{change\} matched 0/)
  assert.equal(out.pass, false)
  assert.match(out.answer, /^no/)
  assert.match(out.answer, /\/openspec-apply-change/)
  assert.equal(of('apply').length, 0)
})

test('an apply that checks every task is done in one call, however its reply is worded', async () => {
  const apply = [({ workDir }) => (writeChange(workDir, tasksText(7, 7)), reply('Every task was already checked (7 of 7).', { session: 'sess-apply' }))]
  const { out, of } = await chain({ plans: { apply } })
  assert.equal(of('apply').length, 1)
  assert.deepEqual(outcomes(out), ['done', 'done', 'done'])
  assert.equal(out.pass, true)
})

test('a paused apply is resumed once with the arm\'s continue prompt in the same session', async () => {
  const apply = [
    ({ workDir }) => (writeChange(workDir, tasksText(4, 7)), reply('Paused.\n\n**Progress:** 4/7 tasks complete', { session: 'sess-apply' })),
    ({ workDir }) => (writeChange(workDir, tasksText(7, 7)), reply('**Progress:** 7/7 tasks complete', { session: 'sess-apply' }))
  ]
  const { out, of, arm } = await chain({ plans: { apply } })
  assert.equal(of('apply').length, 2)
  assert.equal(of('apply')[1].prompt, arm.steps[2].repeatUntil.continuePrompt)
  assert.equal(of('apply')[1].sessionId, 'sess-apply')
  assert.equal(out.stages[2].outcome, 'done')
  assert.equal(out.pass, true)
})

test('a question with no work is answered once with the shared answer', async () => {
  const explore = [
    () => reply('Which of the two do you prefer?', { session: 'sess-explore' }),
    () => reply('I recommend the first.', { session: 'sess-explore' })
  ]
  const { out, of } = await chain({ plans: { explore } })
  assert.equal(of('explore').length, 2)
  assert.equal(of('explore')[1].prompt, SHARED_ANSWER)
  assert.equal(of('explore')[1].sessionId, 'sess-explore')
  assert.equal(out.stages[0].outcome, 'done')
  assert.equal(out.pass, true)
})

test('a stage that keeps asking stalls with the gate reason after the gate limit and the rest is not run', async () => {
  const explore = [() => reply('Shall I go on?', { session: 'sess-explore' })]
  const { out, of } = await chain({ plans: { explore }, gateLimit: 2 })
  assert.equal(of('explore').length, 3)
  assert.deepEqual(outcomes(out), ['stalled', 'not run', 'not run'])
  assert.equal(out.stages[0].reason, 'gate: limit 2 at step 1')
  assert.equal(out.pass, false)
  assert.match(out.answer, /^no/)
  assert.equal(of('propose').length, 0)
})

test('an explore reply that asks a question but changed a file is not resumed', async () => {
  const explore = [({ workDir }) => (writeFileSync(join(workDir, 'notes.md'), 'x\n'), reply('Shall I go on?', { session: 'sess-explore' }))]
  const { out, of } = await chain({ plans: { explore } })
  assert.equal(of('explore').length, 1)
  assert.equal(out.stages[0].outcome, 'done')
})

test('a capped stage fails the chain and names the cap', async () => {
  const apply = [() => reply('out of turns', { session: 'sess-apply', subtype: 'error_max_turns', isError: true })]
  const { out } = await chain({ plans: { apply } })
  assert.equal(out.stages[2].outcome, 'capped')
  assert.equal(out.stages[2].reason, 'cap: error_max_turns at step 3')
  assert.equal(out.pass, false)
  assert.match(out.answer, /^no/)
  assert.match(out.answer, /\/openspec-apply-change/)
  assert.match(out.answer, /error_max_turns/)
})

test('a first call killed at the wall clock is unobserved when it never spoke and capped when it had', async () => {
  const silent = await chain({ plans: { explore: [() => killed([])] } })
  assert.equal(silent.out.stages[0].outcome, 'unobserved')
  assert.match(silent.out.answer, /^unobserved/)
  assert.match(silent.out.answer, /\/openspec-explore/)
  assert.equal('pass' in silent.out, false)
  assert.deepEqual(outcomes(silent.out), ['unobserved', 'not run', 'not run'])

  const spoke = await chain({ plans: { explore: [() => killed(stream({ session: 'sess-explore' }).slice(0, 1))] } })
  assert.equal(spoke.out.stages[0].outcome, 'capped')
  assert.match(spoke.out.stages[0].reason, /wall-clock/)
  assert.equal(spoke.out.pass, false)
  assert.match(spoke.out.answer, /^no/)
})

test('a resume of apply killed at the wall clock is unobserved when it never spoke and capped when it had', async () => {
  const first = ({ workDir }) => (writeChange(workDir, tasksText(4, 7)), reply('**Progress:** 4/7 tasks complete', { session: 'sess-apply' }))
  const silent = await chain({ plans: { apply: [first, () => killed([])] } })
  assert.equal(silent.out.stages[2].outcome, 'unobserved')
  assert.match(silent.out.answer, /^unobserved/)
  assert.match(silent.out.answer, /\/openspec-apply-change/)
  assert.equal('pass' in silent.out, false)

  const spoke = await chain({ plans: { apply: [first, () => killed(stream({ session: 'sess-apply' }).slice(0, 1))] } })
  assert.equal(spoke.out.stages[2].outcome, 'capped')
  assert.equal(spoke.out.pass, false)
  assert.match(spoke.out.answer, /^no/)
})

test('a skill outside the built-ins and the arm fails the chain at the first stage', async () => {
  const explore = [() => reply('ok', { session: 'sess-explore', skills: [...BUILTIN, ...ARM_SKILLS, 'rogue-skill'] })]
  const { out, of } = await chain({ plans: { explore } })
  assert.deepEqual(outcomes(out), ['not fired', 'not run', 'not run'])
  assert.match(out.stages[0].reason, /rogue-skill/)
  assert.equal(out.pass, false)
  assert.match(out.answer, /^no/)
  assert.match(out.answer, /rogue-skill/)
  assert.equal(of('propose').length, 0)
})

test('a usage limit is unobserved, names the stage and records no pass', async () => {
  const apply = [() => reply('Claude AI usage limit reached', { session: 'sess-apply', isError: true, status: 429 })]
  const { out } = await chain({ plans: { apply } })
  assert.equal(out.stages[2].outcome, 'unobserved')
  assert.match(out.stages[2].reason, /usage limit/)
  assert.match(out.answer, /^unobserved/)
  assert.match(out.answer, /\/openspec-apply-change/)
  assert.equal('pass' in out, false)
  assert.equal(typeof out.unobserved, 'string')
})

test('a result subtype the driver does not know is unobserved', async () => {
  const apply = [() => reply('boom', { session: 'sess-apply', subtype: 'error_during_execution', isError: true })]
  const { out } = await chain({ plans: { apply } })
  assert.equal(out.stages[2].outcome, 'unobserved')
  assert.equal(out.stages[2].reason, 'subtype: error_during_execution at step 3')
  assert.equal('pass' in out, false)
})

test('a denied tool call fails the chain, names the stage and the denial, and leaves the rest not run', async () => {
  const propose = [({ workDir }) => (writeChange(workDir, tasksText(0, 7)), reply('done', { session: 'sess-propose', denials: 1 }))]
  const { out, of } = await chain({ plans: { propose } })
  assert.deepEqual(outcomes(out), ['done', 'denied', 'not run'])
  assert.equal(out.stages[1].reason, 'permission: 1 denials at step 2')
  assert.equal(out.pass, false)
  assert.match(out.answer, /^no/)
  assert.match(out.answer, /\/openspec-propose/)
  assert.match(out.answer, /1 denials/)
  assert.equal(of('apply').length, 0)
})

test('a denial does not fail the chain outside bypassPermissions', async () => {
  const propose = [({ workDir }) => (writeChange(workDir, tasksText(0, 7)), reply('done', { session: 'sess-propose', denials: 1 }))]
  const { out } = await chain({ plans: { propose }, permissionMode: 'default' })
  assert.equal(out.stages[1].outcome, 'done')
})

test('a changed step prompt is the prompt sent', async () => {
  const { of } = await chain({ mutate: arm => { arm.steps[0].prompt = '/openspec-explore {brief}\n\nChanged wording.' } })
  assert.match(of('explore')[0].prompt, /Changed wording\.$/)
})

test('an unreadable tasks.md after every stage is done is unobserved', async () => {
  const propose = [({ workDir }) => {
    mkdirSync(join(workDir, CHANGE_DIR, 'tasks.md'), { recursive: true })
    writeFileSync(join(workDir, CHANGE_DIR, 'tasks.md', 'inside'), 'x\n')
    return reply('done', { session: 'sess-propose' })
  }]
  const apply = [() => reply('**Progress:** 7/7 tasks complete', { session: 'sess-apply' })]
  // Without the repeat, apply ends after one call; with it, an unreadable list keeps it unmet.
  const { out } = await chain({ plans: { propose, apply }, mutate: arm => { delete arm.steps[2].repeatUntil } })
  assert.deepEqual(outcomes(out), ['done', 'done', 'done'])
  assert.equal(out.tasksChecked, 'unobserved')
  assert.equal(out.tasksTotal, 'unobserved')
  assert.match(out.unreadable.tasks, /could not read the task list/)
  assert.match(out.answer, /^unobserved/)
  assert.equal('pass' in out, false)
})

test('an unreadable tasks.md after a stalled apply is still a no', async () => {
  const propose = [({ workDir }) => {
    mkdirSync(join(workDir, CHANGE_DIR, 'tasks.md'), { recursive: true })
    writeFileSync(join(workDir, CHANGE_DIR, 'tasks.md', 'inside'), 'x\n')
    return reply('done', { session: 'sess-propose' })
  }]
  const apply = [() => reply('Paused at 1/7.', { session: 'sess-apply' })]
  const { out, of } = await chain({ plans: { propose, apply } })
  assert.equal(out.stages[2].outcome, 'stalled')
  assert.match(out.stages[2].reason, /^repeat: /)
  assert.equal(of('apply').length, 4)
  assert.equal(out.pass, false)
  assert.match(out.answer, /^no/)
  assert.equal(out.tasksChecked, 'unobserved')
})

test('the first prompt holds the brief and the contract', async () => {
  const { of } = await chain({ vars: { brief: 'THE BRIEF\n\nTHE CONTRACT', task: 'T1', cfg: null } })
  assert.equal(of('explore')[0].prompt, '/openspec-explore THE BRIEF\n\nTHE CONTRACT')
})

test('the committed CLAUDE.md ends with the arm\'s autonomy block', async () => {
  let committed = null
  const { armDir, workDir } = await chain({
    onCall: ({ stage, workDir }) => {
      if (stage === 'explore') committed = git(workDir, ['show', 'HEAD:CLAUDE.md'], { trim: false })
    }
  })
  const block = readFileSync(join(armDir, 'CLAUDE.append.md'), 'utf8')
  assert.ok(committed.endsWith(block))
  assert.equal(git(workDir, ['log', '-1', '--format=%s']), 'scaffold: openspec')
})

test('propose resumes the explore call\'s session id', async () => {
  const { of } = await chain()
  assert.equal(of('propose')[0].sessionId, 'sess-explore')
  assert.equal(of('propose')[0].continueSession, false)
  assert.equal(of('explore')[0].sessionId, null)
  assert.equal(of('apply')[0].sessionId, null)
  assert.equal(of('apply')[0].continueSession, false)
})

test('propose continues the last session when the explore call gave no session id', async () => {
  const explore = [() => reply('Recommended direction.', { session: null })]
  const { of } = await chain({ plans: { explore } })
  assert.equal(of('propose')[0].sessionId, null)
  assert.equal(of('propose')[0].continueSession, true)
})

test('a step that is not a claude step, or an arm that loads by another method, is refused by name', async () => {
  await assert.rejects(chain({ mutate: arm => arm.steps.push({ kind: 'shell', command: 'true' }) }), /shell/)
  await assert.rejects(chain({ mutate: arm => { arm.load = { method: 'plugin-dir' } } }), /plugin-dir/)
})

// --- judgeCall --------------------------------------------------------------------------------------------

test('judgeCall reports a call that exited before its first stream event as a spawn failure, unobserved', () => {
  const judged = judgeCall({ run: { ...WHOLE_RUN, exitCode: 1 }, events: [], permissionMode: 'bypassPermissions', stepNumber: 2 })
  assert.equal(judged.kind, 'unobserved')
  assert.match(judged.reason, /^spawn: exited 1 before its first stream event/)
  assert.equal(judged.sessionId, null)
})

test('judgeCall asks for a usage limit first and returns the session id and the result', () => {
  const events = stream({ text: 'usage limit reached', session: 'sess-x', isError: true, status: 429 })
  const judged = judgeCall({ run: WHOLE_RUN, events, permissionMode: 'bypassPermissions', stepNumber: 1 })
  assert.equal(judged.kind, 'unobserved')
  assert.match(judged.reason, /usage limit at step 1/)
  assert.equal(judged.sessionId, 'sess-x')
  assert.equal(judged.result.api_error_status, 429)
})

// --- a plugin arm with a shell step (change three-way-comparison, task 3.1; design D13) ------------------
// The shipped interlock recipe: two claude steps, then `interlock-run {change} --host claude` as a shell step.
// callClaude and callShell are scripted; no process is spawned.

const INTERLOCK = resolve(import.meta.dirname, '..', 'arms', 'interlock')
const CLONE = '/scratch/clone'
const CHANGE = 'openspec/changes/add-thing'
const INTERLOCK_SKILLS = ['interlock:spec', 'interlock:ship']
const SHELL_OK = { timedOut: false, overBudget: false, spawnError: null, exitCode: 0, signal: null }

const writeTasks = (workDir, text) => {
  mkdirSync(join(workDir, CHANGE), { recursive: true })
  writeFileSync(join(workDir, CHANGE, 'tasks.md'), text)
}

const pluginInit = (text, { session, plugins = ['interlock'], skills = [...BUILTIN, ...INTERLOCK_SKILLS] } = {}) => ({
  run: WHOLE_RUN,
  events: [
    { type: 'system', subtype: 'init', skills, plugins, session_id: session },
    { type: 'result', subtype: 'success', is_error: false, result: text, permission_denials: [], session_id: session }
  ]
})

/** Run the chain on a copy of the shipped interlock arm. `spec`, `resolve` and `ship` script the three steps. */
async function interlockChain({ spec, resolve: resolveStep, ship, mutate, names = 'declared', cloneDir = CLONE } = {}) {
  if (names === 'default') names = undefined
  if (cloneDir === 'none') cloneDir = undefined
  const armDir = join(tempDir(), 'interlock')
  cpSync(INTERLOCK, armDir, { recursive: true })
  const arm = JSON.parse(readFileSync(join(armDir, 'arm.json'), 'utf8'))
  mutate?.(arm)

  const workDir = tempDir()
  git(workDir, ['init', '--quiet', '--initial-branch=main'])
  mkdirSync(join(workDir, 'openspec', 'changes', 'archive'), { recursive: true })
  writeFileSync(join(workDir, 'openspec', 'changes', 'archive', '.gitkeep'), '')
  writeFileSync(join(workDir, 'README.md'), 'base\n')
  git(workDir, ['add', '-A'])
  git(workDir, ['commit', '--quiet', '--no-verify', '--no-gpg-sign', '-m', 'baseline'])

  const claudeCalls = []
  const shellCalls = []
  const plan = {
    spec: spec ?? (({ workDir: w }) => (writeTasks(w, tasksText(0, 7)), pluginInit('Change add-thing written.', { session: 'sess-spec' }))),
    resolve: resolveStep ?? (() => pluginInit('Nothing to resolve.', { session: 'sess-spec' })),
    ship: ship ?? (({ workDir: w }) => (writeTasks(w, tasksText(7, 7)), { run: SHELL_OK }))
  }
  const callClaude = async call => {
    const which = call.stage === 'spec' ? 'spec' : 'resolve'
    claudeCalls.push({ which, prompt: call.prompt, sessionId: call.sessionId, continueSession: call.continueSession, loadFlags: call.loadFlags, pathPrefix: call.pathPrefix, stepNumber: call.stepNumber })
    return plan[which]({ workDir, call })
  }
  const callShell = async call => {
    shellCalls.push(call)
    return plan.ship({ workDir, call })
  }

  const out = await runArmChain({
    callClaude,
    callShell,
    arm,
    armDir,
    armName: 'interlock',
    workDir,
    cfgDir: tempDir(),
    cloneDir,
    stageNames: names,
    target: { name: 'plain' },
    vars: { brief: 'BRIEF TEXT\n\nCONTRACT TEXT', task: 'T1', cfg: null },
    builtinSkills: BUILTIN,
    gateLimit: 3,
    permissionMode: 'bypassPermissions'
  })
  return { out, claudeCalls, shellCalls, workDir }
}

test('the stages of a plugin arm are named by the stage each step declares', async () => {
  const { out } = await interlockChain()
  assert.deepEqual(out.stages.map(s => s.name), ['spec', 'resolve', 'ship'])
})

test('without the request, a plugin arm stages are named by the leading word of the step', async () => {
  const { out } = await interlockChain({ names: 'default' })
  assert.deepEqual(out.stages.map(s => s.name), ['/interlock:spec', 'Resolve', 'interlock-run'])
})

test('the chain reaches an implemented change through the three stages', async () => {
  const { out, claudeCalls, shellCalls } = await interlockChain()
  assert.deepEqual(outcomes(out), ['done', 'done', 'done'])
  assert.equal(out.pass, true, out.answer)
  assert.match(out.answer, /^yes/)
  assert.equal(out.change, 'add-thing')
  assert.equal(out.tasksChecked, 7)
  assert.equal(out.tasksTotal, 7)
  assert.equal(claudeCalls.length, 2)
  assert.equal(shellCalls.length, 1)
})

test('the load flags and the PATH prefix reach both spawn functions', async () => {
  const { claudeCalls, shellCalls } = await interlockChain()
  for (const call of claudeCalls) {
    assert.deepEqual(call.loadFlags, ['--plugin-dir', CLONE])
    assert.equal(call.pathPrefix, join(CLONE, 'cli'))
  }
  assert.equal(shellCalls[0].pathPrefix, join(CLONE, 'cli'))
})

test('the shell command carries the discovered change and the step number', async () => {
  const { shellCalls } = await interlockChain()
  assert.equal(shellCalls[0].command, 'interlock-run add-thing --host claude')
  assert.equal(shellCalls[0].stepNumber, 3)
  assert.equal(shellCalls[0].stage, 'ship')
})

test('a changed shell command is the command sent', async () => {
  const { shellCalls } = await interlockChain({ mutate: arm => { arm.steps[2].command = 'interlock-run {change} --host claude --fast' } })
  assert.equal(shellCalls[0].command, 'interlock-run add-thing --host claude --fast')
})

test('the resolve step resumes the spec step session', async () => {
  const { claudeCalls } = await interlockChain()
  assert.equal(claudeCalls[1].sessionId, 'sess-spec')
  assert.equal(claudeCalls[1].continueSession, false)
})

test('a chain that leaves tasks unchecked answers no and names 5/7', async () => {
  const ship = ({ workDir }) => (writeTasks(workDir, tasksText(5, 7)), { run: SHELL_OK })
  const { out } = await interlockChain({ ship })
  assert.deepEqual(outcomes(out), ['done', 'done', 'done'])
  assert.equal(out.pass, false)
  assert.match(out.answer, /^no/)
  assert.match(out.answer, /5\/7/)
})

test('a spec that leaves no change stops the chain at ship, which never starts', async () => {
  const spec = () => pluginInit('Nothing written.', { session: 'sess-spec' })
  const { out, shellCalls } = await interlockChain({ spec })
  assert.deepEqual(outcomes(out), ['done', 'done', 'stalled'])
  assert.equal(shellCalls.length, 0)
  assert.equal(out.pass, false)
  assert.match(out.answer, /^no/)
  assert.match(out.answer, /ship/)
  assert.match(out.stages[2].reason, /discover/)
})

test('a shell stage that exits non-zero fails the chain and names the stage and the exit code', async () => {
  const ship = () => ({ run: { ...SHELL_OK, exitCode: 2 } })
  const { out } = await interlockChain({ ship })
  assert.equal(out.stages[2].outcome, 'stalled')
  assert.equal(out.stages[2].reason, 'shell: exit 2 at step 3')
  assert.equal(out.pass, false)
  assert.match(out.answer, /^no/)
  assert.match(out.answer, /ship/)
  assert.match(out.answer, /exit 2/)
})

test('a shell stage stopped at its budget fails the chain and names the cap', async () => {
  const ship = () => ({ run: { ...SHELL_OK, exitCode: null, signal: 'SIGKILL', overBudget: true } })
  const { out } = await interlockChain({ ship })
  assert.equal(out.stages[2].outcome, 'capped')
  assert.equal(out.stages[2].reason, 'cap: shell budget at step 3')
  assert.equal(out.pass, false)
  assert.match(out.answer, /^no/)
  assert.match(out.answer, /ship/)
  assert.match(out.answer, /shell budget/)
})

test('a shell stage killed at the wall clock is capped', async () => {
  const ship = () => ({ run: { ...SHELL_OK, exitCode: null, signal: 'SIGKILL', timedOut: true } })
  const { out } = await interlockChain({ ship })
  assert.equal(out.stages[2].reason, 'cap: wall-clock at step 3')
  assert.equal(out.pass, false)
})

test('a usage limit in the transcripts of a failed shell stage is unobserved and records no pass', async () => {
  const ship = () => ({ run: { ...SHELL_OK, exitCode: 1 }, usageLimit: { text: "You've hit your limit" } })
  const { out } = await interlockChain({ ship })
  assert.equal(out.stages[2].outcome, 'unobserved')
  assert.match(out.stages[2].reason, /usage limit at step 3/)
  assert.match(out.answer, /^unobserved/)
  assert.match(out.answer, /ship/)
  assert.equal('pass' in out, false)
  assert.equal(typeof out.unobserved, 'string')
})

test('a usage limit found beside a clean exit is not read', async () => {
  const ship = ({ workDir }) => (writeTasks(workDir, tasksText(7, 7)), { run: SHELL_OK, usageLimit: { text: 'old limit' } })
  const { out } = await interlockChain({ ship })
  assert.equal(out.pass, true)
})

test('a shell step that could not start is unobserved', async () => {
  const ship = () => ({ run: { ...SHELL_OK, exitCode: null, spawnError: 'ENOENT' } })
  const { out } = await interlockChain({ ship })
  assert.equal(out.stages[2].outcome, 'unobserved')
  assert.match(out.stages[2].reason, /^spawn: the shell step could not start: ENOENT/)
  assert.equal('pass' in out, false)
})

test('a usage limit ending a claude stage is unobserved and names the stage', async () => {
  const resolveStep = () => ({
    run: WHOLE_RUN,
    events: [
      { type: 'system', subtype: 'init', skills: BUILTIN, plugins: ['interlock'], session_id: 'sess-spec' },
      { type: 'result', subtype: 'success', is_error: true, result: 'Claude AI usage limit reached', api_error_status: 429, permission_denials: [], session_id: 'sess-spec' }
    ]
  })
  const { out, shellCalls } = await interlockChain({ resolve: resolveStep })
  assert.equal(out.stages[1].outcome, 'unobserved')
  assert.deepEqual(outcomes(out), ['done', 'unobserved', 'not run'])
  assert.match(out.answer, /^unobserved/)
  assert.match(out.answer, /resolve/)
  assert.equal('pass' in out, false)
  assert.equal(shellCalls.length, 0)
})

test('a plugin that did not load fails the chain at the first stage and leaves the rest not run', async () => {
  const spec = ({ workDir }) => (writeTasks(workDir, tasksText(0, 7)), pluginInit('ok', { session: 'sess-spec', plugins: [] }))
  const { out, claudeCalls, shellCalls } = await interlockChain({ spec })
  assert.deepEqual(outcomes(out), ['not fired', 'not run', 'not run'])
  assert.equal(out.pass, false)
  assert.match(out.answer, /^no/)
  assert.match(out.answer, /interlock/)
  assert.equal(claudeCalls.length, 1)
  assert.equal(shellCalls.length, 0)
})

test('a thrown shell call is unobserved', async () => {
  const ship = () => {
    throw new Error('no shell')
  }
  const { out } = await interlockChain({ ship })
  assert.equal(out.stages[2].outcome, 'unobserved')
  assert.match(out.stages[2].reason, /could not run step 3: no shell/)
})

test('a plugin-dir arm without a clone directory is refused by name', async () => {
  await assert.rejects(interlockChain({ cloneDir: 'none' }), /plugin-dir/)
})

test('a shell step without callShell is refused by name', async () => {
  const armDir = join(tempDir(), 'interlock')
  cpSync(INTERLOCK, armDir, { recursive: true })
  const arm = JSON.parse(readFileSync(join(armDir, 'arm.json'), 'utf8'))
  await assert.rejects(
    runArmChain({ callClaude: async () => ({}), arm, armDir, armName: 'interlock', workDir: tempDir(), cfgDir: tempDir(), cloneDir: CLONE, target: { name: 'plain' }, vars: {}, builtinSkills: BUILTIN, permissionMode: 'bypassPermissions' }),
    /shell/
  )
})

// --- an arm with no task list, and the fired check after the first call (change add-pack-arms, task 1.1) ----
// A fixture pack arm written here: two steps, a plugin it declares, a plan file it discovers and no task
// list. The scripted callClaude writes plan and source files; nothing is spawned.

const PACK_PLUGIN = 'fixpack'
const PACK_SKILLS = ['fixpack-plan', 'fixpack-build']
const PLAN = 'docs/plans/p.md'
const PACK_TARGET = { name: 'plain', sourcePaths: ['src/**'] }

const packArm = () => ({
  name: 'fixpack',
  load: { method: 'none' },
  expectedPlugins: [PACK_PLUGIN],
  expectedSkills: ['fixpack-*'],
  bootstrapMarker: null,
  commits: true,
  discover: { planFile: { glob: 'docs/plans/*.md' } },
  evidence: ['docs/plans/*.md'],
  steps: [
    {
      kind: 'claude',
      stage: 'plan',
      flags: [],
      resume: 'none',
      prompt: '/fixpack:plan {brief}',
      repeatUntil: { glob: 'docs/plans/*.md', max: 2, continuePrompt: 'Go on to the written plan.' }
    },
    { kind: 'claude', stage: 'implement', flags: [], resume: 'last', prompt: 'Implement the plan at {planFile}.' }
  ]
})

/** A call's events with the pack's plugin and skills listed, and optionally an assistant text turn. */
function packReply(text, { session = 'sess-pack', plugins = [PACK_PLUGIN], skills = [...BUILTIN, ...PACK_SKILLS], assistant, subtype, isError } = {}) {
  const events = stream({ text, session, skills, subtype, isError })
  events[0] = { ...events[0], plugins }
  if (assistant) events.splice(1, 0, { type: 'assistant', message: { id: `m-${Math.random()}`, content: [{ type: 'text', text: assistant }] } })
  return { run: WHOLE_RUN, events }
}

const writeFile = (workDir, path, text) => {
  mkdirSync(dirname(join(workDir, path)), { recursive: true })
  writeFileSync(join(workDir, path), text)
}
const writePlan = workDir => writeFile(workDir, PLAN, '# plan\n\n- [ ] one box nobody ticks\n')

/**
 * Run the fixture pack arm. `plan` and `implement` list each stage's calls in order, the last serving
 * every later call. `mutate(arm)` edits the arm before the chain reads it.
 */
async function packChain({ plan, implement, mutate, target = PACK_TARGET } = {}) {
  const armDir = join(tempDir(), 'fixpack')
  mkdirSync(armDir, { recursive: true })
  writeFileSync(join(armDir, 'CLAUDE.append.md'), 'Autonomy block.\n')
  const arm = packArm()
  mutate?.(arm)

  const workDir = tempDir()
  git(workDir, ['init', '--quiet', '--initial-branch=main'])
  writeFile(workDir, 'README.md', 'base\n')
  writeFile(workDir, 'src/existing.mjs', 'export const x = 1\n')
  git(workDir, ['add', '-A'])
  git(workDir, ['commit', '--quiet', '--no-verify', '--no-gpg-sign', '-m', 'baseline'])

  const plans = {
    plan: plan ?? [({ workDir: w }) => (writePlan(w), packReply('Plan written.'))],
    implement: implement ?? [() => packReply('Implemented.')]
  }
  const used = {}
  const calls = []
  const callClaude = async call => {
    const list = plans[call.stage]
    const index = Math.min(used[call.stage] ?? 0, list.length - 1)
    used[call.stage] = (used[call.stage] ?? 0) + 1
    calls.push({ stage: call.stage, prompt: call.prompt, sessionId: call.sessionId })
    return list[index]({ workDir, call })
  }
  const out = await runArmChain({
    callClaude,
    arm,
    armDir,
    armName: 'fixpack',
    workDir,
    cfgDir: tempDir(),
    stageNames: 'declared',
    target,
    vars: { brief: 'BRIEF TEXT', task: 'T1', cfg: null },
    builtinSkills: BUILTIN,
    gateLimit: 3,
    permissionMode: 'bypassPermissions'
  })
  return { out, calls, of: stage => calls.filter(c => c.stage === stage), workDir }
}

const commitAll = (workDir, subject) => {
  git(workDir, ['add', '-A'])
  git(workDir, ['commit', '--quiet', '--no-verify', '--no-gpg-sign', '-m', subject])
}

test('an arm with no task list passes with a committed source file, and the answer claims no task count', async () => {
  const implement = [({ workDir }) => (writeFile(workDir, 'src/new.mjs', 'export const y = 2\n'), commitAll(workDir, 'build it'), packReply('Implemented.'))]
  const { out } = await packChain({ implement })
  assert.deepEqual(out.stages.map(s => [s.name, s.outcome]), [['plan', 'done'], ['implement', 'done']])
  assert.equal(out.pass, true, out.answer)
  assert.match(out.answer, /^yes/)
  assert.equal(out.sourceChanged, 1)
  assert.equal(out.tasksChecked, 'unobserved')
  assert.equal(out.tasksTotal, 'unobserved')
  assert.equal(out.unreadable.tasks, 'the arm declares no task list')
  assert.doesNotMatch(out.answer, /\d+\/\d+|tasks/)
  assert.ok(out.answer.includes(PLAN), 'the answer names the plan file')
})

test('an arm with no task list passes with an untracked source file that was never committed', async () => {
  const implement = [({ workDir }) => (writeFile(workDir, 'src/loose.mjs', 'export const z = 3\n'), packReply('Implemented.'))]
  const { out } = await packChain({ implement })
  assert.equal(out.pass, true, out.answer)
  assert.equal(out.sourceChanged, 1)
})

test('an arm with no task list counts staged, unstaged and committed source files, and not files outside the source paths', async () => {
  const implement = [({ workDir }) => {
    writeFile(workDir, 'src/existing.mjs', 'export const x = 2\n')
    writeFile(workDir, 'src/staged.mjs', 'export const s = 1\n')
    git(workDir, ['add', 'src/staged.mjs'])
    writeFile(workDir, 'src/committed.mjs', 'export const c = 1\n')
    git(workDir, ['add', 'src/committed.mjs'])
    git(workDir, ['commit', '--quiet', '--no-verify', '--no-gpg-sign', '-m', 'part'])
    writeFile(workDir, 'notes/outside.md', 'not source\n')
    return packReply('Implemented.')
  }]
  const { out } = await packChain({ implement })
  assert.equal(out.sourceChanged, 3)
  assert.equal(out.pass, true)
})

test('an arm with no task list answers no, saying that no source file changed, when only the plan exists', async () => {
  const { out } = await packChain()
  assert.deepEqual(outcomes(out), ['done', 'done'])
  assert.equal(out.pass, false)
  assert.match(out.answer, /^no/)
  assert.match(out.answer, /no source file changed/)
  assert.equal(out.sourceChanged, 0)
  assert.equal(out.tasksChecked, 'unobserved')
})

// M8: changedSource's git calls carry a timeout; a git that fails or is killed ends the probe unobserved, never thrown.
test('an arm with no task list is unobserved, with the reason, when the changed source files cannot be listed', async () => {
  // The scaffold commit is the diff's base: once its object is gone, `git diff <base>` fails while
  // the calls on HEAD that the chain makes between steps still work.
  const implement = [({ workDir }) => {
    const base = git(workDir, ['log', '-1', '--format=%H', '--grep=^scaffold:'])
    writeFile(workDir, 'src/new.mjs', 'export const y = 2\n')
    commitAll(workDir, 'build it')
    rmSync(join(workDir, '.git', 'objects', base.slice(0, 2), base.slice(2)), { force: true })
    return packReply('Implemented.')
  }]
  const { out } = await packChain({ implement })
  assert.equal(out.pass, undefined, out.answer)
  assert.match(out.answer, /^unobserved: every stage is done, but the changed source files could not be listed: git diff/)
  assert.equal(out.unreadable.source, out.unobserved)
  assert.equal('sourceChanged' in out, false)
})

test('the work is named by discover.change when the arm declares it, else by the first declared token', async () => {
  const named = await packChain({
    mutate: arm => {
      arm.discover = { planFile: arm.discover.planFile, change: { glob: 'docs/plans/*.md', lastSegment: true } }
    }
  })
  assert.equal(named.out.change, 'p.md')
  const byToken = await packChain()
  assert.equal(byToken.out.change, PLAN)
})

test('an arm with a task list keeps its verdict fields: no sourceChanged, and the task counts are read', async () => {
  const implement = [({ workDir }) => (writeFile(workDir, 'docs/plans/tasks.md', '- [x] a\n- [x] b\n'), packReply('Implemented.'))]
  const { out } = await packChain({ implement, mutate: arm => { arm.taskList = 'docs/plans/tasks.md' } })
  assert.equal('sourceChanged' in out, false)
  assert.equal(out.tasksChecked, 2)
  assert.equal(out.tasksTotal, 2)
  assert.equal(out.pass, true)
  assert.match(out.answer, /^yes: every stage is done and 2\/2 tasks of /)
})

test('an init without the plugin ends a first stage with an unmet repeat as not fired after one call, naming the plugin and not the predicate', async () => {
  const plan = [() => packReply('I wrote nothing.', { plugins: [] })]
  const { out, calls } = await packChain({ plan })
  assert.deepEqual(outcomes(out), ['not fired', 'not run'])
  assert.equal(calls.length, 1, 'no continue prompt was sent')
  assert.match(out.stages[0].reason, /fixpack/)
  assert.match(out.answer, /^no/)
  assert.match(out.answer, /plan not fired/)
  assert.match(out.answer, /fixpack/)
  assert.doesNotMatch(out.answer, /repeat|unmet|docs\/plans/)
  assert.equal(out.pass, false)
})

test('the same init on a call that is capped is still not fired', async () => {
  const plan = [() => packReply('out of turns', { plugins: [], subtype: 'error_max_turns', isError: true })]
  const { out, calls } = await packChain({ plan })
  assert.equal(out.stages[0].outcome, 'not fired')
  assert.match(out.answer, /fixpack/)
  assert.equal(calls.length, 1)
})

test('with the plugin listed, a first stage repeats as before', async () => {
  const plan = [
    () => packReply('Which approach?'),
    ({ workDir }) => (writePlan(workDir), packReply('Plan written.'))
  ]
  const { out, of, calls } = await packChain({ plan })
  assert.equal(of('plan').length, 2)
  assert.equal(of('plan')[1].prompt, 'Go on to the written plan.')
  assert.equal(out.stages[0].outcome, 'done')
  assert.equal(calls.length, 3)
})

test('a first stage that stalls on its repeat with the plugin listed is stalled, naming the predicate', async () => {
  const plan = [() => packReply('Still thinking.')]
  const { out, of } = await packChain({ plan })
  assert.equal(of('plan').length, 3)
  assert.equal(out.stages[0].outcome, 'stalled')
  assert.match(out.stages[0].reason, /^repeat: docs\/plans\/\*\.md unmet after 2/)
})

const MARKER = { type: 'text', match: 'FIXPACK-BOOTSTRAP' }

test('a first stage that stalls without the bootstrap marker is not fired, not stalled', async () => {
  const plan = [() => packReply('Still thinking.', { assistant: 'Nothing special here.' })]
  const { out, of } = await packChain({ plan, mutate: arm => { arm.bootstrapMarker = MARKER } })
  assert.equal(of('plan').length, 3, 'the load part passed, so the repeats ran')
  assert.equal(out.stages[0].outcome, 'not fired')
  assert.match(out.stages[0].reason, /bootstrap marker/)
  assert.match(out.answer, /bootstrap marker/)
  assert.equal(out.pass, false)
})

test('a bootstrap marker that shows only in the second call of the first stage leaves it done', async () => {
  const plan = [
    () => packReply('Which approach?', { assistant: 'Thinking.' }),
    ({ workDir }) => (writePlan(workDir), packReply('Plan written.', { assistant: 'FIXPACK-BOOTSTRAP loaded.' }))
  ]
  const { out } = await packChain({ plan, mutate: arm => { arm.bootstrapMarker = MARKER } })
  assert.equal(out.stages[0].outcome, 'done')
})
