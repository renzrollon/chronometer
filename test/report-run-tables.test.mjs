// Which runs the report counts, and whether its fixed texts say so (spec: eval-report "What the headline
// leaves out", "The arm a phase asks about"). The rows are written here, with the fields that the driver
// writes. The cases of loadMutation run on throwaway run directories, one of them through the command.

import { after, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { loadMutation, renderReport } from '../bin/report.mjs'

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'report-run-tables-')))
after(() => rmSync(TMP, { recursive: true, force: true }))

const HEADER_RULES_1 =
  "Only `ok` runs are scored. Capped, stalled, harness_failure and contaminated runs are counted on every row; a capped or stalled run's hidden pass fraction is shown beside the counts and is never a trial."
const HEADER_RULES_2 =
  "Pass rates and per-arm figures score `ok` runs only, unless a table says that it counts more. Capped, stalled, harness_failure and contaminated runs are counted on every row, and a capped or stalled run's hidden pass fraction is shown beside the counts. A comparison of two arms also pairs a capped or stalled run with the result it left behind, by a rule fixed before the first row. The judge scores `ok` runs only, so its records of one arm against another leave them out."
const PAIRING =
  'In this phase a run that stalled or was capped is paired with the result it left behind, by a rule fixed before the first row. Leaving it out would hide the runs of the arm that stops.'
const COUNTED =
  'The table counts the runs that a comparison of two arms may pair: `ok` runs and, in a phase graded by rules 2, capped and stalled runs too. A harness_failure or contaminated run is never counted.'

const REASONS = { ok: null, capped: 'cap: budget', stalled: 'gate: asked', harness_failure: 'spawn: x', contaminated: 'audit: x' }
const row = ({ task = 'T1', arm, rep = 1, status = 'ok', rules, passed = 2, ownSuite, ...extra }) => ({
  phase: 'p',
  task,
  arm,
  rep,
  runId: `${task}-${arm}-${rep}`,
  status,
  reason: REASONS[status],
  hidden: { passed, total: 2, pass: passed === 2 },
  cost: { usd: 1 },
  wallMs: 1000,
  criteria: {},
  ...(rules ? { graderRules: rules } : {}),
  ...(ownSuite ? { ownSuite } : {}),
  ...extra
})
const observed = (caught, planted, max = 40) => ({ status: 'observed', caught, planted, score: caught / planted, max })
const SUITE = { runs: 5, redRuns: 1, failingTests: [] }

/** The lines of the section under `## heading`, up to the next `## `. */
function sectionOf(markdown, heading) {
  const start = markdown.indexOf(`## ${heading}\n`)
  assert.notEqual(start, -1, `no section ${heading}`)
  const end = markdown.indexOf('\n## ', start + 1)
  return markdown.slice(start, end === -1 ? undefined : end)
}
const STRENGTH = "Strength of the arms' own tests"
const cellsOf = (markdown, arm) => sectionOf(markdown, STRENGTH).split('\n').find(line => line.startsWith(`| T1 | ${arm} |`))?.split('|').slice(3, -1).map(text => text.trim())

describe('the runs the test-strength table counts', () => {
  /** One `ok` run of vibe and, beside it, one of each of `statuses`, every one with a mutation record and a suite record. */
  const render = (rules, statuses) => {
    const rows = ['ok', ...statuses].map((status, i) => row({ arm: 'vibe', rep: i + 1, status, rules, ownSuite: SUITE }))
    const mutation = Object.fromEntries(rows.map((entry, i) => [entry.runId, i === 0 ? observed(9, 10) : observed(1, 10)]))
    return renderReport({ rows, phase: { id: 'p', repetitions: rows.length }, mutation }).markdown
  }
  const ALONE = ['1', '9 of 10', '90%', '0', '1 of 5']

  it('a contaminated and a harness_failure run add nothing to the cell of their arm, under either rules', () => {
    for (const rules of [undefined, 2]) assert.deepEqual(cellsOf(render(rules, ['contaminated', 'harness_failure']), 'vibe'), ALONE, `rules ${rules}`)
  })

  it('an arm with none but contaminated runs has no cell', () => {
    const rows = [row({ arm: 'vibe', rules: 2, ownSuite: SUITE }), row({ arm: 'interlock', status: 'contaminated', rules: 2, ownSuite: SUITE })]
    const { markdown } = renderReport({ rows, phase: { id: 'p' }, mutation: { 'T1-interlock-1': observed(10, 10) } })
    assert.equal(cellsOf(markdown, 'interlock'), undefined)
  })

  it('a stalled and a capped run count under rules 2, and neither does under rules 1', () => {
    for (const status of ['stalled', 'capped']) {
      assert.deepEqual(cellsOf(render(2, [status]), 'vibe'), ['2', '10 of 20', '50%', '0', '2 of 10'], status)
      assert.deepEqual(cellsOf(render(undefined, [status]), 'vibe'), ALONE, status)
    }
  })

  it('the text above the table says which runs it counts', () => {
    for (const rules of [undefined, 2]) {
      const section = sectionOf(render(rules, []), STRENGTH)
      assert.ok(section.includes(COUNTED), `rules ${rules}`)
      assert.ok(section.indexOf(COUNTED) < section.indexOf('| Task |'))
    }
  })
})

describe('what the report says about capped and stalled runs', () => {
  const phaseRows = rules => ['T1', 'T2'].flatMap(task => ['vibe', 'interlock'].map(arm => row({ task, arm, rules, status: arm === 'interlock' && task === 'T1' ? 'stalled' : 'ok' })))
  const render = (rules, phase = {}) => renderReport({ rows: phaseRows(rules), phase: { id: 'p', repetitions: 1, focusArm: 'interlock', ...phase } }).markdown

  it('the header keeps its sentence under rules 1 and says what a comparison pairs under rules 2', () => {
    for (const phase of [{}, { smoke: true }]) {
      const [first, second] = [render(undefined, phase), render(2, phase)]
      assert.ok(first.includes(`\n${HEADER_RULES_1}\n`))
      assert.ok(second.includes(`\n${HEADER_RULES_2}\n`))
      assert.doesNotMatch(second, /never a trial|Only `ok` runs are scored/)
    }
  })

  it('under rules 2 the pairing note stands above the focus table and above the sign-flip table', () => {
    const markdown = render(2)
    for (const heading of ['interlock against each other arm', 'Comparison against vibe']) {
      const section = sectionOf(markdown, heading)
      assert.ok(section.includes(`\n${PAIRING}\n`), heading)
      assert.ok(section.indexOf(PAIRING) < section.indexOf('\n| '), heading)
    }
    assert.ok(!render(undefined).includes(PAIRING), 'a phase graded by rules 1 pairs `ok` runs only')
    assert.match(render(undefined), /## interlock against each other arm/)
  })

  it('the table of unfinished runs does not say that the comparisons leave them out', () => {
    const section = sectionOf(render(2), 'Runs that did not end ok')
    assert.doesNotMatch(section, /tables above score `ok` runs only/)
    assert.ok(section.includes("The pass rates in this report's other tables count `ok` runs only, while its comparisons of two arms also pair a capped or stalled run with the result it left behind."))
    assert.doesNotMatch(render(undefined), /## Runs that did not end ok/)
  })

  it('the cost by model says that it counts every run', () => {
    const rows = [row({ arm: 'vibe', rules: 2, cost: { usd: 4, perModel: { a: { usd: 1 }, b: { usd: 3 } } } }), row({ arm: 'vibe', rep: 2, status: 'contaminated', rules: 2, cost: { usd: 4, perModel: { a: { usd: 4 } } } })]
    const section = sectionOf(renderReport({ rows, phase: { id: 'p' } }).markdown, 'Cost by model')
    assert.match(section, /over all of its runs, however they ended/)
    assert.match(section, /\| vibe \| 8\.00 \| a 63%, b 38% \|/)
  })
})

describe('mutation records taken with different limits', () => {
  const render = records => {
    const rows = records.map(({ status = 'ok' }, i) => row({ arm: i % 2 ? 'interlock' : 'vibe', rep: i + 1, status, rules: 2 }))
    return sectionOf(renderReport({ rows, phase: { id: 'p' }, mutation: Object.fromEntries(rows.map((entry, i) => [entry.runId, records[i].record])) }).markdown, STRENGTH)
  }
  const WARNING = 'were not all measured with the same limit'

  it('the text above the table names the limits, smallest first', () => {
    const section = render([{ record: observed(9, 10, 40) }, { record: observed(5, 10, 10) }, { record: observed(5, 10, 20) }])
    const line = 'The runs in this table were not all measured with the same limit on the faults planted per run. The limits are 10, 20 and 40. Do not compare scores taken with different limits: `node bin/mutation.mjs <phase> --force` measures every run again with one limit.'
    assert.ok(section.includes(`\n${line}\n`), section)
    assert.ok(section.indexOf(line) < section.indexOf('| Task |'))
  })

  it('scores with a limit beside scores without one: the text names 40 and every site', () => {
    const section = render([{ record: observed(50, 60, null) }, { record: observed(9, 10, 40) }])
    assert.ok(section.includes(WARNING), section)
    assert.ok(section.includes('The limits are 40 and every site.'), section)
    const three = render([{ record: observed(50, 60, null) }, { record: observed(9, 10, 40) }, { record: observed(5, 10, 10) }])
    assert.ok(three.includes('The limits are 10, 40 and every site.'), three)
  })

  it('runs that were all measured at every site share one limit, and a record without the field names none', () => {
    const { max, ...old } = observed(5, 10)
    assert.ok(!render([{ record: observed(50, 60, null) }, { record: observed(30, 60, null) }]).includes(WARNING))
    for (const limit of [null, 40]) assert.ok(!render([{ record: observed(9, 10, limit) }, { record: old }]).includes(WARNING), `${limit}`)
  })

  it('one limit is not remarked on, nor is that of a record the table does not count', () => {
    assert.ok(!render([{ record: observed(9, 10) }, { record: observed(5, 10) }]).includes(WARNING))
    assert.ok(!render([{ record: observed(9, 10) }, { record: observed(5, 10, 10), status: 'contaminated' }]).includes(WARNING))
    assert.ok(!render([{ record: observed(9, 10) }, { record: { status: 'unobserved', reason: 'x', max: 10 } }]).includes(WARNING))
  })
})

describe('the mutation records of stored runs', () => {
  /** A phase with three stored runs: two with a mutation.json, one found by its `runDir` and one by its stamp, and one without. */
  function write() {
    const dir = realpathSync(mkdtempSync(join(TMP, 'stored-')))
    const runsDir = join(dir, 'runs')
    const rows = [
      row({ arm: 'vibe', rules: 2, stamp: 's1' }),
      row({ arm: 'interlock', rules: 2, runDir: join(dir, 'elsewhere') }),
      row({ arm: 'openspec', rules: 2, stamp: 's1' }),
      row({ arm: 'plan-mode', rules: 2 })
    ]
    const records = { 'T1-vibe-1': observed(3, 4), 'T1-interlock-1': observed(7, 8) }
    const dirs = { 'T1-vibe-1': join(runsDir, 's1', 'T1', 'vibe', '1'), 'T1-interlock-1': join(dir, 'elsewhere'), 'T1-openspec-1': join(runsDir, 's1', 'T1', 'openspec', '1') }
    for (const [runId, runDir] of Object.entries(dirs)) {
      mkdirSync(runDir, { recursive: true })
      if (records[runId]) writeFileSync(join(runDir, 'mutation.json'), JSON.stringify(records[runId]))
    }
    return { dir, runsDir, rows, records }
  }

  it('loadMutation reads them by run id and skips a run without the file or without a directory', () => {
    const { runsDir, rows, records } = write()
    assert.deepEqual(loadMutation(rows, { runsDir }), records)
  })

  it('they reach the strength table through the command', () => {
    const { dir, runsDir, rows } = write()
    writeFileSync(join(dir, 'p.json'), JSON.stringify({ id: 'p', repetitions: 1, tasks: ['T1'], arms: ['vibe', 'interlock', 'openspec', 'plan-mode'] }))
    writeFileSync(join(dir, 'runs.jsonl'), rows.map(entry => JSON.stringify(entry)).join('\n') + '\n')
    const result = spawnSync(process.execPath, [join(REPO, 'bin', 'report.mjs'), join(dir, 'p.json'), '--ledger', join(dir, 'runs.jsonl'), '--runs-dir', runsDir, '--labels', join(dir, 'none.jsonl'), '--out', join(dir, 'out')], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    const markdown = readFileSync(join(dir, 'out', 'report.md'), 'utf8')
    assert.deepEqual(cellsOf(markdown, 'vibe'), ['1', '3 of 4', '75%', '0', '–'])
    assert.deepEqual(cellsOf(markdown, 'interlock'), ['1', '7 of 8', '88%', '0', '–'])
    assert.equal(cellsOf(markdown, 'openspec'), undefined)
    assert.equal(cellsOf(markdown, 'plan-mode'), undefined)
  })
})
