// The report counts behaviours where a row records them. Spec: eval-report (Behaviours in the
// report; Correctness counts behaviours where they are declared). Runs bin/report.mjs's
// renderReport on ledger rows the test writes. The byte-identical cases compare with two recorded
// reports of the fixture rows. They were written again once, for measure-code-quality (eval-report
// "Per-task table" and "Quality measures per task and arm"): the quality section was added and no
// other line changed.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { renderReport } from '../bin/report.mjs'

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures')

let counter = 0
/** A scored ledger row. `behaviours` is the tally of the row's hidden result; absent for a task counted by test. */
function row({ task = 'T11', arm = 'vibe', rep = 1, status = 'ok', behaviours, hidden } = {}) {
  counter += 1
  return {
    runId: `${task}-${arm}-${rep}`,
    phase: 'p',
    task,
    arm,
    rep,
    status,
    reason: status === 'ok' ? null : 'cap',
    hidden: hidden ?? { passed: 20, total: 20, pass: true, status: 'pass', reason: '20/20 passed', ...(behaviours ? { behaviours } : {}) },
    cost: { usd: 1 + counter / 100 },
    wallMs: 60000,
    tokens: { input: 100, output: 50, cacheRead: 1000, cacheCreation5m: 10, cacheCreation1h: 0 },
    gateHits: 0,
    repeats: 0,
    outOfScopeLines: 0,
    artifactBytes: 0,
    toolCalls: { Read: 4 },
    subagents: 0,
    permissionDenials: 0,
    criteria: { integrity: 'pass', 'workflow-complete': 'n/a', autonomy: 'pass' },
    static: []
  }
}

/** A tally of `met` out of `stated + implied` behaviours; the first ids are stated, the rest implied. */
function tally({ stated = [6, 6], implied = [0, 5], unmet = [] }) {
  const met = stated[0] + implied[0]
  return {
    met,
    total: stated[1] + implied[1],
    kinds: { stated: { met: stated[0], total: stated[1] }, implied: { met: implied[0], total: implied[1] } },
    unmet
  }
}

const render = (rows, phase = { id: 'p', repetitions: 2 }) => renderReport({ rows, phase })

describe('the Behaviours section', () => {
  test('stated and implied sit side by side', () => {
    const rows = [
      row({ arm: 'vibe', rep: 1, behaviours: tally({ implied: [4, 5], unmet: ['B11'] }) }),
      row({ arm: 'vibe', rep: 2, behaviours: tally({ implied: [2, 5], unmet: ['B9', 'B10', 'B11'] }) })
    ]
    const { markdown } = render(rows)
    assert.match(markdown, /## Behaviours/)
    assert.match(markdown, /\| T11 \| vibe \| 2 \| 2 \| 9\.0 of 11 \| 6\.0 of 6 stated, 3\.0 of 5 implied \|/)
  })

  test('a behaviour that every arm misses shows as unmet in every scored run of each arm', () => {
    const rows = []
    for (const arm of ['vibe', 'plan-mode']) {
      for (const rep of [1, 2]) rows.push(row({ arm, rep, behaviours: tally({ implied: [4, 5], unmet: rep === 1 ? ['B7', 'B2'] : ['B7'] }) }))
    }
    const { markdown } = render(rows)
    const lines = markdown.split('\n').filter(line => /^\| T11 \| (vibe|plan-mode) \|/.test(line) && line.includes('of 11'))
    assert.equal(lines.length, 2)
    for (const line of lines) assert.match(line, /B2 1\/2, B7 2\/2 \|$/)
  })

  test('an arm that met everything shows a dash', () => {
    const rows = [row({ behaviours: tally({ implied: [5, 5] }) })]
    assert.match(render(rows).markdown, /11 of 11|11\.0 of 11/)
    assert.match(render(rows).markdown, /\| – \|$/m)
  })

  test('the section follows the per-task tables and comes before the per-arm ones', () => {
    const { markdown } = render([row({ behaviours: tally({}) })])
    const at = heading => markdown.indexOf(`\n## ${heading}`)
    assert.ok(at('Per-task') > 0 && at('Behaviours') > at('Per-task') && at('Per-arm') > at('Behaviours'))
  })

  test('the report says which tasks it counted by behaviour and which by test', () => {
    const rows = [row({ behaviours: tally({}) }), row({ task: 'griddle-5', arm: 'vibe' })]
    assert.match(render(rows).markdown, /Hidden pass fractions are counted by behaviour for T11 and by test for griddle-5\./)
    assert.match(render([row({ behaviours: tally({}) })]).markdown, /by behaviour for T11 and by test for no task\./)
  })

  test('a phase whose rows record none has no such section', () => {
    const { markdown } = render([row({ task: 'T5' }), row({ task: 'T5', arm: 'plan-mode' })])
    assert.doesNotMatch(markdown, /## Behaviours/)
    assert.doesNotMatch(markdown, /counted by behaviour/)
  })
})

describe('the hidden fraction counts behaviours where a row records them', () => {
  test('a behaviour with many tests weighs as much as one with few', () => {
    // 15 tests, six of them for the one behaviour that failed: the tests say 9/15, the behaviours say 9/10
    const failing = row({ arm: 'plan-mode', hidden: { passed: 9, total: 15, pass: false, status: 'fail', reason: '9/15 passed', behaviours: { met: 9, total: 10, kinds: { stated: { met: 5, total: 5 }, implied: { met: 4, total: 5 } }, unmet: ['B7'] } } })
    const vibe = row({ arm: 'vibe', hidden: { passed: 15, total: 15, pass: true, status: 'pass', reason: '15/15 passed', behaviours: { met: 10, total: 10, kinds: { stated: { met: 5, total: 5 }, implied: { met: 5, total: 5 } }, unmet: [] } } })
    const { data } = render([vibe, failing], { id: 'p', repetitions: 1 })
    const hidden = data.comparisons.find(entry => entry.arm === 'plan-mode' && entry.metric === 'hidden')
    assert.ok(Math.abs(hidden.meanDiff - -0.1) < 1e-9, String(hidden.meanDiff))
  })

  test('a smoke report shows behaviours in the Hidden column, a capped run too, and the section follows Runs', () => {
    const rows = [
      row({ rep: 1, behaviours: tally({ stated: [6, 6], implied: [1, 5], unmet: ['B8', 'B9', 'B10', 'B11'] }) }),
      row({ rep: 2, status: 'capped', behaviours: tally({ stated: [3, 6], implied: [0, 5], unmet: ['B1'] }) })
    ]
    const { markdown } = render(rows, { id: 'p', repetitions: 2, smoke: true })
    assert.match(markdown, /\| T11-vibe-1 \| T11 \| vibe \| 1 \| ok \| {2}\| 7\/11 behaviours \|/)
    assert.match(markdown, /\| T11-vibe-2 \| T11 \| vibe \| 2 \| capped \| cap \| 3\/11 behaviours \|/)
    const at = text => markdown.indexOf(text)
    assert.ok(at('## Runs') > 0 && at('## Behaviours') > at('## Runs') && at('## Per-stage') > at('## Behaviours'))
  })

  test('a capped run of a full phase shows its hidden result in behaviours', () => {
    const rows = [
      row({ rep: 1, behaviours: tally({}) }),
      row({ rep: 2, status: 'capped', behaviours: tally({ stated: [3, 6], implied: [0, 5], unmet: ['B1'] }) })
    ]
    const { markdown } = render(rows)
    assert.match(markdown, /\| T11 \| vibe \| 2 \| 1 \| 1 \| 0 \| 0 \| 0 \| 3\/11 behaviours \|/)
  })

  test('a row whose hidden result is unobserved stays unobserved and makes no section', () => {
    const rows = [row({ hidden: { status: 'unobserved', reason: 'the runner was not disposable' } })]
    const { markdown } = render(rows, { id: 'p', repetitions: 1, smoke: true })
    assert.match(markdown, /\| unobserved \|/)
    assert.doesNotMatch(markdown, /## Behaviours/)
  })

  test('a row with a malformed tally is counted by test', () => {
    const rows = [row({ hidden: { passed: 3, total: 4, pass: false, status: 'fail', reason: 'x', behaviours: { met: 'many', total: 0 } } })]
    const { markdown } = render(rows, { id: 'p', repetitions: 1, smoke: true })
    assert.match(markdown, /\| 3\/4 \|/)
    assert.doesNotMatch(markdown, /## Behaviours/)
  })
})

describe('a task is counted on one basis', () => {
  // F-53262730: a row whose tally is dropped no longer falls back to its test fraction beside behaviour fractions.
  test('a row of a task counted by behaviour that records no tally is unobserved, not averaged by test', () => {
    const rows = [
      row({ arm: 'vibe', rep: 1, behaviours: tally({}) }),
      row({ arm: 'plan-mode', rep: 1, hidden: { passed: 10, total: 20, pass: false, status: 'fail', reason: 'x', behaviours: tally({ stated: [3, 6], implied: [2, 5] }) } }),
      row({ arm: 'plan-mode', rep: 2, hidden: { passed: 4, total: 4, pass: true, status: 'pass', reason: 'x', behaviours: { met: 'many', total: 0 } } })
    ]
    const { markdown } = render(rows, { id: 'p', repetitions: 2, smoke: true })
    assert.match(markdown, /\| T11-plan-mode-2 \| T11 \| plan-mode \| 2 \| ok \| {2}\| unobserved: the row records no behaviour tally, and the task is counted by behaviour \|/)
    const { data } = render(rows)
    const hidden = data.comparisons.find(entry => entry.arm === 'plan-mode' && entry.metric === 'hidden')
    // vibe is 6/11; plan-mode is 5/11 from its one counted row, not the mean of 5/11 and 4/4 (which would put it ahead)
    assert.ok(Math.abs(hidden.meanDiff - (5 / 11 - 6 / 11)) < 1e-9, String(hidden.meanDiff))
  })

  test('a task whose rows record no tally is still counted by test', () => {
    const rows = [row({ task: 'T5', hidden: { passed: 3, total: 4, pass: false, status: 'fail', reason: 'x' } }), row({ task: 'T11', behaviours: tally({}) })]
    const { markdown } = render(rows, { id: 'p', repetitions: 1, smoke: true })
    assert.match(markdown, /\| T5-vibe-1 \| T5 \| vibe \| 1 \| ok \| {2}\| 3\/4 \|/)
  })
})

describe('a ledger without behaviours reports as it did', () => {
  const rows = JSON.parse(readFileSync(join(FIXTURES, 'report-no-behaviours.rows.json'), 'utf8')).map(row => ({ ...row, subagentsBasis: 'messages' }))

  test('the full report is byte-identical to the recorded one', () => {
    const { markdown } = renderReport({ rows, phase: { id: 'fixture', repetitions: 2 } })
    assert.equal(markdown, readFileSync(join(FIXTURES, 'report-no-behaviours.md'), 'utf8'))
  })

  test('the smoke report is byte-identical too', () => {
    const { markdown } = renderReport({ rows, phase: { id: 'fixture', repetitions: 2, smoke: true } })
    assert.equal(markdown, readFileSync(join(FIXTURES, 'report-no-behaviours-smoke.md'), 'utf8'))
  })

  test('the data holds no behaviours key', () => {
    assert.equal('behaviours' in renderReport({ rows, phase: { id: 'fixture', repetitions: 2 } }).data, false)
  })
})
