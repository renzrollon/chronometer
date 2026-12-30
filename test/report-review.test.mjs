// The `## Reviewed problems` section (change prepare-spec-backed-3; spec eval-report "Reviewed
// problems in the report" to "Reviewed problems are a measure only when the phase says so"; design 11):
// lib/report-review.mjs, through renderReport of bin/report.mjs.
//
//   renderReport({ rows, phase, grids })
//     phase.reviewedProblems   'measure' | 'leads' (the default)
//     grids                    the phase's grids of runs, one a task, as stored: the fields of
//                              lib/review-grid.mjs beside
//                              answers: [{ id: <runId>, role, phase, arm, deciding }] and
//                              leftOut: [{ id: <runId>, phase, arm, reason, models? }]
//
// The grids are made here, with made-up ids and no text of any target.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { renderReport } from '../bin/report.mjs'

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures')
const SIX = ['vibe', 'plan-mode', 'openspec', 'interlock', 'spec-kit', 'superpowers']
const KEPT = ['openspec', 'interlock']
const HEADING = '## Reviewed problems'

/** A run of the fixture: its unmet behaviours and its reviewed problems by class. */
const answer = (id, arm, { phase = 'p', unmet = 0, request = 0, code = 0, readOnly = [], deciding = true } = {}) =>
  ({ id, arm, phase, unmet: Array.from({ length: unmet }, (_, i) => `B${i + 1}`), request, code, readOnly, deciding })

function rowOf({ id, arm, phase, unmet }) {
  return {
    runId: id, phase, task: 'T1', arm, rep: 1, status: 'ok', reason: null,
    hidden: { passed: 12 - unmet.length, total: 12, pass: unmet.length === 0, behaviours: { met: 12 - unmet.length, total: 12, kinds: { stated: { met: 12 - unmet.length, total: 12 } }, unmet } },
    cost: { usd: 1 }, wallMs: 60000, tokens: { input: 100, output: 50, cacheRead: 1000, cacheCreation5m: 10, cacheCreation1h: 0 },
    gateHits: 0, repeats: 0, outOfScopeLines: 0, artifactBytes: 0, toolCalls: { Read: 4 }, subagents: 0, permissionDenials: 0,
    criteria: { integrity: 'pass', 'workflow-complete': 'n/a', autonomy: 'pass' }, static: [],
    livingSpecs: { state: KEPT.includes(arm) && phase === 'p' ? 'kept' : 'withheld', dirs: ['openspec/specs'] }
  }
}

const observed = (value, pairs) => ({ value, pairs })
const unseen = reason => ({ value: 'unobserved', pairs: 0, reason })
const FLOORS = { first: unseen('no answer was reviewed twice'), second: observed(1, 2) }

/** The stored grid of task T1 over `answers`. `pass` overrides the fields of pass 1. */
function gridOf(answers, { floors = FLOORS, leftOut = [], pass = {}, extra = [] } = {}) {
  const complete = pass.complete ?? true
  const figure = a => {
    const reviewed = a.request + a.code
    return {
      deciding: a.deciding, unmet: a.unmet, readOnly: a.readOnly, breaks: [],
      reviewed: complete ? reviewed : 'unobserved', count: complete ? reviewed + a.unmet.length : 'unobserved',
      classes: complete ? { stated: a.unmet.length, implied: 0, established: 0, request: a.request, code: a.code } : 'unobserved'
    }
  }
  const groups = Map.groupBy(answers.filter(a => a.deciding), a => `${a.phase} ${a.arm}`)
  const means = !complete ? [] : [...groups.values()].map(list => ({ phase: list[0].phase, arm: list[0].arm, mean: list.reduce((sum, a) => sum + a.request + a.code, 0) / list.length, runs: list.length }))
  return {
    schema: 'chronometer.grid/1', phase: 'p', task: 'T1', kind: 'runs',
    answers: [...answers.map(({ id, arm, phase, deciding }) => ({ id, arm, phase, deciding, role: 'run' })), ...extra],
    leftOut,
    floors,
    passes: {
      1: {
        complete, waits: { runs: 0, reviews: 0 }, notRun: 0, deciding: answers.filter(a => a.deciding).map(a => a.id), probes: {}, cells: {},
        answers: Object.fromEntries(answers.map(a => [a.id, figure(a)])), means,
        tallies: { dropped: 0, refuted: 0, undecided: 0, readOnly: 0, accepted: 9, reached: 8, admitted: complete ? 7 : 'unobserved', unmet: 0, foundByBoth: complete ? 0 : 'unobserved' },
        ...pass
      }
    }
  }
}

const PHASE = { id: 'p', repetitions: 2 }
/** Renders the phase's own runs: `answers` of phase p, unless `rows` names others. */
function render(answers, { phase = PHASE, grid = {}, rows = answers.filter(a => a.phase === 'p') } = {}) {
  return renderReport({ rows: rows.map(rowOf), phase, grids: [gridOf(answers, grid)] }).markdown
}

/** The section's lines, from its heading to the next one. */
function sectionOf(markdown) {
  const at = markdown.indexOf(`\n${HEADING}\n`)
  assert.ok(at >= 0, `no ${HEADING} section`)
  const rest = markdown.slice(at + 1)
  const end = rest.indexOf('\n## ', 3)
  return (end < 0 ? rest : rest.slice(0, end)).split('\n')
}
const rowsWith = (lines, id) => lines.filter(line => line.startsWith('|') && line.includes(id))
const cellsOf = line => line.split('|').map(cell => cell.trim())
/** The rows of the per-arm table: they name an arm and a number of runs. */
const armRows = (lines, arm) => lines.filter(line => line.startsWith('|') && cellsOf(line).includes(arm) && /\b\d+ runs?\b/.test(line))
const pairLines = lines => lines.filter(line => line.includes('openspec') && line.includes('interlock') && /\d/.test(line))
const WITH_CONTROL = { ...PHASE, control: 'p-control' }

describe('reviewed problems in the report', () => {
  test('a reviewed phase', () => {
    const answers = SIX.map((arm, i) => answer(`zz-${i}`, arm, i === 0 ? { unmet: 1, request: 2, code: 3, readOnly: ['P11', 'P12', 'P13', 'P14'] } : { code: 1 }))
    const markdown = render(answers)
    const lines = sectionOf(markdown)
    assert.ok(markdown.indexOf('\n## Behaviours') < markdown.indexOf(`\n${HEADING}`), 'the section follows the behaviours')
    for (const [i, arm] of SIX.entries()) {
      assert.equal(rowsWith(lines, `zz-${i}`).length, 1, arm)
      assert.equal(armRows(lines, arm).length, 1, arm)
      assert.match(armRows(lines, arm)[0], /\b1 run\b/)
    }
    const cells = cellsOf(rowsWith(lines, 'zz-0')[0])
    for (const value of ['1', '2', '3', '6']) assert.ok(cells.some(cell => new RegExp(`\\b${value}\\b`).test(cell)), `the row lacks ${value}: ${cells}`)
    assert.match(rowsWith(lines, 'zz-0')[0], /\b4\b|P11/, 'its read-only problems')
    for (const word of [/request/, /code/, /stated/]) assert.match(lines.join('\n'), word)
    assert.ok(lines.some(line => /accepted/.test(line) && /admitted/.test(line) && /\b9\b/.test(line) && /\b7\b/.test(line)), 'the line on probes')
  })

  test('a run that was not reviewed is no zero', () => {
    const one = answer('zz-o1', 'openspec', { request: 2 })
    const rows = [one, answer('zz-o2', 'openspec')]
    const lines = sectionOf(render([one], { rows }))
    const [row] = rowsWith(lines, 'zz-o2')
    assert.match(row, /not reviewed/)
    assert.ok(!cellsOf(row).includes('0'), row)
    const [mean] = armRows(lines, 'openspec')
    assert.match(mean, /\b1 run\b/)
    assert.match(mean, /\b2(\.0+)?\b/)
  })

  test('a reference answer is in no row', () => {
    const answers = [answer('zz-o1', 'openspec', { code: 1 })]
    const lines = sectionOf(render(answers, { grid: { extra: [{ id: 'zz-reference', role: 'reference', deciding: false }] } }))
    assert.ok(!lines.join('\n').includes('zz-reference'))
  })

  test('the control\'s runs are in no row of this section', () => {
    const answers = [answer('zz-o1', 'openspec', { code: 2 }), answer('zz-c1', 'openspec', { phase: 'p-control', code: 8 })]
    const lines = sectionOf(render(answers, { phase: WITH_CONTROL }))
    assert.ok(!lines.join('\n').includes('zz-c1'))
    assert.equal(armRows(lines, 'openspec').length, 1)
    assert.match(armRows(lines, 'openspec')[0], /\b1 run\b/)
    assert.match(armRows(lines, 'openspec')[0], /\b2(\.0+)?\b/)
  })

  test('the section quotes no claim', () => {
    const secret = { claim: 'CLAIM-SECRET zero is accepted', probe: { text: '// PROBE-SECRET' } }
    const probes = { 'zz-o1/P1': { mark: 'admitted', key: 'item C1 KEY-SECRET', ...secret } }
    const lines = sectionOf(render([answer('zz-o1', 'openspec', { code: 1 })], { grid: { pass: { probes }, extra: [{ id: 'zz-reference', role: 'reference', deciding: false, ...secret }] } }))
    assert.doesNotMatch(lines.join('\n'), /SECRET/)
  })

  test('a smoke report has no such section', () => {
    const answers = [answer('zz-o1', 'openspec', { code: 1 })]
    assert.doesNotMatch(render(answers, { phase: { ...PHASE, smoke: true } }), /## Reviewed problems/)
    assert.match(render(answers), /## Reviewed problems/)
  })

  test('every caption of the section ends with the phase\'s inputs label', () => {
    const answers = [answer('zz-o1', 'openspec', { code: 1 }), answer('zz-v1', 'vibe', { deciding: false })]
    const lines = sectionOf(render(answers, { phase: WITH_CONTROL }))
    const captions = lines.filter((line, i) => line.startsWith('**') && lines[i + 1] === '' && lines[i + 2]?.startsWith('|'))
    assert.ok(captions.length >= 3, 'runs, arms and the runs that do not decide have captions')
    for (const caption of captions) assert.ok(caption.endsWith('(unequal inputs)'), caption)
  })
})

describe('a run that does not decide is shown apart', () => {
  test('another arm\'s run beside the runs of the test', () => {
    const answers = [answer('zz-o1', 'openspec', { code: 1 }), answer('zz-v1', 'vibe', { code: 5, deciding: false })]
    const lines = sectionOf(render(answers, { phase: WITH_CONTROL }))
    const said = lines.findIndex(line => /deciding runs only/.test(line))
    assert.ok(said >= 0, 'the line over its table')
    assert.equal(rowsWith(lines, 'zz-v1').length, 1)
    assert.ok(lines.indexOf(rowsWith(lines, 'zz-v1')[0]) > said)
    assert.ok(lines.indexOf(rowsWith(lines, 'zz-o1')[0]) < said)
    assert.equal(armRows(lines, 'vibe').length, 0)
    assert.equal(armRows(lines, 'openspec').length, 1)
  })

  test('a run left out for its review model', () => {
    const answers = [answer('zz-o1', 'openspec', { code: 1 })]
    const rows = [...answers, answer('zz-v1', 'vibe')]
    const leftOut = [{ id: 'zz-v1', phase: 'p', arm: 'vibe', reason: 'reviewed by another model', models: ['model-two', 'model-one'] }]
    const lines = sectionOf(render(answers, { phase: WITH_CONTROL, rows, grid: { leftOut } }))
    assert.equal(rowsWith(lines, 'zz-v1').length, 0, 'no table holds a row for it')
    const named = lines.find(line => line.includes('zz-v1'))
    assert.ok(named, 'it is named')
    assert.match(named, /model-two/)
    assert.match(named, /model-one/)
    assert.equal(armRows(lines, 'vibe').length, 0)
  })
})

describe('an incomplete grid is shown as incomplete', () => {
  const eight = () => ['openspec', 'interlock'].flatMap(arm => [1, 2].flatMap(n => [
    answer(`zz-${arm}-${n}`, arm, { unmet: 1 }),
    answer(`zz-c-${arm}-${n}`, arm, { phase: 'p-control' })
  ]))
  const measured = { ...WITH_CONTROL, reviewedProblems: 'measure' }

  test('a grid that was stopped half way', () => {
    const lines = sectionOf(render(eight(), { phase: measured, grid: { floors: { first: unseen('incomplete'), second: unseen('incomplete') }, pass: { complete: false, notRun: 37, reason: '37 cells were not run' } } }))
    const text = lines.join('\n')
    assert.match(text, /incomplete/i)
    assert.match(text, /\b37\b/)
    for (const arm of KEPT) for (const n of [1, 2]) assert.match(rowsWith(lines, `zz-${arm}-${n}`)[0], /unobserved/)
    assert.doesNotMatch(text, /Holm|p-value of|\bp = /)
    assert.ok(lines.findIndex(line => /incomplete/i.test(line)) < lines.findIndex(line => line.startsWith('|')), 'it says so above the tables')
  })

  test('a grid that waits for a review', () => {
    const waited = ['zz-openspec-2', 'zz-interlock-2']
    const reviewed = eight().filter(a => !waited.includes(a.id))
    const lines = sectionOf(render(reviewed, {
      phase: measured,
      rows: eight().filter(a => a.phase === 'p'),
      grid: { floors: { first: unseen('incomplete'), second: unseen('incomplete') }, pass: { complete: false, waits: { runs: 0, reviews: 2 }, reason: 'it waits for 2 reviews' } }
    }))
    assert.match(lines.join('\n'), /\b(2|two) reviews\b/)
    const [row] = rowsWith(lines, 'zz-openspec-1')
    assert.match(row, /unobserved/)
    assert.ok(cellsOf(row).some(cell => /^1\b/.test(cell)), `its unmet behaviour is given: ${row}`)
    assert.ok(!cellsOf(row).includes('0') || /unobserved/.test(row), row)
    for (const id of waited) {
      const [other] = rowsWith(lines, id)
      assert.match(other, /not reviewed/)
    }
  })
})

describe('the floors stand beside every gap', () => {
  /** Two arms with two runs each, whose reviewed problems are these. */
  const arms = (openspec, interlock) => [
    ...openspec.map((code, i) => answer(`zz-o${i}`, 'openspec', { code })),
    ...interlock.map((code, i) => answer(`zz-i${i}`, 'interlock', { code }))
  ]

  test('a gap inside the floor', () => {
    const lines = sectionOf(render(arms([1, 2], [2, 2]), { grid: { floors: FLOORS } }))
    const [pair] = pairLines(lines)
    assert.match(pair, /\b0\.50?\b/)
    assert.match(pair, /within the floors/)
    assert.match(lines.join('\n'), /no answer was reviewed twice/, 'an unobserved floor gives its reason')
    const equal = pairLines(sectionOf(render(arms([1, 1], [2, 2]), { grid: { floors: FLOORS } })))[0]
    assert.match(equal, /within the floors/, 'a gap as large as the floor is not above it')
  })

  test('a gap above both floors', () => {
    const floors = { first: observed(0.5, 6), second: observed(1, 2) }
    const lines = sectionOf(render(arms([4, 4], [1, 2]), { grid: { floors } }))
    const [pair] = pairLines(lines)
    assert.match(pair, /\b2\.50?\b/)
    assert.doesNotMatch(pair, /within the floors|no floor|\bp\b/)
    assert.ok(lines.some(line => /\b0\.50?\b/.test(line) && /\b6\b/.test(line)), 'each floor with its pairs')
  })

  test('no floor was measured', () => {
    const floors = { first: unseen('no answer was reviewed twice'), second: unseen('no arm has two runs') }
    const lines = sectionOf(render(arms([4], [1]), { grid: { floors } }))
    const pairs = pairLines(lines)
    assert.ok(pairs.length >= 1)
    for (const pair of pairs) assert.match(pair, /no floor/)
  })
})

describe('reviewed problems are a measure only when the phase says so', () => {
  test('leads by default', () => {
    const answers = [answer('zz-o1', 'openspec', { code: 1 })]
    const plain = sectionOf(render(answers)).join('\n')
    assert.match(plain, /information only/)
    assert.doesNotMatch(plain, /Holm/)
    assert.match(sectionOf(render(answers, { phase: { ...PHASE, reviewedProblems: 'leads' } })).join('\n'), /information only/)
    assert.doesNotMatch(sectionOf(render(answers, { phase: { ...PHASE, reviewedProblems: 'measure' } })).join('\n'), /information only/)
  })
})

describe('a phase without a grid', () => {
  test('(guard) a phase without a grid reports as before', () => {
    const rows = JSON.parse(readFileSync(join(FIXTURES, 'report-no-behaviours.rows.json'), 'utf8')).map(row => ({ ...row, subagentsBasis: 'messages' }))
    const { markdown } = renderReport({ rows, phase: { id: 'fixture', repetitions: 2 }, grids: [] })
    assert.equal(markdown, readFileSync(join(FIXTURES, 'report-no-behaviours.md'), 'utf8'))
  })
})
