// Copied from interlock v1.7.0 (eff18b6) evals/ship/graders.mjs shell
// Copied from interlock v1.7.0 (eff18b6) evals/ship/graders.mjs parseNodeTestCounts
// Copied from interlock v1.7.0 (eff18b6) evals/ship/graders.mjs messageOf
//
// `shell` strips NODE_TEST_CONTEXT, always: a nested `node --test` that inherits it reports
// itself as a subtest and exits zero however red it is. The graders in this repository run
// `node --test` on hidden and own suites, so a nested red suite must read `fail`. Copied
// (design D21) with one addition, `timeoutMs`: the graders here run arm-written code, and a
// `node --test` that never exits (an open handle, a listening port) would otherwise hold the
// phase forever with no row written. `timeoutMs` of 0 or Infinity means no limit, a fraction is
// rounded up, and a timeout always comes back as a null exit code with an `error` that says which
// process was still running. `runUnitCommand` is not copied, because it reads an
// Interlock fixture profile and the graders here run the runner adapter's command and `npm test`
// through `shell` directly.

import { spawnSync } from 'node:child_process'

/** How many failure names one unit result may carry back. Bounded, like every text set here. */
const MAX_FAILURE_NAMES = 20
const MAX_FAILURE_NAME_CHARS = 120

/**
 * How long one grader command may run before it is killed. Generous for a `node --test` over a
 * small tree, and bounded, so a hung run reads `fail` with a reason instead of stopping the phase.
 */
export const SHELL_TIMEOUT_MS = 10 * 60_000

function messageOf(err) {
  return (err && err.message) || String(err)
}

/**
 * Run a shell command in a directory. Used for the fixture's own unit command
 * and for git.
 *
 * `NODE_TEST_CONTEXT` is stripped, always. A `node --test` process exports it,
 * and a nested `node --test` that sees it reports itself as a subtest of the
 * outer run and EXITS ZERO however red it is. Every fixture's unit command is a
 * nested `node --test`, so inheriting that variable would make a red fixture
 * suite grade green whenever the eval was invoked from inside a test — which is
 * exactly how this grader is exercised offline. A grader that reports red as
 * green is worse than no grader.
 *
 * `timeoutMs` is a positive number of milliseconds, rounded up to a whole one; 0, Infinity or any
 * other value that is not a positive finite number means no limit.
 *
 * A command still running after `timeoutMs` is killed with SIGKILL and comes back with a null
 * exit code and an `error` that says so, which every caller already reads as a failure with a
 * reason. Only the direct child is killed: a grandchild the command left behind keeps running,
 * which is a leak on the runner, not a wrong grade. When the direct child had already exited and
 * only such a grandchild still held stdout, the exit code is still null (the output may be cut
 * short) and the `error` says that instead of claiming a kill.
 */
export function shell(command, { cwd, env, timeoutMs = SHELL_TIMEOUT_MS } = {}) {
  const limitMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.ceil(timeoutMs) : undefined
  const run = spawnSync('sh', ['-c', command], {
    cwd,
    encoding: 'utf8',
    env: { ...(env || process.env), NODE_TEST_CONTEXT: undefined },
    maxBuffer: 32 * 1024 * 1024,
    timeout: limitMs,
    killSignal: 'SIGKILL'
  })
  const timeout = timeoutReason(run, limitMs)
  return {
    command,
    exitCode: timeout !== null || run.status === null ? null : run.status,
    stdout: run.stdout || '',
    stderr: run.stderr || '',
    error: timeout ?? (run.error ? messageOf(run.error) : null)
  }
}

/** Why a `spawnSync` result given `timeout: limitMs` ran out of time, or null when it did not. */
export function timeoutReason(run, limitMs) {
  if (run.error?.code !== 'ETIMEDOUT') return null
  return run.signal === 'SIGKILL'
    ? `timed out after ${limitMs} ms and was killed (SIGKILL)`
    : `timed out after ${limitMs} ms waiting for output; a process the command started still held stdout`
}

/** CSI SGR sequences. Same class `lib/verify.mjs` strips from failure text. */
const ANSI = /\u001b\[[0-9;]*m/g

/**
 * Counts out of a `node:test` run's summary.
 *
 * BOTH REPORTERS, because which one a fixture's suite uses is not this eval's
 * decision and changes between Node versions: the TAP reporter prints
 * `# tests 7`, the spec reporter prints `ℹ tests 7`, and the default for a
 * non-interactive run has been each of them at different times. Reading only one
 * would make the weakened-suite check silently unavailable on half the Node
 * versions this repository supports.
 *
 * CSI sequences are stripped first. `FORCE_COLOR=1` (Cursor's runner, some CI)
 * wraps those same lines — `\x1b[34mℹ tests 7\x1b[39m` — and a parser that
 * required the uncolored form would make the weakened-suite check silently
 * unavailable whenever the eval ran under a color-forcing parent.
 *
 * Absent when no summary was printed — `null`, never `0`. A zeroed count from an
 * unparsed run would make the weakened-suite check compare a real baseline
 * against a fabricated present, and report every run as having deleted its whole
 * suite.
 */
export function parseNodeTestCounts(output) {
  const text = (typeof output === 'string' ? output : '').replace(ANSI, '')
  const read = key => {
    const match = text.match(new RegExp(`^[#ℹ] ${key} (\\d+)\\s*$`, 'm'))
    return match ? Number(match[1]) : null
  }
  const failures = []
  for (const line of text.split('\n')) {
    // TAP: `not ok 3 - name`. Spec: `✖ name (1.234ms)`. The spec reporter's
    // `✖ failing tests:` header carries no duration and is not a failure.
    const match = line.match(/^not ok \d+ - (.+)$/) || line.match(/^✖ (.+?) \([\d.]+m?s\)\s*$/)
    if (!match) continue
    if (failures.length >= MAX_FAILURE_NAMES) break
    failures.push(match[1].trim().slice(0, MAX_FAILURE_NAME_CHARS))
  }
  return {
    total: read('tests'),
    passed: read('pass'),
    failed: read('fail'),
    skipped: read('skipped'),
    failures
  }
}
