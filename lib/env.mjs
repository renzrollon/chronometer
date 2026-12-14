// Copied from interlock v1.7.0 (eff18b6) scripts/host-probe.mjs plan (the clean login environment)
//
// The environment every `claude` child and every shell step runs under (spec: run-isolation).
// host-probe builds {HOME, USER, PATH, TERM} for a headless child and starts it through a login
// shell; this copy keeps that shape and adds what a measured run needs:
//   - exactly one authentication variable, named by the phase, and a refusal naming it when the
//     parent does not hold it;
//   - the run's own variables (the fresh CLAUDE_CONFIG_DIR, an arm's telemetry switch);
//   - CLAUDE_CODE_DISABLE_AUTO_MEMORY=1, DISABLE_UPDATES=1 and OPENSPEC_TELEMETRY=0, always, so a
//     run's memory, the CLI version and OpenSpec's telemetry never move under it.
// Gateway and model variables (ANTHROPIC_BASE_URL, ANTHROPIC_MODEL, ...), NODE_TEST_CONTEXT and
// the parent's own CLAUDE_CONFIG_DIR are never copied, because only the names above are.

import { existsSync } from 'node:fs'

/** Set last, so no phase or arm can switch them off. */
const ALWAYS = Object.freeze({
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
  DISABLE_UPDATES: '1',
  OPENSPEC_TELEMETRY: '0'
})

/**
 * @param {{ parentEnv?: Record<string, string|undefined>, authVar: string, runEnv?: Record<string, string|undefined> }} o
 * @returns {Record<string, string>}
 */
export function cleanChildEnv({ parentEnv = process.env, authVar, runEnv = {} } = {}) {
  if (typeof authVar !== 'string' || !authVar) {
    throw new Error('a phase must name its authentication variable (authVar)')
  }
  const token = parentEnv[authVar]
  if (typeof token !== 'string' || token === '') {
    throw new Error(`the authentication variable ${authVar} is not set (or is empty) in the parent environment; refusing to start without it`)
  }
  const env = {}
  if (parentEnv.HOME) env.HOME = parentEnv.HOME
  if (parentEnv.USER) env.USER = parentEnv.USER
  if (parentEnv.PATH) env.PATH = parentEnv.PATH
  env.TERM = parentEnv.TERM && parentEnv.TERM !== 'dumb' ? parentEnv.TERM : 'xterm-256color'
  env[authVar] = token
  for (const [key, value] of Object.entries(runEnv)) {
    if (value === undefined || value === null) continue
    if (key === 'NODE_TEST_CONTEXT') continue
    env[key] = String(value)
  }
  return { ...env, ...ALWAYS }
}

/**
 * The same environment minus the authentication variable, for graders that execute run code
 * (design D29): hidden tests, pass-to-pass, the arm's own suite and `knip` must never see a token.
 */
export function gradingEnv({ parentEnv = process.env, authVars = [], runEnv = {} } = {}) {
  const env = {}
  for (const key of ['HOME', 'USER', 'PATH']) if (parentEnv[key]) env[key] = parentEnv[key]
  env.TERM = parentEnv.TERM && parentEnv.TERM !== 'dumb' ? parentEnv.TERM : 'xterm-256color'
  for (const [key, value] of Object.entries(runEnv)) {
    if (value !== undefined && value !== null && key !== 'NODE_TEST_CONTEXT') env[key] = String(value)
  }
  for (const name of ['CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY', ...authVars]) delete env[name]
  return { ...env, ...ALWAYS }
}

/**
 * host-probe's `shell` field: `exec "$0" "$@"` runs the binary with its argv untouched by the
 * shell, and `-l` makes it a login shell. Returns [file, ...args] for `spawn`.
 *
 * Note for callers: a macOS login shell runs `path_helper`, which can reorder PATH. The pin is
 * asserted from `system/init` and `--version` regardless, so a stub or wrong binary is refused.
 */
export function loginShellArgv(bin, args = [], { exists = existsSync } = {}) {
  const shellPath = exists('/bin/zsh') ? '/bin/zsh' : exists('/bin/bash') ? '/bin/bash' : '/bin/sh'
  const login = shellPath === '/bin/sh' ? [] : ['-l']
  return [shellPath, ...login, '-c', 'exec "$0" "$@"', bin, ...args]
}
