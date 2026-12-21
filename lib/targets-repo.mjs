// The private targets repository. chronometer is public, so the targets' source and their hidden tests
// live in a private companion repository as one bundle per target (`<target>.bundle`, made with
// `git bundle create <file> --all`). The setup takes the source of every target that is missing or
// incomplete from it, and with a read-only token clones or updates it first (owner's instruction of
// 2026-12-21: everything else ready to run from this repository).
//
//   targetsRepoDir({ env, home })                 where the repository is on this machine
//   bundleIn(dir, target)                         the bundle of one target in it
//   targetsRepoStep({ dir, token, exists })       the plan step that brings it, or null
//   tokenEnv(env, token)                          what git receives for one call that uses the token
//   fetchTargetsRepo({ step, token, env, spawn }) carry out the step
//
// The token is given to git through GIT_CONFIG_* variables of that one call: never on a command line,
// never in a file, and the credential helper is off, so nothing stores it.

import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'

import { StepError, newFolder, runStep } from './setup-steps.mjs'

export const TARGETS_REPO = Object.freeze({
  url: 'https://github.com/renzrollon/chronometer-targets.git',
  host: 'https://github.com/',
  dirVar: 'CHRONOMETER_TARGETS',
  tokenVar: 'CHRONOMETER_TARGETS_TOKEN',
  defaultDir: Object.freeze(['IdeaProjects', 'chronometer-targets'])
})

const TIMEOUT_MS = 30 * 60_000

/** The repository's folder: the variable when it is set (a leading `~/` is the home folder), else ~/IdeaProjects/chronometer-targets. */
export function targetsRepoDir({ env = process.env, home }) {
  const given = env[TARGETS_REPO.dirVar]
  if (typeof given !== 'string' || given.trim() === '') return join(home, ...TARGETS_REPO.defaultDir)
  const text = given.trim()
  if (text === '~') return home
  if (text.startsWith('~/')) return join(home, text.slice(2))
  return isAbsolute(text) ? text : resolve(text)
}

export const bundleIn = (dir, target) => join(dir, `${target}.bundle`)

/**
 * The step that brings the repository, or null when there is nothing to do: a clone when the folder
 * is missing, a fast-forward when it exists. Both need the token; without one an existing folder is
 * used as it is and a missing one stays missing.
 */
export function targetsRepoStep({ dir, token, exists = existsSync }) {
  if (!token) return null
  const update = exists(dir)
  return {
    kind: 'targets',
    row: null,
    label: update ? `update the targets repository in ${dir}` : `clone the targets repository into ${dir}`,
    command: update ? `git -C ${dir} pull --ff-only (with ${TARGETS_REPO.tokenVar}, which is not stored)` : `git clone ${TARGETS_REPO.url} <new folder beside ${dir}> (with ${TARGETS_REPO.tokenVar}, which is not stored)`,
    program: null,
    argv: null,
    dir,
    update,
    children: []
  }
}

/** git's environment for one call: the token as an auth header for the host, no credential helper, no prompt. */
export function tokenEnv(env, token) {
  const basic = Buffer.from(`x-access-token:${token}`).toString('base64')
  return {
    ...env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'credential.helper',
    GIT_CONFIG_VALUE_0: '',
    GIT_CONFIG_KEY_1: `http.${TARGETS_REPO.host}.extraHeader`,
    GIT_CONFIG_VALUE_1: `Authorization: Basic ${basic}`
  }
}

/** Clone into a new folder beside `dir` and rename it into place, or fast-forward the folder that is there. */
export function fetchTargetsRepo({ step, token, env, spawn }) {
  if (!token) throw new StepError(`${TARGETS_REPO.tokenVar} is not set`)
  const gitEnv = tokenEnv(env, token)
  if (step.update) {
    runStep({ spawn, program: 'git', args: ['-C', step.dir, 'pull', '--ff-only', '--quiet'], env: gitEnv, cwd: step.dir, timeoutMs: TIMEOUT_MS, command: step.command })
    return
  }
  const parent = dirname(step.dir)
  mkdirSync(parent, { recursive: true })
  const folder = newFolder(join(parent, `.${basename(step.dir)}.clone-`))
  try {
    runStep({ spawn, program: 'git', args: ['clone', '--quiet', '--', TARGETS_REPO.url, folder], env: gitEnv, cwd: parent, timeoutMs: TIMEOUT_MS, command: step.command })
    if (existsSync(step.dir)) throw new StepError(`${step.dir} appeared while the clone ran; it was left as it is`)
    renameSync(folder, step.dir)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}
