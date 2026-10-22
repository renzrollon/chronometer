#!/usr/bin/env node
// Phase-zero probes (spec: phase-zero-probes; design "Phase 0 probes").
//
//   node bin/probe.mjs <probe|all> [--phase phase-0] [--probes-dir DIR] [--scratch-root DIR]
//                      [--snapshot DIR] [--stamp STAMP] [--max-turns N] [--max-budget-usd N]
//                      [--timeout-minutes N] [--keep]
//
// Probes: exit-plan-mode, plugin-slash, superpowers-bootstrap, speckit-mktemp, interlock-chain,
// and builtin-skills. Each one runs `claude -p` on the phase's pinned model and CLI, in the same
// isolation as a matrix run (a fresh git work directory copied from the baseline snapshot, a fresh
// CLAUDE_CONFIG_DIR, the clean child environment, --strict-mcp-config), and writes
//
//   probes/<probe>/<stamp>/verdict.json   { probe, stamp, answer, evidence[], stream[], ... }
//
// A probe exits 0 even when the answer is "no": that is a finding, not a failure. It exits 2 when
// the question could not be observed (setup failed, claude never started, the hang guard fired);
// its answer then starts with "unobserved", and probeGate does not accept such a verdict.
// `builtin-skills` also writes probes/builtin-skills.json = { cli, skills }.
//
// The money caps stay null (design D8). --max-turns, --max-budget-usd and --timeout-minutes are
// optional flags for a probe run by hand; without --timeout-minutes a 30 minute hang guard applies.
//
// Importing this module runs nothing.

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { runShellStep } from '../lib/claude-p.mjs'
import { cleanChildEnv, loginShellArgv } from '../lib/env.mjs'
import { assertBypassGuard, assertClaudeCli } from '../lib/phase.mjs'
import { assertScratchRootOutside, protectedRoots, realish } from '../lib/scratch.mjs'
import { dedupeByMessageId, findInit, parseStream } from '../lib/stream.mjs'
import { checkoutWorkBranch, createWorkDir, initBaseline } from '../lib/workdir.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_PHASE = 'phase-0'
const HANG_GUARD_MINUTES = 30
const EXCERPT_CHARS = 400

export const PROBE_IDS = Object.freeze(['exit-plan-mode', 'plugin-slash', 'superpowers-bootstrap', 'speckit-mktemp', 'interlock-chain'])
export const BUILTIN_SKILLS = 'builtin-skills'
export const ALL_PROBES = Object.freeze([...PROBE_IDS, BUILTIN_SKILLS])
export const UNOBSERVED = 'unobserved'

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const shq = text => `'${String(text).replace(/'/g, `'\\''`)}'`
const excerpt = (text, max = EXCERPT_CHARS) => {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max)}...` : flat
}
/** The last `result` event itself (lib/stream.mjs resultEnvelope wraps every field), or null. */
function lastResult(events) {
  let last = null
  for (const event of events) if (event && event.type === 'result') last = event
  return last
}
const nameOf = item => (typeof item === 'string' ? item : item?.name)

// ---------------------------------------------------------------------------------------------
// Reading a stream
// ---------------------------------------------------------------------------------------------

function assistantTexts(events) {
  const out = []
  for (const event of dedupeByMessageId(events)) {
    for (const block of event.message?.content ?? []) if (block?.type === 'text' && typeof block.text === 'string') out.push(block.text)
  }
  return out
}

function toolUses(events) {
  const out = []
  events.forEach((event, index) => {
    if (event?.type !== 'assistant') return
    for (const block of event.message?.content ?? []) {
      if (block?.type === 'tool_use') out.push({ index, id: block.id, name: block.name, input: block.input ?? {} })
    }
  })
  return out
}

function toolResults(events) {
  const out = new Map()
  for (const event of events) {
    if (event?.type !== 'user' || !Array.isArray(event.message?.content)) continue
    for (const block of event.message.content) {
      if (block?.type !== 'tool_result') continue
      const text = Array.isArray(block.content) ? block.content.map(part => part?.text ?? '').join('\n') : String(block.content ?? '')
      out.set(block.tool_use_id, { isError: block.is_error === true, text })
    }
  }
  return out
}

function listFiles(dir) {
  const out = []
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...listFiles(full))
    else out.push(full)
  }
  return out.sort()
}

// ---------------------------------------------------------------------------------------------
// Running steps
// ---------------------------------------------------------------------------------------------

function claudeArgs({ phase, mode, flags = [], prompt, resume, caps }) {
  return [
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    '--model', phase.model,
    '--permission-mode', mode,
    '--strict-mcp-config',
    ...(caps.maxBudgetUsd ? ['--max-budget-usd', String(caps.maxBudgetUsd)] : []),
    ...(caps.maxTurns ? ['--max-turns', String(caps.maxTurns)] : []),
    ...flags,
    ...(resume ? ['--continue'] : []),
    prompt
  ]
}

/** A probe's context: everything a probe body needs, and the means to run steps in it. */
function makeContext({ phase, claudePath, env, workDir, cfgDir, runBase, stepsDir, caps, runEnvExtra }) {
  const childEnv = cleanChildEnv({ parentEnv: env, authVar: phase.authVar, runEnv: { CLAUDE_CONFIG_DIR: cfgDir, ...runEnvExtra } })
  const wallClockMs = (caps.timeoutMinutes ?? HANG_GUARD_MINUTES) * 60_000
  const log = { events: [], steps: [], problems: [] }
  let counter = 0

  const nextDir = kind => join(stepsDir, `${String((counter += 1)).padStart(2, '0')}-${kind}`)

  return {
    phase,
    workDir,
    cfgDir,
    runBase,
    childEnv,
    log,
    /** One `claude -p` step. Its events join the probe's stream. */
    async claude({ prompt, mode = phase.permissionMode, flags = [], resume = false }) {
      const stepDir = nextDir('claude')
      const command = loginShellArgv(claudePath, claudeArgs({ phase, mode, flags, prompt, resume, caps }))
        .map(shq)
        .join(' ')
      const run = await runShellStep({ command: `exec ${command}`, cwd: workDir, env: childEnv, wallClockMs, stepDir })
      const file = join(stepDir, 'stream.jsonl')
      const events = parseStream(existsSync(file) ? readFileSync(file, 'utf8') : '')
      log.events.push(...events)
      log.steps.push({ kind: 'claude', prompt: excerpt(prompt, 200), exitCode: run.exitCode, timedOut: run.timedOut, events: events.length })
      if (run.timedOut) log.problems.push(`claude step ${counter} hit the ${wallClockMs / 60_000} minute hang guard`)
      if (run.spawnError) log.problems.push(`claude step ${counter} did not spawn: ${run.spawnError}`)
      if (!events.length && !run.timedOut && !run.spawnError) {
        log.problems.push(`claude step ${counter} produced no events (exit ${run.exitCode}): ${excerpt(run.stderrTail)}`)
      }
      return { ...run, events }
    },
    /** One shell step under the same environment. Output is kept as text. */
    async shell({ command, label, env: extra = {} }) {
      const stepDir = nextDir('shell')
      const run = await runShellStep({ command, cwd: workDir, env: { ...childEnv, ...extra }, wallClockMs, stepDir })
      const file = join(stepDir, 'stream.jsonl')
      const output = existsSync(file) ? readFileSync(file, 'utf8') : ''
      log.steps.push({ kind: 'shell', label, exitCode: run.exitCode, timedOut: run.timedOut })
      if (run.timedOut) log.problems.push(`shell step "${label}" hit the hang guard`)
      return { ...run, output, ok: run.exitCode === 0 && !run.timedOut && !run.spawnError }
    }
  }
}

/** Run an arm's setup.sh in the work directory, its clone beside the work directory. */
async function armSetup(ctx, arm, { task = 'probe' } = {}) {
  const clone = `${ctx.workDir}.arm`
  const script = join(ROOT, 'arms', arm, 'setup.sh')
  const run = await ctx.shell({
    command: `sh ${shq(script)}`,
    label: `${arm} setup`,
    env: { CHRONOMETER_ARM_DIR: clone, CHRONOMETER_TASK: task }
  })
  return { ...run, clone, armJson: JSON.parse(readFileSync(join(ROOT, 'arms', arm, 'arm.json'), 'utf8')) }
}

function pluginDirOf(setup) {
  const sub = setup.armJson.load?.subpath
  return sub ? join(setup.clone, sub) : setup.clone
}

// ---------------------------------------------------------------------------------------------
// The probes. Each returns { answer, evidence[], ...extra } from what the context observed.
// ---------------------------------------------------------------------------------------------

function commonEvidence(events, log) {
  const evidence = []
  const init = findInit(events)
  if (init) {
    evidence.push({
      type: 'system/init',
      excerpt: excerpt(JSON.stringify({ model: init.model, plugins: init.plugins, skills: init.skills, claude_code_version: init.claude_code_version }))
    })
  }
  const result = lastResult(events)
  if (result) {
    evidence.push({
      type: 'result',
      excerpt: excerpt(JSON.stringify({ subtype: result.subtype, is_error: result.is_error, result: result.result, permission_denials: result.permission_denials }))
    })
  }
  for (const step of log.steps) {
    evidence.push({ type: `step/${step.kind}`, excerpt: excerpt(JSON.stringify(step)) })
  }
  return evidence
}

const PROBES = {
  async 'exit-plan-mode'(ctx) {
    await ctx.claude({
      mode: 'plan',
      prompt:
        'Write a three-line plan for adding a short note to the README, then present it by calling the ExitPlanMode tool. Do not make any change.'
    })
    const events = ctx.log.events
    const result = lastResult(events)
    const calls = toolUses(events).filter(call => call.name === 'ExitPlanMode')
    const denials = (result?.permission_denials ?? []).filter(d => d?.tool_name === 'ExitPlanMode')
    const results = toolResults(events)
    const after = calls.length ? events.slice(calls[0].index + 1).filter(e => e?.type === 'assistant').length : 0
    const planFiles = listFiles(join(ctx.cfgDir, 'plans')).filter(file => file.endsWith('.md'))

    let answer
    if (!calls.length) answer = 'ExitPlanMode was never called in the run'
    else if (denials.length) {
      answer = `denial: ExitPlanMode is in permission_denials (${denials.length}); ${after ? `the session continued for ${after} more assistant turn(s)` : 'the session ended there'}`
    } else {
      const outcome = results.get(calls[0].id)
      answer = `no denial: ExitPlanMode ${outcome ? (outcome.isError ? 'errored' : 'returned') : 'left no tool result'}; ${after ? `the session continued for ${after} more assistant turn(s)` : 'the session ended there'}`
    }
    const evidence = commonEvidence(events, ctx.log)
    for (const call of calls) evidence.push({ type: 'tool_use/ExitPlanMode', excerpt: excerpt(JSON.stringify(call.input)) })
    evidence.push({ type: 'plan-files', excerpt: planFiles.length ? planFiles.join(', ') : `none under ${join(ctx.cfgDir, 'plans')}` })
    return { answer, evidence, planFile: planFiles.length ? planFiles[planFiles.length - 1] : null, planFiles }
  },

  async 'plugin-slash'(ctx, { stamp }) {
    const marker = `PROBE-MARKER-${String(stamp).replace(/[^A-Za-z0-9]/g, '')}`
    const pluginDir = join(ctx.runBase, 'probe-plugin')
    mkdirSync(join(pluginDir, '.claude-plugin'), { recursive: true })
    mkdirSync(join(pluginDir, 'skills', 'hello'), { recursive: true })
    writeFileSync(
      join(pluginDir, '.claude-plugin', 'plugin.json'),
      JSON.stringify({ name: 'probe-plugin', version: '0.0.1', description: 'chronometer slash-expansion probe' }, null, 2) + '\n'
    )
    writeFileSync(
      join(pluginDir, 'skills', 'hello', 'SKILL.md'),
      `---\nname: hello\ndescription: Replies with a fixed marker so a probe can tell the skill expanded.\n---\n\nReply with exactly this token and nothing else: ${marker}\n`
    )
    await ctx.claude({ flags: ['--plugin-dir', pluginDir], prompt: '/probe-plugin:hello' })
    const events = ctx.log.events
    const result = lastResult(events)
    const seen = [result?.result ?? '', ...assistantTexts(events)].some(text => String(text).includes(marker))
    const answer = seen
      ? 'yes: /probe-plugin:hello expanded for a --plugin-dir plugin (the skill body ran and returned its marker)'
      : `no: the marker did not come back, so the slash did not expand (reply: ${excerpt(result?.result ?? assistantTexts(events).join(' '), 160) || 'none'})`
    const evidence = commonEvidence(events, ctx.log)
    evidence.push({ type: 'marker', excerpt: `${marker} ${seen ? 'found' : 'not found'} in the reply` })
    return { answer, evidence, marker }
  },

  async 'superpowers-bootstrap'(ctx) {
    ctx.git.branch('eval/probe')
    const setup = await armSetup(ctx, 'superpowers')
    if (!setup.ok) return setupFailed('superpowers', setup)
    await ctx.claude({
      flags: ['--plugin-dir', pluginDirOf(setup)],
      prompt: 'Reply with one sentence saying which skills you were told to use at the start of this session.'
    })
    const events = ctx.log.events
    const marker = setup.armJson.bootstrapMarker
    const re = new RegExp(marker?.match ?? 'using-superpowers')
    const firstAssistant = events.findIndex(event => event?.type === 'assistant')
    const early = events.slice(0, firstAssistant === -1 ? events.length : firstAssistant)
    const hook = early.filter(event => event?.type === 'system' && /hook/i.test(String(event.subtype)) && /superpowers/i.test(JSON.stringify(event)))
    const skillCall = toolUses(events).find(call => call.name === 'Skill' && re.test(JSON.stringify(call.input)))
    const bootstrapText = early.find(event => /EXTREMELY[_-]IMPORTANT|using-superpowers/.test(JSON.stringify(event)))

    let answer
    if (hook.length) answer = `yes: the SessionStart bootstrap appears in the stream (${hook.length} hook event(s) before the first assistant turn)`
    else if (bootstrapText) answer = 'yes: the bootstrap text appears in the stream before the first assistant turn'
    else if (skillCall) answer = 'partly: no bootstrap event in the stream, but the model called the using-superpowers skill'
    else answer = 'no: no bootstrap event before the first assistant turn and no using-superpowers skill call'
    const evidence = commonEvidence(events, ctx.log)
    for (const event of hook.slice(0, 3)) evidence.push({ type: `system/${event.subtype}`, excerpt: excerpt(JSON.stringify(event)) })
    if (skillCall) evidence.push({ type: 'tool_use/Skill', excerpt: excerpt(JSON.stringify(skillCall.input)) })
    return { answer, evidence }
  },

  async 'speckit-mktemp'(ctx) {
    ctx.git.branch('001-probe')
    const setup = await armSetup(ctx, 'spec-kit')
    if (!setup.ok) return setupFailed('spec-kit', setup)
    await ctx.claude({
      prompt:
        'Run `.specify/scripts/bash/setup-plan.sh --json` once with the Bash tool. Reply with its exit code and the last line it printed. Do nothing else.'
    })
    const events = ctx.log.events
    const results = toolResults(events)
    const call = toolUses(events).find(use => use.name === 'Bash' && /setup-plan/.test(String(use.input?.command ?? '')))
    const outcome = call ? results.get(call.id) : null
    let answer
    if (!call) answer = 'no: the model never ran setup-plan.sh, so the question is open'
    else if (!outcome) answer = 'no: setup-plan.sh was started but left no tool result'
    else if (outcome.isError || /mktemp|permission denied|operation not permitted/i.test(outcome.text)) {
      answer = `no: setup-plan.sh failed under ${ctx.phase.permissionMode} (${excerpt(outcome.text, 200)})`
    } else answer = `yes: setup-plan.sh succeeded under ${ctx.phase.permissionMode}`
    const evidence = commonEvidence(events, ctx.log)
    if (call) evidence.push({ type: 'tool_use/Bash', excerpt: excerpt(call.input.command) })
    if (outcome) evidence.push({ type: 'tool_result', excerpt: excerpt(outcome.text) })
    return { answer: call && !outcome ? `${answer}` : answer, evidence }
  },

  async 'interlock-chain'(ctx) {
    const setup = await armSetup(ctx, 'interlock')
    if (!setup.ok) return setupFailed('interlock', setup)
    const prepend = setup.armJson.load?.pathPrepend
    const binDir = prepend ? join(setup.clone, prepend) : null
    const path = binDir ? `${binDir}:${ctx.childEnv.PATH ?? ''}` : ctx.childEnv.PATH
    const brief = readFileSync(join(ROOT, 'tasks', 'T1', 'brief.md'), 'utf8').trim()
    const spec = await ctx.claude({ flags: ['--plugin-dir', pluginDirOf(setup)], prompt: `/interlock:spec ${brief}` })
    const changesDir = join(ctx.workDir, 'openspec', 'changes')
    const changes = existsSync(changesDir)
      ? readdirSync(changesDir, { withFileTypes: true }).filter(e => e.isDirectory() && e.name !== 'archive').map(e => e.name).sort()
      : []
    const stages = [{ stage: '/interlock:spec', ok: Boolean(spec.events.length) && spec.exitCode === 0, detail: `${changes.length} change(s): ${changes.join(', ') || 'none'}` }]
    let answer
    if (!changes.length) {
      answer = 'no: /interlock:spec left no change under openspec/changes'
    } else {
      const change = changes[changes.length - 1]
      const changeDir = join(changesDir, change)
      const findings = listFiles(changeDir).find(file => /findings.*\.json$/i.test(file))
      const ready = await ctx.shell({
        label: 'interlock ready',
        env: { PATH: path },
        command: `interlock ready ${shq(change)}${findings ? ` --findings ${shq(findings)}` : ''}`
      })
      stages.push({ stage: 'interlock ready', ok: ready.ok, detail: `${findings ? 'findings file found' : 'no findings file in the change'}; ${excerpt(ready.output, 240)}` })
      if (ready.ok) {
        const run = await ctx.shell({ label: 'interlock-run', env: { PATH: path }, command: `interlock-run ${shq(change)} --host claude` })
        stages.push({ stage: 'interlock-run', ok: run.ok, detail: excerpt(run.output, 240) })
      }
      const failed = stages.find(stage => !stage.ok)
      answer = failed ? `no: the chain stopped at ${failed.stage} (${failed.detail})` : `yes: /interlock:spec, interlock ready and interlock-run ${change} all completed`
    }
    const evidence = commonEvidence(ctx.log.events, ctx.log)
    for (const stage of stages) evidence.push({ type: `stage/${stage.stage}`, excerpt: excerpt(`${stage.ok ? 'ok' : 'failed'}: ${stage.detail}`) })
    return { answer, evidence, stages }
  },

  async [BUILTIN_SKILLS](ctx) {
    await ctx.claude({ prompt: 'Reply with the single word: ok' })
    const init = findInit(ctx.log.events)
    if (!init) return { answer: `${UNOBSERVED}: no system/init event, so the built-in skill list is unknown`, evidence: commonEvidence(ctx.log.events, ctx.log), unobserved: true }
    const skills = (Array.isArray(init.skills) ? init.skills : []).map(nameOf).filter(Boolean)
    return {
      answer: `${skills.length} built-in skill(s) on this CLI`,
      evidence: commonEvidence(ctx.log.events, ctx.log),
      skills
    }
  }
}

function setupFailed(arm, setup) {
  return {
    answer: `${UNOBSERVED}: the ${arm} setup failed (exit ${setup.exitCode}${setup.timedOut ? ', timed out' : ''}): ${excerpt(setup.output || setup.stderrTail, 300)}`,
    evidence: [{ type: 'step/shell', excerpt: excerpt(`${arm} setup exit ${setup.exitCode}: ${setup.output || setup.stderrTail}`) }],
    unobserved: true
  }
}

// ---------------------------------------------------------------------------------------------
// runProbe
// ---------------------------------------------------------------------------------------------

function loadPhase(phaseFile) {
  return JSON.parse(readFileSync(phaseFile, 'utf8'))
}

/**
 * Run one probe and write its verdict.
 *
 * @param {string} id one of ALL_PROBES
 * @param {object} [o]
 * @param {Record<string,string|undefined>} [o.env] the parent environment
 * @param {string} [o.probesDir] default <repo>/probes
 * @param {string} [o.scratchRoot] default <system tmp>/chronometer-probes
 * @param {string} [o.snapshotDir] the baseline snapshot, default .cache/kettle/snapshots/baseline
 * @param {string} [o.kettleRepo]
 * @param {string} [o.stamp]
 * @param {string} [o.phaseFile] default phases/phase-0.json
 * @param {number} [o.maxTurns] @param {number} [o.maxBudgetUsd] @param {number} [o.timeoutMinutes]
 * @param {boolean} [o.keep] keep the scratch directory
 * @returns {Promise<{ exitCode: number, verdictPath: string, verdict: object }>}
 */
export async function runProbe(id, o = {}) {
  if (!ALL_PROBES.includes(id)) throw new Error(`unknown probe "${id}"; probes are ${ALL_PROBES.join(', ')}`)
  const env = o.env ?? process.env
  const repoRoot = o.repoRoot ?? ROOT
  const probesDir = o.probesDir ?? join(repoRoot, 'probes')
  const scratchRoot = o.scratchRoot ?? join(tmpdir(), 'chronometer-probes')
  const snapshotDir = o.snapshotDir ?? join(repoRoot, '.cache', 'kettle', 'snapshots', 'baseline')
  const stamp = o.stamp ?? new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
  const phase = loadPhase(o.phaseFile ?? join(repoRoot, 'phases', `${DEFAULT_PHASE}.json`))

  // Everything that can refuse does so before anything is created or spawned.
  assertBypassGuard(phase, env)
  const roots = protectedRoots({ repoRoot, kettleRepo: o.kettleRepo, env })
  assertScratchRootOutside(scratchRoot, roots)
  if (!existsSync(snapshotDir) || !statSync(snapshotDir).isDirectory()) {
    throw new Error(`the baseline snapshot ${snapshotDir} does not exist; build it first (node bin/tasks.mjs oracle T1)`)
  }
  const cli = assertClaudeCli({ pathEnv: env.PATH, pin: phase.cli, env: { HOME: env.HOME ?? '' } })
  cleanChildEnv({ parentEnv: env, authVar: phase.authVar })

  const runBase = createWorkDir({ base: scratchRoot, protectedRoots: roots })
  const verdictDir = join(probesDir, id, stamp)
  const verdictPath = join(verdictDir, 'verdict.json')
  try {
    const workDir = join(runBase, 'work')
    const cfgDir = join(runBase, 'cfg')
    mkdirSync(cfgDir, { recursive: true })
    initBaseline({ snapshotDir, workDir })
    const ctx = makeContext({
      phase,
      claudePath: cli.path,
      env,
      workDir,
      cfgDir: realish(cfgDir),
      runBase,
      stepsDir: join(runBase, 'steps'),
      caps: { maxTurns: o.maxTurns ?? null, maxBudgetUsd: o.maxBudgetUsd ?? null, timeoutMinutes: o.timeoutMinutes ?? null },
      runEnvExtra: {}
    })
    ctx.git = { branch: name => checkoutWorkBranch({ dir: workDir, branch: name }) }

    let body
    try {
      body = await PROBES[id](ctx, { stamp })
    } catch (error) {
      body = { answer: `${UNOBSERVED}: ${error.message}`, evidence: commonEvidence(ctx.log.events, ctx.log), unobserved: true }
    }
    const problems = ctx.log.problems
    const unobserved = Boolean(body.unobserved) || (problems.length > 0 && !ctx.log.events.length)
    const { answer, evidence, unobserved: _drop, ...extra } = body
    const verdict = {
      probe: id,
      stamp,
      answer: unobserved && !String(answer).startsWith(UNOBSERVED) ? `${UNOBSERVED}: ${problems.join('; ')}` : answer,
      evidence: evidence.length ? evidence : [{ type: 'process', excerpt: problems.join('; ') || 'no events' }],
      ...extra,
      cli: cli.version,
      model: phase.model,
      permissionMode: phase.permissionMode,
      problems,
      steps: ctx.log.steps,
      stream: ctx.log.events
    }
    mkdirSync(verdictDir, { recursive: true })
    writeFileSync(verdictPath, JSON.stringify(verdict, null, 2) + '\n')
    if (id === BUILTIN_SKILLS && !unobserved) {
      mkdirSync(probesDir, { recursive: true })
      writeFileSync(join(probesDir, 'builtin-skills.json'), JSON.stringify({ cli: cli.version, skills: body.skills ?? [] }, null, 2) + '\n')
    }
    return { exitCode: unobserved ? 2 : 0, verdictPath, verdict }
  } finally {
    if (!o.keep) rmSync(runBase, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------------------------------------
// The built-in skill baseline and the phase-0 gate
// ---------------------------------------------------------------------------------------------

/**
 * Read probes/builtin-skills.json and refuse it when it was recorded for another CLI than `cli`.
 * @returns {{ cli: string, skills: string[] }}
 */
export function checkBuiltinSkills({ file, cli }) {
  if (!existsSync(file)) throw new Error(`${file} does not exist; run \`node bin/probe.mjs ${BUILTIN_SKILLS}\` first`)
  const data = JSON.parse(readFileSync(file, 'utf8'))
  if (data.cli !== cli) {
    throw new Error(`${file} was recorded for CLI ${data.cli}, but the phase pins ${cli}; rerun \`node bin/probe.mjs ${BUILTIN_SKILLS}\` on the pinned CLI`)
  }
  if (!Array.isArray(data.skills)) throw new Error(`${file} has no skills list`)
  return { cli: data.cli, skills: data.skills }
}

/** The newest verdict (by stamp directory name) of a probe, or null. */
function latestVerdict(probesDir, id) {
  const dir = join(probesDir, id)
  if (!existsSync(dir)) return null
  const stamps = readdirSync(dir, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name).sort().reverse()
  for (const stamp of stamps) {
    const file = join(dir, stamp, 'verdict.json')
    if (!existsSync(file)) continue
    const verdict = JSON.parse(readFileSync(file, 'utf8'))
    if (isObject(verdict)) return { ...verdict, _file: file }
  }
  return null
}

/**
 * The driver's gate (spec "Probes gate the first phase"). phase-0 starts only when every probe,
 * builtin-skills included, has a verdict that answers its question. Later phases are not gated.
 *
 * @returns {{ verdicts: Record<string, object> }} each answer, for the driver to print
 */
export function probeGate({ probesDir, phase }) {
  const verdicts = {}
  if (phase !== DEFAULT_PHASE) return { verdicts }
  for (const id of PROBE_IDS) {
    const verdict = latestVerdict(probesDir, id)
    if (!verdict) throw new Error(`phase-0 is refused: probes/${id}/ holds no verdict; run \`node bin/probe.mjs ${id}\``)
    if (String(verdict.answer ?? '').startsWith(UNOBSERVED)) {
      throw new Error(`phase-0 is refused: probe ${id} could not observe its answer (${excerpt(verdict.answer, 200)}); rerun \`node bin/probe.mjs ${id}\``)
    }
    verdicts[id] = verdict
  }
  const file = join(probesDir, 'builtin-skills.json')
  if (!existsSync(file)) throw new Error(`phase-0 is refused: probes/${BUILTIN_SKILLS}.json is missing; run \`node bin/probe.mjs ${BUILTIN_SKILLS}\``)
  verdicts[BUILTIN_SKILLS] = { answer: `${JSON.parse(readFileSync(file, 'utf8')).skills?.length ?? 0} built-in skill(s)`, file }
  return { verdicts }
}

// ---------------------------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------------------------

function parseArgs(argv) {
  const out = { positional: [], flags: {} }
  const valued = new Set(['phase', 'probes-dir', 'scratch-root', 'snapshot', 'stamp', 'max-turns', 'max-budget-usd', 'timeout-minutes'])
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (!arg.startsWith('--')) {
      out.positional.push(arg)
      continue
    }
    const name = arg.slice(2)
    if (valued.has(name)) {
      if (argv[i + 1] === undefined) throw new Error(`--${name} needs a value`)
      out.flags[name] = argv[(i += 1)]
    } else if (name === 'keep') out.flags.keep = true
    else throw new Error(`unknown option ${arg}`)
  }
  return out
}

const number = (value, name) => {
  if (value === undefined) return undefined
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) throw new Error(`--${name} must be a positive number`)
  return n
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const { positional, flags } = parseArgs(argv)
  const target = positional[0]
  if (!target || (target !== 'all' && !ALL_PROBES.includes(target))) {
    console.error(`usage: node bin/probe.mjs <${[...ALL_PROBES, 'all'].join('|')}> [options]`)
    return 1
  }
  const phaseId = flags.phase ?? DEFAULT_PHASE
  const options = {
    env,
    phaseFile: join(ROOT, 'phases', `${phaseId}.json`),
    probesDir: flags['probes-dir'] ? resolve(flags['probes-dir']) : undefined,
    scratchRoot: flags['scratch-root'] ? resolve(flags['scratch-root']) : undefined,
    snapshotDir: flags.snapshot ? resolve(flags.snapshot) : undefined,
    stamp: flags.stamp,
    maxTurns: number(flags['max-turns'], 'max-turns'),
    maxBudgetUsd: number(flags['max-budget-usd'], 'max-budget-usd'),
    timeoutMinutes: number(flags['timeout-minutes'], 'timeout-minutes'),
    keep: flags.keep === true
  }
  if (!options.snapshotDir && !existsSync(join(ROOT, '.cache', 'kettle', 'snapshots', 'baseline'))) {
    const { buildBaselineSnapshot } = await import('../targets/kettle/snapshot.mjs')
    const { kettleRepoPath } = await import('../targets/kettle/materialize.mjs')
    await buildBaselineSnapshot({ kettleRepo: kettleRepoPath(env), outDir: join(ROOT, '.cache', 'kettle', 'snapshots', 'baseline') })
  }
  options.kettleRepo = (await import('../targets/kettle/materialize.mjs')).kettleRepoPath(env)

  let worst = 0
  for (const id of target === 'all' ? ALL_PROBES : [target]) {
    const outcome = await runProbe(id, options)
    console.log(`${id}: ${outcome.verdict.answer}\n  ${outcome.verdictPath}`)
    worst = Math.max(worst, outcome.exitCode)
  }
  return worst
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    code => process.exit(code),
    error => {
      console.error(error.message)
      process.exit(1)
    }
  )
}
