// Helpers of the guided-setup tests (test/setup-steps, test/setup-targets, test/setup-cli): a spawn
// that records every call, a login shell that reads one profile file, archives served through `fetch`
// and a fixture harness root. Nothing here uses the network, the real home or a target checkout.

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, lstatSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

export function write(path, text, mode) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
  if (mode) chmodSync(path, mode)
}

/** Every path under `dir` with its content (a link's target, a folder's marker), for a before and after comparison. */
export function treeOf(dir) {
  const tree = {}
  const visit = path => {
    const stat = lstatSync(path)
    const name = relative(dir, path) || '.'
    if (stat.isSymbolicLink()) tree[name] = `-> ${readlinkSync(path)}`
    else if (stat.isDirectory()) {
      tree[name] = 'dir'
      for (const entry of readdirSync(path).sort()) visit(join(path, entry))
    } else tree[name] = `${stat.mode.toString(8)} ${sha256(readFileSync(path))}`
  }
  if (existsSync(dir)) visit(dir)
  return tree
}

/** True for a login-shell call: `/bin/zsh -l -c …` or `/bin/bash -l -c …`. */
export const isLoginCall = (program, args) => /^\/bin\/(?:zsh|bash)$/.test(program) && args[0] === '-l'

/**
 * A spawnSync-shaped function that records `{ program, args, env, cwd, timeout }` and answers from
 * `handler(call, real)`. `real()` runs the command for real; a handler that returns nothing does too.
 */
export function recordingSpawn(handler = () => undefined) {
  const calls = []
  const spawn = (program, args, options = {}) => {
    const call = { program, args: [...args], env: { ...options.env }, cwd: options.cwd, timeout: options.timeout }
    calls.push(call)
    const real = (extra = {}) => spawnSync(program, args, { ...options, env: { ...options.env, ...extra } })
    return handler(call, real, options) ?? real()
  }
  return { spawn, calls }
}

/** The command line of a recorded call, as text. */
export const lineOf = call => [call.program, ...call.args].join(' ')

/** What a login shell does, without the machine's own /etc files: source `~/<file>`, then run the command. */
export function loginShell(call, options, file) {
  const at = call.args.indexOf('-c')
  return spawnSync('/bin/sh', ['-c', `[ -f "$HOME/${file}" ] && . "$HOME/${file}"; ${call.args[at + 1]}`, ...call.args.slice(at + 2)], options)
}

/** A gzip tar of `files` (`{ 'bin/node': [text, mode] }`) under one top folder, as bytes. */
export function archiveOf(base, top, files) {
  const dir = mkdtempSync(join(base, 'archive-'))
  try {
    for (const [path, [text, mode]] of Object.entries(files)) write(join(dir, top, path), text, mode)
    const packed = spawnSync('tar', ['-czf', join(dir, 'a.tar.gz'), '-C', dir, top])
    if (packed.status !== 0) throw new Error(String(packed.stderr))
    return readFileSync(join(dir, 'a.tar.gz'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** A `fetch` that serves `{ url: bytes | text }` and answers 404 for anything else unless `other` is given; `urls` records each call. */
export function fixtureFetch(served, { other = null } = {}) {
  const urls = []
  const fetch = async (url, init) => {
    urls.push(`${init?.method ?? 'GET'} ${url}`)
    const body = served[url]
    if (body === undefined) return other ?? { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) }
    return { ok: true, status: 200, arrayBuffer: async () => Buffer.from(body) }
  }
  return { fetch, urls }
}

// --- a fixture target and harness root ----------------------------------------------------------

const GIT_ID = ['-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@example.invalid']

/** Run git for a fixture, with no global or system configuration; returns its trimmed output. */
export function git(repo, ...args) {
  const run = spawnSync('git', [...GIT_ID, '-C', repo, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: repo, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } })
  if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`)
  return run.stdout.trim()
}

const BASELINE_TEST = "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\ntest('the baseline holds', () => assert.equal(1, 1))\n"
const HIDDEN_TEST = "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { value } from '../src/thing.mjs'\ntest('the value is one', () => assert.equal(value, 1))\n"
const ORACLE_SOURCE = 'export const value = 1\n'
const HIDDEN = 'app/test/thing.test.mjs'
const ORACLE = 'app/src/thing.mjs'
// The stub install: a dependency folder with one file, no package manager.
const INSTALL = "const fs = require('node:fs'); fs.mkdirSync('node_modules', { recursive: true }); fs.writeFileSync('node_modules/mode.txt', 'stub')"

/**
 * A checkout of the fixture target: `main` at the starting commit, tagged `start`, and the branch
 * `work` at the commit that holds the oracle and the hidden test.
 */
export function makeCheckout(repo) {
  mkdirSync(repo, { recursive: true })
  git(repo, 'init', '-q', '-b', 'main')
  write(join(repo, 'app', 'lock.json'), '{}\n')
  write(join(repo, 'app', 'package.json'), `${JSON.stringify({ name: 'fixture-app', private: true, scripts: { test: 'node --test' } }, null, 2)}\n`)
  write(join(repo, 'app', 'src', 'thing.mjs'), 'export const value = 0\n')
  write(join(repo, 'app', 'test', 'a.test.mjs'), BASELINE_TEST)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'base')
  git(repo, 'tag', 'start')
  const base = git(repo, 'rev-parse', 'HEAD')
  git(repo, 'checkout', '-q', '-b', 'work')
  write(join(repo, ORACLE), ORACLE_SOURCE)
  write(join(repo, HIDDEN), HIDDEN_TEST)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'feature')
  const commit = git(repo, 'rev-parse', 'HEAD')
  git(repo, 'checkout', '-q', 'main')
  return { repo, base, commit }
}

/** A repository that holds the tag `start` and its commit, and not the task source commit. */
export function makePartialCheckout(repo, full) {
  mkdirSync(repo, { recursive: true })
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'fetch', '-q', full, 'refs/tags/start:refs/tags/start')
  git(repo, 'reset', '-q', '--hard', 'start')
  return repo
}

/**
 * Write the fixture target's declaration and its tasks into a harness root. `tasks` maps a task id
 * to `'start'` (the declared snapshot) or `'base'` (cut from the starting commit); `allowed` is the
 * tasks' allowed.txt, so a list without the oracle's folder makes the oracle grade fail on scope.
 */
export function writeFixtureTarget(root, { checkout, defaultPath, name = 'fixture', node = '20.0.0', install = false, tasks = { 'fx-1': 'start' }, allowed = 'app/src/**\napp/test/**\n' }) {
  const declaration = {
    name,
    repo: { env: `${name.toUpperCase()}_REPO`, default: defaultPath },
    projectDir: 'app',
    node,
    runner: 'node-test',
    install: install ? { argv: ['node', '-e', INSTALL], inputs: ['app/lock.json'], dir: 'app/node_modules' } : null,
    testFiles: ['app/test/**/*.test.mjs'],
    testPaths: ['app/test/**'],
    sourcePaths: ['app/src/**'],
    frozen: [],
    strip: [],
    requiredAllowed: [],
    staticTools: [],
    briefLine: name,
    checkCommit: checkout.base,
    snapshots: { start: { ref: 'start', commit: checkout.base.slice(0, 12) } }
  }
  write(join(root, 'targets', name, 'target.json'), `${JSON.stringify(declaration, null, 2)}\n`)
  for (const [task, start] of Object.entries(tasks)) {
    const manifest = {
      task,
      target: name,
      ...(start === 'start' ? { snapshot: 'start' } : { base: checkout.base }),
      commit: checkout.commit,
      hidden: [HIDDEN],
      oracle: [ORACLE],
      sha256: { [HIDDEN]: sha256(HIDDEN_TEST), [ORACLE]: sha256(ORACLE_SOURCE) }
    }
    write(join(root, 'tasks', task, 'task.json'), `${JSON.stringify(manifest, null, 2)}\n`)
    write(join(root, 'tasks', task, 'allowed.txt'), allowed)
    write(join(root, 'tasks', task, 'brief.md'), `Make the value one.\n\n${name}\n`)
    write(join(root, 'tasks', task, 'contract.md'), 'app/src/thing.mjs holds the value.\n')
  }
  return declaration
}

export const isHarnessCall = call => call.program === 'node' && /^(?:bin|targets)\//.test(call.args[0] ?? '')

/**
 * Answer a harness command for a fixture root. `targets/<name>/snapshot.mjs <id>` has no file in the
 * code repository, so its effect is made here, from the checkout its environment names; the
 * commands under bin/ run for real, with a temporary directory of their own.
 */
export function runHarnessCall(call, real, { temp, defaultPath = null }) {
  mkdirSync(temp, { recursive: true })
  const found = /^targets\/([^/]+)\/snapshot\.mjs$/.exec(call.args[0])
  if (!found) return real({ TMPDIR: temp })
  const repo = call.env[`${found[1].toUpperCase()}_REPO`] ?? defaultPath
  const dir = join(call.env.CHRONOMETER_ROOT, '.cache', found[1], 'snapshots', call.args[1])
  mkdirSync(dir, { recursive: true })
  const packed = spawnSync('git', ['-C', repo, 'archive', '--format=tar', call.args[1]], { env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null' } })
  const done = spawnSync('tar', ['-x', '-C', dir, '-f', '-'], { input: packed.stdout })
  return { status: packed.status || done.status, stdout: `${call.args[1]} -> ${dir}\n`, stderr: String(packed.stderr) }
}
