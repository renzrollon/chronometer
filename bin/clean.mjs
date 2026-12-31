#!/usr/bin/env node
// List, then remove, the scratch the harness leaves behind (spec: runner-lifecycle "Harness
// leftovers are listed before anything is removed", "Cleanup scope", "Cleanup never reaches outside
// its patterns", "Cleanup refuses while the harness is running"; design D12, D20).
//
//   node bin/clean.mjs [--state] [--yes] [phase id | phase.json]
//
// Without --yes it lists every matching path with its size and deletes nothing. With --yes it lists
// the paths without measuring them (the walk would only repeat the one the deletion makes), then
// deletes them. --state adds the harness's own state (.cache, runs, results, probe outputs); without
// it those are never touched, and with it the harness root must be a chronometer checkout (its
// package.json names `chronometer` and it holds bin/clean.mjs), else the run exits 2 before listing.
//
// What matches is a fixed table (the patterns below), looked for directly under each root and never
// deeper. A candidate's location is `join(realish(root), name)`: the root is resolved, the entry's
// own name is not, so a symlink is judged by where it sits and removed as a link, never through it.
// A work root that is itself a symlink, or a directory another user owns, is refused whole: nothing
// under it is listed or deleted. A location inside a protected root (kettle, the harness) is
// refused. A candidate another user owns is listed as "not yours, skipped" and never deleted.
// `lstat` decides how a candidate goes: unlink for a link or a file, a recursive remove for a
// directory. A path that matches no pattern, a work root included, is never removed.
//
// A size counts each inode once across the listing, so a hard-linked tree (uv, pnpm) is not counted
// per link. Bytes whose other link lies outside the listed paths are still counted, though deleting
// frees nothing for them.
//
// Before any deletion (--yes only), `ps -A -ww -o uid=,args=` is read (`-ww`: never cut a long
// command line), else /proc on Linux; a running harness command owned by this user, or no way to
// list processes, refuses the whole run.
//
// CHRONOMETER_ROOT names the harness root (default: this repository). Exit 0 when the run ends as
// asked; a candidate another user owns does not change that. Exit 1 when a candidate or a work root
// was refused, the running-command guard refused, or a deletion failed. Exit 2 on a command line it
// cannot use, an unknown phase, or --state against a root that is not a chronometer checkout.
//
// Importing this module runs nothing.

import { lstatSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { harnessRoot } from '../lib/grade-run.mjs'
import { isInside, realish } from '../lib/scratch.mjs'
import { normalizePhase, phasePathOf, runProtectedRoots } from './run.mjs'

const USAGE = 'usage: node bin/clean.mjs [--state] [--yes] [phase id | phase.json]'

/** Harness commands whose presence means a run is live, or that write what the cleanup removes. */
export const GUARDED_COMMANDS = Object.freeze(['bin/run.mjs', 'bin/grade.mjs', 'bin/judge.mjs', 'bin/probe.mjs', 'bin/tasks.mjs', 'bin/doctor.mjs', 'bin/targets.mjs', 'bin/mutation.mjs', 'bin/review.mjs', 'bin/grid.mjs', 'bin/trial.mjs', 'bin/cards.mjs', 'bin/compare.mjs', 'targets/kettle/snapshot.mjs'])

/** Patterns under each phase's work root. `*` matches any run of characters within one name. */
export const WORK_ROOT_PATTERNS = Object.freeze(['work-*', 'work-*.arm', 'chrono-materialized-*', 'chrono-oracle-*', 'doctor-*'])
/** Patterns under the system temporary directory. */
export const TMP_PATTERNS = Object.freeze(['chrono-cfg-*', 'chrono-judge-*', 'chrono-oracle-*', 'chrono-report-*', 'chrono-jscpd-*', 'chronometer-grade', 'chronometer-probes', 'chronometer-mutation', 'chronometer-review', 'chronometer-trial'])

const globToRegExp = pattern => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`)

// --- measuring ------------------------------------------------------------------------------

/**
 * Bytes under a path by a walk that never follows a link; null when any part could not be read.
 * A file with more than one link is counted once per `seen` (keys `dev:ino`). A caller that shares
 * one `seen` across paths counts a file linked into two of them once, under the first. A walk that
 * fails adds nothing to `seen`.
 */
export function sizeOf(path, seen = new Set()) {
  let total = 0
  const mine = new Set()
  const walk = current => {
    const stat = lstatSync(current)
    if (stat.nlink > 1 && !stat.isDirectory()) {
      const key = `${stat.dev}:${stat.ino}`
      if (seen.has(key) || mine.has(key)) return
      mine.add(key)
    }
    total += stat.size
    if (!stat.isDirectory()) return
    for (const entry of readdirSync(current)) walk(join(current, entry))
  }
  try {
    walk(path)
  } catch {
    return null
  }
  for (const key of mine) seen.add(key)
  return total
}

export function formatSize(bytes) {
  if (typeof bytes !== 'number') return 'size unobserved'
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return unit === 0 ? `${value} B` : `${value.toFixed(1)} ${units[unit]}`
}

// --- the running-command guard (D20) ---------------------------------------------------------

/** The harness command a process line names, or null. `args` is the whole command line. */
export function guardedCommandIn(args) {
  const tokens = args.split(/\s+/).filter(Boolean)
  return GUARDED_COMMANDS.find(command => tokens.some(token => token === command || token.endsWith(`/${command}`))) ?? null
}

/** `{ uid, args }` per line of `ps -A -ww -o uid=,args=` output. */
export function parsePs(text) {
  return text
    .split('\n')
    .map(line => line.match(/^\s*(\d+)\s+(.*)$/))
    .filter(Boolean)
    .map(match => ({ uid: Number(match[1]), args: match[2] }))
}

function psProcesses() {
  // `-ww` (BSD and procps alike) lifts the width limit, so a long argv cannot hide bin/run.mjs
  const run = spawnSync('ps', ['-A', '-ww', '-o', 'uid=,args='], { encoding: 'utf8', timeout: 30_000, maxBuffer: 64 * 1024 * 1024 })
  if (run.error || run.status !== 0 || typeof run.stdout !== 'string') return null
  const processes = parsePs(run.stdout)
  return processes.length > 0 ? processes : null
}

function procProcesses(procRoot) {
  let names
  try {
    names = readdirSync(procRoot).filter(name => /^\d+$/.test(name))
  } catch {
    return null
  }
  const processes = []
  for (const pid of names) {
    try {
      const status = readFileSync(join(procRoot, pid, 'status'), 'utf8')
      const uid = status.match(/^Uid:\s+(\d+)/m)
      if (!uid) continue
      const args = readFileSync(join(procRoot, pid, 'cmdline'), 'utf8').split('\0').join(' ').trim()
      processes.push({ uid: Number(uid[1]), args })
    } catch {
      // the process ended, or belongs to a user whose files this one cannot read
    }
  }
  return processes.length > 0 ? processes : null
}

/**
 * Whether deletion may go ahead. `{ ok: true }`, or `{ ok: false, reason }` naming the running
 * command or why processes could not be listed. `listProcesses` and `procRoot` are injectable.
 */
export function checkNothingRunning({ uid = process.getuid?.(), listProcesses = psProcesses, procRoot = '/proc' } = {}) {
  const processes = listProcesses() ?? procProcesses(procRoot)
  if (processes === null) {
    return { ok: false, reason: 'unobserved: neither `ps -A -ww -o uid=,args=` nor /proc could list the running processes, so a live run cannot be ruled out' }
  }
  for (const process_ of processes) {
    if (process_.uid !== uid) continue
    const command = guardedCommandIn(process_.args)
    if (command) return { ok: false, reason: `${command} is running (${process_.args})` }
  }
  return { ok: true }
}

/** `{ pid, ppid, uid, args }` per line of `ps -A -ww -o pid=,ppid=,uid=,args=` output. */
export function parsePsFamily(text) {
  return text
    .split('\n')
    .map(line => line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/))
    .filter(Boolean)
    .map(match => ({ pid: Number(match[1]), ppid: Number(match[2]), uid: Number(match[3]), args: match[4] }))
}

function psFamily() {
  const run = spawnSync('ps', ['-A', '-ww', '-o', 'pid=,ppid=,uid=,args='], { encoding: 'utf8', timeout: 30_000, maxBuffer: 64 * 1024 * 1024 })
  if (run.error || run.status !== 0 || typeof run.stdout !== 'string') return null
  const processes = parsePsFamily(run.stdout)
  return processes.length > 0 ? processes : null
}

function procFamily(procRoot) {
  let names
  try {
    names = readdirSync(procRoot).filter(name => /^\d+$/.test(name))
  } catch {
    return null
  }
  const processes = []
  for (const pid of names) {
    try {
      const status = readFileSync(join(procRoot, pid, 'status'), 'utf8')
      const uid = status.match(/^Uid:\s+(\d+)/m)
      const ppid = status.match(/^PPid:\s+(\d+)/m)
      if (!uid || !ppid) continue
      const args = readFileSync(join(procRoot, pid, 'cmdline'), 'utf8').split('\0').join(' ').trim()
      processes.push({ pid: Number(pid), ppid: Number(ppid[1]), uid: Number(uid[1]), args })
    } catch {
      // the process ended, or belongs to a user whose files this one cannot read
    }
  }
  return processes.length > 0 ? processes : null
}

/**
 * The harness commands of this user that are running and are neither the process `pid` nor one it was
 * started from: a shell or a wrapper such as caffeinate holds that command's own line. Null when the
 * processes cannot be listed. bin/compare.mjs asks this before it starts: two drivers at once would pay
 * for the same runs.
 */
export function otherCommands({ pid = process.pid, uid = process.getuid?.(), listProcesses = psFamily, procRoot = '/proc' } = {}) {
  const processes = listProcesses() ?? procFamily(procRoot)
  if (processes === null) return null
  const byPid = new Map(processes.map(process_ => [process_.pid, process_]))
  const own = new Set()
  for (let at = pid; at && !own.has(at); at = byPid.get(at)?.ppid) own.add(at)
  return processes
    .filter(process_ => process_.uid === uid && !own.has(process_.pid))
    .map(process_ => ({ pid: process_.pid, command: guardedCommandIn(process_.args), args: process_.args }))
    .filter(entry => entry.command !== null)
}

// --- what is there -----------------------------------------------------------------------------

/**
 * The scans for a run: where to look, which names match, and whether a candidate must be a directory.
 * `state` marks the harness's own entries, which may sit inside the harness root.
 */
export function buildScans({ workRoots, tmp, root, includeState }) {
  const scans = []
  for (const workRoot of workRoots) scans.push({ root: workRoot, label: 'work root', patterns: WORK_ROOT_PATTERNS.map(p => ({ match: globToRegExp(p) })), workRoot: true })
  scans.push({ root: tmp, label: 'system temporary directory', patterns: TMP_PATTERNS.map(p => ({ match: globToRegExp(p) })) })
  if (includeState) {
    scans.push({ root, label: 'harness state', patterns: ['.cache', 'runs', 'results'].map(name => ({ match: globToRegExp(name) })), state: true })
    scans.push({ root: join(root, 'probes'), label: 'harness state', patterns: [{ match: /^.+$/, dirsOnly: true }, { match: globToRegExp('builtin-skills.json') }], state: true })
  }
  return scans
}

/** The protected roots a candidate is judged against; the harness's own state entries are exempt from the harness root. */
function protectedFor(scan, { root, env }) {
  const roots = runProtectedRoots({ root, env })
  if (!scan.state) return roots
  const base = realish(root)
  const harness = new Set([base, join(base, '.cache'), join(base, 'runs')])
  return roots.filter(path => !harness.has(path))
}

/**
 * Candidates of one scan, directly under its root. Each is
 * `{ path, name, scan, refused, owner, foreign }`: `refused` names the protected root it touches or
 * is null; `owner` is its `lstat` uid; `foreign` is true when that uid is not `uid`, so it is
 * another user's and is skipped. `unreadable` is set when the root exists but could not be listed.
 */
export function findCandidates(scan, { root, env, uid = process.getuid?.() }) {
  const base = realish(scan.root)
  let entries
  try {
    entries = readdirSync(base, { withFileTypes: true })
  } catch (error) {
    return { candidates: [], unreadable: error.code === 'ENOENT' || error.code === 'ENOTDIR' ? null : `${base}: ${error.message}`, base }
  }
  const protectedRoots = protectedFor(scan, { root, env })
  const candidates = []
  for (const entry of entries.sort((x, y) => (x.name < y.name ? -1 : 1))) {
    const hit = scan.patterns.some(pattern => pattern.match.test(entry.name) && (!pattern.dirsOnly || entry.isDirectory()))
    if (!hit) continue
    const path = join(base, entry.name)
    let owner = null
    try {
      owner = lstatSync(path).uid
    } catch (error) {
      if (error.code === 'ENOENT') continue // gone since the listing
    }
    const touched = protectedRoots.find(guarded => isInside(path, guarded) || isInside(guarded, path)) ?? null
    const foreign = uid !== undefined && owner !== null && owner !== uid
    candidates.push({ path, name: entry.name, scan, refused: touched ? `it touches the protected root ${touched}` : null, owner, foreign })
  }
  return { candidates, unreadable: null, base }
}

/**
 * Why a work root may not be scanned, or null. The root sits at a fixed name in a world-writable
 * folder such as /tmp, so whoever else can write there could put a link or their own folder at it
 * for this run to delete through: a root that is a symlink is never followed, and a directory
 * another user owns is theirs. A missing root holds nothing; one that cannot be examined is left
 * to the scan, which reports it as unreadable.
 */
export function workRootRefusal(path, uid = process.getuid?.()) {
  let stat
  try {
    stat = lstatSync(resolve(path))
  } catch {
    return null
  }
  if (stat.isSymbolicLink()) return 'it is a symlink, and the cleanup never deletes through one'
  if (stat.isDirectory() && uid !== undefined && stat.uid !== uid) return `it is owned by uid ${stat.uid}, not by this user (uid ${uid})`
  return null
}

/**
 * Why `root` is not a chronometer checkout, or null. --state deletes .cache, runs, results and the
 * probe outputs under it, and CHRONOMETER_ROOT may name any folder, so the folder must prove itself.
 */
export function harnessRootProblem(root) {
  const manifest = join(root, 'package.json')
  let parsed
  try {
    parsed = JSON.parse(readFileSync(manifest, 'utf8'))
  } catch (error) {
    return error.code === 'ENOENT' ? `${manifest} does not exist` : `${manifest} could not be read as JSON (${error.message})`
  }
  if (parsed?.name !== 'chronometer') return `${manifest} names ${typeof parsed?.name === 'string' ? `"${parsed.name}"` : 'no package'}, not "chronometer"`
  const self = join(root, 'bin', 'clean.mjs')
  try {
    if (!statSync(self).isFile()) return `${self} is not a file`
  } catch {
    return `${self} does not exist`
  }
  return null
}

/** The work roots in scope: the phase's, or every distinct one named under `<root>/phases/`. Problems come back as `notes`. */
export function workRootsOf({ root, phaseArg }) {
  if (phaseArg !== null) {
    const path = phasePathOf(root, phaseArg)
    let parsed
    try {
      parsed = normalizePhase(JSON.parse(readFileSync(path, 'utf8')))
    } catch (error) {
      throw new Error(`cannot use phase ${phaseArg}: ${error.code === 'ENOENT' ? `${path} does not exist` : error.message}`)
    }
    if (typeof parsed.workRoot !== 'string' || !parsed.workRoot.trim()) throw new Error(`cannot use phase ${phaseArg}: ${path} names no workRoot`)
    return { roots: [parsed.workRoot], notes: [] }
  }
  const roots = []
  const notes = []
  const dir = join(root, 'phases')
  let files = []
  try {
    files = readdirSync(dir).filter(name => name.endsWith('.json')).sort()
  } catch (error) {
    notes.push(`unobserved: ${dir} could not be read (${error.message}), so no work root is in scope`)
  }
  for (const file of files) {
    try {
      const parsed = normalizePhase(JSON.parse(readFileSync(join(dir, file), 'utf8')))
      if (typeof parsed.workRoot === 'string' && parsed.workRoot.trim()) roots.push(parsed.workRoot)
    } catch (error) {
      notes.push(`unobserved: phases/${file} was skipped (${error.message})`)
    }
  }
  return { roots, notes }
}

/**
 * Everything the run would list, in order. A refused work root is not scanned and comes back in
 * `refusedRoots`. With `measure` each removable entry carries its size (null when unreadable);
 * without it, as under --yes, nothing is walked and `size` is undefined.
 */
export function plan({ root, env, phaseArg, includeState, measure = true, uid = process.getuid?.() }) {
  const { roots: given, notes } = workRootsOf({ root, phaseArg })
  const seen = new Set()
  const workRoots = []
  const refusedRoots = []
  for (const workRoot of given) {
    const refusal = workRootRefusal(workRoot, uid)
    if (refusal) {
      const path = resolve(workRoot)
      if (!refusedRoots.some(refused => refused.path === path)) refusedRoots.push({ path, reason: refusal })
      continue
    }
    const key = realish(workRoot)
    if (seen.has(key)) continue
    seen.add(key)
    workRoots.push(workRoot)
  }
  const tmp = tmpdir()
  const scans = buildScans({ workRoots, tmp, root, includeState })
  const listed = new Set()
  const counted = new Set()
  const entries = []
  for (const scan of scans) {
    const found = findCandidates(scan, { root, env, uid })
    if (found.unreadable) notes.push(`unobserved: ${found.unreadable}`)
    for (const candidate of found.candidates) {
      if (listed.has(candidate.path)) continue
      listed.add(candidate.path)
      const sized = measure && !candidate.refused && !candidate.foreign
      entries.push({ ...candidate, size: sized ? sizeOf(candidate.path, counted) : undefined })
    }
  }
  return { entries, notes, workRoots, refusedRoots, tmp: realish(tmp) }
}

// --- removing ----------------------------------------------------------------------------------

/** Remove one listed path as `lstat` finds it. Returns null on success, else the error message. */
export function removeOne(entry) {
  try {
    const stat = lstatSync(entry.path)
    if (stat.isDirectory()) rmSync(entry.path, { recursive: true })
    else unlinkSync(entry.path)
    return null
  } catch (error) {
    return error.message
  }
}

function parseArgs(argv) {
  const options = { state: false, yes: false, phase: null }
  for (const arg of argv) {
    if (arg === '--state') options.state = true
    else if (arg === '--yes') options.yes = true
    else if (arg.startsWith('-')) throw new Error(`unknown option ${arg}`)
    else if (options.phase === null) options.phase = arg
    else throw new Error('only one phase may be given')
  }
  return options
}

/**
 * Run the command line. Returns the exit code; never calls process.exit. `uid` (default: this
 * process's) decides which work roots and candidates are this user's; tests inject it.
 */
export function main(argv, { env = process.env, log = console.log, warn = console.error, listProcesses = psProcesses, procRoot = '/proc', uid = process.getuid?.() } = {}) {
  let options
  try {
    options = parseArgs(argv)
  } catch (error) {
    warn(`${error.message}\n${USAGE}`)
    return 2
  }
  const root = harnessRoot(env)
  if (options.state) {
    const problem = harnessRootProblem(root)
    if (problem) {
      warn(`refusing --state: ${root} is not a chronometer checkout (${problem}); --state deletes .cache, runs, results and the probe outputs under the harness root, so CHRONOMETER_ROOT must name a chronometer checkout. Nothing was listed or deleted.`)
      return 2
    }
  }
  let found
  try {
    found = plan({ root, env, phaseArg: options.phase, includeState: options.state, measure: !options.yes, uid })
  } catch (error) {
    warn(error.message)
    return 2
  }

  log(`harness root: ${root}`)
  log(`work roots: ${found.workRoots.length > 0 ? found.workRoots.join(', ') : 'none in scope'}; system temporary directory: ${found.tmp}`)
  for (const note of found.notes) warn(note)
  for (const workRoot of found.refusedRoots) warn(`refused work root ${workRoot.path}: ${workRoot.reason}; nothing under it was listed or deleted`)
  const removable = found.entries.filter(entry => !entry.refused && !entry.foreign)
  const refused = found.entries.filter(entry => entry.refused)
  const foreign = found.entries.filter(entry => !entry.refused && entry.foreign)
  const blocked = refused.length > 0 || found.refusedRoots.length > 0
  if (found.entries.length === 0) log('nothing to clean')
  if (options.yes && removable.length > 0) log('size not measured (--yes):')
  for (const entry of removable) log(options.yes ? `  ${entry.path}` : `${formatSize(entry.size).padStart(14)}  ${entry.path}`)
  for (const entry of foreign) log(`not yours, skipped ${entry.path} (owned by uid ${entry.owner})`)
  for (const entry of refused) warn(`refused ${entry.path}: ${entry.refused}`)

  if (!options.yes) {
    log(removable.length > 0 ? `nothing was deleted: ${removable.length} path${removable.length === 1 ? '' : 's'} listed; pass --yes to delete them` : 'nothing was deleted')
    return blocked ? 1 : 0
  }
  if (removable.length === 0) return blocked ? 1 : 0

  const guard = checkNothingRunning({ uid, listProcesses, procRoot })
  if (!guard.ok) {
    warn(`nothing was deleted: ${guard.reason}`)
    return 1
  }
  let failed = 0
  for (const entry of removable) {
    const problem = removeOne(entry)
    if (problem === null) log(`removed ${entry.path}`)
    else {
      failed += 1
      warn(`FAILED ${entry.path}: ${problem}`)
    }
  }
  log(`removed ${removable.length - failed} of ${removable.length}`)
  return failed > 0 || blocked ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2))
}
