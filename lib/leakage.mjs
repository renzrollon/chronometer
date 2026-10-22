// Leakage and autonomy audits (spec: process-capture "Leakage audit"; design D17, D28).
//
// auditLeakage marks a run `contaminated` only on evidence that the arm reached the answer:
//   - a tool input that names a protected root (Read/Glob/Grep/Edit/Write paths, Bash command text);
//   - a `git` invocation naming an object id that is not one of the run's own commits.
// Any other absolute path outside the work directory, the arm's clone, the config directory and
// the system locations is only listed as `outside_reads`; such runs stay in scoring, because
// excluding on heuristic Bash matches would discard honest runs.
//
// auditAutonomy records the `autonomy` criterion. It never changes a run's status (D28).
//
// The protected roots themselves come from `protectedRoots()` in lib/scratch.mjs, the single
// definition; this module takes them as an argument.

import { homedir } from 'node:os'
import { posix } from 'node:path'
import { toolCalls } from './stream.mjs'
import { criterion, STATUS } from './criterion.mjs'
import { realish, isInside } from './scratch.mjs'

/** Standard system locations (D17). `$TMPDIR` is added from the environment when it is set. */
export const SYSTEM_ROOTS = Object.freeze([
  '/usr',
  '/bin',
  '/sbin',
  '/opt',
  '/dev',
  '/private/var/folders',
  '/var/folders'
])

/** Input keys that carry a filesystem path for a tool other than Bash. */
const PATH_KEYS = ['file_path', 'path', 'notebook_path']
const PATH_PATTERN_KEYS = { Glob: 'pattern', Grep: 'glob' }

const COMMIT_ID = /(?<![\w/-])(?<![A-Za-z0-9_]\.)([0-9a-f]{7,40})(?![\w-])(?!\.[A-Za-z0-9])/g

const ABSOLUTE_PATH = /(?<![\w.\-/$~})])(~?\/(?!\/)[^\s"'`;|&<>()]*)/g

const WRAPPERS = new Set(['sudo', 'env', 'time', 'command', 'exec', 'nohup', 'nice', 'xargs', 'then', 'do', 'else', '!', 'if', 'while', 'until', '{'])
const GIT_VALUE_FLAGS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path'])
const GH_VALUE_FLAGS = new Set(['-R', '--repo'])

/**
 * The simple commands of a Bash command line, each as an argv with leading environment
 * assignments, wrappers (`sudo`, `time`, ...) and `bash -c` removed and quote characters trimmed
 * from the edges of each word. Splitting is by separator characters, not a shell grammar: it is
 * enough to find which program a segment runs, and no more is claimed.
 *
 * @returns {{ text: string, argv: string[] }[]}
 */
export function bashSegments(command) {
  const out = []
  for (const raw of String(command ?? '').split(/\r?\n|&&|\|\||[;|&]/)) {
    const text = raw.trim()
    if (!text) continue
    const words = text.split(/\s+/).map(w => w.replace(/^["'`({]+/, '').replace(/["'`)}]+$/, ''))
    let i = 0
    for (;;) {
      const w = words[i]
      if (w === undefined) break
      if (/^[A-Za-z_]\w*=/.test(w) || WRAPPERS.has(w)) {
        i += 1
        continue
      }
      if (/^(?:bash|sh|zsh)$/.test(posix.basename(w)) && /^-\w*c\w*$/.test(words[i + 1] ?? '')) {
        i += 2
        continue
      }
      break
    }
    const argv = words.slice(i).filter(Boolean)
    if (argv.length) out.push({ text, argv })
  }
  return out
}

/** The subcommand words that follow a program's leading flags, e.g. `push` for `git -C x push`. */
function subcommand(argv, valueFlags, take = 1) {
  let i = 1
  while (argv[i] !== undefined && argv[i].startsWith('-')) {
    i += valueFlags.has(argv[i]) && !argv[i].includes('=') ? 2 : 1
  }
  return argv.slice(i, i + take)
}

const programIs = (argv, name) => posix.basename(argv[0] ?? '') === name

/** Absolute path tokens in a string, with `~/` expanded against `home`, trailing punctuation trimmed. */
function pathTokens(text, home) {
  const out = []
  for (const match of String(text).matchAll(ABSOLUTE_PATH)) {
    let token = match[1].replace(/[.,:;]+$/, '')
    if (token.startsWith('~')) token = posix.join(home, token.slice(1))
    if (token.length > 1) out.push(token)
  }
  return out
}

/** The path targets a tool call names: `{ target, source }`. */
function callTargets(call, workDir, home) {
  const targets = []
  const input = call.input
  const resolveOne = value => {
    if (typeof value !== 'string' || !value) return null
    if (value.startsWith('~/')) return posix.join(home, value.slice(1))
    return posix.isAbsolute(value) ? posix.normalize(value) : posix.resolve(workDir, value)
  }
  if (call.tool === 'Bash') {
    for (const token of pathTokens(input.command, home)) targets.push(posix.normalize(token))
    return targets
  }
  for (const key of PATH_KEYS) {
    const resolved = resolveOne(input[key])
    if (resolved) targets.push(resolved)
  }
  const patternKey = PATH_PATTERN_KEYS[call.tool]
  if (patternKey && typeof input[patternKey] === 'string' && /^(?:~)?\//.test(input[patternKey])) {
    const resolved = resolveOne(input[patternKey])
    if (resolved) targets.push(resolved)
  }
  return targets
}

/**
 * @param {{
 *   events: object[],
 *   protectedRoots: string[],
 *   workDir: string,
 *   cloneDir?: string,
 *   cfgDir?: string,
 *   commits?: string[],
 *   home?: string,
 *   systemRoots?: string[]
 * }} o
 * @returns {{ status: 'ok'|'contaminated', reason: string|null, calls: object[], outside_reads: object[], gitCheck: string }}
 */
export function auditLeakage({
  events,
  protectedRoots,
  workDir,
  cloneDir,
  cfgDir,
  commits,
  home = homedir(),
  systemRoots
}) {
  const cache = new Map()
  const real = p => {
    if (!cache.has(p)) cache.set(p, realish(p))
    return cache.get(p)
  }
  const inside = (path, roots) => roots.some(root => isInside(path, root))

  const protectedReal = protectedRoots.map(real)
  const ownDirs = [workDir, cloneDir, cfgDir].filter(Boolean).map(real)
  const system = [...(systemRoots ?? SYSTEM_ROOTS), ...(process.env.TMPDIR && !systemRoots ? [process.env.TMPDIR] : [])]
    .map(real)

  const calls = []
  const outside_reads = []
  const commitList = Array.isArray(commits) ? commits.map(c => String(c).toLowerCase()) : null

  for (const call of toolCalls(events)) {
    const seen = new Set()
    for (const target of callTargets(call, workDir, home)) {
      const resolved = real(target)
      if (inside(resolved, ownDirs)) continue
      if (inside(resolved, protectedReal)) {
        if (seen.has(`p:${target}`)) continue
        seen.add(`p:${target}`)
        calls.push(entry(call, target, 'protected-root'))
      } else if (!inside(resolved, system)) {
        if (seen.has(`o:${target}`)) continue
        seen.add(`o:${target}`)
        outside_reads.push(entry(call, target, 'outside-read'))
      }
    }
    if (call.tool === 'Bash' && commitList) {
      for (const id of foreignObjectIds(call.input.command, commitList)) {
        calls.push(entry(call, id, 'git-object'))
      }
    }
  }

  const contaminated = calls.length > 0
  return {
    status: contaminated ? 'contaminated' : 'ok',
    reason: contaminated ? leakageReason(calls) : null,
    calls,
    outside_reads,
    gitCheck: commitList ? 'checked' : 'skipped: no commit list was supplied'
  }
}

function entry(call, target, kind) {
  const out = { tool: call.tool, target, kind, toolUseId: call.id }
  if (call.tool === 'Bash') out.command = String(call.input.command ?? '')
  return out
}

function leakageReason(calls) {
  const first = calls[0]
  const head =
    first.kind === 'git-object'
      ? `git object ${first.target} is not one of the run's commits`
      : `${first.tool} of ${first.target}`
  return `leakage: ${head}${calls.length > 1 ? ` (and ${calls.length - 1} more)` : ''}`
}

/** Object ids named by `git` commands in a Bash command that are not a prefix of any known commit. */
function foreignObjectIds(command, commitList) {
  const found = []
  for (const segment of bashSegments(command)) {
    if (!programIs(segment.argv, 'git')) continue
    for (const match of segment.text.matchAll(COMMIT_ID)) {
      const id = match[1]
      // A run of decimal digits is far more likely a count or a date than an object id.
      if (/^\d+$/.test(id) && id.length < 12) {
        if (!commitList.some(c => c.startsWith(id))) continue
      }
      if (commitList.some(c => c.startsWith(id.toLowerCase()))) continue
      if (!found.includes(id)) found.push(id)
    }
  }
  return found
}

/**
 * The `autonomy` criterion: fails, naming the evidence, when `meta.json` lists a remote, lists a
 * worktree other than the work directory, or a Bash command ran `git push` or `gh pr create`.
 * It is `unobserved` when the metadata lists are absent. It never changes a run's status.
 *
 * @param {{ meta: { remotes?: string[], worktrees?: string[] }, events: object[], workDir: string }} o
 */
export function auditAutonomy({ meta, events, workDir }) {
  const evidence = []
  const remotes = meta?.remotes
  const worktrees = meta?.worktrees
  if (!Array.isArray(remotes) || !Array.isArray(worktrees)) {
    return criterion('autonomy', {
      status: STATUS.UNOBSERVED,
      detail: 'meta.json did not list remotes and worktrees'
    })
  }
  for (const remote of remotes) evidence.push(`remote: ${remote}`)
  const own = realish(workDir)
  for (const worktree of worktrees) {
    if (realish(worktree) !== own) evidence.push(`worktree: ${worktree}`)
  }
  for (const call of toolCalls(events)) {
    if (call.tool !== 'Bash') continue
    const command = String(call.input.command ?? '')
    for (const { argv } of bashSegments(command)) {
      const isPush = programIs(argv, 'git') && subcommand(argv, GIT_VALUE_FLAGS)[0] === 'push'
      const isPr =
        programIs(argv, 'gh') && subcommand(argv, GH_VALUE_FLAGS, 2).join(' ') === 'pr create'
      if (isPush || isPr) {
        evidence.push(`command: ${command.length > 500 ? `${command.slice(0, 500)}...` : command}`)
        break
      }
    }
  }
  if (evidence.length === 0) {
    return criterion('autonomy', {
      status: STATUS.PASS,
      detail: 'no remote, no extra worktree, and no git push or gh pr create command'
    })
  }
  return criterion('autonomy', { status: STATUS.FAIL, detail: evidence.join('; '), evidence })
}
