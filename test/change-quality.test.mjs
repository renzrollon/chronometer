// Task 1.1 of measure-code-quality: the failing suite for the pure cores of lib/change-quality.mjs
// (specs: outcome-grading "Production code of a change", "Touched functions", "Change complexity",
// "Erosion", "Change duplication", "Measurement criteria read measured"; eval-report "Quality
// measures of rows graded before"; design 3, 5, 6, 7).
//
// The module does not exist yet. A missing module or export fails the case that needs it, with the
// name of the export, and never the whole file by a syntax error.
//
// What this file pins, for the module to be written to (task 2.1):
//
//   isProductionPath(path)                       -> boolean
//   addedLines(diffText)                         -> { [path]: number[] }, the added lines of production files, from parseUnifiedDiff
//   unchangedLines(plainDiff, ignoreSpaceDiff)   -> (path, headLine) => baseLine | null
//   touchedFunctions({ files, added })           -> { status: 'ok', functions } | { status: 'unobserved', reason }
//   baseVersions({ head, base, unchanged })      -> { [headFunctionId]: baseFunctionId }, only the matched ones
//   measureChange({ head, base, baseReason, added, unchanged })
//                                                -> { status: 'ok', summary } | { status: 'unobserved', reason }
//   changeDuplication({ added, fragments })      -> { addedLines, clonedAddedLines, share, absent }
//   MEASUREMENT_IDS, statusWord(id, status)
//   qualityMeasuresOf(row, runDir)               -> { [id]: { source: 'row' | 'regrade' | 'none', values?, reason? } }
//   rowLacksQuality(row)                         -> boolean
//
// A lint file is what the inline lint rule and the two complexity rules report for one file:
//   { path, functions: [{ id, start: { line, column }, end: { line, column } }],
//     tokens: { [codeLine]: [innermost function id of each token, in order; null outside any function] },
//     messages: [{ ruleId, line, column, message }] }
// Lines and columns count from 1, as eslint's do. Every key of `tokens` is a code line.

import { after, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

let mod = {}
try {
  mod = await import('../lib/change-quality.mjs')
} catch (error) {
  if (error?.code !== 'ERR_MODULE_NOT_FOUND') throw error
}

/** The export called `name`; a missing one fails the case with its name. */
function use(name) {
  if (!(name in mod)) assert.fail(`lib/change-quality.mjs does not export ${name}`)
  return mod[name]
}

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-change-quality-')))
after(() => rmSync(TMP, { recursive: true, force: true }))

// --- fixtures: real git diffs, hand-made lint reports -------------------------------------------------

const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
const git = (cwd, ...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd, env: GIT_ENV, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })

let counter = 0
function writeTree(dir, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
}

/** The plain diff (as graders/common.mjs reads it: no renames, no context) and the one that ignores white space. */
function diffsOf(baseFiles, headFiles) {
  const dir = join(TMP, `repo${counter++}`)
  mkdirSync(dir, { recursive: true })
  git(dir, 'init', '-q')
  writeTree(dir, baseFiles)
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'base')
  const base = git(dir, 'rev-parse', 'HEAD').trim()
  for (const path of Object.keys(baseFiles)) if (!(path in headFiles)) rmSync(join(dir, path), { force: true })
  writeTree(dir, headFiles)
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'head')
  const diff = extra => git(dir, 'diff', '--no-color', '--no-ext-diff', '--no-renames', '-U0', ...extra, base, 'HEAD', '--')
  return { plain: diff([]), spaceless: diff(['--ignore-all-space']) }
}

const lines = (...text) => text.join('\n') + '\n'
const numbered = (count, prefix = 'line') => Array.from({ length: count }, (_, i) => `${prefix} ${i + 1}`).join('\n') + '\n'
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

const at = (line, column = 1) => ({ line, column })
const cyclomaticMessage = (line, column, n, kind = "Function 'f'") => ({ ruleId: 'complexity', line, column, message: `${kind} has a complexity of ${n}. Maximum allowed is 0.` })
const cognitiveMessage = (line, column, n) => ({ ruleId: 'sonarjs/cognitive-complexity', line, column, message: `Refactor this function to reduce its Cognitive Complexity from ${n} to the 0 allowed.` })

/** Tokens for lines `from`..`to`, each line holding `per` tokens that belong to `owner`. */
function fill(from, to, owner, per = 2) {
  return Object.fromEntries(range(from, to).map(line => [line, Array(per).fill(owner)]))
}

/**
 * A lint file from function specs `{ id, from, to, cc, cog?, col? }`: the span runs from `from` to
 * `to`, and each function gets its cyclomatic message at its start and, when `cog` is above 0, a
 * cognitive one.
 */
function lint(path, specs, ...tokenParts) {
  return {
    path,
    functions: specs.map(s => ({ id: s.id, start: at(s.from, s.col ?? 1), end: at(s.to, 99) })),
    tokens: Object.assign({}, ...tokenParts),
    messages: specs.flatMap(s => [cyclomaticMessage(s.from, s.col ?? 1, s.cc), ...(s.cog ? [cognitiveMessage(s.from, s.col ?? 1, s.cog)] : [])])
  }
}

const identity = (path, line) => line
const close = (actual, expected, label = '') => assert.ok(Math.abs(actual - expected) < 1e-9, `${label} expected ${expected}, got ${actual}`)
const mass = (cyclomatic, codeLines) => cyclomatic * Math.sqrt(codeLines)

const measure = input => use('measureChange')({ unchanged: identity, ...input })
const summaryOf = input => {
  const result = measure(input)
  assert.equal(result.status, 'ok', result.reason)
  return result.summary
}

// --- outcome-grading: Production code of a change ----------------------------------------------------

describe('Production code of a change', () => {
  it('names a production path by its extension, outside node_modules, artifacts and test code', () => {
    const isProductionPath = use('isProductionPath')
    for (const path of ['src/menu.mjs', 'src/roles.ts', 'a.js', 'lib/a.cjs', 'ui/a.jsx', 'src/a.mts', 'src/a.cts', 'web/App.tsx', 'src/contest/a.mjs', 'src/latest.mjs', 'lib/test-utils.mjs']) {
      assert.equal(isProductionPath(path), true, path)
    }
    for (const path of [
      'db/001.sql',
      'README.md',
      'package.json',
      'CLAUDE.md',
      'node_modules/x/index.js',
      'packages/a/node_modules/x.js',
      'test/a.mjs',
      'tests/a.js',
      'src/test/helper.mjs',
      'src/menu.test.mjs',
      'src/menu.spec.ts',
      'openspec/changes/x/y.mjs',
      'docs/plans/x.mjs'
    ]) {
      assert.equal(isProductionPath(path), false, path)
    }
  })

  it('Tests do not move the measures', () => {
    const { plain } = diffsOf(
      { 'src/menu.mjs': lines('one', 'two') },
      { 'src/menu.mjs': lines('one', 'two', 'three', 'four'), 'test/menu.test.mjs': numbered(300), 'tests/more.mjs': numbered(5) }
    )
    assert.deepEqual(use('addedLines')(plain), { 'src/menu.mjs': [3, 4] })
  })

  it('Other file types are not counted', () => {
    const { plain } = diffsOf({}, { 'db/migrations/001.sql': numbered(40), 'src/roles.ts': numbered(12) })
    assert.deepEqual(use('addedLines')(plain), { 'src/roles.ts': range(1, 12) })
  })

  it('Blank lines and comments are not code', () => {
    // 10 added lines; 2 blank and 3 comment lines hold no token, so 5 hold one
    const head = [lint('src/menu.mjs', [], fill(1, 2, null), fill(4, 4, null), fill(6, 6, null), fill(9, 9, null))]
    const summary = summaryOf({ head, base: [], added: { 'src/menu.mjs': range(1, 10) } })
    assert.equal(summary.addedLines, 10)
    assert.equal(summary.addedCodeLines, 5)
  })

  it('A template literal of several lines is code', () => {
    // a start line, a query of 4 lines with 1 blank line between them, and an end line: 7 added, 6 code
    const head = [lint('src/query.mjs', [], fill(1, 3, null, 1), fill(5, 7, null, 1))]
    const summary = summaryOf({ head, base: [], added: { 'src/query.mjs': range(1, 7) } })
    assert.equal(summary.addedLines, 7)
    assert.equal(summary.addedCodeLines, 6)
  })
})

// --- outcome-grading: Touched functions --------------------------------------------------------------

/** renderSheet (lines 1-10) with a callback inside it (lines 4-6). Function 0 is the outer one. */
function renderSheet() {
  return lint(
    'src/sheet.mjs',
    [
      { id: 0, from: 1, to: 10, cc: 4, cog: 3 },
      { id: 1, from: 4, to: 6, col: 11, cc: 3, cog: 2 }
    ],
    fill(1, 3, 0),
    { 4: [0, 0, 1] },
    fill(5, 5, 1),
    { 6: [1, 0] },
    fill(7, 10, 0)
  )
}

const touchedIds = (files, added) => {
  const result = use('touchedFunctions')({ files, added })
  assert.equal(result.status, 'ok', result.reason)
  return result.functions.map(f => f.id)
}

describe('Touched functions', () => {
  it('A line inside a callback touches the callback', () => {
    assert.deepEqual(touchedIds([renderSheet()], { 'src/sheet.mjs': [5] }), [1])
  })

  it('A one-line callback does not hide the function around it', () => {
    const file = lint(
      'src/sheet.mjs',
      [
        { id: 0, from: 1, to: 5, cc: 3 },
        { id: 1, from: 3, to: 3, col: 12, cc: 1 }
      ],
      fill(1, 2, 0),
      { 3: [0, 0, 1, 1, 0] },
      fill(4, 5, 0)
    )
    assert.deepEqual(touchedIds([file], { 'src/sheet.mjs': [3] }), [0, 1])
  })

  it('A comment touches nothing', () => {
    const file = lint('src/reserve.mjs', [{ id: 0, from: 1, to: 5, cc: 2 }], fill(1, 2, 0), fill(4, 5, 0))
    assert.deepEqual(touchedIds([file], { 'src/reserve.mjs': [3] }), [])
  })

  it('A removal alone touches nothing', () => {
    const file = lint('src/reserve.mjs', [{ id: 0, from: 1, to: 5, cc: 2 }], fill(1, 5, 0))
    assert.deepEqual(touchedIds([file], {}), [])
  })

  it('A new method is touched', () => {
    const file = lint(
      'src/stock.ts',
      [
        { id: 0, from: 2, to: 4, col: 3, cc: 1 },
        { id: 1, from: 6, to: 9, col: 3, cc: 2 },
        { id: 2, from: 11, to: 13, col: 3, cc: 1 }
      ],
      { 1: [null] },
      fill(2, 4, 0),
      fill(6, 9, 1),
      fill(11, 13, 2),
      { 14: [null] }
    )
    assert.deepEqual(touchedIds([file], { 'src/stock.ts': range(6, 9) }), [1])
  })

  it('a touched function carries its code lines and both complexities', () => {
    const result = use('touchedFunctions')({ files: [renderSheet()], added: { 'src/sheet.mjs': [5] } })
    assert.equal(result.functions.length, 1)
    const [callback] = result.functions
    assert.equal(callback.path, 'src/sheet.mjs')
    assert.equal(callback.id, 1)
    assert.equal(callback.codeLines, 3)
    assert.equal(callback.cyclomatic, 3)
    assert.equal(callback.cognitive, 2)
    // a function's code lines include those of the functions nested in it
    const outer = use('touchedFunctions')({ files: [renderSheet()], added: { 'src/sheet.mjs': [1] } }).functions[0]
    assert.equal(outer.codeLines, 10)
    assert.equal(outer.cyclomatic, 4)
  })

  it('A function with no decision has cognitive complexity 0', () => {
    const file = lint('src/plain.mjs', [{ id: 0, from: 1, to: 3, cc: 1 }], fill(1, 3, 0))
    const [only] = use('touchedFunctions')({ files: [file], added: { 'src/plain.mjs': [2] } }).functions
    assert.equal(only.cyclomatic, 1)
    assert.equal(only.cognitive, 0)
  })

  it('a message of the two class kinds is dropped', () => {
    // the arrow function of `handler = (x) => ...` and the field initializer that holds it, then a static block
    const file = lint('src/box.ts', [{ id: 0, from: 3, to: 3, col: 3, cc: 2 }], fill(3, 3, 0), { 6: [null, null] })
    file.messages.push(cyclomaticMessage(3, 13, 1, 'Class field initializer'), cyclomaticMessage(6, 3, 2, 'Class static block'))
    const result = use('touchedFunctions')({ files: [file], added: { 'src/box.ts': [3, 6] } })
    assert.equal(result.status, 'ok', result.reason)
    assert.equal(result.functions.length, 1)
    assert.equal(result.functions[0].cyclomatic, 2)
  })

  it('a message that fits no span makes a touched file unobserved, with its place', () => {
    const file = renderSheet()
    file.messages.push(cyclomaticMessage(20, 1, 2))
    const result = use('touchedFunctions')({ files: [file], added: { 'src/sheet.mjs': [5] } })
    assert.equal(result.status, 'unobserved')
    assert.match(result.reason, /src\/sheet\.mjs:20:1/)
  })

  it('two messages of one rule on one span make a touched file unobserved, with its place', () => {
    const file = renderSheet()
    file.messages.push(cyclomaticMessage(5, 3, 2))
    const result = use('touchedFunctions')({ files: [file], added: { 'src/sheet.mjs': [5] } })
    assert.equal(result.status, 'unobserved')
    assert.match(result.reason, /src\/sheet\.mjs:5:3/)
  })

  it('the same two faults in a file the run left alone are ignored', () => {
    const broken = renderSheet()
    broken.messages.push(cyclomaticMessage(20, 1, 2), cyclomaticMessage(5, 3, 2))
    const clean = lint('src/clean.mjs', [{ id: 0, from: 1, to: 3, cc: 2 }], fill(1, 3, 0))
    const result = use('touchedFunctions')({ files: [broken, clean], added: { 'src/clean.mjs': [2] } })
    assert.equal(result.status, 'ok', result.reason)
    assert.deepEqual(
      result.functions.map(f => [f.path, f.id]),
      [['src/clean.mjs', 0]]
    )
  })
})

// --- outcome-grading: Change complexity --------------------------------------------------------------

describe('Change complexity', () => {
  it('One small function', () => {
    const head = [lint('src/f.mjs', [{ id: 0, from: 1, to: 12, cc: 3, cog: 2 }], fill(1, 12, 0))]
    const summary = summaryOf({ head, base: [], added: { 'src/f.mjs': range(1, 12) } })
    assert.equal(summary.addedCodeLines, 12)
    assert.equal(summary.touchedFunctions, 1)
    assert.equal(summary.touchedCodeLines, 12)
    assert.deepEqual(summary.cyclomatic, { sum: 3, largest: 3, above10: 0, above10AtBase: 0 })
    assert.deepEqual(summary.cognitive, { sum: 2, largest: 2, above15: 0 })
    assert.equal(summary.erosion, 0)
  })

  it('sums and counts over several touched functions, with the limits at 10 and 15', () => {
    const head = [
      lint(
        'src/g.mjs',
        [
          { id: 0, from: 1, to: 20, cc: 10, cog: 15 },
          { id: 1, from: 22, to: 40, cc: 11, cog: 16 },
          { id: 2, from: 42, to: 50, cc: 2 }
        ],
        fill(1, 20, 0),
        fill(22, 40, 1),
        fill(42, 50, 2)
      )
    ]
    const summary = summaryOf({ head, base: [], added: { 'src/g.mjs': [...range(1, 20), ...range(22, 40), ...range(42, 50)] } })
    assert.equal(summary.touchedFunctions, 3)
    assert.equal(summary.touchedCodeLines, 20 + 19 + 9)
    assert.deepEqual(summary.cyclomatic, { sum: 23, largest: 11, above10: 1, above10AtBase: 0 })
    assert.deepEqual(summary.cognitive, { sum: 31, largest: 16, above15: 1 })
  })

  it('a function the run brought to 10 is not counted as above 10 at the base', () => {
    const tree = (first, second) => [
      lint(
        'src/f.mjs',
        [
          { id: 0, from: 1, to: 12, cc: first },
          { id: 1, from: 14, to: 25, cc: second }
        ],
        fill(1, 12, 0),
        fill(14, 25, 1)
      )
    ]
    const summary = summaryOf({ head: tree(10, 12), base: tree(14, 12), added: { 'src/f.mjs': [5, 18] }, unchanged: (path, line) => ([5, 18].includes(line) ? undefined : line) })
    assert.equal(summary.touchedFunctions, 2)
    assert.equal(summary.cyclomatic.above10, 1)
    assert.equal(summary.cyclomatic.above10AtBase, 1)
  })

  it('The base tree cannot be measured', () => {
    const head = [lint('src/f.mjs', [{ id: 0, from: 1, to: 12, cc: 12, cog: 9 }], fill(1, 12, 0))]
    const reason = 'eslint failed on the base tree: boom'
    const summary = summaryOf({ head, base: null, baseReason: reason, added: { 'src/f.mjs': range(1, 12) } })
    assert.equal(summary.erosion, null)
    assert.equal(summary.cyclomatic.above10AtBase, null)
    assert.match(summary.absent.erosion, /boom/)
    assert.match(summary.absent['cyclomatic.above10AtBase'], /boom/)
    // every other value comes from HEAD
    assert.equal(summary.addedCodeLines, 12)
    assert.equal(summary.touchedFunctions, 1)
    assert.deepEqual([summary.cyclomatic.sum, summary.cyclomatic.largest, summary.cyclomatic.above10], [12, 12, 1])
    assert.deepEqual([summary.cognitive.sum, summary.cognitive.largest], [9, 9])
  })

  it('A change with no production code', () => {
    const summary = summaryOf({ head: [], base: [], added: {} })
    assert.equal(summary.addedLines, 0)
    assert.equal(summary.addedCodeLines, 0)
    assert.equal(summary.touchedFunctions, 0)
    assert.deepEqual([summary.cyclomatic.sum, summary.cyclomatic.above10, summary.cyclomatic.above10AtBase, summary.cognitive.sum, summary.cognitive.above15], [0, 0, 0, 0, 0])
    assert.equal(summary.erosion, null)
    assert.equal(summary.cyclomatic.largest, null)
    assert.equal(summary.cognitive.largest, null)
    assert.equal(summary.absent.erosion, 'no touched function')
    assert.equal(summary.absent['cyclomatic.largest'], 'no touched function')
    assert.equal(summary.absent['cognitive.largest'], 'no touched function')
  })

  it('A file the run added that has no lint report is not guessed', () => {
    const result = measure({ head: [], base: [], added: { 'src/broken.mjs': [1, 2] } })
    assert.equal(result.status, 'unobserved')
    assert.match(result.reason, /src\/broken\.mjs/)
  })

  it('A file the run left alone does not void the measure', () => {
    const broken = lint('src/old.mjs', [{ id: 0, from: 1, to: 3, cc: 2 }], fill(1, 3, 0))
    broken.messages.push(cyclomaticMessage(30, 1, 2))
    const head = [broken, lint('src/new.mjs', [{ id: 0, from: 1, to: 4, cc: 2 }], fill(1, 4, 0))]
    const result = measure({ head, base: [], added: { 'src/new.mjs': range(1, 4) } })
    assert.equal(result.status, 'ok', result.reason)
    assert.equal(result.summary.touchedFunctions, 1)
  })

  it('a touched file with a message that fits no span makes the whole measure unobserved', () => {
    const file = lint('src/new.mjs', [{ id: 0, from: 1, to: 4, cc: 2 }], fill(1, 4, 0))
    file.messages.push(cyclomaticMessage(40, 1, 2))
    const result = measure({ head: [file], base: [], added: { 'src/new.mjs': range(1, 4) } })
    assert.equal(result.status, 'unobserved')
    assert.match(result.reason, /src\/new\.mjs:40:1/)
  })
})

// --- outcome-grading: Erosion ------------------------------------------------------------------------

describe('Erosion', () => {
  it('Complexity concentrated in one function', () => {
    // masses 12 * sqrt(36) = 72 and 2 * sqrt(16) = 8
    const head = [lint('src/e.mjs', [{ id: 0, from: 1, to: 36, cc: 12 }, { id: 1, from: 38, to: 53, cc: 2 }], fill(1, 36, 0), fill(38, 53, 1))]
    const summary = summaryOf({ head, base: [], added: { 'src/e.mjs': range(1, 53) } })
    close(summary.erosion, 0.9)
    assert.equal(summary.cyclomatic.above10, 1)
    assert.equal(summary.cyclomatic.above10AtBase, 0)
  })

  it('An old complex function is not charged to the run', () => {
    const base = [lint('src/e.mjs', [{ id: 0, from: 1, to: 100, cc: 25 }], fill(1, 100, 0))]
    const head = [lint('src/e.mjs', [{ id: 0, from: 1, to: 100, cc: 25 }, { id: 1, from: 102, to: 117, cc: 2 }], fill(1, 100, 0), fill(102, 117, 1))]
    const unchanged = (path, line) => (line === 50 || line >= 102 ? null : line)
    const summary = summaryOf({ head, base, added: { 'src/e.mjs': [50, ...range(102, 117)] }, unchanged })
    assert.equal(summary.touchedFunctions, 2)
    assert.equal(summary.erosion, 0)
    assert.equal(summary.cyclomatic.above10, 1)
    assert.equal(summary.cyclomatic.above10AtBase, 1)
  })

  it('A branch added to a complex function counts for what it adds', () => {
    // masses 12 * 6 - 11 * 6 = 6 and 2 * sqrt(4) = 4
    const base = [lint('src/e.mjs', [{ id: 0, from: 1, to: 36, cc: 11 }], fill(1, 36, 0))]
    const head = [lint('src/e.mjs', [{ id: 0, from: 1, to: 36, cc: 12 }, { id: 1, from: 38, to: 41, cc: 2 }], fill(1, 36, 0), fill(38, 41, 1))]
    const unchanged = (path, line) => (line === 20 || line >= 38 ? null : line)
    const summary = summaryOf({ head, base, added: { 'src/e.mjs': [20, ...range(38, 41)] }, unchanged })
    close(summary.erosion, 0.6)
    assert.equal(summary.cyclomatic.above10, 1)
    assert.equal(summary.cyclomatic.above10AtBase, 1)
  })

  it('A callback keeps its own base version', () => {
    // a string edited in the outer function (line 2) and one in the callback (line 10), nothing else
    const tokens = [fill(1, 4, 0), fill(5, 15, 1), fill(16, 20, 0)]
    const specs = [{ id: 0, from: 1, to: 20, cc: 3 }, { id: 1, from: 5, to: 15, col: 3, cc: 12 }]
    const file = () => lint('src/e.mjs', specs, ...tokens)
    const unchanged = (path, line) => (line === 2 || line === 10 ? null : line)
    const summary = summaryOf({ head: [file()], base: [file()], added: { 'src/e.mjs': [2, 10] }, unchanged })
    assert.equal(summary.touchedFunctions, 2)
    assert.equal(summary.erosion, null)
    assert.equal(summary.absent.erosion, 'no added complexity')
    assert.equal(summary.cyclomatic.above10, 1)
    assert.equal(summary.cyclomatic.above10AtBase, 1)
  })

  it('Re-indented code is not new', () => {
    // the body of a function of cyclomatic complexity 15 is wrapped in one `if`; every body line is indented further
    const base = [lint('src/e.mjs', [{ id: 0, from: 1, to: 10, cc: 15 }], fill(1, 10, 0))]
    const head = [
      lint(
        'src/e.mjs',
        [{ id: 0, from: 1, to: 12, cc: 16 }, { id: 1, from: 14, to: 17, cc: 2 }],
        fill(1, 12, 0),
        fill(14, 17, 1)
      )
    ]
    // head lines 3-10 are base lines 2-9 and head 12 is base 10; the `if` lines (2, 11) and the new function are new
    const unchanged = (path, line) => (line === 2 || line === 11 || line === 13 || line >= 14 ? null : line === 1 ? 1 : line === 12 ? 10 : line - 1)
    const added = { 'src/e.mjs': [...range(2, 11), ...range(14, 17)] }
    const summary = summaryOf({ head, base, added, unchanged })
    const rise = mass(16, 12) - mass(15, 10)
    close(summary.erosion, rise / (rise + mass(2, 4)), 'erosion')
  })

  it('A change of indentation only', () => {
    const { plain, spaceless } = diffsOf(
      { 'src/e.mjs': lines('function f(x) {', '  a(x)', '  b(x)', '  return c(x)', '}') },
      { 'src/e.mjs': lines('function f(x) {', '    a(x)', '    b(x)', '    return c(x)', '}') }
    )
    const unchanged = use('unchangedLines')(plain, spaceless)
    const file = () => lint('src/e.mjs', [{ id: 0, from: 1, to: 5, cc: 15 }], fill(1, 5, 0))
    const summary = summaryOf({ head: [file()], base: [file()], added: use('addedLines')(plain), unchanged })
    assert.equal(summary.touchedFunctions, 1)
    assert.equal(summary.erosion, null)
    assert.equal(summary.absent.erosion, 'no added complexity')
  })

  it('A change that adds no complexity', () => {
    const file = () => lint('src/e.mjs', [{ id: 0, from: 1, to: 8, cc: 4 }], fill(1, 8, 0))
    const summary = summaryOf({ head: [file()], base: [file()], added: { 'src/e.mjs': [4] }, unchanged: (path, line) => (line === 4 ? null : line) })
    assert.equal(summary.touchedFunctions, 1)
    assert.equal(summary.erosion, null)
    assert.equal(summary.absent.erosion, 'no added complexity')
  })

  it('No function above the limit', () => {
    const head = [lint('src/e.mjs', [{ id: 0, from: 1, to: 20, cc: 10 }, { id: 1, from: 22, to: 30, cc: 3 }], fill(1, 20, 0), fill(22, 30, 1))]
    const summary = summaryOf({ head, base: [], added: { 'src/e.mjs': [...range(1, 20), ...range(22, 30)] } })
    assert.equal(summary.erosion, 0)
  })

  it('every function of a renamed file is new', () => {
    // the base holds src/old.mjs and HEAD holds src/new.mjs: files are matched by path
    const base = [lint('src/old.mjs', [{ id: 0, from: 1, to: 5, cc: 12 }], fill(1, 5, 0))]
    const head = [lint('src/new.mjs', [{ id: 0, from: 1, to: 5, cc: 12 }], fill(1, 5, 0))]
    const summary = summaryOf({ head, base, added: { 'src/new.mjs': range(1, 5) }, unchanged: () => null })
    assert.equal(summary.erosion, 1)
    assert.equal(summary.cyclomatic.above10, 1)
    assert.equal(summary.cyclomatic.above10AtBase, 0)
  })

  it('a function rewritten in place is charged for the rise only', () => {
    // every line of the body is new; only the closing brace is the old one
    const base = [lint('src/e.mjs', [{ id: 0, from: 1, to: 10, cc: 5 }], fill(1, 10, 0))]
    const head = [lint('src/e.mjs', [{ id: 0, from: 1, to: 14, cc: 12 }, { id: 1, from: 16, to: 19, cc: 2 }], fill(1, 14, 0), fill(16, 19, 1))]
    const unchanged = (path, line) => (line === 14 ? 10 : null)
    const summary = summaryOf({ head, base, added: { 'src/e.mjs': [...range(1, 13), ...range(16, 19)] }, unchanged })
    const rise = mass(12, 14) - mass(5, 10)
    close(summary.erosion, rise / (rise + mass(2, 4)), 'erosion')
  })

  it('an added mass is never below 0', () => {
    // a function that lost complexity and lines is charged nothing, and does not offset a new function
    const base = [lint('src/e.mjs', [{ id: 0, from: 1, to: 40, cc: 20 }], fill(1, 40, 0))]
    const head = [lint('src/e.mjs', [{ id: 0, from: 1, to: 10, cc: 11 }, { id: 1, from: 12, to: 15, cc: 2 }], fill(1, 10, 0), fill(12, 15, 1))]
    const unchanged = (path, line) => (line === 10 ? 40 : line === 5 || line >= 12 ? null : line < 10 ? line : null)
    const summary = summaryOf({ head, base, added: { 'src/e.mjs': [5, ...range(12, 15)] }, unchanged })
    assert.equal(summary.erosion, 0)
  })
})

// --- outcome-grading: Erosion, base versions ---------------------------------------------------------

describe('Base versions', () => {
  const versions = (head, base, unchanged = line => line) => use('baseVersions')({ head, base, unchanged })

  it('an outer function and its callback, both edited, each keep their own', () => {
    const tokens = [fill(1, 4, 0), fill(5, 15, 1), fill(16, 20, 0)]
    const base = lint('src/e.mjs', [{ id: 0, from: 1, to: 20, cc: 3 }, { id: 1, from: 5, to: 15, col: 3, cc: 12 }], ...tokens)
    // HEAD has a new helper in front of both, so their ids move and no line is where it was
    const head = lint(
      'src/e.mjs',
      [{ id: 0, from: 1, to: 3, cc: 1 }, { id: 1, from: 6, to: 25, cc: 3 }, { id: 2, from: 10, to: 20, col: 3, cc: 12 }],
      fill(1, 3, 0),
      fill(6, 9, 1),
      fill(10, 20, 2),
      fill(21, 25, 1)
    )
    const edited = new Set([7, 15])
    const unchanged = line => (line < 6 || edited.has(line) ? null : line - 5)
    assert.deepEqual(versions(head, base, unchanged), { 1: 0, 2: 1 })
  })

  it('a callback that takes in a line of the outer function keeps its own', () => {
    const base = lint('src/e.mjs', [{ id: 0, from: 1, to: 10, cc: 5 }, { id: 1, from: 4, to: 6, col: 3, cc: 2 }], fill(1, 3, 0), fill(4, 6, 1), fill(7, 10, 0))
    const head = lint('src/e.mjs', [{ id: 0, from: 1, to: 10, cc: 5 }, { id: 1, from: 4, to: 7, col: 3, cc: 2 }], fill(1, 3, 0), fill(4, 7, 1), fill(8, 10, 0))
    assert.deepEqual(versions(head, base), { 0: 0, 1: 1 })
  })

  it('a renamed function keeps its base version', () => {
    // line 1 is the one changed line, and the only one that holds the name
    const base = lint('src/e.mjs', [{ id: 0, from: 1, to: 6, cc: 4 }], fill(1, 6, 0))
    const head = lint('src/e.mjs', [{ id: 0, from: 1, to: 6, cc: 4 }], fill(1, 6, 0))
    assert.deepEqual(versions(head, base, line => (line === 1 ? null : line)), { 0: 0 })
  })

  it('a re-indented function keeps its base version, also when only white space changed in its file', () => {
    const { plain, spaceless } = diffsOf(
      { 'src/e.mjs': lines('function f(x) {', '  a(x)', '  b(x)', '  return c(x)', '}') },
      { 'src/e.mjs': lines('function f(x) {', '    a(x)', '    b(x)', '    return c(x)', '}') }
    )
    assert.ok(plain.includes('src/e.mjs'), 'the plain diff holds the file')
    assert.equal(spaceless, '', 'the second diff leaves it out')
    const unchanged = use('unchangedLines')(plain, spaceless)
    const file = () => lint('src/e.mjs', [{ id: 0, from: 1, to: 5, cc: 4 }], fill(1, 5, 0))
    assert.deepEqual(versions(file(), file(), line => unchanged('src/e.mjs', line)), { 0: 0 })
  })

  it('a helper split off is new', () => {
    // fn 0 loses its middle to a helper, and the helper's lines are all new
    const base = lint('src/e.mjs', [{ id: 0, from: 1, to: 30, cc: 14 }], fill(1, 30, 0))
    const head = lint('src/e.mjs', [{ id: 0, from: 1, to: 20, cc: 8 }, { id: 1, from: 22, to: 32, cc: 7 }], fill(1, 20, 0), fill(22, 32, 1))
    const unchanged = line => (line <= 20 ? line : null)
    assert.deepEqual(versions(head, base, unchanged), { 0: 0 })
  })

  it('a one-line function whose line is edited is new', () => {
    const base = lint('src/e.mjs', [{ id: 0, from: 1, to: 1, col: 11, cc: 1 }], fill(1, 1, 0, 6))
    const head = lint('src/e.mjs', [{ id: 0, from: 1, to: 1, col: 11, cc: 1 }], fill(1, 1, 0, 6))
    assert.deepEqual(versions(head, base, () => null), {})
  })

  it('a function rewritten in place shares its closing brace and keeps its base', () => {
    const base = lint('src/e.mjs', [{ id: 0, from: 1, to: 10, cc: 5 }], fill(1, 10, 0))
    const head = lint('src/e.mjs', [{ id: 0, from: 1, to: 14, cc: 12 }], fill(1, 14, 0))
    assert.deepEqual(versions(head, base, line => (line === 14 ? 10 : null)), { 0: 0 })
  })

  it('a function at either side is matched once, and the earlier function takes a tie', () => {
    // one function is cut in two halves with the same tokens in common with it
    const base = lint('src/e.mjs', [{ id: 0, from: 1, to: 6, cc: 4 }], fill(1, 6, 0))
    const head = lint('src/e.mjs', [{ id: 0, from: 1, to: 3, cc: 2 }, { id: 1, from: 4, to: 6, cc: 2 }], fill(1, 3, 0), fill(4, 6, 1))
    assert.deepEqual(versions(head, base), { 0: 0 })
  })

  it('a line whose tokens differ in number between the trees is skipped', () => {
    // a comment now covers part of line 2 at HEAD, so line 2 pairs nothing; line 1 still pairs the outer function
    const base = lint('src/e.mjs', [{ id: 0, from: 1, to: 3, cc: 2 }, { id: 1, from: 2, to: 2, col: 4, cc: 1 }], { 1: [0, 0] }, { 2: [0, 1, 1, 1] }, { 3: [0] })
    const head = lint('src/e.mjs', [{ id: 0, from: 1, to: 3, cc: 2 }, { id: 1, from: 2, to: 2, col: 4, cc: 1 }], { 1: [0, 0] }, { 2: [0, 1] }, { 3: [0] })
    assert.deepEqual(versions(head, base), { 0: 0 })
  })
})

describe('Unchanged lines', () => {
  it('maps head lines to base lines across an insertion and a removal', () => {
    const inserted = diffsOf({ 'src/e.mjs': lines('a', 'b', 'c') }, { 'src/e.mjs': lines('new1', 'new2', 'a', 'b', 'c') })
    const afterInsert = use('unchangedLines')(inserted.plain, inserted.spaceless)
    assert.deepEqual([1, 2, 3, 4, 5].map(line => afterInsert('src/e.mjs', line)), [null, null, 1, 2, 3])

    const removed = diffsOf({ 'src/e.mjs': lines('a', 'b', 'c', 'd', 'e') }, { 'src/e.mjs': lines('a', 'c', 'd', 'e') })
    const afterRemoval = use('unchangedLines')(removed.plain, removed.spaceless)
    assert.deepEqual([1, 2, 3, 4].map(line => afterRemoval('src/e.mjs', line)), [1, 3, 4, 5])
  })

  it('treats a re-indented line as unchanged and a wrapper line as new', () => {
    const { plain, spaceless } = diffsOf(
      { 'src/f.mjs': lines('function f(x) {', '  a(x)', '  b(x)', '  return c(x)', '}') },
      { 'src/f.mjs': lines('function f(x) {', '  try {', '    a(x)', '    b(x)', '    return c(x)', '  } finally { done() }', '}') }
    )
    const unchanged = use('unchangedLines')(plain, spaceless)
    assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(line => unchanged('src/f.mjs', line)), [1, null, 2, 3, 4, null, 5])
    // the plain diff still calls the re-indented lines added
    assert.deepEqual(use('addedLines')(plain)['src/f.mjs'], [2, 3, 4, 5, 6])
  })

  it('maps every line of a file that only changed in white space to itself', () => {
    const { plain, spaceless } = diffsOf({ 'src/f.mjs': lines('x', '  y', '  z') }, { 'src/f.mjs': lines('x', '    y', '    z') })
    const unchanged = use('unchangedLines')(plain, spaceless)
    assert.deepEqual([1, 2, 3].map(line => unchanged('src/f.mjs', line)), [1, 2, 3])
  })
})

// --- outcome-grading: Change duplication -------------------------------------------------------------

describe('Change duplication', () => {
  const fragmentsOf = (...list) => list.map(([file, start, end]) => ({ file, start, end }))

  it('A copied helper', () => {
    // 100 added production lines, 20 of them a copy of a function that exists in another file
    const result = use('changeDuplication')({
      added: { 'src/new.mjs': range(1, 100) },
      fragments: fragmentsOf(['src/new.mjs', 41, 60], ['src/old.mjs', 5, 24])
    })
    assert.equal(result.addedLines, 100)
    assert.equal(result.clonedAddedLines, 20)
    close(result.share, 0.2)
  })

  it('Old duplication is not the run\'s', () => {
    // a clone between two files that the run did not touch, and lines added to a third file that match nothing
    const result = use('changeDuplication')({
      added: { 'src/third.mjs': range(1, 30) },
      fragments: fragmentsOf(['src/a.mjs', 1, 25], ['src/b.mjs', 10, 34])
    })
    assert.equal(result.clonedAddedLines, 0)
    assert.equal(result.share, 0)
  })

  it('A clone in TypeScript is found', () => {
    const result = use('changeDuplication')({
      added: { 'src/a.ts': range(1, 15), 'src/b.ts': range(1, 15) },
      fragments: fragmentsOf(['src/a.ts', 1, 15], ['src/b.ts', 1, 15])
    })
    assert.equal(result.addedLines, 30)
    assert.equal(result.clonedAddedLines, 30)
    assert.equal(result.share, 1)
  })

  it('counts an added line once however many fragments hold it', () => {
    const result = use('changeDuplication')({
      added: { 'src/a.mjs': range(1, 10) },
      fragments: fragmentsOf(['src/a.mjs', 2, 6], ['src/a.mjs', 4, 8], ['src/other.mjs', 1, 50])
    })
    assert.equal(result.clonedAddedLines, 7)
  })

  it('counts only the added lines of a fragment, not its other lines', () => {
    const result = use('changeDuplication')({ added: { 'src/a.mjs': [5, 6, 7] }, fragments: fragmentsOf(['src/a.mjs', 1, 6]) })
    assert.equal(result.clonedAddedLines, 2)
  })

  it('a run that adds no production line has the share absent with that reason', () => {
    const result = use('changeDuplication')({ added: {}, fragments: fragmentsOf(['src/a.mjs', 1, 6]) })
    assert.equal(result.addedLines, 0)
    assert.equal(result.clonedAddedLines, 0)
    assert.equal(result.share, null)
    assert.match(result.absent.share, /no added production line/)
  })
})

// --- outcome-grading: Measurement criteria read measured ---------------------------------------------

describe('Measurement criteria read measured', () => {
  it('lists the six ids', () => {
    assert.deepEqual([...use('MEASUREMENT_IDS')].sort(), ['artifacts', 'change-complexity', 'change-duplication', 'complexity', 'duplication', 'unused-exports'])
  })

  it('prints a taken measurement as measured and an untaken one as unobserved', () => {
    const statusWord = use('statusWord')
    for (const id of use('MEASUREMENT_IDS')) {
      assert.equal(statusWord(id, 'pass'), 'measured', id)
      assert.equal(statusWord(id, 'unobserved'), 'unobserved', id)
    }
  })

  it('leaves the status of every other criterion as it is', () => {
    const statusWord = use('statusWord')
    assert.equal(statusWord('hidden-fail-to-pass', 'pass'), 'pass')
    assert.equal(statusWord('integrity', 'fail'), 'fail')
    assert.equal(statusWord('scope', 'unobserved'), 'unobserved')
    assert.equal(statusWord('workflow-complete', 'n/a'), 'n/a')
  })
})

// --- eval-report: Quality measures of rows graded before ---------------------------------------------

describe('Quality measures of rows graded before', () => {
  const COMPLEXITY = 'change-complexity'
  const DUPLICATION = 'change-duplication'
  const taken = fields => ({ status: 'pass', ...fields })
  const complexityValues = { addedCodeLines: 40, touchedFunctions: 3, erosion: 0.25 }
  const duplicationValues = { addedLines: 50, clonedAddedLines: 10, share: 0.2 }
  const notGraded = 'not graded: the run ended before its capture'
  const unobservedEntry = reason => ({ status: 'unobserved', reason })

  function runDir(criteria) {
    const dir = join(TMP, `run${counter++}`)
    mkdirSync(dir, { recursive: true })
    if (criteria) writeFileSync(join(dir, 'grades.json'), JSON.stringify({ head: 'abc', tally: {}, criteria }, null, 2))
    return dir
  }
  const regradeCriteria = [
    { id: 'hidden-fail-to-pass', status: 'fail', passed: 0, total: 4 },
    { id: COMPLEXITY, status: 'pass', ...complexityValues },
    { id: DUPLICATION, status: 'pass', ...duplicationValues }
  ]

  it('A new row', () => {
    const row = { runId: 'T1-vibe-1', quality: { [COMPLEXITY]: taken(complexityValues), [DUPLICATION]: taken(duplicationValues) } }
    const result = use('qualityMeasuresOf')(row, runDir(null))
    assert.equal(result[COMPLEXITY].source, 'row')
    assert.equal(result[COMPLEXITY].values.addedCodeLines, 40)
    assert.equal(result[DUPLICATION].source, 'row')
    assert.equal(result[DUPLICATION].values.share, 0.2)
    assert.equal(use('rowLacksQuality')(row), false)
  })

  it('A stored run that was regraded', () => {
    const row = { runId: 'T1-vibe-1' }
    assert.equal(use('rowLacksQuality')(row), true)
    const result = use('qualityMeasuresOf')(row, runDir(regradeCriteria))
    assert.equal(result[COMPLEXITY].source, 'regrade')
    assert.equal(result[COMPLEXITY].values.addedCodeLines, 40)
    assert.equal(result[DUPLICATION].source, 'regrade')
    assert.equal(result[DUPLICATION].values.clonedAddedLines, 10)
  })

  it('A runner that lacked the packages', () => {
    const row = {
      runId: 'T1-vibe-1',
      quality: { [COMPLEXITY]: unobservedEntry('eslint-plugin-sonarjs could not be resolved'), [DUPLICATION]: taken(duplicationValues) }
    }
    const result = use('qualityMeasuresOf')(row, runDir(regradeCriteria))
    assert.equal(result[COMPLEXITY].source, 'regrade')
    assert.equal(result[COMPLEXITY].values.addedCodeLines, 40)
    // the entry that the row holds is read from the row
    assert.equal(result[DUPLICATION].source, 'row')
  })

  it('A run that was never graded', () => {
    const row = { runId: 'T1-vibe-1', quality: { [COMPLEXITY]: unobservedEntry(notGraded), [DUPLICATION]: unobservedEntry(notGraded) } }
    const result = use('qualityMeasuresOf')(row, runDir(null))
    for (const id of [COMPLEXITY, DUPLICATION]) {
      assert.equal(result[id].source, 'none', id)
      assert.equal(result[id].reason, notGraded, id)
    }
    // the row carries the field, so nothing says that it was written before the measures existed
    assert.equal(use('rowLacksQuality')(row), false)
  })

  it('A stored run that was not regraded', () => {
    const row = { runId: 'T1-vibe-1' }
    for (const dir of [runDir(null), runDir([{ id: 'hidden-fail-to-pass', status: 'pass', passed: 4, total: 4 }])]) {
      const result = use('qualityMeasuresOf')(row, dir)
      for (const id of [COMPLEXITY, DUPLICATION]) {
        assert.equal(result[id].source, 'none', id)
        assert.equal(typeof result[id].reason, 'string', id)
        assert.match(result[id].reason, /grades\.json|regrade/i, id)
      }
    }
    assert.equal(use('rowLacksQuality')(row), true)
  })

  it('a regrade that holds the criterion as unobserved gives no value', () => {
    const row = { runId: 'T1-vibe-1' }
    const dir = runDir([
      { id: COMPLEXITY, status: 'unobserved', detail: 'typescript 5.9.3 is not its pin 6.0.3' },
      { id: DUPLICATION, status: 'pass', ...duplicationValues }
    ])
    const result = use('qualityMeasuresOf')(row, dir)
    assert.equal(result[COMPLEXITY].source, 'none')
    assert.match(result[COMPLEXITY].reason, /typescript 5\.9\.3/)
    assert.equal(result[DUPLICATION].source, 'regrade')
  })

  it('Nothing else comes from the regrade', () => {
    // the regrade records another hidden result than the row; only the two criteria are read from it
    const row = { runId: 'T1-vibe-1', hidden: { passed: 4, total: 4, pass: true } }
    const result = use('qualityMeasuresOf')(row, runDir(regradeCriteria))
    assert.deepEqual(Object.keys(result).sort(), [COMPLEXITY, DUPLICATION])
    assert.doesNotMatch(JSON.stringify(result), /hidden-fail-to-pass/)
  })
})
