// Runner adapter: node --test (eval-targets spec: Test runner adapters; design 7).
// `argv` is the one test command and `parse` reads every outcome back from its TAP.
// `counts` reads what an arm's own test command printed: `parseNodeTestCounts`, with `failed` taken as 0
// when the command exited 0 and printed no count.

import { parseNodeTestCounts } from '../shell.mjs'

/**
 * The one test command: `node --test --test-reporter=tap [--test-concurrency=<workers>] <files>`;
 * files are relative to the project directory, `workers` is the target's declared cap, if any.
 */
export function argv({ files, workers } = {}) {
  if (!Array.isArray(files) || files.length === 0) throw new Error('argv needs at least one test file')
  if (workers !== undefined && !(Number.isInteger(workers) && workers > 0)) throw new Error(`node --test workers must be a positive whole number, not ${JSON.stringify(workers)}`)
  const cap = workers === undefined ? [] : [`--test-concurrency=${workers}`]
  return ['node', '--test', '--test-reporter=tap', ...cap, ...files]
}

/** `node --test` reads no worker cap from the environment, so a command it did not build stays uncapped. */
export function workerEnv() {
  return {}
}

const ANSI = /\u001b\[[0-9;]*m/g
const MAX_NAME_CHARS = 200

/**
 * The outcome of every leaf test in TAP output. A test with subtests (a `describe`, or a test using
 * `t.test`) is reported after its children, one indent level deeper, so an entry directly preceded
 * by a deeper one is a parent. A parent that failed with no failing child (a failed hook, say) is
 * kept as a failure of its own, so a red suite never reads green. A file that cannot load is
 * reported as one failing top-level test named after the file. `# SKIP` entries and `# TODO`
 * failures are counted apart and are neither passes nor failures.
 *
 * `leaves` holds every test `tests` holds and the skipped and todo ones too, each with its own title
 * and the titles of the describes above it, for the count of behaviours (lib/behaviours.mjs). A parent
 * is reported after its children, so its title is that of the next entry less deeply indented.
 *
 * @returns {{ tests: {name: string, passed: boolean}[], leaves: {name: string, title: string, ancestors: string[], passed: boolean, ran: boolean}[], skipped: number, todo: number }}
 */
function parseTapTests(output) {
  const text = (typeof output === 'string' ? output : '').replace(ANSI, '')
  const entries = []
  for (const line of text.split('\n')) {
    const match = line.match(/^(\s*)(not ok|ok) \d+(?: - (.*))?$/)
    if (!match) continue
    let name = (match[3] ?? '').trim()
    let skip = false
    let todo = false
    const directive = name.match(/ # (SKIP|TODO)\b.*$/i)
    if (directive) {
      skip = directive[1].toUpperCase() === 'SKIP'
      todo = !skip
      name = name.slice(0, directive.index)
    }
    name = name.replace(/\\#/g, '#').slice(0, MAX_NAME_CHARS)
    entries.push({ indent: match[1].length, name, ok: match[2] === 'ok', skip, todo })
  }

  // children[i]: the entries directly beneath entry i, found by walking back over deeper entries.
  const isParent = new Array(entries.length).fill(false)
  const childFailed = new Array(entries.length).fill(false)
  for (let i = 0; i < entries.length; i += 1) {
    for (let j = i - 1; j >= 0 && entries[j].indent > entries[i].indent; j -= 1) {
      isParent[i] = true
      if (!entries[j].ok && !entries[j].todo && !entries[j].skip) childFailed[i] = true
    }
  }
  const parentOf = entries.map((entry, i) => {
    for (let j = i + 1; j < entries.length; j += 1) if (entries[j].indent < entry.indent) return j
    return -1
  })
  const ancestorsOf = (i) => {
    const titles = []
    for (let p = parentOf[i]; p !== -1; p = parentOf[p]) titles.unshift(entries[p].name)
    return titles
  }
  const tests = []
  const leaves = []
  let skipped = 0
  let todo = 0
  entries.forEach((entry, i) => {
    if (isParent[i] && !(entry.ok === false && !childFailed[i] && !entry.todo)) return
    if (entry.skip) skipped += 1
    else if (entry.todo) todo += 1
    else tests.push({ name: entry.name, passed: entry.ok })
    const ran = !entry.skip && !entry.todo
    leaves.push({ name: entry.name, title: entry.name, ancestors: ancestorsOf(i), passed: ran && entry.ok, ran })
  })
  return { tests, leaves, skipped, todo }
}

/** Outcomes read from the TAP on stdout. */
export function parse({ stdout } = {}) {
  return parseTapTests(stdout)
}

/** Counts an arm's own test command printed. `exitCode` 0 with no printed failure count reads as 0 failed. */
export function counts(output, { exitCode = null } = {}) {
  const read = parseNodeTestCounts(output)
  return { ...read, failed: read.failed ?? (exitCode === 0 ? 0 : null) }
}

/** The runner is the Node that runs the tests. */
export function version() {
  return process.versions.node
}

/** The failing tests an own-suite run printed, each once. */
export function failingNames(output) {
  return [...new Set(parseNodeTestCounts(output).failures)]
}

/** The command that shows whether the arm's tests notice a change to one source file: its whole suite. */
export function noticeCommand({ command }) {
  return command
}
