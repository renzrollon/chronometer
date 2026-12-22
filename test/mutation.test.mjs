// The mutation score (outcome-grading "Mutation score"): faults planted in the added lines, and how many
// of them the arm's own tests notice.

import { after, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { readDiffText } from '../graders/common.mjs'
import { measureRun } from '../lib/mutation-run.mjs'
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

  it('chooses the same faults every time, and refuses a file that has changed', () => {
    const text = Array.from({ length: 30 }, (_, i) => `const v${i} = n === ${i}`).join('\n')
    const chosen = sample(all(text), 10)
    assert.equal(chosen.length, 10)
    assert.deepEqual(sample([...all(text)].reverse(), 10), chosen)
    assert.throws(() => applyFault('something else', chosen[0]), /no longer holds/)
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

  it('a suite that is red on its own code has no score, and neither has a change with no logic', async () => {
    const red = await measureRun(trees({ 'src/low.mjs': SOURCE, 'test/low.test.mjs': testFile("test('red', () => assert.equal(low(9, 1), true))") }))
    assert.deepEqual([red.status, red.score], ['unobserved', null])
    assert.match(red.reason, /not green on its own code/)
    const plain = await measureRun(trees({ 'src/names.mjs': "export const name = 'x'\n" }))
    assert.deepEqual([plain.status, plain.candidates], ['unobserved', 0])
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
