// The git calls the kettle target scripts make. One definition of the environment (no global or
// system config, so a hostile user config cannot change what `git archive` or `git show` returns)
// and of the failure message, read by snapshot.mjs and materialize.mjs.

import { spawnSync } from 'node:child_process'

export const GIT_ENV = Object.freeze({
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
  NODE_TEST_CONTEXT: undefined
})

const MAX_BUFFER = 256 * 1024 * 1024

/**
 * Run `git -C repo <args>` and return stdout as a Buffer. Throws an Error that carries the
 * command and git's own stderr, so a caller can name what it was doing.
 */
export function gitBuffer(repo, args, { input } = {}) {
  const run = spawnSync('git', ['-C', repo, ...args], { env: GIT_ENV, input, maxBuffer: MAX_BUFFER })
  if (run.error) throw new Error(`git ${args.join(' ')} could not start in ${repo}: ${run.error.message}`)
  if (run.status !== 0) {
    const detail = (run.stderr?.toString('utf8') || '').trim()
    throw new Error(`git ${args.join(' ')} failed in ${repo} (exit ${run.status})${detail ? `: ${detail}` : ''}`)
  }
  return run.stdout
}

/** Like gitBuffer, as trimmed text. */
export function git(repo, args, options) {
  return gitBuffer(repo, args, options).toString('utf8').trim()
}

/** The full commit id a revision resolves to, or null when it does not name a commit here. */
export function resolveCommit(repo, rev) {
  const run = spawnSync('git', ['-C', repo, 'rev-parse', '--verify', '--quiet', `${rev}^{commit}`], { env: GIT_ENV })
  if (run.error || run.status !== 0) return null
  return run.stdout.toString('utf8').trim() || null
}
