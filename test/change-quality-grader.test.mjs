// The grader of the per-change measures (measure-code-quality task 3.1; outcome-grading: Change
// complexity, Erosion, Change duplication, Lint packages at their pins, Measurement criteria read
// measured). Written with fake tools: an `eslint` and a `jscpd` that print the report a test put in
// the tree they run in, so no tool needs to be installed. The git repositories are real, so the plain
// diff and the one that ignores white space are read by the grader as in a run.
//
// The cases that need the pure arithmetic only (the functions, the base versions, erosion, the
// summary, cloned lines from fragments) are in test/change-quality.test.mjs. Here: what the grader
// does with a tool's output, a target and a diff.
//
// One case, "real tools", needs eslint, jscpd and the three lint packages at their pins on PATH and
// skips with the reason otherwise. Task 7.1 of the change runs it with the real tools.

import { before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { gradeChangeQuality } from '../graders/change-quality.mjs'
import { readDiff, readDiffText } from '../graders/common.mjs'
import { STATIC_TOOLS, lintPackageProblems, lintPackageVersions, measureStatic } from '../graders/static.mjs'
import { MEASUREMENT_IDS, statusWord } from '../lib/change-quality.mjs'
import { STATUS } from '../lib/criterion.mjs'

const ROOT = mkdtempSync(join(tmpdir(), 'chrono-change-quality-'))
process.on('exit', () => rmSync(ROOT, { recursive: true, force: true }))

// git and the shell, with no tool of the static graders on PATH
const PATH_PLAIN = [dirname(execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()), '/usr/bin', '/bin'].join(':')
const git = (dir, ...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

const TARGET = { name: 'fixt', staticTools: ['eslint', 'jscpd'] }
let counter = 0
const fresh = (label) => {
  const dir = join(ROOT, `${label}-${counter++}`)
  mkdirSync(dir, { recursive: true })
  return dir
}

function writeTree(dir, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
}

// --- fake tools ---------------------------------------------------------------------------------------
// Each prints the report that the test wrote into the tree it runs in (`eslint.json`, `jscpd.json`),
// and exits 2 when the tree holds a file called FAIL.

function lintPackages(dir, { omit = [], versions = {}, privateTypescript = {} } = {}) {
  const put = (folder, name, version) => writeTree(folder, { 'package.json': JSON.stringify({ name, version }) + '\n' })
  for (const name of ['eslint-plugin-sonarjs', '@typescript-eslint/parser', 'typescript']) {
    if (!omit.includes(name)) put(join(dir, 'node_modules', name), name, versions[name] ?? STATIC_TOOLS[name])
  }
  if (privateTypescript.parser) put(join(dir, 'node_modules', '@typescript-eslint', 'parser', 'node_modules', 'typescript'), 'typescript', privateTypescript.parser)
}

/** A fake tool, run once here: the first exec of a new file can be slow while several suites run (macOS scans it), and a grader times its tools. */
function executable(dir, name, text) {
  mkdirSync(dir, { recursive: true })
  const path = join(dir, name)
  writeFileSync(path, text)
  chmodSync(path, 0o755)
  execFileSync(path, ['--version'], { stdio: 'ignore' })
  return dir
}

/** A bin folder holding a fake `eslint` (its printed version and lint packages are options) and a fake `jscpd`. */
function fakeTools({ eslint = `v${STATIC_TOOLS.eslint}`, jscpd = true, packages } = {}) {
  const dir = fresh('bin')
  lintPackages(dir, packages)
  executable(
    dir,
    'eslint',
    '#!/bin/sh\n' +
      `if [ "$1" = "--version" ]; then echo "${eslint}"; exit 0; fi\n` +
      `echo "$PWD" >> "${dir}/eslint-ran"\n` +
      'if [ -e "$PWD/FAIL" ]; then echo "Oops, something went wrong" >&2; exit 2; fi\n' +
      'cat "$PWD/eslint.json"\nexit 1\n'
  )
  if (jscpd) {
    executable(
      dir,
      'jscpd',
      '#!/bin/sh\n' +
        `if [ "$1" = "--version" ]; then echo ${STATIC_TOOLS.jscpd}; exit 0; fi\n` +
        `echo "$PWD" >> "${dir}/jscpd-ran"\n` +
        'out=""; prev=""\nfor a in "$@"; do [ "$prev" = "--output" ] && out="$a"; prev="$a"; done\n' +
        'if [ -e "$PWD/FAIL" ]; then echo "Oops, something went wrong" >&2; exit 2; fi\n' +
        'mkdir -p "$out"\ncat "$PWD/jscpd.json" > "$out/jscpd-report.json"\n'
    )
  }
  return dir
}

// --- the report of a fake eslint ------------------------------------------------------------------------

const isCodeLine = (text) => text.trim() !== '' && !text.trim().startsWith('//')

/**
 * The eslint result of one file as the config of the harness reports it: the functions with their spans
 * and, per code line, the innermost function of each token (one token per line here), and the two
 * complexity messages at the start of each function. `fns` are `{ start, end, cyc, cog }` in lines.
 */
function lintEntry(dir, path, source, fns = []) {
  const lines = source.split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  const functions = fns.map((fn, i) => ({ id: i + 1, start: { line: fn.start, column: 1 }, end: { line: fn.end, column: lines[fn.end - 1].length + 1 } }))
  const tokens = {}
  lines.forEach((text, i) => {
    const line = i + 1
    if (!isCodeLine(text)) return
    const around = fns.map((fn, k) => ({ fn, id: k + 1 })).filter(({ fn }) => fn.start <= line && line <= fn.end)
    around.sort((a, b) => b.fn.start - a.fn.start)
    tokens[line] = [around.length ? around[0].id : null]
  })
  const messages = [{ ruleId: 'chronometer/spans', severity: 2, line: 1, column: 1, message: JSON.stringify({ functions, tokens }) }]
  fns.forEach((fn) => {
    messages.push({ ruleId: 'complexity', severity: 2, line: fn.start, column: 1, message: `Function 'f' has a complexity of ${fn.cyc}. Maximum allowed is 0.` })
    if (fn.cog > 0) {
      messages.push({ ruleId: 'sonarjs/cognitive-complexity', severity: 2, line: fn.start, column: 1, message: `Refactor this function to reduce its Cognitive Complexity from ${fn.cog} to the 0 allowed.` })
    }
  })
  return { filePath: join(realpathSync(dir), path), messages }
}

const parseError = (dir, path, message = 'Parsing error: Unexpected token') => ({ filePath: join(realpathSync(dir), path), messages: [{ ruleId: null, fatal: true, severity: 2, line: 2, column: 5, message }] })

/** A function of `size` code lines: a signature, `size - 2` statements and a closing brace. */
const fnSource = (name, size, indent = '') =>
  [`${indent}export function ${name}(a) {`, ...Array.from({ length: size - 2 }, (_, i) => `${indent}  const v${i} = a + ${i}`), `${indent}}`].join('\n') + '\n'

// --- a run: the base tree, HEAD as a git repository, and the report each tree prints --------------------------

/**
 * `base` and `head` are `{ files, eslint, jscpd }`: the files of the tree and what the fake tools print
 * there, as functions of the tree's folder (an eslint report names files by the folder they sit in).
 * HEAD is a git repository whose first commit holds the base files, the second the head files.
 */
function makeRun({ base = {}, head = {}, baseFail = false, headFail = false }) {
  const baseDir = fresh('base')
  const headDir = fresh('head')
  const write = (dir, tree) => {
    writeTree(dir, tree.files ?? {})
  }
  const reports = (dir, tree, fail) => {
    writeTree(dir, { 'eslint.json': JSON.stringify((tree.eslint ?? (() => []))(dir)), 'jscpd.json': JSON.stringify((tree.jscpd ?? (() => ({ statistics: { total: { duplicatedLines: 0, percentage: 0 } }, duplicates: [] })))(dir)) })
    if (fail) writeTree(dir, { FAIL: '' })
  }
  write(baseDir, base)
  git(headDir, 'init', '--quiet')
  write(headDir, base)
  writeTree(headDir, { '.gitkeep': '' })
  git(headDir, 'add', '-A')
  git(headDir, 'commit', '--quiet', '-m', 'base')
  const baseSha = git(headDir, 'rev-parse', 'HEAD')
  for (const path of Object.keys(base.files ?? {})) if (!(path in (head.files ?? {}))) rmSync(join(headDir, path), { force: true })
  write(headDir, head)
  git(headDir, 'add', '-A')
  git(headDir, 'commit', '--quiet', '--allow-empty', '-m', 'head')
  reports(baseDir, base, baseFail)
  reports(headDir, head, headFail)
  return { baseDir, headDir, base: baseSha }
}

/** Measure both trees with the fake tools, then grade the change. */
function grade(run, { tools = fakeTools(), target = TARGET, diffs } = {}) {
  const parentEnv = { PATH: `${tools}:${PATH_PLAIN}` }
  const measured = measureStatic({ baseDir: run.baseDir, headDir: run.headDir, target, parentEnv, timeoutMs: 20_000 })
  const [complexity, duplication] = gradeChangeQuality({ baseDir: run.baseDir, headDir: run.headDir, base: run.base, target, outputs: measured.outputs, diffs })
  const whole = Object.fromEntries(measured.criteria.map((c) => [c.id, c]))
  return { complexity, duplication, whole, tools }
}

const sheet = 'export const Sheet = ({ a }) => (\n  <p>{a ? 1 : 2}</p>\n)\n'

// --- outcome-grading: Change complexity ---------------------------------------------------------------------

describe('Change complexity', () => {
  it('One small function: a new function of 12 code lines is recorded in values and in words', () => {
    const source = fnSource('menu', 12)
    const run = makeRun({
      base: { files: { 'README.md': 'x\n' } },
      head: { files: { 'README.md': 'x\n', 'src/menu.mjs': source }, eslint: (dir) => [lintEntry(dir, 'src/menu.mjs', source, [{ start: 1, end: 12, cyc: 3, cog: 2 }])] }
    })
    const { complexity: c } = grade(run)
    assert.equal(c.id, 'change-complexity')
    assert.equal(c.status, STATUS.PASS, c.detail)
    assert.equal(c.addedCodeLines, 12)
    assert.equal(c.touchedFunctions, 1)
    assert.equal(c.touchedCodeLines, 12)
    assert.deepEqual(c.cyclomatic, { sum: 3, largest: 3, above10: 0, above10AtBase: 0 })
    assert.deepEqual(c.cognitive, { sum: 2, largest: 2, above15: 0 })
    assert.equal(c.erosion, 0)
    assert.deepEqual(c.absent, {})
    // what was read: the tool, its printed version and pin, and the lint packages found
    assert.equal(c.tool, 'eslint')
    assert.equal(c.version, `v${STATIC_TOOLS.eslint}`)
    assert.equal(c.pin, STATIC_TOOLS.eslint)
    assert.deepEqual(c.lintPackages, { 'eslint-plugin-sonarjs': STATIC_TOOLS['eslint-plugin-sonarjs'], '@typescript-eslint/parser': STATIC_TOOLS['@typescript-eslint/parser'], typescript: { parser: STATIC_TOOLS.typescript, plugin: STATIC_TOOLS.typescript } })
    // the detail says the values in words
    assert.match(c.detail, /12 added code lines/)
    assert.match(c.detail, /1 touched functions of 12 code lines/)
    assert.match(c.detail, /cyclomatic sum 3, largest 3, 0 above 10/)
    assert.match(c.detail, /cognitive sum 2, largest 2, 0 above 15/)
    assert.match(c.detail, /erosion 0/)
    assert.equal(statusWord(c.id, c.status), 'measured')
  })

  it('TypeScript and JSX are measured: a component in a .tsx file is a touched function', () => {
    const run = makeRun({
      base: { files: { 'README.md': 'x\n' } },
      head: { files: { 'README.md': 'x\n', 'src/Sheet.tsx': sheet, 'tsconfig.json': '{ "include": ["nothing"] }\n' }, eslint: (dir) => [lintEntry(dir, 'src/Sheet.tsx', sheet, [{ start: 1, end: 3, cyc: 2, cog: 1 }])] }
    })
    const { complexity: c } = grade(run)
    assert.equal(c.status, STATUS.PASS, c.detail)
    assert.equal(c.touchedFunctions, 1)
    assert.deepEqual([c.cyclomatic.largest, c.cognitive.largest], [2, 1])
  })

  it('A file that cannot be parsed is not guessed: the reason names the file and eslint\'s words', () => {
    const good = fnSource('ok', 4)
    const run = makeRun({
      base: { files: { 'README.md': 'x\n' } },
      head: {
        files: { 'src/ok.mjs': good, 'src/bad.ts': 'export const = 1\n' },
        eslint: (dir) => [lintEntry(dir, 'src/ok.mjs', good, [{ start: 1, end: 4, cyc: 1, cog: 0 }]), parseError(dir, 'src/bad.ts')]
      }
    })
    const { complexity: c, duplication: d } = grade(run)
    assert.equal(c.status, STATUS.UNOBSERVED)
    assert.match(c.detail, /src\/bad\.ts could not be parsed: Parsing error: Unexpected token/)
    assert.equal(c.touchedFunctions, undefined, 'no value is recorded beside the reason')
    assert.equal(statusWord(c.id, c.status), 'unobserved')
    // the duplication measure does not read the lint report
    assert.equal(d.status, STATUS.PASS, d.detail)
  })

  it('A span report of another shape is not guessed either: the measure is unobserved, and the grader does not throw', () => {
    const source = fnSource('menu', 5)
    const foreign = (dir) => ({ filePath: join(realpathSync(dir), 'src/menu.mjs'), messages: [{ ruleId: 'chronometer/spans', severity: 2, line: 1, column: 1, message: '{"tokens":{"1":[1]}}' }] })
    const run = makeRun({
      base: { files: { 'README.md': 'x\n' } },
      head: { files: { 'README.md': 'x\n', 'src/menu.mjs': source }, eslint: (dir) => [foreign(dir)] }
    })
    const { complexity: c } = grade(run)
    assert.equal(c.status, STATUS.UNOBSERVED)
    assert.match(c.detail, /src\/menu\.mjs could not be parsed: the span report lacks its function list or its token map/)
    assert.equal(c.touchedFunctions, undefined, 'no value is recorded beside the reason')
  })

  it('A file the run left alone does not void the measure', () => {
    const old = 'export const = 1\n'
    const source = fnSource('menu', 5)
    const run = makeRun({
      base: { files: { 'src/old.ts': old }, eslint: (dir) => [parseError(dir, 'src/old.ts')] },
      head: { files: { 'src/old.ts': old, 'src/menu.mjs': source }, eslint: (dir) => [parseError(dir, 'src/old.ts'), lintEntry(dir, 'src/menu.mjs', source, [{ start: 1, end: 5, cyc: 1, cog: 0 }])] }
    })
    const { complexity: c } = grade(run)
    assert.equal(c.status, STATUS.PASS, c.detail)
    assert.equal(c.touchedFunctions, 1)
  })

  it('A base file that cannot be parsed costs erosion and the count at the base, and nothing else', () => {
    const before = 'export const = 1\n'
    const after = fnSource('menu', 6)
    const run = makeRun({
      base: { files: { 'src/menu.mjs': before }, eslint: (dir) => [parseError(dir, 'src/menu.mjs')] },
      head: { files: { 'src/menu.mjs': after }, eslint: (dir) => [lintEntry(dir, 'src/menu.mjs', after, [{ start: 1, end: 6, cyc: 2, cog: 1 }])] }
    })
    const { complexity: c } = grade(run)
    assert.equal(c.status, STATUS.PASS, c.detail)
    assert.equal(c.touchedFunctions, 1)
    assert.equal(c.erosion, null)
    assert.match(c.absent.erosion, /the base tree: src\/menu\.mjs could not be parsed/)
    assert.equal(c.cyclomatic.above10AtBase, null)
  })

  it('The base tree cannot be measured: the values come from HEAD, erosion is absent with the failure, and the whole-tree complexity is unobserved', () => {
    const source = fnSource('menu', 12)
    const run = makeRun({
      baseFail: true,
      base: { files: { 'README.md': 'x\n' } },
      head: { files: { 'README.md': 'x\n', 'src/menu.mjs': source }, eslint: (dir) => [lintEntry(dir, 'src/menu.mjs', source, [{ start: 1, end: 12, cyc: 3, cog: 2 }])] }
    })
    const { complexity: c, whole } = grade(run)
    assert.equal(whole.complexity.status, STATUS.UNOBSERVED)
    assert.equal(c.status, STATUS.PASS, c.detail)
    assert.equal(c.addedCodeLines, 12)
    assert.equal(c.touchedFunctions, 1)
    assert.equal(c.cyclomatic.largest, 3)
    assert.equal(c.erosion, null)
    assert.match(c.absent.erosion, /eslint exited 2/)
    assert.equal(c.cyclomatic.above10AtBase, null)
    assert.match(c.absent['cyclomatic.above10AtBase'], /eslint exited 2/)
    assert.match(c.detail, /erosion absent \(eslint exited 2/)
  })

  it('The head tree cannot be measured: the criterion is unobserved with the failure', () => {
    const run = makeRun({ headFail: true, base: { files: { 'README.md': 'x\n' } }, head: { files: { 'src/menu.mjs': fnSource('menu', 4) } } })
    const { complexity: c } = grade(run)
    assert.equal(c.status, STATUS.UNOBSERVED)
    assert.match(c.detail, /eslint exited 2/)
  })

  it('A change with no production code: the counts are 0, and erosion and the two largest values are absent', () => {
    const run = makeRun({
      base: { files: { 'README.md': 'x\n' } },
      head: { files: { 'README.md': 'x\ny\n', 'test/menu.test.mjs': fnSource('menuTest', 30) } }
    })
    const { complexity: c } = grade(run)
    assert.equal(c.status, STATUS.PASS, c.detail)
    assert.equal(c.addedCodeLines, 0)
    assert.equal(c.touchedFunctions, 0)
    assert.equal(c.cyclomatic.above10, 0)
    assert.equal(c.cognitive.above15, 0)
    assert.equal(c.erosion, null)
    assert.equal(c.cyclomatic.largest, null)
    assert.equal(c.cognitive.largest, null)
    for (const key of ['erosion', 'cyclomatic.largest', 'cognitive.largest']) assert.equal(c.absent[key], 'no touched function', key)
  })

  it('A change of indentation only: the function keeps its base version, and erosion is absent with no added complexity', () => {
    const before = fnSource('big', 20)
    const after = fnSource('big', 20, '  ')
    const fn = { start: 1, end: 20, cyc: 15, cog: 12 }
    const run = makeRun({
      base: { files: { 'src/big.mjs': before }, eslint: (dir) => [lintEntry(dir, 'src/big.mjs', before, [fn])] },
      head: { files: { 'src/big.mjs': after }, eslint: (dir) => [lintEntry(dir, 'src/big.mjs', after, [fn])] }
    })
    // the plain diff holds every line, and the one that ignores white space is empty
    assert.equal(readDiffText(run.headDir, run.base, 'HEAD', { ignoreSpace: true }).trim(), '')
    const { complexity: c } = grade(run)
    assert.equal(c.status, STATUS.PASS, c.detail)
    assert.equal(c.addedCodeLines, 20)
    assert.equal(c.touchedFunctions, 1)
    assert.equal(c.cyclomatic.above10, 1)
    assert.equal(c.cyclomatic.above10AtBase, 1)
    assert.equal(c.erosion, null)
    assert.equal(c.absent.erosion, 'no added complexity')
  })

  it('A body wrapped in one if keeps its base version: only what the if added is charged', () => {
    const before = fnSource('big', 20)
    const lines = before.split('\n')
    const after = [lines[0], '  if (a) {', ...lines.slice(1, 19).map((l) => `  ${l}`), '  }', lines[19], ''].join('\n')
    const base = { start: 1, end: 20, cyc: 15, cog: 12 }
    const head = { start: 1, end: 22, cyc: 16, cog: 13 }
    const run = makeRun({
      base: { files: { 'src/big.mjs': before }, eslint: (dir) => [lintEntry(dir, 'src/big.mjs', before, [base])] },
      head: { files: { 'src/big.mjs': after }, eslint: (dir) => [lintEntry(dir, 'src/big.mjs', after, [head])] }
    })
    const { complexity: c } = grade(run)
    assert.equal(c.status, STATUS.PASS, c.detail)
    const mass = (cyc, lines) => cyc * Math.sqrt(lines)
    assert.equal(c.cyclomatic.above10AtBase, 1)
    // the function is over the limit, and the only added mass is the rise of the function
    assert.ok(mass(16, 22) - mass(15, 20) > 0)
    assert.equal(c.erosion, 1)
  })

  it('A tool the target is not set up for: both are unobserved, with the target named and no tool run', () => {
    const tools = fakeTools()
    const run = makeRun({ base: { files: { 'README.md': 'x\n' } }, head: { files: { 'src/menu.mjs': fnSource('menu', 4) } } })
    const { complexity: c, duplication: d, whole } = grade(run, { tools, target: { name: 'plain', staticTools: [] } })
    for (const criterion of [c, d]) {
      assert.equal(criterion.status, STATUS.UNOBSERVED)
      assert.equal(criterion.detail, 'not configured for target plain')
    }
    assert.equal(whole.complexity.detail, 'not configured for target plain')
    assert.throws(() => readFileSync(join(tools, 'eslint-ran')), /ENOENT/)
    assert.throws(() => readFileSync(join(tools, 'jscpd-ran')), /ENOENT/)
  })

  it('Griddle lists eslint and jscpd and no knip: both per-change criteria are measured', () => {
    const run = makeRun({ base: { files: { 'README.md': 'x\n' } }, head: { files: { 'src/Sheet.tsx': sheet }, eslint: (dir) => [lintEntry(dir, 'src/Sheet.tsx', sheet, [{ start: 1, end: 3, cyc: 2, cog: 1 }])] } })
    const { complexity: c, duplication: d, whole } = grade(run, { target: { name: 'griddle', staticTools: ['eslint', 'jscpd'] } })
    assert.equal(c.status, STATUS.PASS, c.detail)
    assert.equal(d.status, STATUS.PASS, d.detail)
    assert.equal(whole['unused-exports'].detail, 'not configured for target griddle')
  })
})

// --- outcome-grading: Lint packages at their pins ---------------------------------------------------------------

describe('Lint packages at their pins', () => {
  const source = fnSource('menu', 12)
  const run = () =>
    makeRun({
      base: { files: { 'README.md': 'x\n' } },
      head: { files: { 'src/menu.mjs': source }, eslint: (dir) => [lintEntry(dir, 'src/menu.mjs', source, [{ start: 1, end: 12, cyc: 3, cog: 2 }])] }
    })

  it('A tool at another version is not graded: the reason names both versions', () => {
    const { complexity: c, whole } = grade(run(), { tools: fakeTools({ eslint: 'v9.9.0' }) })
    assert.equal(c.status, STATUS.UNOBSERVED)
    assert.ok(c.detail.includes('9.9.0') && c.detail.includes(STATIC_TOOLS.eslint), c.detail)
    assert.equal(whole.complexity.status, STATUS.UNOBSERVED)
    assert.equal(c.touchedFunctions, undefined)
  })

  it('A package at another version: the typescript that the parser loads names itself, its version and its pin', () => {
    const { complexity: c, whole } = grade(run(), { tools: fakeTools({ packages: { privateTypescript: { parser: '5.9.3' } } }) })
    assert.equal(c.status, STATUS.UNOBSERVED)
    assert.match(c.detail, /typescript as @typescript-eslint\/parser loads it 5\.9\.3 is not its pin 6\.0\.3/)
    assert.match(whole.complexity.detail, /typescript as @typescript-eslint\/parser loads it 5\.9\.3 is not its pin 6\.0\.3/)
  })

  it('A missing package: the reason names it, and no cognitive value is recorded as 0', () => {
    const { complexity: c } = grade(run(), { tools: fakeTools({ packages: { omit: ['eslint-plugin-sonarjs'] } }) })
    assert.equal(c.status, STATUS.UNOBSERVED)
    assert.match(c.detail, /eslint-plugin-sonarjs not found beside eslint \(pin 4\.2\.3\)/)
    assert.equal(c.cognitive, undefined)
    assert.equal(c.addedCodeLines, undefined)
  })

  it('A package off its pin does not stop the duplication measure', () => {
    const { duplication: d } = grade(run(), { tools: fakeTools({ packages: { omit: ['eslint-plugin-sonarjs'] } }) })
    assert.equal(d.status, STATUS.PASS, d.detail)
  })
})

// --- outcome-grading: Change duplication ------------------------------------------------------------------------

describe('Change duplication', () => {
  const clone = (first, second, from, to) => ({
    format: 'javascript',
    lines: to - from + 1,
    firstFile: { name: first, start: from, end: to, startLoc: { line: from, column: 1 }, endLoc: { line: to, column: 1 } },
    secondFile: { name: second, start: from, end: to, startLoc: { line: from, column: 1 }, endLoc: { line: to, column: 1 } }
  })
  const report = (...duplicates) => ({ statistics: { total: { duplicatedLines: duplicates.reduce((n, d) => n + d.lines, 0), percentage: 1 } }, duplicates })
  const block = (name, size) => fnSource(name, size)

  it('A copied helper: the added lines inside a clone are counted, from the tool report of HEAD', () => {
    const existing = block('helper', 20)
    const added = block('copy', 20)
    const run = makeRun({
      base: { files: { 'src/a.mjs': existing } },
      head: { files: { 'src/a.mjs': existing, 'src/b.mjs': added }, jscpd: () => report(clone('src/b.mjs', 'src/a.mjs', 2, 5)) }
    })
    const { duplication: d } = grade(run)
    assert.equal(d.id, 'change-duplication')
    assert.equal(d.status, STATUS.PASS, d.detail)
    assert.equal(d.addedLines, 20)
    assert.equal(d.clonedAddedLines, 4)
    assert.equal(d.share, 0.2)
    assert.equal(d.tool, 'jscpd')
    assert.equal(d.version, STATIC_TOOLS.jscpd)
    assert.equal(d.pin, STATIC_TOOLS.jscpd)
    assert.match(d.detail, /20 added production lines, 4 of them inside a clone; share 0.2/)
    assert.equal(statusWord(d.id, d.status), 'measured')
  })

  it('Every production file type can hold a clone: 15 lines in two .jsx files are 30 cloned lines', () => {
    const one = block('One', 15)
    const two = block('Two', 15)
    const run = makeRun({
      base: { files: { 'README.md': 'x\n' } },
      head: { files: { 'src/one.jsx': one, 'src/two.jsx': two }, jscpd: () => report(clone('src/one.jsx', 'src/two.jsx', 1, 15)) }
    })
    const { duplication: d } = grade(run)
    assert.equal(d.status, STATUS.PASS, d.detail)
    assert.equal(d.addedLines, 30)
    assert.equal(d.clonedAddedLines, 30)
    assert.equal(d.share, 1)
  })

  it('A report that names files by their absolute path is read the same', () => {
    const one = block('One', 15)
    const run = makeRun({ base: { files: { 'README.md': 'x\n' } }, head: { files: { 'src/one.ts': one } } })
    const root = realpathSync(run.headDir)
    writeTree(run.headDir, { 'jscpd.json': JSON.stringify(report(clone(`${root}/src/one.ts`, './src/other.ts', 1, 15))) })
    const { duplication: d } = grade(run)
    assert.equal(d.clonedAddedLines, 15)
  })

  it('A failed measurement of the base tree does not void it', () => {
    const run = makeRun({
      baseFail: true,
      base: { files: { 'README.md': 'x\n' } },
      head: { files: { 'src/one.mjs': block('one', 15), 'src/two.mjs': block('two', 15) }, jscpd: () => report(clone('src/one.mjs', 'src/two.mjs', 1, 15)) }
    })
    const { duplication: d, whole } = grade(run)
    assert.equal(whole.duplication.status, STATUS.UNOBSERVED)
    assert.equal(d.status, STATUS.PASS, d.detail)
    assert.equal(d.clonedAddedLines, 30)
  })

  it('A run that adds no production line: the share is absent with that reason', () => {
    const run = makeRun({ base: { files: { 'README.md': 'x\n' } }, head: { files: { 'README.md': 'y\n', 'test/a.test.mjs': block('t', 9) } } })
    const { duplication: d } = grade(run)
    assert.equal(d.status, STATUS.PASS, d.detail)
    assert.equal(d.addedLines, 0)
    assert.equal(d.clonedAddedLines, 0)
    assert.equal(d.share, null)
    assert.equal(d.absent.share, 'no added production line')
  })

  it('A report with no list of clones gives the whole-tree number and no per-change one', () => {
    const run = makeRun({
      base: { files: { 'README.md': 'x\n' } },
      head: { files: { 'src/one.mjs': block('one', 15) }, jscpd: () => ({ statistics: { total: { duplicatedLines: 3, percentage: 1 } } }) }
    })
    const { duplication: d, whole } = grade(run)
    assert.equal(whole.duplication.status, STATUS.PASS)
    assert.equal(d.status, STATUS.UNOBSERVED)
    assert.match(d.detail, /no list of clones/)
    assert.equal(d.share, undefined)
  })

  it('A measurement that was not taken keeps its reason: jscpd is not on PATH', () => {
    const run = makeRun({ base: { files: { 'README.md': 'x\n' } }, head: { files: { 'src/one.mjs': block('one', 15) } } })
    const { duplication: d, whole } = grade(run, { tools: fakeTools({ jscpd: false }) })
    assert.equal(whole.duplication.detail, 'jscpd not found on PATH')
    assert.equal(d.status, STATUS.UNOBSERVED)
    assert.equal(d.detail, 'jscpd not found on PATH')
    for (const c of [d, whole.duplication]) assert.equal(statusWord(c.id, c.status), 'unobserved')
  })

  it('A tool the target does not list: not configured for the target, and no tool run', () => {
    const tools = fakeTools()
    const run = makeRun({ base: { files: { 'README.md': 'x\n' } }, head: { files: { 'src/one.mjs': block('one', 15) } } })
    const { duplication: d } = grade(run, { tools, target: { name: 'plain', staticTools: ['eslint'] } })
    assert.equal(d.status, STATUS.UNOBSERVED)
    assert.equal(d.detail, 'not configured for target plain')
    assert.throws(() => readFileSync(join(tools, 'jscpd-ran')), /ENOENT/)
  })
})

// --- Measurement criteria read measured -------------------------------------------------------------------------

describe('Measurement criteria read measured', () => {
  it('both per-change criteria are on the list of measurements, and read measured only when taken', () => {
    assert.ok(MEASUREMENT_IDS.includes('change-complexity') && MEASUREMENT_IDS.includes('change-duplication'))
    const run = makeRun({ base: { files: { 'README.md': 'x\n' } }, head: { files: { 'README.md': 'y\n' } } })
    const taken = grade(run)
    const untaken = grade(run, { tools: fakeTools({ eslint: 'v9.9.0', jscpd: false }) })
    for (const c of [taken.complexity, taken.duplication]) assert.equal(statusWord(c.id, c.status), 'measured', c.id)
    for (const c of [untaken.complexity, untaken.duplication]) assert.equal(statusWord(c.id, c.status), 'unobserved', c.id)
  })
})

// --- readDiff ------------------------------------------------------------------------------------------------------

describe('readDiff ignores white space only when asked', () => {
  const run = makeRun({ base: { files: { 'src/a.mjs': 'export const a = 1\nexport const b = 2\n' } }, head: { files: { 'src/a.mjs': '  export const a = 1\nexport const b = 3\n' } } })

  it('the default is the diff as it was: the indented line is changed', () => {
    const files = readDiff(run.headDir, run.base)
    assert.deepEqual(files.map((f) => f.path), ['src/a.mjs'])
    assert.deepEqual(files[0].hunks.flatMap((h) => h.added.map((a) => a.line)), [1, 2])
    assert.deepEqual(readDiff(run.headDir, run.base, 'HEAD', {}), files)
    assert.deepEqual(readDiff(run.headDir, run.base, 'HEAD', { ignoreSpace: false }), files)
  })

  it('with the option the indented line is unchanged, and a file of white space changes alone is left out', () => {
    const files = readDiff(run.headDir, run.base, 'HEAD', { ignoreSpace: true })
    assert.deepEqual(files[0].hunks.flatMap((h) => h.added.map((a) => a.line)), [2])
    const only = makeRun({ base: { files: { 'src/a.mjs': 'export const a = 1\n' } }, head: { files: { 'src/a.mjs': '    export const a = 1\n' } } })
    assert.deepEqual(readDiff(only.headDir, only.base, 'HEAD', { ignoreSpace: true }), [])
  })

  it('a base that git cannot diff throws git\'s own words, in both forms', () => {
    assert.throws(() => readDiffText(run.headDir, 'no-such-ref'), /git could not diff no-such-ref against HEAD/)
    assert.throws(() => readDiffText(run.headDir, 'no-such-ref', 'HEAD', { ignoreSpace: true }), /git could not diff no-such-ref against HEAD/)
  })

  it('a diff that cannot be read leaves both criteria unobserved with the reason', () => {
    const { complexity: c, duplication: d } = grade({ ...makeRun({ base: { files: { 'README.md': 'x\n' } }, head: { files: { 'src/a.mjs': fnSource('a', 4) } } }), base: 'no-such-ref' })
    for (const criterion of [c, d]) {
      assert.equal(criterion.status, STATUS.UNOBSERVED)
      assert.match(criterion.detail, /git could not diff no-such-ref against HEAD/)
    }
  })
})

// --- the case that needs the real tools --------------------------------------------------------------------------

const REAL = (() => {
  try {
    const found = (tool) => spawnSync('sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).stdout.trim()
    const eslint = found('eslint')
    if (eslint === '') return { skip: 'eslint is not on PATH' }
    if (found('jscpd') === '') return { skip: 'jscpd is not on PATH' }
    for (const tool of ['eslint', 'jscpd']) {
      const printed = execFileSync(found(tool), ['--version'], { encoding: 'utf8' }).match(/\d+\.\d+\.\d+/)?.[0]
      if (printed !== STATIC_TOOLS[tool]) return { skip: `${tool} is ${printed}, not its pin ${STATIC_TOOLS[tool]}` }
    }
    const problems = lintPackageProblems(lintPackageVersions(eslint))
    return problems.length > 0 ? { skip: problems.join('; ') } : { skip: false }
  } catch (error) {
    return { skip: `a tool cannot be run: ${error.message}` }
  }
})()

describe('real tools', { skip: REAL.skip }, () => {
  const BASE = { 'README.md': 'x\n', 'src/engine.mjs': 'export function run(a) {\n  return a\n}\n' }

  /** Commit BASE, then BASE with `files` on top, measure both with the real tools, and grade the change. */
  function change(files) {
    const baseDir = fresh('real-base')
    const headDir = fresh('real-head')
    writeTree(baseDir, BASE)
    git(headDir, 'init', '--quiet')
    writeTree(headDir, BASE)
    git(headDir, 'add', '-A')
    git(headDir, 'commit', '--quiet', '-m', 'base')
    const base = git(headDir, 'rev-parse', 'HEAD')
    writeTree(headDir, files)
    git(headDir, 'add', '-A')
    git(headDir, 'commit', '--quiet', '-m', 'head')
    const measured = measureStatic({ baseDir, headDir, target: TARGET, parentEnv: process.env, timeoutMs: 120_000 })
    const [complexity, duplication] = gradeChangeQuality({ baseDir, headDir, base, target: TARGET, outputs: measured.outputs })
    assert.equal(complexity.status, STATUS.PASS, complexity.detail)
    assert.equal(duplication.status, STATUS.PASS, duplication.detail)
    return { complexity, duplication, measured }
  }

  it('A class with fields is measured: the arrow function of the field is the one touched function', () => {
    const { complexity: c } = change({
      'src/box.mjs': 'export class Box {\n  items = []\n  handler = (x) => {\n    if (x) return 1\n    return 0\n  }\n  static { if (globalThis.x) Box.y = 1 }\n}\n'
    })
    assert.equal(c.touchedFunctions, 1)
    assert.deepEqual(c.cyclomatic, { sum: 2, largest: 2, above10: 0, above10AtBase: 0 })
    assert.equal(c.addedCodeLines, 8)
  })

  it('arrow functions and methods in an object inside a function, and a callback inside a function that has an if of its own, are touched each', () => {
    const { complexity: c } = change({
      'src/objects.mjs':
        'export function build(rows) {\n  if (rows.length > 3) rows.pop()\n  const api = {\n    one: () => 1,\n    two() { return 2 },\n    three: function () { return 3 }\n  }\n  rows.forEach((row) => {\n    if (row) api.one()\n  })\n  return api\n}\n'
    })
    // build, its three object members and the callback
    assert.equal(c.touchedFunctions, 5)
    assert.deepEqual(c.cyclomatic, { sum: 7, largest: 2, above10: 0, above10AtBase: 0 })
    assert.equal(c.cognitive.sum, 2)
  })

  it('A template literal of several lines is code: the blank line is the only one that is not', () => {
    const { complexity: c } = change({ 'src/query.mjs': 'export const query = `select\n  1\n\n  from t`\n' })
    assert.equal(c.addedLines, 4)
    assert.equal(c.addedCodeLines, 3)
    assert.equal(c.touchedFunctions, 0)
  })

  it('TypeScript and JSX are measured with no project of the tree read', () => {
    const { complexity: c } = change({
      'src/roles.ts': 'export function role(a: number): string {\n  if (a) return "a"\n  return "b"\n}\n',
      'src/Sheet.tsx': 'export const Sheet = ({ a }: { a: number }) => <p>{a ? 1 : 2}</p>\n',
      // a project file that does not parse as JSON would stop a parser that read it
      'tsconfig.json': '{ "compilerOptions": { "strict": true }, "include": ["nothing"], \n'
    })
    assert.equal(c.touchedFunctions, 2)
    assert.deepEqual(c.cyclomatic, { sum: 4, largest: 2, above10: 0, above10AtBase: 0 })
  })

  it('The run cannot switch the measure off: a config of its own and a comment that disables the rules change nothing', () => {
    const { complexity: c } = change({
      'eslint.config.mjs': 'export default [{ rules: { complexity: "off" } }]\n',
      'src/off.mjs': '/* eslint-disable complexity, sonarjs/cognitive-complexity */\nexport function off(a) {\n  // eslint-disable-next-line complexity\n  if (a) { if (a > 1) return 1 }\n  return 2\n}\n'
    })
    assert.equal(c.touchedFunctions, 1)
    assert.equal(c.cyclomatic.largest, 3)
    assert.equal(c.cognitive.largest, 3)
  })

  it('a copied helper in TypeScript is found by the real jscpd', () => {
    const helper = (name) => `export function ${name}(a: number[], b: number): number[] {\n  const out: number[] = []\n  for (let i = 0; i < a.length; i++) {\n    if (a[i] > b) out.push(a[i] * 2)\n    else out.push(a[i] + b)\n  }\n  const total = out.reduce((s, x) => s + x, 0)\n  out.push(total, total / out.length, Math.max(...out), Math.min(...out))\n  return out\n}\n`
    const { duplication: d } = change({ 'src/one.ts': helper('one'), 'src/two.ts': helper('two') })
    assert.equal(d.addedLines, 20)
    assert.equal(d.clonedAddedLines, 20)
  })
})
