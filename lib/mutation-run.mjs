// Run an arm's own tests against faults planted in the lines it added (lib/mutation.mjs), and say how
// many they noticed (spec: outcome-grading "Mutation score"). No model call.
//
//   measureRun({ trees, base, target, diffText, max }) -> the record bin/mutation.mjs writes as mutation.json;
//                                                      with `max` null a fault is planted at every site
//   killLiveCommands()                                 kill every test command under way, for an interrupt
//
// `trees` are checkouts of the run's HEAD, each with its dependencies in place. One fault is in one tree
// at a time and is taken out again before the next, so as many faults run at once as there are trees.
// The caller decides whether run code may execute here at all.

import { spawn } from 'node:child_process'
import { lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import * as nodeModule from 'node:module'
import { join } from 'node:path'

import { addedLines } from './change-quality.mjs'
import { killProcessGroup } from './claude-p.mjs'
import { gradingEnv } from './env.mjs'
import { matchesAny } from './globs.mjs'
import { applyFault, candidates, sample, scoreOf } from './mutation.mjs'
import { adapterOf } from './runners/index.mjs'
import { isInside } from './scratch.mjs'
import { relativeToProject } from '../graders/common.mjs'

export const MUTATION_SCHEMA = 'chronometer.mutation/1'
export const DEFAULT_MAX_FAULTS = 40
const FIRST_RUN_LIMIT_MS = 10 * 60_000

/** The process groups of the commands under way. Each leads its own, so a terminal's SIGINT never reaches them. */
const live = new Set()

/** Kill every command under way, with everything it started. */
export function killLiveCommands() {
  for (const pid of live) killProcessGroup(pid)
  live.clear()
}

/** One shell command in its own process group; a run past `timeoutMs` is killed with everything it started. */
function runCommand(command, { cwd, env, timeoutMs }) {
  return new Promise(done => {
    const startedMs = Date.now()
    const child = spawn('/bin/sh', ['-c', command], { cwd, env, detached: true, stdio: 'ignore' })
    if (child.pid) live.add(child.pid)
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; killProcessGroup(child.pid) }, timeoutMs)
    const end = exitCode => { clearTimeout(timer); live.delete(child.pid); done({ exitCode, timedOut, ms: Date.now() - startedMs }) }
    child.on('error', () => end(null))
    child.on('exit', code => { killProcessGroup(child.pid); end(code) })
  })
}

/**
 * Whether the changed text still parses; null when this Node cannot tell. It cannot tell for a kind of
 * file it does not strip, and for a file whose `original` text it cannot strip either: an enum, a
 * namespace or a constructor parameter property is right TypeScript that the stripper refuses, so a
 * refusal of the changed text would say nothing about the fault.
 */
export function parses(path, text, original) {
  if (!/\.(?:ts|mts|cts)$/.test(path) || typeof nodeModule.stripTypeScriptTypes !== 'function') return null
  const strips = source => {
    try {
      nodeModule.stripTypeScriptTypes(source)
      return true
    } catch {
      return false
    }
  }
  if (typeof original === 'string' && !strips(original)) return null
  return strips(text)
}

/** Whether `path` lies in the tree with no symbolic link at it or on the way, so a write to it changes nothing else. */
function isOwnPath(tree, path) {
  const root = realpathSync(tree)
  let current = root
  for (const segment of path.split('/')) {
    current = join(current, segment)
    if (!isInside(current, root) || lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) return false
  }
  return true
}

/** How long a run on a fault may take, from the slowest green run without one. */
const limitFrom = slowestMs => slowestMs * 3 + 10_000

/**
 * @param {{ trees: string[], base: string, target: object, diffText: string, max?: number | null, parentEnv?: object, limitOf?: (slowestMs: number) => number }} o
 */
export async function measureRun({ trees, base, target, diffText, max = DEFAULT_MAX_FAULTS, parentEnv = process.env, limitOf = limitFrom }) {
  const sources = Object.entries(addedLines(diffText)).filter(([path]) => matchesAny(target.sourcePaths, path))
  const added = sources.filter(([path]) => isOwnPath(trees[0], path))
  const record = { schema: MUTATION_SCHEMA, base, max, skippedLinks: sources.length - added.length }
  const all = added.flatMap(([path, lines]) => candidates({ path, lines, text: readFileSync(join(trees[0], path), 'utf8') }))
  const chosen = sample(all, max ?? all.length)
  if (chosen.length === 0) return { ...record, status: 'unobserved', reason: 'the added production lines hold nothing to plant a fault in', candidates: 0 }

  const projectDir = tree => (target.projectDir === '.' ? tree : join(tree, target.projectDir))
  const adapter = adapterOf(target)
  let command
  try {
    command = JSON.parse(readFileSync(join(projectDir(trees[0]), 'package.json'), 'utf8')).scripts?.test
  } catch (error) {
    return { ...record, status: 'unobserved', reason: `the project's package.json could not be read: ${error.message}`, candidates: all.length }
  }
  if (typeof command !== 'string' || command.trim() === '') return { ...record, status: 'unobserved', reason: 'package.json has no scripts.test', candidates: all.length }
  const commandFor = path => adapter.noticeCommand({ command, file: relativeToProject(target, path) })
  const envOf = tree => {
    const env = gradingEnv({ parentEnv, runEnv: { ...adapter.workerEnv(target.armWorkers ?? target.workers), ...(parentEnv.TMPDIR ? { TMPDIR: parentEnv.TMPDIR } : {}) } })
    env.PATH = [join(projectDir(tree), 'node_modules', '.bin'), env.PATH].filter(Boolean).join(':')
    return env
  }
  const run = (tree, path, timeoutMs) => runCommand(commandFor(path), { cwd: projectDir(tree), env: envOf(tree), timeoutMs })

  // Every command must be green twice on the arm's own code first: a suite that is red, or red now and
  // then, would seem to notice every fault. It runs in every tree at once, as the faults will, so the
  // time limit is taken under the load it is applied under.
  const limits = new Map()
  for (const [command, path] of new Map(chosen.map(fault => [commandFor(fault.path), fault.path]))) {
    const runs = await Promise.all(trees.map(async tree => {
      const first = await run(tree, path, FIRST_RUN_LIMIT_MS)
      return first.exitCode === 0 ? [first, await run(tree, path, FIRST_RUN_LIMIT_MS)] : [first]
    }))
    limits.set(command, runs.flat().every(({ exitCode }) => exitCode === 0) ? limitOf(Math.max(...runs.flat().map(({ ms }) => ms))) : null)
  }

  let timeouts = 0
  const results = await inTrees(trees, chosen, async (tree, fault) => {
    const limit = limits.get(commandFor(fault.path))
    if (limit === null) return { ...fault, outcome: 'suite-red' }
    const file = join(tree, fault.path)
    const original = readFileSync(file, 'utf8')
    const changed = applyFault(original, fault)
    if (parses(fault.path, changed, original) === false) return { ...fault, outcome: 'invalid' }
    try {
      writeFileSync(file, changed)
      const { exitCode, timedOut } = await run(tree, fault.path, limit)
      // A fault that never ends is noticed, but so would be a slow machine: the record says how many.
      if (timedOut && exitCode !== 0) timeouts += 1
      return { ...fault, outcome: exitCode === 0 ? 'missed' : 'caught' }
    } finally {
      writeFileSync(file, original)
    }
  })
  const score = { ...scoreOf(results), timeouts }
  if (score.planted === 0) {
    const red = results.filter(result => result.outcome === 'suite-red').length
    return { ...record, status: 'unobserved', reason: red ? 'the arm\'s own suite is not green on its own code' : 'no planted fault could be judged', candidates: all.length, ...score }
  }
  return { ...record, status: 'observed', candidates: all.length, ...score }
}

/** `work(tree, item)` over every item, one at a time in each tree; results in the order of the items. */
async function inTrees(trees, items, work) {
  const results = new Array(items.length)
  let next = 0
  await Promise.all(trees.map(async tree => {
    while (next < items.length) {
      const i = next
      next += 1
      results[i] = await work(tree, items[i])
    }
  }))
  return results
}
