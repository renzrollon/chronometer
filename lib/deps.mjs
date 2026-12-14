// The dependency cache: one install per lockfile, copied into every tree that runs a target's code.
// Spec: eval-targets "Dependency cache built by one command", "Installs are offline unless asked",
// "Dependency copies are independent". Design: decisions 5 and 6, D7, D10, D11, D12, D27.
//
//   depsKey({ target, inputs, nodeMajor })  -> '<sha256>-<platform>-<arch>-node<major>', null without an install
//   inputsFromSnapshot({ target, snapshotDir }) -> [{ path, bytes }]
//   inputsFromGit({ target, repo, commit })     -> [{ path, bytes }] via read-only `git show`
//   nodeMajorOf(env)                        -> the major of the `node` on env.PATH, never process.version
//   installCommand(target)                  -> the declared install command as text, for a message
//   depsEntryDir({ root, target, key })     -> <root>/.cache/<name>/deps/<key>
//   installDeps({ root, target, snapshotDir, online, env, timeoutMs }) -> { status, key, dir, message }
//   placeDeps({ root, target, snapshotDir, treeDir, command, env }) -> { key, dir } | null
//
// Only `bin/targets.mjs install` calls installDeps. Runs and grading call placeDeps, which copies
// and never installs. A copy is never a link into the cache.

import { createHash, randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { appendFileSync, constants, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { gradingEnv } from './env.mjs'
import { resolveInTree } from './scratch.mjs'
import { SHELL_TIMEOUT_MS, timeoutReason } from './shell.mjs'
import { gitBuffer } from './target-git.mjs'
import { cacheDir } from './targets.mjs'

const TAIL_LINES = 40

/** The install inputs of a target, as a sorted list of unique posix paths. */
const inputPaths = target => [...new Set(target.install.inputs)].sort()

/** Read the major version of the `node` that `env.PATH` resolves, with `node --version`. */
export function nodeMajorOf(env = process.env) {
  const run = spawnSync('node', ['--version'], { env: { PATH: env.PATH ?? '' }, encoding: 'utf8' })
  const match = /^v(\d+)\./.exec((run.stdout ?? '').trim())
  if (run.error || run.status !== 0 || !match) {
    throw new Error(`could not read the Node version: \`node --version\` on the grading PATH ${run.error ? `failed (${run.error.message})` : `printed "${(run.stdout ?? '').trim()}"`}`)
  }
  return Number(match[1])
}

/** The full `node --version` text on `env.PATH`, e.g. `v22.13.0`, or null when it cannot be read. */
export function nodeVersionOf(env = process.env) {
  const run = spawnSync('node', ['--version'], { env: { PATH: env.PATH ?? '' }, encoding: 'utf8' })
  return run.error || run.status !== 0 ? null : (run.stdout ?? '').trim() || null
}

/** SHA-256 over each input file's path and bytes, then the platform, CPU and Node major. */
export function depsKey({ target, inputs, nodeMajor }) {
  if (!target?.install) return null
  if (!Number.isInteger(nodeMajor)) throw new Error('depsKey needs the Node major version, read from `node --version` on the grading PATH')
  const wanted = inputPaths(target)
  const byPath = new Map((inputs ?? []).map(({ path, bytes }) => [path, bytes]))
  const hash = createHash('sha256')
  for (const path of wanted) {
    if (!byPath.has(path)) throw new Error(`target ${target.name}: the install input ${path} is missing`)
    const content = createHash('sha256').update(byPath.get(path)).digest('hex')
    hash.update(`${path}\0${content}\n`)
  }
  return `${hash.digest('hex')}-${process.platform}-${process.arch}-node${nodeMajor}`
}

/** The install input files of a snapshot directory. Throws naming the first one that is missing. */
export function inputsFromSnapshot({ target, snapshotDir }) {
  return inputPaths(target).map(path => {
    const file = join(snapshotDir, path)
    if (!existsSync(file)) throw new Error(`target ${target.name}: the snapshot ${snapshotDir} holds no install input ${path}`)
    return { path, bytes: readFileSync(file) }
  })
}

/** The install input files of a commit, read with `git show`. Read-only. */
export function inputsFromGit({ target, repo, commit }) {
  return inputPaths(target).map(path => ({ path, bytes: gitBuffer(repo, ['show', `${commit}:${path}`]) }))
}

/** The declared install command as one line of text. This module is the only one that runs it. */
export function installCommand(target) {
  return target.install.argv.join(' ')
}

export function depsEntryDir({ root, target, key }) {
  return join(cacheDir(root, target), 'deps', key)
}

/** The key a snapshot directory gives, under the Node on `env.PATH`. */
function snapshotKey({ target, snapshotDir, env }) {
  return depsKey({ target, inputs: inputsFromSnapshot({ target, snapshotDir }), nodeMajor: nodeMajorOf(env) })
}

/** The directory the lockfile lives in, relative to the snapshot root. */
function installCwd(target) {
  const inputs = inputPaths(target)
  const lock = inputs.find(path => /lock|shrinkwrap/i.test(basename(path))) ?? inputs[0]
  return dirname(lock)
}

const tail = text => text.split('\n').filter(line => line !== '').slice(-TAIL_LINES).join('\n')

function countFiles(dir) {
  let count = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) count += countFiles(path)
    else count += 1
  }
  return count
}

/**
 * Install the target's dependencies for a snapshot into the cache, once per key.
 * Returns `{ status, key, dir, message }`; `status` is `installed`, `exists`, `no-install` or
 * `failed`. It never throws for an installer failure; the message holds the output tail. An
 * installer still running after `timeoutMs` is killed, which is a failure like any other.
 *
 * @param {{ root: string, target: object, snapshotDir: string, online?: boolean, env?: object, timeoutMs?: number }} o
 */
export function installDeps({ root, target, snapshotDir, online = false, env = process.env, timeoutMs = SHELL_TIMEOUT_MS }) {
  if (!target.install) return { status: 'no-install', key: null, dir: null, message: `target ${target.name} declares no install` }
  const grading = gradingEnv({ parentEnv: env })
  const key = snapshotKey({ target, snapshotDir, env: grading })
  const dir = depsEntryDir({ root, target, key })
  if (existsSync(dir)) return { status: 'exists', key, dir, message: `target ${target.name}: the dependency entry ${key} already exists; nothing installed` }

  const depsRoot = join(cacheDir(root, target), 'deps')
  mkdirSync(depsRoot, { recursive: true })
  const tempDir = mkdtempSync(join(depsRoot, '.tmp-'))
  const fail = message => {
    rmSync(tempDir, { recursive: true, force: true })
    return { status: 'failed', key, dir, message }
  }
  try {
    for (const { path, bytes } of inputsFromSnapshot({ target, snapshotDir })) {
      mkdirSync(dirname(join(tempDir, path)), { recursive: true })
      writeFileSync(join(tempDir, path), bytes)
    }
    const installEnv = { ...grading, ...(online ? {} : target.install.offlineEnv ?? {}) }
    const [command, ...args] = target.install.argv
    const run = spawnSync(command, args, { cwd: join(tempDir, installCwd(target)), env: installEnv, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: timeoutMs, killSignal: 'SIGKILL' })
    if (run.error || run.status !== 0) {
      const output = tail(`${run.stdout ?? ''}\n${run.stderr ?? ''}`)
      const why = timeoutReason(run, timeoutMs) ?? (run.error ? `could not start (${run.error.message})` : `exited ${run.status ?? run.signal}`)
      const lines = [`target ${target.name}: \`${installCommand(target)}\` ${why}`, output]
      if (!online) lines.push('the install ran offline; run it again with --online to let the installer reach the registry')
      return fail(lines.filter(Boolean).join('\n'))
    }
    const installed = join(tempDir, target.install.dir)
    if (!existsSync(installed)) return fail(`target ${target.name}: the install finished but made no ${target.install.dir}`)
    writeFileSync(join(tempDir, 'deps.json'), `${JSON.stringify({
      key,
      argv: target.install.argv,
      node: nodeVersionOf(grading),
      platform: process.platform,
      arch: process.arch,
      online,
      files: countFiles(installed)
    }, null, 2)}\n`)
    try {
      renameSync(tempDir, dir)
    } catch (error) {
      if (existsSync(dir)) {
        rmSync(tempDir, { recursive: true, force: true })
        return { status: 'exists', key, dir, message: `target ${target.name}: the dependency entry ${key} appeared while this install ran; kept the existing entry` }
      }
      throw error
    }
  } catch (error) {
    rmSync(tempDir, { recursive: true, force: true })
    throw error
  }
  return { status: 'installed', key, dir, message: `target ${target.name}: installed the dependency entry ${key}` }
}

/**
 * Copy the cache entry's dependency directory into a tree, as an independent copy.
 * `command` is the install command the error names when the entry is missing.
 * A target with no install is a no-op and returns null. The tree may be a run's: a directory on the
 * way to the destination that is a link out of the tree is refused, and nothing is deleted or copied.
 *
 * @param {{ root: string, target: object, snapshotDir: string, treeDir: string, command?: string, env?: object }} o
 */
export function placeDeps({ root, target, snapshotDir, treeDir, command = `node bin/targets.mjs install ${target?.name}`, env = process.env }) {
  if (!target.install) return null
  const key = snapshotKey({ target, snapshotDir, env: gradingEnv({ parentEnv: env }) })
  const source = join(depsEntryDir({ root, target, key }), target.install.dir)
  if (!existsSync(source)) throw new Error(`target ${target.name}: no dependency entry for the key ${key}; run \`${command}\``)

  resolveInTree(treeDir, dirname(target.install.dir))
  const destination = join(treeDir, target.install.dir)
  mkdirSync(dirname(destination), { recursive: true })
  const partial = join(dirname(destination), `.${basename(destination)}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`)
  try {
    cpSync(source, partial, { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE })
    rmSync(destination, { recursive: true, force: true })
    renameSync(partial, destination)
  } catch (error) {
    rmSync(partial, { recursive: true, force: true })
    throw new Error(`target ${target.name}: the dependency copy into ${destination} failed: ${error.message}`)
  }

  const gitDir = join(treeDir, '.git')
  if (statSync(gitDir, { throwIfNoEntry: false })?.isDirectory()) {
    const info = join(gitDir, 'info')
    mkdirSync(info, { recursive: true })
    const exclude = join(info, 'exclude')
    const line = `/${target.install.dir}`
    const present = existsSync(exclude) ? readFileSync(exclude, 'utf8').split('\n') : []
    if (!present.includes(line)) appendFileSync(exclude, `${present.length > 0 && present.at(-1) !== '' ? '\n' : ''}${line}\n`)
  }
  return { key, dir: destination }
}
