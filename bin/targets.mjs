#!/usr/bin/env node
// The target commands (spec: eval-targets "Dependency cache built by one command", "Installs are
// offline unless asked", "Target self-test"; design 5, 13, D8, D10, D12, D26, D27).
//
//   node bin/targets.mjs list
//   node bin/targets.mjs install <target> [--task <id>] [--online]
//   node bin/targets.mjs selftest <target>
//
// `list` prints each declared target, its checkout path and whether the checkout exists.
// `install` builds the dependency entry for the snapshot of the target's check commit, or of the
// named task, once per key (lib/deps.mjs). Offline unless --online. It is the only command that
// installs; runs and grading never do.
// `selftest` runs the target's own tests at its check commit through its runner adapter, on a copy
// outside every protected root, and writes `.cache/<name>/selftest.json`. It is not a smoke phase:
// no model is called. A check that cannot run is written as `unobserved` with the reason.
// An installer or a test runner still going after SHELL_TIMEOUT_MS is killed, and the command fails.
//
// CHRONOMETER_ROOT names the harness root (default: this repository). Importing runs nothing.

import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, posix, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { argvCommand, projectDirIn } from '../graders/common.mjs'
import { depsKey, inputsFromSnapshot, installDeps, nodeMajorOf, nodeVersionOf, placeDeps } from '../lib/deps.mjs'
import { gradingEnv } from '../lib/env.mjs'
import { assertScratchRootOutside, protectedRoots, realish } from '../lib/scratch.mjs'
import { SHELL_TIMEOUT_MS, shell } from '../lib/shell.mjs'
import { buildArchiveSnapshot } from '../lib/snapshot.mjs'
import { targetReadiness } from '../lib/target-readiness.mjs'
import { cacheDir, declaredNames, loadTargets, repoPath, snapshotOf, testFilesIn } from '../lib/targets.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

export const SELFTEST_SCHEMA = 'chronometer.selftest/1'
const USAGE = [
  'usage: node bin/targets.mjs list',
  '       node bin/targets.mjs install <target> [--task <id>] [--online]',
  '       node bin/targets.mjs selftest <target>'
].join('\n')
const TAIL_LINES = 40

const tail = text => String(text ?? '').split('\n').filter(line => line !== '').slice(-TAIL_LINES).join('\n')

function parseArgs(argv) {
  const options = { online: false }
  const positional = []
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--online') options.online = true
    else if (arg === '--task') {
      if (i + 1 >= argv.length) throw new Error('--task needs a value')
      options.task = argv[(i += 1)]
    } else if (arg.startsWith('--')) throw new Error(`unknown option ${arg}`)
    else positional.push(arg)
  }
  return { options, positional }
}

function targetNamed(name, root) {
  const targets = loadTargets(root)
  if (!name) throw new Error(`name a target (${declaredNames(targets)})`)
  if (!Object.hasOwn(targets, name)) throw new Error(`${name} is not a declared target; declared targets: ${declaredNames(targets)}`)
  return targets[name]
}

/** The manifest of a task, checked against the target it must belong to. */
function taskManifest({ root, target, id }) {
  const file = join(root, 'tasks', id, 'task.json')
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(id) || !existsSync(file)) throw new Error(`no task ${id} (no ${file})`)
  const manifest = JSON.parse(readFileSync(file, 'utf8'))
  if (manifest.target !== target.name) throw new Error(`task ${id} belongs to target ${manifest.target ?? '(none)'}, not ${target.name}`)
  return { task: id, ...manifest }
}

/** The snapshot to install from or test against: built on demand from a commit, never from a declared id. */
async function ensureSnapshot({ root, target, manifest, env }) {
  const { id, dir } = snapshotOf({ root, target, manifest })
  if (existsSync(dir)) return { id, dir, built: false }
  if (manifest.snapshot !== undefined) {
    throw new Error(`the snapshot ${id} of target ${target.name} is not built; run: node targets/${target.name}/snapshot.mjs ${id}`)
  }
  await buildArchiveSnapshot({ repo: repoPath(target, env), commit: manifest.base, strip: [...target.strip, ...(manifest.strip ?? [])], outDir: dir })
  return { id, dir, built: true }
}

// --- list -----------------------------------------------------------------------

function commandList({ root, env, log }) {
  const targets = loadTargets(root)
  for (const name of Object.keys(targets).sort()) {
    const path = repoPath(targets[name], env)
    log(`${name}\t${path}\t${existsSync(path) ? 'present' : 'missing'}`)
  }
  return 0
}

// --- install --------------------------------------------------------------------

async function commandInstall({ root, env, log, error, timeoutMs }, positional, options) {
  const target = targetNamed(positional[0], root)
  if (!target.install) {
    log(`target ${target.name} declares no install`)
    return 0
  }
  const manifest = options.task ? taskManifest({ root, target, id: options.task }) : { task: 'check-commit', base: target.checkCommit }
  const snapshot = await ensureSnapshot({ root, target, manifest, env })
  const result = installDeps({ root, target, snapshotDir: snapshot.dir, online: options.online, env, timeoutMs })
  if (result.status === 'failed') {
    error(result.message)
    return 1
  }
  log(result.message)
  return 0
}

// --- selftest -------------------------------------------------------------------

const runnerModule = target => import(`../lib/runners/${target.runner}.mjs`)

/** Run the target's own tests on `treeDir/<projectDir>` through its adapter. */
async function runTests({ target, treeDir, snapshotDir, depsDir, env, timeoutMs }) {
  const runner = await runnerModule(target)
  const projectDir = projectDirIn(treeDir, target)
  const prefix = target.projectDir === '.' ? '' : `${posix.normalize(target.projectDir)}/`
  const files = testFilesIn({ target, snapshotDir }).map(path => (prefix && path.startsWith(prefix) ? path.slice(prefix.length) : path))
  if (files.length === 0) return { files, tests: [], output: 'the target lists no test file the snapshot holds', exitCode: null }
  const reportFile = join(treeDir, '.chrono-selftest-report.json')
  const run = shell(argvCommand(runner.argv({ files, depsDir, reportFile, workers: target.workers })), { cwd: projectDir, env: gradingEnv({ parentEnv: env }), timeoutMs })
  const output = `${run.command}\nexit ${run.exitCode ?? run.error}\n${tail(run.stdout)}\n${tail(run.stderr)}`
  const parsed = runner.parse({ stdout: run.stdout, reportFile, files, projectDir })
  return { files, tests: parsed.tests, output, exitCode: run.exitCode, runner, error: run.error }
}

async function commandSelftest({ root, env, log, error, timeoutMs, scratchBase }, positional) {
  const target = targetNamed(positional[0], root)
  const started = Date.now()
  const grading = gradingEnv({ parentEnv: env })
  const record = {
    schema: SELFTEST_SCHEMA,
    target: target.name,
    status: 'unobserved',
    reason: null,
    commit: target.checkCommit,
    depsKey: null,
    node: nodeVersionOf(grading),
    runner: { name: target.runner, version: null },
    counts: null,
    failing: [],
    durationMs: null
  }
  const out = join(cacheDir(root, target), 'selftest.json')
  const finish = code => {
    record.durationMs = Date.now() - started
    mkdirSync(dirname(out), { recursive: true })
    const temp = `${out}.${process.pid}.tmp`
    writeFileSync(temp, `${JSON.stringify(record, null, 2)}\n`)
    renameSync(temp, out)
    const counts = record.counts ? ` (${record.counts.passed}/${record.counts.total} passed)` : ''
    const line = `selftest ${target.name}: ${record.status}${counts}${record.reason ? `: ${record.reason}` : ''}`
    if (code === 0) log(line)
    else error(line)
    for (const name of record.failing) error(`  failing: ${name}`)
    return code
  }
  const unobserved = reason => {
    record.status = 'unobserved'
    record.reason = reason
    return finish(1)
  }

  // What must hold before anything runs: the checkout, and a Node at the floor.
  const ready = targetReadiness({ root, target, manifests: [], env })
  const blocking = [...ready.checkout, ...ready.run].filter(finding => finding.kind !== 'commit-unresolved')
  if (blocking.length > 0) return unobserved(blocking.map(finding => `${finding.message}; ${finding.fix}`).join('; '))

  let snapshot
  try {
    snapshot = await ensureSnapshot({ root, target, manifest: { task: 'check-commit', base: target.checkCommit }, env })
  } catch (failure) {
    return unobserved(`the snapshot of the check commit could not be built: ${failure.message}`)
  }
  if (target.install) {
    try {
      record.depsKey = depsKey({ target, inputs: inputsFromSnapshot({ target, snapshotDir: snapshot.dir }), nodeMajor: nodeMajorOf(grading) })
    } catch (failure) {
      return unobserved(failure.message)
    }
  }

  const roots = protectedRoots({ repoRoot: root, env })
  const base = scratchBase
  let tree = null
  try {
    assertScratchRootOutside(base, roots)
    tree = mkdtempSync(join(realish(base), 'chrono-oracle-'))
    assertScratchRootOutside(tree, roots)
    cpSync(snapshot.dir, tree, { recursive: true, verbatimSymlinks: true })
    let depsDir = null
    try {
      const placed = placeDeps({ root, target, snapshotDir: snapshot.dir, treeDir: tree, command: `node bin/targets.mjs install ${target.name}`, env })
      depsDir = placed?.dir ?? null
    } catch (failure) {
      return unobserved(failure.message)
    }
    const result = await runTests({ target, treeDir: tree, snapshotDir: snapshot.dir, depsDir, env, timeoutMs })
    record.runner.version = result.runner ? (target.runner === 'node-test' ? record.node : result.runner.version({ depsDir })) : null
    const failing = result.tests.filter(test => !test.passed).map(test => test.name)
    record.counts = { total: result.tests.length, passed: result.tests.length - failing.length, failed: failing.length }
    record.failing = failing
    if (result.error) {
      record.status = 'fail'
      record.reason = `the test command did not complete: ${result.error}`
      return finish(1)
    }
    if (result.tests.length === 0) {
      record.status = 'fail'
      record.reason = `no test ran; ${result.output.split('\n').slice(0, 3).join(' | ')}`
      return finish(1)
    }
    if (failing.length > 0 || result.exitCode !== 0) {
      record.status = 'fail'
      record.reason = failing.length > 0 ? `${failing.length} failing` : `the runner exited ${result.exitCode}`
      return finish(1)
    }
    record.status = 'pass'
    return finish(0)
  } catch (failure) {
    return unobserved(`the self-test could not run: ${failure.message}`)
  } finally {
    if (tree) rmSync(tree, { recursive: true, force: true })
  }
}

// --- entry ----------------------------------------------------------------------

/**
 * `scratchBase` is where the self-test makes its copy of the tree, the system temporary directory
 * unless a caller gives its own: a test does, so that it can list what a run left behind without
 * seeing the folders of another suite.
 */
export async function main(argv, { env = process.env, root = resolve(process.env.CHRONOMETER_ROOT ?? ROOT), log = console.log, error = console.error, timeoutMs = SHELL_TIMEOUT_MS, scratchBase = tmpdir() } = {}) {
  let parsed
  try {
    parsed = parseArgs(argv)
  } catch (failure) {
    error(failure.message)
    error(USAGE)
    return 2
  }
  const [command, ...rest] = parsed.positional
  const io = { root, env, log, error, timeoutMs, scratchBase }
  try {
    if (command === 'list' && rest.length === 0) return commandList(io)
    if (command === 'install' && rest.length === 1) return await commandInstall(io, rest, parsed.options)
    if (command === 'selftest' && rest.length === 1) return await commandSelftest(io, rest)
  } catch (failure) {
    error(failure.message)
    return 1
  }
  error(USAGE)
  return 2
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => {
    process.exitCode = code
  })
}
