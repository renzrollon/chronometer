// Spawning `claude -p` and shell steps, capturing their output, asserting the pins and killing
// a step's whole process group (specs: run-driver, run-isolation "Pin assertion"; design "Run
// driver" and D19).
//
// A step is spawned in its own process group (`detached`), so killing the group at the wall-clock
// limit, or when a shell step has spent its budget, takes the step's children and grandchildren
// with it. `claude` is started through the login shell of lib/env.mjs, by absolute path, so the
// path the preflight validated is the binary that runs.
//
// This module decides nothing about a run's status beyond classifying one finished step
// (`classifyStep`); the continuation rules and the run-level precedence live in bin/run.mjs and
// lib/ledger.mjs.

import { execFileSync, spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { loginShellArgv } from './env.mjs'
import { lastAssistantMessages } from './transcript.mjs'

const STDERR_TAIL_BYTES = 16 * 1024
const KILL_GRACE_MS = 3000

/** The two result subtypes that mean a cap was hit (spec: "Cap outcomes are reported as capped"). */
export const CAP_SUBTYPES = Object.freeze(['error_max_turns', 'error_max_budget_usd'])

/**
 * Pin assertion from the first step's `system/init` event: the session model and the CLI version
 * must equal the phase's pins. A mismatch is a harness failure with the observed and expected
 * values in the reason; the run is not retried.
 *
 * @returns {{ ok: true } | { ok: false, status: 'harness_failure', reason: string }}
 */
export function checkPins({ init, phase }) {
  if (!init || typeof init !== 'object') {
    return { ok: false, status: 'harness_failure', reason: 'pin: no system/init event to read the model and CLI version from' }
  }
  const problems = []
  if (init.model !== phase.model) {
    problems.push(`model mismatch: expected ${phase.model}, got ${init.model ?? 'nothing'}`)
  }
  if (init.claude_code_version !== phase.cli) {
    problems.push(`cli mismatch: expected ${phase.cli}, got ${init.claude_code_version ?? 'nothing'}`)
  }
  if (problems.length) return { ok: false, status: 'harness_failure', reason: `pin: ${problems.join('; ')}` }
  return { ok: true }
}

/**
 * The argv after the `claude` binary, in the fixed order of design "Run driver":
 * `-p --output-format stream-json --verbose --model <pin> [--effort <level>] --permission-mode <mode>
 *  --strict-mcp-config --max-budget-usd <step> --max-turns <turns> [flags] [--resume <sid> | --continue] <prompt>`.
 * The step's permission mode is the phase mode, except a step that declares `permissionMode: "plan"`.
 *
 * @param {{ phase: object, step?: object, prompt: string, sessionId?: string|null, continueSession?: boolean }} o
 */
export function buildClaudeArgv({ phase, step = {}, prompt, sessionId = null, continueSession = false }) {
  if (typeof prompt !== 'string') throw new Error('a claude step needs a prompt')
  if (step.permissionMode !== undefined && step.permissionMode !== 'plan') {
    throw new Error(`a step may only override the permission mode with "plan", got ${JSON.stringify(step.permissionMode)}`)
  }
  for (const cap of ['stepBudgetUsd', 'stepMaxTurns']) {
    if (typeof phase[cap] !== 'number' || !(phase[cap] > 0)) throw new Error(`${cap} must be a positive number before a step can spawn`)
  }
  if (sessionId && continueSession) throw new Error('a step resumes by session id or continues the last session, not both')
  const mode = step.permissionMode === 'plan' ? 'plan' : phase.permissionMode
  const resume = sessionId ? ['--resume', sessionId] : continueSession ? ['--continue'] : []
  return [
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    '--model', phase.model,
    ...(phase.effort ? ['--effort', phase.effort] : []),
    '--permission-mode', mode,
    '--strict-mcp-config',
    '--max-budget-usd', String(phase.stepBudgetUsd),
    '--max-turns', String(phase.stepMaxTurns),
    ...(Array.isArray(step.flags) ? step.flags : []),
    ...resume,
    prompt
  ]
}

/** The permission mode a step runs under: the phase mode, or `plan` for a step that declares it. */
export function stepPermissionMode({ phase, step = {} }) {
  return step.permissionMode === 'plan' ? 'plan' : phase.permissionMode
}

/** SIGKILL the whole process group led by `pid`; falls back to the process alone. */
export function killProcessGroup(pid) {
  if (!pid) return false
  try {
    process.kill(-pid, 'SIGKILL')
    return true
  } catch {
    try {
      process.kill(pid, 'SIGKILL')
      return true
    } catch {
      return false
    }
  }
}

// Moved from bin/run.mjs, so that bin/probe.mjs can stop its steps on an interrupt too. `childPids` is unchanged.

/**
 * The pids of this process's direct children: from /proc where it exists (Linux), else from `ps`.
 * Empty when neither can be read; the interrupt then still removes the run's directories.
 */
export function childPids() {
  const pids = []
  if (existsSync('/proc/self/stat')) {
    for (const name of readdirSync('/proc')) {
      if (!/^\d+$/.test(name)) continue
      try {
        const stat = readFileSync(`/proc/${name}/stat`, 'utf8')
        const ppid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1])
        if (ppid === process.pid) pids.push(Number(name))
      } catch {
        // the process ended while the table was read
      }
    }
    return pids
  }
  try {
    const table = execFileSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 })
    for (const line of table.split('\n')) {
      const [pid, ppid] = line.trim().split(/\s+/).map(Number)
      if (ppid === process.pid && pid) pids.push(pid)
    }
  } catch {
    // no process table available
  }
  return pids
}

/** The pids of the detached children under way, each the leader of its own process group. */
const liveGroups = new Set()

/**
 * Remember a detached child, so that an interrupt can kill its group without the process table: where
 * `ps` cannot be run, a step would otherwise outlive the driver and go on spending. Returns what forgets
 * it. The caller forgets it when it is done with the group, not when the leader exits: members of the
 * group may outlive their leader, and an interrupt in between must still reach them.
 */
export function trackGroup(child) {
  if (!child?.pid) return () => {}
  const { pid } = child
  liveGroups.add(pid)
  return () => liveGroups.delete(pid)
}

/**
 * Kill the process group of every detached child that is tracked, then of every direct child the
 * process table shows. Steps are spawned detached, each leading its own group, so a terminal's SIGINT
 * never reaches them on its own. The tracked groups go first: listing the table can take time or fail.
 */
export function killChildGroups() {
  const tracked = [...liveGroups]
  for (const pid of tracked) killProcessGroup(pid)
  let listed = []
  try {
    listed = childPids()
  } catch {
    // no process table available
  }
  for (const pid of listed) if (!tracked.includes(pid)) killProcessGroup(pid)
}

/**
 * Spawn `argv` in its own process group and wait for it. Stdout is written to `stdoutFile` as it
 * arrives and handed to `onStdout` for line parsing. Resolves; never rejects.
 *
 * `wallClockMs` kills the group when reached (`timedOut`). `onTick`, called every `tickMs`, may
 * return true to kill the group (`stoppedByTick`), which is how a shell step is bound to its budget.
 */
function runInGroup({ argv, cwd, env, wallClockMs, stdoutFile, onStdout, onTick, tickMs = 15_000 }) {
  return new Promise(resolve => {
    const state = { timedOut: false, stoppedByTick: false, spawnError: null, stderrTail: '' }
    let settled = false
    let child
    const out = stdoutFile ? openSync(stdoutFile, 'w') : null
    try {
      child = spawn(argv[0], argv.slice(1), { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (error) {
      if (out !== null) closeSync(out)
      resolve({ exitCode: null, signal: null, pid: null, ...state, spawnError: error.message })
      return
    }
    const forgetGroup = trackGroup(child)
    const timers = []
    const killNow = () => killProcessGroup(child.pid)
    const finish = (exitCode, signal) => {
      if (settled) return
      settled = true
      timers.forEach(clearTimeout)
      timers.forEach(clearInterval)
      forgetGroup()
      if (out !== null) closeSync(out)
      resolve({ exitCode, signal, pid: child.pid ?? null, ...state })
    }

    if (Number.isFinite(wallClockMs) && wallClockMs > 0) {
      timers.push(
        setTimeout(() => {
          state.timedOut = true
          killNow()
        }, wallClockMs)
      )
    }
    if (typeof onTick === 'function') {
      let ticking = false
      timers.push(
        setInterval(async () => {
          if (ticking || settled) return
          ticking = true
          try {
            if (await onTick()) {
              state.stoppedByTick = true
              killNow()
            }
          } catch (error) {
            state.tickError = error.message
          } finally {
            ticking = false
          }
        }, tickMs)
      )
    }

    child.stdout.on('data', chunk => {
      if (out !== null) writeSync(out, chunk)
      if (onStdout) onStdout(chunk)
    })
    child.stderr.on('data', chunk => {
      state.stderrTail = (state.stderrTail + chunk.toString('utf8')).slice(-STDERR_TAIL_BYTES)
    })
    child.on('error', error => {
      state.spawnError = error.message
      finish(null, null)
    })
    child.on('close', (code, signal) => finish(code, signal))
    // A grandchild that kept the pipes open must not hold the step after the group is dead.
    child.on('exit', (code, signal) => {
      if (settled) return
      timers.push(
        setTimeout(() => {
          if (settled) return
          killNow()
          finish(code, signal)
        }, KILL_GRACE_MS)
      )
    })
  })
}

/** Line splitter for stream-json: calls `onEvent` with every complete JSON line, ignoring the rest. */
function eventReader(onEvent) {
  let pending = ''
  return {
    push(chunk) {
      pending += chunk.toString('utf8')
      let newline
      while ((newline = pending.indexOf('\n')) !== -1) {
        const line = pending.slice(0, newline).trim()
        pending = pending.slice(newline + 1)
        if (!line) continue
        try {
          onEvent(JSON.parse(line))
        } catch {
          // A non-JSON line is kept in stream.jsonl and ignored here.
        }
      }
    },
    end() {
      const line = pending.trim()
      pending = ''
      if (!line) return
      try {
        onEvent(JSON.parse(line))
      } catch {
        // see push()
      }
    }
  }
}

/**
 * Run one `claude -p` step. Writes `<stepDir>/stream.jsonl` as the stream arrives and
 * `<stepDir>/result.json` from the last `result` event. Returns what was observed; whether that
 * is a success, a cap or a harness failure is `classifyStep`'s call.
 *
 * @param {object} o
 * @param {string} o.claudePath absolute path of the validated binary
 * @param {string} o.cwd the work directory
 * @param {Record<string,string>} o.env the clean child environment (lib/env.mjs)
 * @param {object} o.phase
 * @param {object} [o.step]
 * @param {string} o.prompt
 * @param {string} o.stepDir `runs/<stamp>/<task>/<arm>/<n>/steps/<i>`
 * @param {string|null} [o.sessionId] resume this session
 * @param {boolean} [o.continueSession] continue the last session of the config directory
 * @param {boolean} [o.assertPins] check the pins against `system/init` (the first step of a run)
 */
export async function runClaudeStep({
  claudePath = 'claude',
  cwd,
  env,
  phase,
  step = {},
  prompt,
  stepDir,
  sessionId = null,
  continueSession = false,
  assertPins = false
}) {
  mkdirSync(stepDir, { recursive: true })
  const args = buildClaudeArgv({ phase, step, prompt, sessionId, continueSession })
  const argv = loginShellArgv(claudePath, args)
  let init = null
  let result = null
  let events = 0
  const deniedBy = []
  const reader = eventReader(event => {
    events += 1
    if (event.type === 'system' && event.subtype === 'init' && !init) init = event
    if (event.type === 'system' && event.subtype === 'permission_denied') deniedBy.push(denialOf(event))
    if (event.type === 'result') result = event
  })
  const run = await runInGroup({
    argv,
    cwd,
    env,
    wallClockMs: phase.stepWallClockMinutes * 60_000,
    stdoutFile: join(stepDir, 'stream.jsonl'),
    onStdout: chunk => reader.push(chunk)
  })
  reader.end()
  if (result) writeFileSync(join(stepDir, 'result.json'), JSON.stringify(result, null, 2) + '\n')
  return {
    ...run,
    permissionMode: stepPermissionMode({ phase, step }),
    init,
    result,
    events,
    deniedBy,
    sessionId: result?.session_id ?? init?.session_id ?? sessionId ?? null,
    pins: assertPins ? checkPins({ init, phase }) : null
  }
}

/**
 * Run one shell step under the run's clean environment. The command is run by `sh -c`; its
 * children share its process group. `budgetExceeded`, polled every `tickMs` (15 s by default),
 * returns true when the step's transcripts have cost the per-step budget, and the group is killed.
 */
export async function runShellStep({ command, cwd, env, wallClockMs, budgetExceeded, tickMs = 15_000, stepDir }) {
  mkdirSync(stepDir, { recursive: true })
  const run = await runInGroup({
    argv: ['/bin/sh', '-c', command],
    cwd,
    env,
    wallClockMs,
    stdoutFile: join(stepDir, 'stream.jsonl'),
    onTick: budgetExceeded,
    tickMs
  })
  return { ...run, overBudget: run.stoppedByTick }
}

/**
 * The CLI's wording when a subscription usage limit, a spend limit or an API rate limit refuses a
 * turn. The alternatives are the messages found in the installed CLI binary (December 2026):
 * "Claude AI usage limit reached|<epoch>", "Usage limit reached", "usage credit limit reached",
 * "spend limit reached", "Fable limit reached" (a model-specific window; Opus, Sonnet and Haiku are
 * matched the same way), "You've hit your limit", "You've hit your usage / session / monthly spend
 * limit", and the 5-hour and weekly window wordings. Every
 * "limit reached" alternative names the window or model it belongs to: a bare "limit reached" would
 * also match the CLI's "Context limit reached" (a failure of the arm that classifyStep records as
 * `cap: context`), "Concurrent subagent limit reached", "Subagent nesting limit reached",
 * "recursion limit reached" and "Budget limit reached", none of which is a limit to wait out.
 */
export const USAGE_LIMIT_TEXT = /usage limit|usage credit limit|rate limit|hit your (?:[\w-]+ ){0,2}limit|\b(?:5-hour|weekly|session|spend|fable|opus|sonnet|haiku) limit reached/i

/**
 * Which API errors besides a usage limit stop the phase. The test for each: one run cannot cause it by
 * what it sends. An error that it can cause would stop the phase at every start, because the cell is made
 * again; it keeps its row. The vendor says what each error means (December 2026,
 * platform.claude.com/docs/en/api/errors and code.claude.com/docs/en/errors). A 401 is "an issue with your
 * credential", a 5xx "is not caused by your prompt, settings, or account", and nothing was sent over a
 * connection that was never made. These are left out:
 *   - a 403: no permission "to use the specified resource", which a run picks, a model for one. The CLI's
 *     "Request blocked before it reached Anthropic's API (HTTP 403)" is its guess at the cause ("usually
 *     an unsupported region, or a VPN, proxy or hosting network"). A revoked token is the exception;
 *   - a 504 or a 500 that names a timeout ("the request timed out while processing"), and the CLI's own
 *     "Request timed out. If the API is slow …", "No response from API", "The response stalled" and
 *     "Stream idle timeout": an answer that takes too long takes too long again;
 *   - a connection that was lost after the request was sent, "Server error mid-response" included: it does
 *     not say why. When the API is really away, the next run cannot connect and stops the phase.
 *
 * The wordings are read where there is no api_error_status: in a transcript, and in the result of a
 * connection that was never made. Each is anchored at the start of the message and was found in the
 * 2.1.354 binary, the release the fourth spec-backed comparison pins. That release was also run against
 * addresses that do not answer. It printed "API Error: Connection refused — a firewall or proxy may be
 * blocking it (ECONNREFUSED)" and "API Error: Can't reach the API server — check your internet or DNS
 * (ENOTFOUND)", with api_error_status null and with the same text as the `<synthetic>` message of the
 * transcript.
 */
export const REFUSED_TOKEN_TEXT = /^Failed to authenticate: (?:OAuth token revoked|OAuth session expired|your claude\.ai login expired|this login reached its time limit)/
export const NO_CONNECTION_TEXT =
  /^(?:Request timed out\. Check your internet connection|API Error: (?:Connection refused —|Can't reach the API server —|No internet route —|Couldn't connect through your proxy \(|Unable to connect to API: (?:SSL|Self-signed)))/

/** The status that a message of the CLI names at its start: "API Error: Repeated 529 Overloaded errors." */
const STATUS_IN_TEXT = /^(?:Failed to authenticate\. |Please run \/login · )?API Error: (?:Repeated )?(\d{3})\b/
const TIMEOUT_STATUSES = Object.freeze([504, 524])
const TIMEOUT_TEXT = /\btimed?[ -]?out/i

/**
 * The CLI's wording when the conversation outgrew the model's context window or a response ran
 * past the output-token maximum: "Context limit reached · /compact or /clear to continue",
 * "Prompt is too long", "… exceeded the 32000 output token maximum", "input length and
 * `max_tokens` exceed context limit". The arm caused it, so the run is capped, not excluded.
 */
export const CONTEXT_LIMIT_TEXT = /context (?:limit|window)|prompt is too long|output token maximum/i

/**
 * A result that a usage limit (a Pro or Max subscription's window) or an API rate limit ended: a
 * result carrying `is_error`, with api_error_status 429 or the limit wording. Such a run says
 * nothing about the arm, so the driver stops the phase instead of writing a row (bin/run.mjs).
 */
export function isUsageLimit(result) {
  if (!result || result.is_error !== true) return false
  if (result.api_error_status === 429) return true
  return typeof result.result === 'string' && USAGE_LIMIT_TEXT.test(result.result)
}

/** `apiStop` without the usage limit, for a status or null and a message that is a string. */
function apiStopOf(givenStatus, text) {
  const named = STATUS_IN_TEXT.exec(text)
  const status = givenStatus ?? (named ? Number(named[1]) : null)
  if (status === null && NO_CONNECTION_TEXT.test(text)) return 'no connection'
  if (status === 401 || ((status === null || status === 403) && REFUSED_TOKEN_TEXT.test(text))) return 'refused token'
  const timeout = TIMEOUT_STATUSES.includes(status) || (status === 500 && TIMEOUT_TEXT.test(text))
  return status >= 500 && !timeout ? 'server error' : null
}

/**
 * Why a result ended on an API error that no run can cause by what it sends and that would end every
 * later run the same way: `usage limit` (`isUsageLimit`), `refused token` (a 401, or a revoked token),
 * `server error` (500 and above, 529 included, but no timeout) or `no connection`; null for everything
 * else. The status decides where there is one, the CLI's own wording where there is none. The driver
 * stops the phase on it (bin/run.mjs).
 */
export function apiStop(result) {
  if (isUsageLimit(result)) return 'usage limit'
  if (!result || result.is_error !== true) return null
  return apiStopOf(result.api_error_status ?? null, typeof result.result === 'string' ? result.result : '')
}

/**
 * Every transcript under `<cfgDir>/projects` modified at or after `sinceMs` whose LAST assistant message
 * is one the CLI wrote itself (model `<synthetic>`, the shape of its API error messages), as
 * `{ file, text }`.
 */
function endedByTheCli({ cfgDir, sinceMs = 0 }) {
  return lastAssistantMessages(cfgDir, { sinceMs })
    .filter(({ event }) => event.message.model === '<synthetic>')
    .map(({ file, event: { message } }) => ({
      file,
      text:
        typeof message.content === 'string'
          ? message.content
          : Array.isArray(message.content)
            ? message.content.filter(block => block && typeof block.text === 'string').map(block => block.text).join('\n')
            : ''
    }))
}

/**
 * The usage limit a `shell` step ran into through the `claude` it drives (the interlock arm's
 * `interlock-run`), read from the transcripts under `<cfgDir>/projects` modified at or after
 * `sinceMs`: the first file whose LAST assistant message is one the CLI wrote itself (model
 * `<synthetic>`, the shape of its API error messages) with the limit wording. Returns
 * `{ file, text }`, or null. A limit message the session went past (a retried, transient error) and
 * the model's own prose that names a limit are not last or not `<synthetic>`, so they never match.
 *
 * @param {{ cfgDir: string, sinceMs?: number }} o
 * @returns {{ file: string, text: string } | null}
 */
export function transcriptUsageLimit({ cfgDir, sinceMs = 0 }) {
  return endedByTheCli({ cfgDir, sinceMs }).find(({ text }) => USAGE_LIMIT_TEXT.test(text)) ?? null
}

/**
 * `apiStop` for a `shell` step, read as `transcriptUsageLimit` reads it, which goes first: the first session
 * that an API error ended, a subagent's included, as `{ kind, file, text }`, or null. An error the session
 * went past is not its last message, and a session that the arm's own failure ended has no such message.
 *
 * @param {{ cfgDir: string, sinceMs?: number }} o
 * @returns {{ kind: string, file: string, text: string } | null}
 */
export function transcriptApiStop({ cfgDir, sinceMs = 0 }) {
  const limit = transcriptUsageLimit({ cfgDir, sinceMs })
  if (limit) return { kind: 'usage limit', ...limit }
  for (const ended of endedByTheCli({ cfgDir, sinceMs })) {
    const kind = apiStopOf(null, ended.text)
    if (kind) return { kind, ...ended }
  }
  return null
}

/**
 * What one `system`/`permission_denied` stream event says: the tool call it refused and why.
 * `decision_reason_type` is `safetyCheck` for a check built into Claude Code that no permission
 * mode or rule can allow, such as `rm -rf` on the output of a command substitution (seen with
 * 2.1.337 in open-tasks-pilot, griddle-7: "cannot be auto-allowed by permission rules").
 */
export function denialOf(event) {
  return {
    toolUseId: typeof event.tool_use_id === 'string' ? event.tool_use_id : null,
    tool: typeof event.tool_name === 'string' ? event.tool_name : null,
    reasonType: typeof event.decision_reason_type === 'string' ? event.decision_reason_type : null,
    reason: typeof event.decision_reason === 'string' ? event.decision_reason : null
  }
}

/** The reason type of a denial by Claude Code's own safety check, which applies alike to every arm. */
export const SAFETY_CHECK = 'safetyCheck'

/**
 * How many of a result's `permission_denials` the stream says came from a safety check: each is
 * matched to a `permission_denied` event by its tool call id. A denial with no matching event, or
 * one for any other reason, is not counted here.
 */
export function safetyCheckDenials(result, deniedBy = []) {
  const denials = Array.isArray(result?.permission_denials) ? result.permission_denials : []
  const safety = new Set(deniedBy.filter(denial => denial.reasonType === SAFETY_CHECK && denial.toolUseId).map(denial => denial.toolUseId))
  return denials.filter(denial => typeof denial?.tool_use_id === 'string' && safety.has(denial.tool_use_id)).length
}

/**
 * Turn one finished `claude` step into an outcome for the ledger's vocabulary. `stepNumber` is the
 * number written into the reason. Order: the wall-clock kill, a spawn that produced nothing, the
 * result subtype, a success result that still carries `is_error`, then denials under bypass.
 *
 * A `success` result with `is_error` is the CLI's shape for an API-level error. In a run of the driver a
 * usage limit, a refused token, a server error and a missing connection never reach here (bin/run.mjs
 * stops the phase on `apiStop` first); in a chain probe (lib/arm-chain.mjs) all but the first do. A
 * context-window or output-length error is the arm's own failure: `capped` with `cap: context at step
 * <n>`, so the run stays in the report as capped. Anything else (a 400, a 403, a timeout, no status and
 * no wording that is known) says nothing about the arm: `harness_failure` with the `api_error_status` in the reason.
 *
 * A denial under bypass means the run was not given what every arm is given, so it is
 * `harness_failure`, except a denial by Claude Code's own safety check (`outcome.deniedBy`, from the
 * stream): that check is part of the tool, refuses the same command in every arm, and leaves the
 * arm to carry on, as any failed command does. Such a denial is still counted in
 * `permission_denials` and in the report's total (owner's decision of 2026-12-21).
 *
 * @returns {{ status: string, reason: string|null }}
 */
export function classifyStep({ outcome, stepNumber, bypass = true }) {
  if (outcome.timedOut) return { status: 'capped', reason: `cap: wall-clock at step ${stepNumber}` }
  if (outcome.spawnError) return { status: 'harness_failure', reason: `spawn: ${outcome.spawnError}` }
  if (!outcome.init) {
    return { status: 'harness_failure', reason: `spawn: exited ${outcome.exitCode ?? outcome.signal} before its first stream event` }
  }
  if (!outcome.result) {
    return { status: 'harness_failure', reason: `spawn: exited ${outcome.exitCode ?? outcome.signal} without a result event` }
  }
  const subtype = outcome.result.subtype
  if (CAP_SUBTYPES.includes(subtype)) return { status: 'capped', reason: `cap: ${subtype} at step ${stepNumber}` }
  if (subtype !== 'success') {
    return { status: 'harness_failure', reason: `subtype: ${subtype ?? 'none'} at step ${stepNumber}` }
  }
  if (outcome.result.is_error === true) {
    if (typeof outcome.result.result === 'string' && CONTEXT_LIMIT_TEXT.test(outcome.result.result)) {
      return { status: 'capped', reason: `cap: context at step ${stepNumber}` }
    }
    const apiStatus = outcome.result.api_error_status
    const detail = apiStatus === null || apiStatus === undefined ? '' : ` (api_error_status ${apiStatus})`
    return { status: 'harness_failure', reason: `subtype: success with is_error at step ${stepNumber}${detail}` }
  }
  const all = Array.isArray(outcome.result.permission_denials) ? outcome.result.permission_denials.length : 0
  const denials = all - safetyCheckDenials(outcome.result, outcome.deniedBy)
  if (bypass && outcome.permissionMode === 'bypassPermissions' && denials > 0) {
    return { status: 'harness_failure', reason: `permission: ${denials} denials at step ${stepNumber}` }
  }
  return { status: 'ok', reason: null }
}

/**
 * Turn one finished `shell` step into an outcome for the ledger's vocabulary: over the transcript
 * budget, the wall-clock kill, a spawn that failed, then a non-zero exit. A usage limit or another API
 * error in the transcripts is not judged here; the caller reads it from the step's own transcripts, after a
 * `stalled` verdict (bin/run.mjs). `stepNumber` is the number written into the reason.
 *
 * @param {{ outcome: { overBudget?: boolean, timedOut?: boolean, spawnError?: string|null, exitCode?: number|null, signal?: string|null }, stepNumber: number }} o
 * @returns {{ status: string, reason: string|null }}
 */
export function classifyShellStep({ outcome, stepNumber }) {
  if (outcome.overBudget) return { status: 'capped', reason: `cap: shell budget at step ${stepNumber}` }
  if (outcome.timedOut) return { status: 'capped', reason: `cap: wall-clock at step ${stepNumber}` }
  if (outcome.spawnError) return { status: 'harness_failure', reason: `spawn: the shell step could not start: ${outcome.spawnError}` }
  if (outcome.exitCode !== 0) return { status: 'stalled', reason: `shell: exit ${outcome.exitCode ?? outcome.signal} at step ${stepNumber}` }
  return { status: 'ok', reason: null }
}
