// The mutation score (outcome-grading "Mutation score"): faults planted in the added lines, and how many
// of them the arm's own tests notice.

import { after, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { readDiffText } from '../graders/common.mjs'
import { DEFAULT_MAX_FAULTS, measureRun } from '../lib/mutation-run.mjs'
import { applyFault, candidates, maskCode, sample, scoreOf } from '../lib/mutation.mjs'
import * as vitest from '../lib/runners/vitest.mjs'
import { appendRunTables, modelStats, strengthStats, unfinishedStats } from '../lib/report-runs.mjs'
import { mulberry32, withinTaskPermutationTest } from '../lib/stats.mjs'
import { git, initBaseline } from '../lib/workdir.mjs'
import { main } from '../bin/mutation.mjs'
import { renderReport } from '../bin/report.mjs'

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'chrono-mutation-')))
after(() => rmSync(TMP, { recursive: true, force: true }))

const all = text => candidates({ path: 'src/a.mjs', text, lines: text.split('\n').map((_, i) => i + 1) })
const changedTo = text => all(text).map(fault => `${fault.rule}: ${applyFault(text, fault)}`)

describe('planting a fault', () => {
  it('blanks strings, templates, comments and regular expressions, and keeps every offset', () => {
    const text = "const a = 'x && y' // 1 === 1\nconst b = `n ${c ? \"1\" : 2} > 3`\nconst r = /a&&b/g\n/* true */ const d = e / 2 / f"
    const masked = maskCode(text)
    assert.equal(masked.length, text.length)
    assert.equal(masked.split('\n').length, 4)
    assert.doesNotMatch(masked, /&&|===|true|"1"|3/)
    assert.match(masked, /c \?/)
    assert.match(masked, /e \/ 2 \/ f/)
  })

  it('changes one token of logic at a time and leaves types, arrows, imports and words alone', () => {
    assert.deepEqual(changedTo('if (a <= 9 && !b) go()'), [
      'boundary: if (a < 9 && !b) go()',
      'logic: if (a <= 9 || !b) go()',
      'number: if (a <= 10 && !b) go()',
      'negation: if (a <= 9 && b) go()',
      'guard: if (false && (a <= 9 && !b)) go()'
    ])
    assert.deepEqual(changedTo('const t = x === 1 ? a + b : false'), [
      'equality: const t = x !== 1 ? a + b : false',
      'sign: const t = x === 1 ? a - b : false',
      'boolean: const t = x === 1 ? a + b : true',
      'number: const t = x === 2 ? a + b : false'
    ])
    for (const still of ["import { a1 } from './b2.mjs'", 'const f = (x: Array<string>) => x', "throw new Error('1 && 2')", 'type T = { n: 1 }', 'const h2 = v3.x4']) assert.deepEqual(all(still), [], still)
  })

  const placesIn = (path, lines) => candidates({ path, text: lines.join('\n'), lines: lines.map((_, i) => i + 1) }).map(fault => `${fault.line} ${fault.rule}: ${fault.from}`)
  const TYPES = [
    'export interface Reply<T = { n: 1 }> extends Base<{ n: 2 }> {',
    '  kind: 3',
    '  open: true',
    '  inner: { code: 200 | 404 }',
    '}',
    'export type Result =',
    '  | { ok: true; status: 200 }',
    '  | {',
    '      ok: false',
    '      status: 401',
    '    }',
    "type Level = 'low'",
    'const limit = 5',
    'type Check = (grams: 1) =>',
    '  true'
  ]

  it('plants nothing in a type, however many lines it takes, and still plants in the logic beside it', () => {
    assert.deepEqual(placesIn('src/a.ts', [
      ...TYPES,
      'export function check(grams: number, level?: 7): 200 | 404 {',
      '  const most = limit as 6',
      '  if ((grams as number) > most && !level) return 200',
      '  return 404',
      '}'
    ]), ['13 number: 5', '18 boundary: >', '18 logic: &&', '18 number: 200', '18 negation: !', '18 guard: ((grams as number) > most && !level)', '19 number: 404'])
  })

  it('leaves the type declarations out where the types cannot be stripped, and plants as before in plain code', () => {
    assert.deepEqual(placesIn('src/a.tsx', [...TYPES, 'export const Box = ({ size }: Props) => (size === 1 ? <b>one</b> : null)']), ['13 number: 5', '16 equality: ===', '16 number: 1'])
    assert.deepEqual(placesIn('src/a.ts', [...TYPES, 'enum Size { Small = 2 }']), ['13 number: 5', '16 number: 2'], 'an enum is code, and Node cannot strip a file that has one')
    assert.deepEqual(placesIn('src/a.mjs', ['const type = pick(1)', 'const kind = type === 2', '{ const interface1 = 3 }']), ['1 number: 1', '2 equality: ===', '2 number: 2', '3 number: 3'])
  })

  it('chooses the same faults every time, and refuses a file that has changed', () => {
    const text = Array.from({ length: 30 }, (_, i) => `const v${i} = n === ${i}`).join('\n')
    const chosen = sample(all(text), 10)
    assert.equal(chosen.length, 10)
    assert.deepEqual(sample([...all(text)].reverse(), 10), chosen)
    assert.throws(() => applyFault('something else', chosen[0]), /no longer holds/)
  })

  it('a change is called invalid only where the file could be read before it', async () => {
    const { parses } = await import('../lib/mutation-run.mjs')
    const plain = 'export const limit: number = 3\nexport function over(n: number): boolean {\n  return n > limit\n}\n'
    assert.equal(parses('src/a.ts', plain, plain), true)
    assert.equal(parses('src/a.ts', plain.replace('n > limit', 'n > > limit'), plain), false, 'a change that breaks the syntax')
    // Right TypeScript that Node's stripper refuses: the file is unreadable before any fault, so no fault of it is called invalid.
    const withEnum = 'export enum Kind { A, B }\n' + plain
    assert.equal(parses('src/b.ts', withEnum.replace('n > limit', 'n >= limit'), withEnum), null)
    assert.equal(parses('src/c.mjs', 'export const x = 1 >\n', 'export const x = 1\n'), null, 'not a kind of file it strips')
  })

  it('leaves a fault that could not be judged out of the score, and counts it', () => {
    assert.deepEqual(scoreOf([{ outcome: 'caught' }, { outcome: 'missed', line: 3 }, { outcome: 'invalid' }]), { planted: 2, caught: 1, score: 0.5, unjudged: 1, missed: [{ line: 3 }] })
  })
})

describe('running the arm\'s tests on each fault', () => {
  const target = { name: 'fixt', runner: 'node-test', projectDir: '.', install: null, sourcePaths: ['src/**'], testPaths: ['test/**'] }
  const SOURCE = 'export function low(grams, level) {\n  if (grams < 1) return true\n  return grams <= level\n}\n'
  const testFile = body => `import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { low } from '../src/low.mjs'\n${body}\n`
  let counter = 0
  function trees(files, count = 2) {
    const root = join(TMP, `r${counter++}`)
    const snapshotDir = join(root, 'snap')
    mkdirSync(snapshotDir, { recursive: true })
    writeFileSync(join(snapshotDir, 'package.json'), '{ "type": "module", "scripts": { "test": "node --test" } }\n')
    let base
    const made = Array.from({ length: count }, (_, i) => {
      const dir = join(root, `t${i}`)
      base = initBaseline({ snapshotDir, workDir: dir }).sha
      for (const [path, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text) }
      git(dir, ['add', '-A'])
      git(dir, ['commit', '-q', '-m', 'x'])
      return dir
    })
    return { trees: made, base, target, diffText: readDiffText(made[0], base) }
  }

  it('a suite that checks the edges notices more than one that does not, and the tree is as it was', async () => {
    const weak = trees({ 'src/low.mjs': SOURCE, 'test/low.test.mjs': testFile("test('low', () => assert.equal(low(1, 500), true))") })
    const strong = trees({ 'src/low.mjs': SOURCE, 'test/low.test.mjs': testFile("test('edges', () => { assert.equal(low(500, 500), true); assert.equal(low(501, 500), false); assert.equal(low(0, -1), true); assert.equal(low(1, 0), false) })") })
    const [w, s] = await Promise.all([measureRun(weak), measureRun(strong)])
    assert.equal(w.status, 'observed')
    assert.equal(s.score, 1, JSON.stringify(s.missed))
    assert.ok(w.score < 0.6, `the weak suite noticed ${w.caught} of ${w.planted}`)
    assert.equal(w.planted, s.planted, 'the same code gets the same faults')
    assert.ok(w.missed.every(fault => fault.path === 'src/low.mjs' && Number.isInteger(fault.line)))
    for (const dir of weak.trees) assert.equal(readFileSync(join(dir, 'src/low.mjs'), 'utf8'), SOURCE)
  })

  it('with no limit every site gets its fault, and without a word on it 40 of them do', async () => {
    // Each line is one site, more of them than the limit; the test checks one line only.
    const source = Array.from({ length: DEFAULT_MAX_FAULTS + 5 }, (_, i) => `export const over${i} = (a, b) => a > b\n`).join('')
    const files = { 'package.json': '{ "type": "module", "scripts": { "test": "node test/over.test.mjs" } }\n', 'src/over.mjs': source, 'test/over.test.mjs': "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { over0 } from '../src/over.mjs'\ntest('over', () => assert.equal(over0(1, 1), false))\n" }
    const made = trees(files, 4)
    const every = await measureRun({ ...made, max: null })
    assert.deepEqual([every.status, every.max, every.candidates, every.planted, every.caught], ['observed', null, DEFAULT_MAX_FAULTS + 5, DEFAULT_MAX_FAULTS + 5, 1], every.reason)
    assert.equal(JSON.parse(JSON.stringify(every)).max, null, 'the stored record says so too')
    const usual = await measureRun(made)
    assert.deepEqual([usual.max, usual.candidates, usual.planted], [DEFAULT_MAX_FAULTS, DEFAULT_MAX_FAULTS + 5, DEFAULT_MAX_FAULTS])
  })

  it('a suite that is red on its own code has no score, and neither has a change with no logic', async () => {
    const red = await measureRun(trees({ 'src/low.mjs': SOURCE, 'test/low.test.mjs': testFile("test('red', () => assert.equal(low(9, 1), true))") }))
    assert.deepEqual([red.status, red.score], ['unobserved', null])
    assert.match(red.reason, /not green on its own code/)
    const plain = await measureRun(trees({ 'src/names.mjs': "export const name = 'x'\n" }))
    assert.deepEqual([plain.status, plain.candidates], ['unobserved', 0])
    const unlimited = await measureRun({ ...trees({ 'src/names.mjs': "export const name = 'x'\n" }), max: null })
    assert.deepEqual([unlimited.status, unlimited.max, unlimited.reason], ['unobserved', null, plain.reason])
  })

  it('the time limit is taken with a suite in every tree at once, and a suite that is red in any of them has no score', async () => {
    const files = { 'src/low.mjs': SOURCE, 'test/low.test.mjs': testFile("test('low', () => assert.equal(low(1, 500), true))") }
    // Green only once a suite has started in the other tree too, and each start leaves a line behind.
    const meet = 'echo x >> calls; : > "$HOME/up-$(basename "$PWD")"; n=0; until [ -e "$HOME/up-t0" ] && [ -e "$HOME/up-t1" ]; do n=$((n+1)); [ $n -lt 50 ] || exit 1; sleep 0.1; done; [ ! -e red ] && node --test'
    const pkg = JSON.stringify({ type: 'module', scripts: { test: meet } })
    const homeOf = name => { const dir = join(TMP, name); mkdirSync(dir); return { ...process.env, HOME: dir } }
    const calls = dir => readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n').length

    const loaded = trees({ ...files, 'package.json': pkg })
    const record = await measureRun({ ...loaded, max: 1, parentEnv: homeOf('home-meet') })
    assert.deepEqual([record.status, record.planted, record.timeouts], ['observed', 1, 0], record.reason)
    assert.deepEqual(loaded.trees.map(calls).sort(), [2, 3], 'two green runs in each tree, then the one fault')

    const half = trees({ ...files, 'package.json': pkg })
    writeFileSync(join(half.trees[1], 'red'), '')
    const red = await measureRun({ ...half, max: 1, parentEnv: homeOf('home-red') })
    assert.deepEqual([red.status, red.planted], ['unobserved', 0])
    assert.match(red.reason, /not green on its own code/)
  })

  it('a fault that a run past its time limit notices counts as caught, and is counted apart', async () => {
    // One more per step never meets an odd number, so that fault loops for ever; the other two end.
    const steps = 'export function steps(n) {\n  let i = 0\n  while (i !== n) i += 1\n  return i\n}\n'
    const loop = trees({ 'src/steps.mjs': steps, 'test/steps.test.mjs': "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport { steps } from '../src/steps.mjs'\ntest('steps', () => assert.equal(steps(3), 3))\n" })
    const record = await measureRun({ ...loop, limitOf: slowestMs => slowestMs * 3 + 2000 })
    assert.deepEqual([record.planted, record.caught, record.timeouts], [3, 2, 1], JSON.stringify(record))
  })

  it('a source file that is a link is left out and counted, and what it leads to is never changed', async () => {
    const outside = join(TMP, 'outside.mjs')
    const text = 'export const most = (a, b) => (a >= b ? a : b)\n'
    writeFileSync(outside, text)
    const linked = trees({ 'src/low.mjs': SOURCE, 'test/low.test.mjs': testFile("test('low', () => assert.equal(low(1, 500), true))") })
    for (const dir of linked.trees) {
      symlinkSync(outside, join(dir, 'src/most.mjs'))
      git(dir, ['add', '-A'])
      git(dir, ['commit', '-q', '-m', 'link'])
    }
    // The suite writes down what it sees of the linked file, so a fault that is put back is seen too.
    const seen = join(TMP, 'seen')
    for (const dir of linked.trees) writeFileSync(join(dir, 'package.json'), JSON.stringify({ type: 'module', scripts: { test: `cat '${outside}' >> '${seen}'; node --test` } }))
    const record = await measureRun({ ...linked, diffText: readDiffText(linked.trees[0], linked.base) })
    assert.deepEqual([record.status, record.skippedLinks], ['observed', 1])
    assert.ok(record.missed.every(fault => fault.path === 'src/low.mjs'), JSON.stringify(record.missed))
    assert.equal(readFileSync(outside, 'utf8'), text)
    assert.deepEqual([...new Set(readFileSync(seen, 'utf8').trim().split('\n'))], [text.trim()])
    assert.ok(existsSync(join(linked.trees[0], 'src/most.mjs')))
  })

  it('a file below a linked directory is left out too', async () => {
    const outsideDir = join(TMP, 'outside-dir')
    mkdirSync(outsideDir)
    writeFileSync(join(outsideDir, 'most.mjs'), 'export const most = (a, b) => (a >= b ? a : b)\n')
    const linked = trees({ 'src/far/most.mjs': 'export const most = (a, b) => (a >= b ? a : b)\n' })
    for (const dir of linked.trees) {
      rmSync(join(dir, 'src/far'), { recursive: true })
      symlinkSync(outsideDir, join(dir, 'src/far'))
    }
    const record = await measureRun(linked)
    assert.deepEqual([record.status, record.candidates, record.skippedLinks], ['unobserved', 0, 1])
  })

  it('on vitest only the tests that reach the file run, and the file is one quoted word', () => {
    assert.equal(vitest.noticeCommand({ file: 'src/app/[id]/route.ts' }), "vitest related --run --bail=1 'src/app/[id]/route.ts'")
    assert.throws(() => vitest.noticeCommand({ file: "a'; rm -rf x" }), /not a source path/)
    assert.deepEqual(vitest.failingNames(' FAIL  src/a.test.ts > one > two\n FAIL  src/a.test.ts > one > two\n ok\n'), ['src/a.test.ts > one > two'])
  })

  it('the command executes nothing off a disposable runner', async () => {
    const said = []
    assert.equal(await main(['open-tasks'], { env: { PATH: process.env.PATH }, log: line => said.push(line) }), 1)
    assert.match(said.join(), /not a disposable runner/)
    assert.equal(await main([], { env: {}, log: () => {} }), 2)
  })
})

describe('the tables of the report', () => {
  const run = (arm, extra) => ({ task: 'T1', arm, status: 'ok', pass: true, graderRules: 2, perModel: {}, ownSuite: null, mutation: null, ...extra })
  const text = stats => { const lines = []; appendRunTables(lines, null, { unfinished: null, strength: null, models: null, ...stats }, (out, caption, _label, header, rows) => out.push(caption, header.join('|'), ...rows.map(row => row.join('|')))); return lines.join('\n') }

  it('a stalled run that passes is counted beside the scored ones, never in their place', () => {
    const runs = [run('vibe'), run('interlock', { status: 'stalled' }), run('interlock', { pass: false })]
    const out = text({ unfinished: unfinishedStats(runs, ['vibe', 'interlock']) })
    assert.match(out, /interlock\|0 of 1\|1 of 2\|1/)
    assert.equal(unfinishedStats(runs.map(r => ({ ...r, graderRules: 1 })), ['vibe', 'interlock']), null, 'an older phase keeps its report')
  })

  it('under rules 2 a stalled run is paired with its result and test strength is compared; under rules 1 neither happens', () => {
    const rows = rules => ['T1', 'T2', 'T3', 'T4', 'T5', 'T6'].flatMap(task => ['vibe', 'interlock'].map(arm => ({
      phase: 'p', task, arm, rep: 1, runId: `${task}-${arm}-1`, status: arm === 'interlock' && task === 'T1' ? 'stalled' : 'ok',
      hidden: { passed: arm === 'vibe' ? 1 : 2, total: 2, pass: arm !== 'vibe', status: 'x' }, cost: { usd: 1 }, wallMs: 1, criteria: {}, ...(rules ? { graderRules: rules } : {})
    })))
    const mutation = Object.fromEntries(rows().map(row => [row.runId, { status: 'observed', caught: 1, planted: 2, score: row.arm === 'vibe' ? 0.5 : 0.75 }]))
    const of = rules => renderReport({ rows: rows(rules), phase: { id: 'p', repetitions: 1 }, mutation }).data
    const hidden = data => data.comparisons.find(entry => entry.metric === 'hidden')
    assert.deepEqual([hidden(of(2)).tasks, hidden(of(undefined)).tasks], [6, 5])
    assert.equal(hidden(of(2)).minP, 2 / 2 ** 6)
    const strength = of(2).quality.tests.find(entry => entry.metric === 'mutationScore')
    assert.deepEqual([strength.tasks, strength.meanDiff], [6, 0.25])
    assert.ok(!of(undefined).quality.tests.some(entry => entry.metric === 'mutationScore'))
  })

  it('the arm a phase asks about is compared with every other one on these tasks, in a family of its own', () => {
    const rows = ['T1', 'T2', 'T3', 'T4'].flatMap(task => ['vibe', 'openspec', 'interlock'].flatMap(arm => [1, 2, 3].map(rep => ({
      phase: 'p', task, arm, rep, runId: `${task}-${arm}-${rep}`, status: 'ok', graderRules: 2,
      hidden: { passed: arm === 'interlock' ? 4 : arm === 'vibe' ? 2 : 3 + (rep % 2), total: 4, pass: arm === 'interlock', status: 'x' }, cost: { usd: 1 }, wallMs: 1, criteria: {}
    }))))
    const { focus } = renderReport({ rows, phase: { id: 'p', repetitions: 3, focusArm: 'interlock' } }).data
    assert.deepEqual(focus.entries.map(entry => [entry.metric, entry.against]), [['hidden', 'vibe'], ['hidden', 'openspec'], ['mutationScore', 'vibe'], ['mutationScore', 'openspec']])
    const [vibe, openspec, faults] = focus.entries
    assert.deepEqual([vibe.meanDiff, vibe.tasks, vibe.runs], [0.5, 4, [12, 12]])
    assert.ok(vibe.p < 0.001 && vibe.pAdjusted < 0.05, `p ${vibe.p}`)
    assert.ok(openspec.p > vibe.p, 'a difference inside the spread of the runs is weaker')
    assert.deepEqual([faults.tested, faults.reason], [false, 'no task has a value on both sides'])
    assert.equal(renderReport({ rows, phase: { id: 'p', repetitions: 3 } }).data.focus, null)
    const once = rows.filter(row => row.rep === 1)
    assert.match(renderReport({ rows: once, phase: { id: 'p', repetitions: 1, focusArm: 'interlock' } }).data.focus.entries[0].reason, /two runs on each side/)
  })

  it('two arms with the same spread are told apart about as often as chance allows', () => {
    // 200 phases in which nothing differs: a test at 0.05 should call about ten of them.
    const random = mulberry32(7)
    let called = 0
    for (let n = 0; n < 200; n += 1) {
      const side = () => ['a', 'b', 'c', 'd', 'e'].flatMap(task => [1, 2, 3].map(rep => ({ task, rep, status: 'ok', value: random() })))
      if (withinTaskPermutationTest(side(), side(), run => run.value, { samples: 400 }).p < 0.05) called += 1
    }
    assert.ok(called >= 2 && called <= 20, `${called} of 200`)
  })

  it('faults noticed, red suite runs and the models of an arm are printed', () => {
    const runs = [
      run('vibe', { mutation: { status: 'observed', caught: 9, planted: 10, score: 0.9 }, ownSuite: { runs: 5, redRuns: 2 } }),
      run('interlock', { mutation: { status: 'unobserved', reason: 'x' }, perModel: { a: { usd: 1 }, b: { usd: 3 } } })
    ]
    const arms = ['vibe', 'interlock']
    const out = text({ strength: strengthStats(runs, arms, ['T1']), models: modelStats(runs, arms) })
    assert.match(out, /T1\|vibe\|1\|9 of 10\|90%\|0\|2 of 5/)
    assert.match(out, /T1\|interlock\|1\|–\|–\|1\|–/)
    assert.match(out, /interlock\|4\.00\|b 75%, a 25%/)
  })
})
