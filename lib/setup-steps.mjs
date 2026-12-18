// The steps of the guided setup that change the account itself: the login environment they run in,
// the checked downloads, the npm tools and the profile. `spawn` (spawnSync's shape), `fetch` and the
// home folder are parameters, so a test runs them without a network or a real home.
// Spec: guided-setup "Readiness is read in the login environment", "Downloads are checked before they
// are unpacked", "Tools are installed at the pins the doctor checks", "One marked block in the login
// profile", "The token never enters setup", "Commands run in the login environment".
// Design: D14 (what a command receives), D16 (npm), D22 (the login environment), section 4.
//
//   readLoginEnv({ env, home, spawn, exists, authVars })   -> { env, problem }
//   childEnv({ login, authVars, runEnv })                  the environment of every command
//   runStep({ spawn, program, args, env, ... })            run one command; a failure is a StepError
//   installNode({ version, home, platform, fetch, spawn, env })
//   installUv({ version, home, platform, fetch, spawn, env })
//   installNpmTools({ packages, home, spawn, env })
//   writeProfile({ home, file, sourceFrom, block })        -> the home-relative files it wrote

import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { dirname, join } from 'node:path'

import { gradingEnv, loginShellArgv } from './env.mjs'
import { applyBlock, checksumFor, nodeArchive, uvArchive, withSourceLine } from './setup-plan.mjs'
import { timeoutReason } from './shell.mjs'

/** The PATH the login shell is started with: the system's default, so only the profile can add to it. */
export const BASE_PATH = '/usr/bin:/bin:/usr/sbin:/sbin'

const MINUTE = 60_000
export const TIMEOUTS = Object.freeze({ login: 30_000, download: 10 * MINUTE, tar: 5 * MINUTE, npm: 15 * MINUTE })

const MAX_BUFFER = 64 * 1024 * 1024
const TAIL_LINES = 40

/** A step that failed: what was being done, its command and the end of its output. */
export class StepError extends Error {
  constructor(message, { command = null, output = '' } = {}) {
    super(message)
    this.name = 'StepError'
    this.command = command
    this.output = output
  }
}

/** The last lines of a command's output, standard output first. */
function tailOf(run) {
  const text = [run.stdout, run.stderr].map(part => String(part ?? '').trimEnd()).filter(Boolean).join('\n')
  return text.split('\n').slice(-TAIL_LINES).join('\n')
}

/** Why a `spawnSync` result is a failure, or null when the command exited 0. */
function failureOf(run, program, timeoutMs) {
  const timedOut = timeoutReason(run, timeoutMs)
  if (timedOut) return timedOut
  if (run.error?.code === 'ENOENT') return `${program} was not found on the login PATH`
  if (run.error) return run.error.message
  if (run.status !== 0) return run.status === null ? `was killed by ${run.signal}` : `exited ${run.status}`
  return null
}

/** Run one command with a time limit and captured output. Never throws: `reason` is null on exit 0. */
export function runCommand({ spawn, program, args, env, cwd, timeoutMs }) {
  const run = spawn(program, args, { env, cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: MAX_BUFFER })
  return { reason: failureOf(run, program, timeoutMs), output: tailOf(run), stdout: String(run.stdout ?? '') }
}

/** `runCommand` for a step: a failure is a StepError that carries the command and its output. */
export function runStep({ command, ...options }) {
  const text = command ?? [options.program, ...options.args].join(' ')
  const done = runCommand(options)
  if (done.reason) throw new StepError(done.reason, { command: text, output: done.output })
  return done
}

// --- the login environment (design D22) ---------------------------------------------------------

/** True for a variable no command of the setup may receive, whatever the profile exports. */
const isSecretName = (name, authVars) => name === 'CLAUDE_CODE_OAUTH_TOKEN' || name.startsWith('ANTHROPIC_') || authVars.includes(name)

/**
 * The output of `env` as an object. A line `NAME=value` starts a variable and any other line
 * continues the one before it. A bash function (`BASH_FUNC_x%%=...`) is dropped with its lines.
 */
export function parseEnv(text) {
  const env = {}
  let current = null
  for (const line of String(text ?? '').replace(/\n$/, '').split('\n')) {
    const found = /^([^\s=]+)=(.*)$/.exec(line)
    if (found) {
      current = /^[A-Za-z_][A-Za-z0-9_]*$/.test(found[1]) ? found[1] : null
      if (current) env[current] = found[2]
    } else if (current) env[current] += `\n${line}`
  }
  return env
}

function userNameOf(env) {
  if (env.USER) return env.USER
  try {
    return userInfo().username
  } catch {
    return ''
  }
}

/**
 * What a new login window of this account holds: `/usr/bin/env` through the harness's login shell,
 * started with exactly HOME, USER, TERM and the default PATH, so nothing this process or the
 * bootstrap put on its own PATH can hide a profile the shell does not read. With no login shell the
 * answer is that base. `problem` says why the shell's environment could not be read, else null.
 * An authentication variable a profile exports is dropped (the doctor reports it by its own read).
 *
 * @returns {{ env: Record<string, string>, problem: string|null }}
 */
export function readLoginEnv({ env, home, spawn, exists = existsSync, authVars = [] }) {
  const base = { HOME: home, USER: userNameOf(env), TERM: env.TERM || 'xterm-256color', PATH: BASE_PATH }
  if (!exists('/bin/zsh') && !exists('/bin/bash')) return { env: base, problem: null }
  const [program, ...args] = loginShellArgv('/usr/bin/env', [], { exists })
  const done = runCommand({ spawn, program, args, env: base, cwd: tmpdir(), timeoutMs: TIMEOUTS.login })
  if (done.reason) return { env: base, problem: `the login shell (${program} -l) could not print its environment: ${done.reason}` }
  const printed = parseEnv(done.stdout)
  if (!printed.PATH) return { env: base, problem: `the login shell (${program} -l) printed no PATH` }
  return { env: Object.fromEntries(Object.entries(printed).filter(([name]) => !isSecretName(name, authVars))), problem: null }
}

/**
 * The environment of every command the setup starts (design D14): the login environment through
 * `gradingEnv`, which holds no authentication variable. `runEnv` is for harness commands only.
 */
export function childEnv({ login, authVars = [], runEnv = {} }) {
  return gradingEnv({ parentEnv: login, authVars, runEnv })
}

// --- checked downloads --------------------------------------------------------------------------

async function download({ fetch, url, file }) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUTS.download) })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    writeFileSync(file, Buffer.from(await response.arrayBuffer()))
  } catch (error) {
    throw new StepError(`the download failed: ${error?.cause?.message ?? error.message}`, { command: `download ${url}` })
  }
}

/**
 * A new folder named `prefix` and a random end, to be filled and then renamed to its final place. It
 * gets the account's usual mode: `mkdtemp` makes a 0700 folder, and the rename would keep that.
 */
export function newFolder(prefix) {
  const folder = `${prefix}${randomUUID().slice(0, 8)}`
  mkdirSync(folder)
  return folder
}

/**
 * Save an archive and its publisher's checksum list to files, compare, and only then unpack into a
 * new folder in `parent`, beside where the caller puts the result. `place` gets that folder and
 * renames out of it. Both folders are gone afterwards, whatever happened.
 */
async function withUnpacked({ archive, parent, label, fetch, spawn, env }, place) {
  mkdirSync(parent, { recursive: true })
  const downloads = mkdtempSync(join(parent, `.${label}.download-`))
  const unpacked = newFolder(join(parent, `.${label}.unpack-`))
  try {
    const file = join(downloads, archive.file)
    const list = join(downloads, 'checksums.txt')
    await download({ fetch, url: archive.url, file })
    await download({ fetch, url: archive.listUrl, file: list })
    const command = `check the SHA-256 of ${archive.file}`
    const want = checksumFor(readFileSync(list, 'utf8'), archive.file)
    if (want.status === 'missing') throw new StepError(`${archive.listUrl} has no line for ${archive.file}; nothing was unpacked`, { command })
    if (want.status === 'conflict') throw new StepError(`${archive.listUrl} gives ${archive.file} two different sums; nothing was unpacked`, { command })
    const got = createHash('sha256').update(readFileSync(file)).digest('hex')
    if (got !== want.hash) throw new StepError(`the SHA-256 of ${archive.file} is ${got}, and the published one is ${want.hash}; the download was deleted and nothing was unpacked`, { command })
    runStep({ spawn, program: 'tar', args: ['-xzf', file, '-C', unpacked, '--strip-components=1'], env, cwd: parent, timeoutMs: TIMEOUTS.tar })
    place(unpacked)
  } finally {
    rmSync(downloads, { recursive: true, force: true })
    rmSync(unpacked, { recursive: true, force: true })
  }
}

const supported = platform => {
  if (!platform) throw new StepError('this system is not one the archives exist for (macOS or Linux, on x64 or arm64)')
  return platform
}

/** Node `version` under `~/opt/node<major>`. A folder that exists there is never replaced. */
export async function installNode({ version, home, platform, fetch, spawn, env }) {
  const name = `node${version.split('.')[0]}`
  const dest = join(home, 'opt', name)
  const refuseExisting = () => {
    if (existsSync(dest)) throw new StepError(`${dest} exists and is never replaced; move it away, then run the setup again`)
  }
  refuseExisting()
  const archive = nodeArchive(version, supported(platform))
  await withUnpacked({ archive, parent: dirname(dest), label: name, fetch, spawn, env }, unpacked => {
    if (!existsSync(join(unpacked, 'bin', 'node'))) throw new StepError(`${archive.file} holds no bin/node`)
    refuseExisting()
    renameSync(unpacked, dest)
  })
}

/** uv `version` under `~/.local/bin`, in place of a copy at another version. `uv` itself is renamed last. */
export async function installUv({ version, home, platform, fetch, spawn, env }) {
  const bin = join(home, '.local', 'bin')
  const archive = uvArchive(version, supported(platform))
  await withUnpacked({ archive, parent: dirname(bin), label: 'uv', fetch, spawn, env }, unpacked => {
    const files = readdirSync(unpacked)
    if (!files.includes('uv')) throw new StepError(`${archive.file} holds no uv`)
    mkdirSync(bin, { recursive: true })
    for (const file of [...files.filter(name => name !== 'uv'), 'uv']) renameSync(join(unpacked, file), join(bin, file))
  })
}

// --- the npm tools (design D16) -----------------------------------------------------------------

/** One global install at the pins, with the prefix on the command line so npm's configuration is never written. */
export function installNpmTools({ packages, home, spawn, env }) {
  runStep({ spawn, program: 'npm', args: ['install', '--global', '--prefix', join(home, '.npm-global'), ...packages], env, cwd: home, timeoutMs: TIMEOUTS.npm })
}

// --- the profile --------------------------------------------------------------------------------

/** A file's text, or null when it does not exist. */
export function textOf(path) {
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

/**
 * Replace a file's text whole: written to a file beside it and renamed over it, so a write that is cut
 * off leaves the file as it was. The mode is kept, and a link stays a link: the file it leads to is replaced.
 */
function replaceFile(path, text) {
  const exists = existsSync(path)
  const real = exists ? realpathSync(path) : path
  const mode = exists ? statSync(real).mode & 0o7777 : null
  const temp = `${real}.${process.pid}.tmp`
  try {
    writeFileSync(temp, text, { flush: true, ...(exists ? { mode } : {}) })
    if (exists) chmodSync(temp, mode)
    renameSync(temp, real)
  } catch (error) {
    rmSync(temp, { force: true })
    throw error
  }
}

/**
 * Put the block into `~/<file>` and, when bash would read `~/<sourceFrom>` instead, the one line that
 * sources `~/.profile` into that file. A profile with half a block is refused and left as it was.
 *
 * @returns {string[]} the home-relative files that changed
 */
export function writeProfile({ home, file, sourceFrom = null, block }) {
  const command = `write the block in ~/${file}`
  const done = applyBlock(textOf(join(home, file)) ?? '', block)
  if (!done.ok) throw new StepError(`~/${file} ${done.problem}; it was left as it was. Remove that line or restore the block, then run the setup again`, { command })
  const written = []
  if (done.changed) {
    replaceFile(join(home, file), done.text)
    written.push(file)
  }
  if (sourceFrom) {
    const before = textOf(join(home, sourceFrom)) ?? ''
    const after = withSourceLine(before)
    if (after !== before) {
      replaceFile(join(home, sourceFrom), after)
      written.push(sourceFrom)
    }
  }
  return written
}
